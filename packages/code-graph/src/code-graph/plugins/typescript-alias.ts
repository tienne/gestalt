import ts from 'typescript';
import { lstatSync, readFileSync, readlinkSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';

/**
 * 상대 경로가 아닌 import를 별칭 설정으로 풀어 실제 파일 경로를 돌려준다.
 * 가장 가까운 tsconfig.json의 paths를 먼저 본다. `#`으로 시작하면 가장 가까운 package.json의
 * imports도 본다. 설정에 안 걸리거나 풀린 파일이 없거나 node_modules 안이면 undefined다.
 * 그래프에 없는 외부 패키지로는 엣지를 만들지 않는다.
 */

// TS가 `./x.js`를 풀 때 보는 순서를 따른다. .d.ts는 확장자가 .ts라 색인 대상이다
const PROBE_EXTS = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs'];
const SOURCE_FOR_JS: Record<string, string[]> = {
  '.js': ['.ts', '.tsx', '.d.ts'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};
// package.json imports의 조건 객체에서 고르는 조건. 객체 키 순서대로 처음 맞는 것을 쓴다
const CONDITIONS = new Set(['types', 'import', 'node', 'module', 'require', 'default']);

interface PackageScope {
  dir: string;
  imports?: Record<string, unknown>;
}

interface PathsConfig {
  /** paths 값을 풀 기준 디렉토리. baseUrl이 있으면 그쪽, 없으면 paths를 적은 설정 파일 위치다 */
  baseDir: string;
  paths: Record<string, string[]>;
}

interface TsconfigLayer {
  paths?: { map: Record<string, string[]>; dir: string };
  baseUrl?: string;
}

const fileCache = new Map<string, boolean>();
const packageCache = new Map<string, PackageScope | null>();
const tsconfigCache = new Map<string, PathsConfig | null>();

/** 빌드마다 비운다. 오래 도는 MCP 서버가 바뀐 설정 파일을 못 보는 일을 막는다 */
export function clearAliasCache(): void {
  fileCache.clear();
  packageCache.clear();
  tsconfigCache.clear();
}

export function resolveAliasImport(specifier: string, fromFile: string): string | undefined {
  const dir = dirname(fromFile);
  const viaPaths = resolveViaPaths(specifier, dir);
  if (viaPaths) return viaPaths;
  if (specifier.startsWith('#')) return resolveViaImports(specifier, dir);
  return undefined;
}

function isFile(p: string): boolean {
  let hit = fileCache.get(p);
  if (hit === undefined) {
    try {
      hit = statSync(p).isFile();
    } catch {
      hit = false;
    }
    fileCache.set(p, hit);
  }
  return hit;
}

function inNodeModules(p: string): boolean {
  return p.split(sep).includes('node_modules');
}

function probe(candidate: string): string | undefined {
  const found = probeFile(candidate);
  return found && !inNodeModules(found) ? found : undefined;
}

function probeFile(candidate: string): string | undefined {
  const ext = extname(candidate);
  const sources = SOURCE_FOR_JS[ext];
  if (sources) {
    const stem = candidate.slice(0, -ext.length);
    for (const s of sources) if (isFile(stem + s)) return stem + s;
  }
  if (PROBE_EXTS.includes(ext) && isFile(candidate)) return candidate;
  for (const e of PROBE_EXTS) if (isFile(candidate + e)) return candidate + e;
  for (const e of PROBE_EXTS) {
    const index = join(candidate, `index${e}`);
    if (isFile(index)) return index;
  }
  return undefined;
}

/** 패턴 키 하나에 `*`가 하나 있으면 그 자리에 들어간 부분을 돌려준다 */
function matchPattern(key: string, specifier: string): string | undefined {
  const star = key.indexOf('*');
  if (star < 0) return key === specifier ? '' : undefined;
  const prefix = key.slice(0, star);
  const suffix = key.slice(star + 1);
  if (specifier.length < prefix.length + suffix.length) return undefined;
  if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix)) return undefined;
  return specifier.slice(prefix.length, specifier.length - suffix.length);
}

/**
 * 맞는 키를 고른다. `*` 없는 키가 정확히 맞으면 그것, 아니면 `*` 앞 접두가 가장 긴 키다.
 * TS paths와 Node imports가 둘 다 이 규칙을 쓴다.
 */
function pickKey(keys: string[], specifier: string): { key: string; matched: string } | undefined {
  if (keys.includes(specifier) && !specifier.includes('*')) return { key: specifier, matched: '' };
  let best: { key: string; matched: string } | undefined;
  for (const key of keys) {
    if (!key.includes('*')) continue;
    const matched = matchPattern(key, specifier);
    if (matched === undefined) continue;
    if (!best || key.indexOf('*') > best.key.indexOf('*')) best = { key, matched };
  }
  return best;
}

// ─── package.json imports ─────────────────────────────────────────

function findPackageScope(dir: string): PackageScope | null {
  const visited: string[] = [];
  let cur = dir;
  let found: PackageScope | null = null;
  for (;;) {
    const cached = packageCache.get(cur);
    if (cached !== undefined) {
      found = cached;
      break;
    }
    visited.push(cur);
    const pkgPath = join(cur, 'package.json');
    if (isFile(pkgPath)) {
      found = { dir: cur, imports: readImports(pkgPath) };
      break;
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  for (const d of visited) packageCache.set(d, found);
  return found;
}

function readImports(pkgPath: string): Record<string, unknown> | undefined {
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8')) as { imports?: unknown };
    return pkg.imports && typeof pkg.imports === 'object'
      ? (pkg.imports as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function resolveViaImports(specifier: string, dir: string): string | undefined {
  const scope = findPackageScope(dir);
  if (!scope?.imports) return undefined;
  const hit = pickKey(Object.keys(scope.imports), specifier);
  if (!hit) return undefined;
  return resolveImportTarget(scope.imports[hit.key], hit.matched, scope.dir);
}

function resolveImportTarget(target: unknown, matched: string, pkgDir: string): string | undefined {
  if (typeof target === 'string') {
    const sub = target.replaceAll('*', matched);
    if (sub.startsWith('./')) return probe(resolve(pkgDir, sub));
    return resolveBarePath(sub, pkgDir);
  }
  if (Array.isArray(target)) {
    for (const t of target) {
      const hit = resolveImportTarget(t, matched, pkgDir);
      if (hit) return hit;
    }
    return undefined;
  }
  if (target && typeof target === 'object') {
    for (const [cond, t] of Object.entries(target)) {
      if (CONDITIONS.has(cond)) return resolveImportTarget(t, matched, pkgDir);
    }
  }
  return undefined;
}

/**
 * `@scope/pkg/sub/path`를 node_modules에서 찾아 실제 위치로 옮긴다.
 * 워크스페이스 패키지는 node_modules에 심링크로 걸려 있다. realpath를 쓰면 /tmp 같은 심링크
 * 접두까지 풀려 그래프에 들어간 경로와 어긋나므로 패키지 링크 하나만 따라간다.
 */
function resolveBarePath(spec: string, fromDir: string): string | undefined {
  const parts = spec.split('/');
  const nameLen = spec.startsWith('@') ? 2 : 1;
  if (parts.length < nameLen) return undefined;
  const name = parts.slice(0, nameLen).join('/');
  const rest = parts.slice(nameLen).join('/');
  const pkgDir = findNodeModule(name, fromDir);
  if (!pkgDir) return undefined;
  return probe(rest ? join(pkgDir, rest) : pkgDir);
}

function findNodeModule(name: string, fromDir: string): string | undefined {
  let cur = fromDir;
  for (;;) {
    const candidate = join(cur, 'node_modules', name);
    const real = followLink(candidate);
    if (real) return real;
    const parent = dirname(cur);
    if (parent === cur) return undefined;
    cur = parent;
  }
}

function followLink(p: string): string | undefined {
  let cur = p;
  for (let i = 0; i < 8; i++) {
    let isLink: boolean;
    try {
      isLink = lstatSync(cur).isSymbolicLink();
    } catch {
      return undefined;
    }
    if (!isLink) return cur;
    const target = readlinkSync(cur);
    cur = isAbsolute(target) ? target : resolve(dirname(cur), target);
  }
  return undefined;
}

// ─── tsconfig paths ───────────────────────────────────────────────

function findTsconfig(dir: string): PathsConfig | null {
  const visited: string[] = [];
  let cur = dir;
  let found: PathsConfig | null = null;
  for (;;) {
    const cached = tsconfigCache.get(cur);
    if (cached !== undefined) {
      found = cached;
      break;
    }
    visited.push(cur);
    const configPath = join(cur, 'tsconfig.json');
    if (isFile(configPath)) {
      found = toPathsConfig(loadTsconfig(configPath, 0));
      break;
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  for (const d of visited) tsconfigCache.set(d, found);
  return found;
}

function toPathsConfig(layer: TsconfigLayer): PathsConfig | null {
  if (!layer.paths || Object.keys(layer.paths.map).length === 0) return null;
  return { baseDir: layer.baseUrl ?? layer.paths.dir, paths: layer.paths.map };
}

/** extends를 따라 paths와 baseUrl을 모은다. 자식 설정이 부모 값을 덮는다 */
function loadTsconfig(configPath: string, depth: number): TsconfigLayer {
  if (depth > 8) return {};
  const { config } = ts.readConfigFile(configPath, ts.sys.readFile) as {
    config?: { extends?: unknown; compilerOptions?: { paths?: unknown; baseUrl?: unknown } };
  };
  if (!config) return {};
  const dir = dirname(configPath);
  const merged: TsconfigLayer = {};
  const parents =
    typeof config.extends === 'string'
      ? [config.extends]
      : Array.isArray(config.extends)
        ? config.extends
        : [];
  for (const ext of parents) {
    if (typeof ext !== 'string') continue;
    const parentPath = resolveExtends(ext, dir);
    if (!parentPath) continue;
    const parent = loadTsconfig(parentPath, depth + 1);
    if (parent.paths) merged.paths = parent.paths;
    if (parent.baseUrl) merged.baseUrl = parent.baseUrl;
  }
  const opts = config.compilerOptions ?? {};
  if (typeof opts.baseUrl === 'string') merged.baseUrl = resolve(dir, opts.baseUrl);
  if (opts.paths && typeof opts.paths === 'object') {
    merged.paths = { map: opts.paths as Record<string, string[]>, dir };
  }
  return merged;
}

function resolveExtends(ext: string, dir: string): string | undefined {
  if (ext.startsWith('.') || isAbsolute(ext)) {
    const p = resolve(dir, ext);
    if (isFile(p)) return p;
    if (isFile(`${p}.json`)) return `${p}.json`;
    return undefined;
  }
  const parts = ext.split('/');
  const nameLen = ext.startsWith('@') ? 2 : 1;
  const pkgDir = findNodeModule(parts.slice(0, nameLen).join('/'), dir);
  if (!pkgDir) return undefined;
  const rest = parts.slice(nameLen).join('/');
  const p = rest ? join(pkgDir, rest) : join(pkgDir, 'tsconfig.json');
  if (isFile(p)) return p;
  if (isFile(`${p}.json`)) return `${p}.json`;
  return undefined;
}

function resolveViaPaths(specifier: string, dir: string): string | undefined {
  const config = findTsconfig(dir);
  if (!config) return undefined;
  const hit = pickKey(Object.keys(config.paths), specifier);
  if (!hit) return undefined;
  for (const target of config.paths[hit.key] ?? []) {
    if (typeof target !== 'string') continue;
    const found = probe(resolve(config.baseDir, target.replaceAll('*', hit.matched)));
    if (found) return found;
  }
  return undefined;
}
