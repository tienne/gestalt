import ts from 'typescript';
import { lstatSync, readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { logger } from '#core/core/logger.js';

// TS가 `./x.js`를 풀 때 보는 순서를 따른다. .d.ts는 확장자가 .ts라 색인 대상이다
const PROBE_EXTS = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs'];
const SOURCE_FOR_JS: Record<string, string[]> = {
  '.js': ['.ts', '.tsx', '.d.ts'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};
// package.json imports의 조건 객체에서 고르는 조건. 객체 키 순서대로 보고 풀리는 첫 대상을 쓴다
const CONDITIONS = new Set(['types', 'import', 'node', 'module', 'require', 'default']);
// 남의 레포 설정이 입력이라 extends가 아무리 얽혀도 별칭 조회 한 번에서 이 수 넘게 읽지 않는다
const MAX_CONFIG_LOADS = 64;
const MAX_EXTENDS_DEPTH = 8;
// imports의 `*` 자리에 오면 안 되는 경로 조각. Node도 같은 조각을 거절한다
const BAD_SEGMENTS = new Set(['', '.', '..', 'node_modules']);

interface PackageScope {
  dir: string;
  imports?: Record<string, unknown>;
}

interface PathsConfig {
  /** paths 값을 풀 기준 디렉토리. baseUrl이 있으면 그쪽, 없으면 paths를 적은 설정 파일 위치다 */
  baseDir: string;
  paths: Record<string, unknown>;
}

interface TsconfigLayer {
  /** paths 키가 extends 체인 어디에도 없으면 undefined, `{}`로 껐으면 빈 map이다 */
  paths?: { map: Record<string, unknown>; dir: string };
  baseUrl?: string;
  /** `files: []`와 references만 둔 솔루션 스타일 설정의 참조 대상. 레포 안 참조만 담는다 */
  references?: string[];
}

interface LoadedLayer {
  layer: TsconfigLayer;
  /** 순환이나 깊이 제한, 읽기 제한에 걸려 덜 모은 결과면 true다. 이런 결과는 layerCache에 넣지 않는다 */
  partial: boolean;
}

interface RawTsconfig {
  extends?: unknown;
  files?: unknown;
  references?: unknown;
  compilerOptions?: { paths?: unknown; baseUrl?: unknown };
}

let repoRoot: string | undefined;
let configLoads = 0;
let loadLimitHit = false;
let loadLimitWarned = false;
// 서로 얽힌 extends를 경로마다 다시 펼치면 설정 수가 늘수록 재귀가 지수로 불어난다.
// 파일은 캐시에서 다시 꺼내 쓰므로 읽기 제한으로는 못 막는다. 그래서 조회 한 번 안에서는 덜 모은 결과도 다시 쓴다.
const lookupMemo = new Map<string, { loaded: LoadedLayer; depth: number }>();
const fileCache = new Map<string, boolean>();
const dirCache = new Map<string, Set<string> | null>();
const packageCache = new Map<string, PackageScope | null>();
const tsconfigCache = new Map<string, PathsConfig | null>();
const layerCache = new Map<string, TsconfigLayer>();
const rawConfigCache = new Map<string, RawTsconfig | undefined>();
const nodeModuleCache = new Map<string, string | null>();

/**
 * 빌드를 시작할 때 레포 루트를 주고 비운다. 전량 빌드는 바뀐 설정을 본다.
 * 증분 빌드와 refresh는 설정 파일 변경을 드리프트로 잡지 않아 import하는 파일을 다시 파싱하지 않는다.
 * tsconfig와 package.json을 찾아 올라가는 범위와 풀린 파일의 위치를 root 안으로 묶는다.
 * 한 번도 부르지 않았으면 resolveAliasImport는 늘 undefined를 돌려준다.
 */
export function clearAliasCache(root: string): void {
  repoRoot = resolve(root);
  configLoads = 0;
  loadLimitWarned = false;
  fileCache.clear();
  dirCache.clear();
  packageCache.clear();
  tsconfigCache.clear();
  layerCache.clear();
  rawConfigCache.clear();
  lookupMemo.clear();
  nodeModuleCache.clear();
}

/**
 * 상대 경로가 아닌 import를 별칭 설정으로 풀어 실제 파일 경로를 돌려준다.
 * 가장 가까운 tsconfig.json의 paths를 먼저 본다. `#`으로 시작하면 레포 루트 안에서 가장 가까운
 * package.json의 imports도 본다. 설정에 안 걸리거나 풀린 파일이 없거나 node_modules 안이거나
 * 레포 밖이면 undefined다. clearAliasCache로 레포 루트를 정하기 전에도 undefined다.
 * 그래프에 없는 외부 패키지로는 엣지를 만들지 않는다. 설정이 깨져 있어도 던지지 않는다.
 */
export function resolveAliasImport(specifier: string, fromFile: string): string | undefined {
  if (repoRoot === undefined) return undefined;
  try {
    const dir = dirname(fromFile);
    const viaPaths = resolveViaPaths(specifier, dir);
    if (viaPaths) return viaPaths;
    if (specifier.startsWith('#')) return resolveViaImports(specifier, dir);
    return undefined;
  } catch {
    return undefined;
  }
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

/** 디렉토리 목록을 한 번 읽어 두고 없는 이름은 stat 없이 거른다 */
function isProbeFile(p: string): boolean {
  const names = listDir(dirname(p));
  return names !== null && names.has(basename(p)) && isFile(p);
}

/** 부모 목록을 이미 읽었고 거기 이 이름이 없으면 readdir 없이 없는 디렉토리로 친다 */
function listDir(dir: string): Set<string> | null {
  let names = dirCache.get(dir);
  if (names !== undefined) return names;
  const parent = dirname(dir);
  const siblings = parent === dir ? undefined : dirCache.get(parent);
  if (siblings === null || (siblings !== undefined && !siblings.has(basename(dir)))) {
    names = null;
  } else {
    try {
      names = new Set(readdirSync(dir));
    } catch {
      names = null;
    }
  }
  dirCache.set(dir, names);
  return names;
}

function inNodeModules(p: string): boolean {
  return p.split(sep).includes('node_modules');
}

function outsideRoot(p: string): boolean {
  if (repoRoot === undefined) return true;
  const rel = relative(repoRoot, p);
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

function probe(candidate: string): string | undefined {
  // 후보부터 걸러야 레포 밖이나 node_modules 디렉토리를 읽지 않는다
  if (inNodeModules(candidate) || outsideRoot(candidate)) return undefined;
  const found = probeFile(candidate);
  return found && !inNodeModules(found) && !outsideRoot(found) ? found : undefined;
}

function probeFile(candidate: string): string | undefined {
  const ext = extname(candidate);
  const sources = SOURCE_FOR_JS[ext];
  if (sources) {
    const stem = candidate.slice(0, -ext.length);
    for (const s of sources) if (isProbeFile(stem + s)) return stem + s;
  }
  if (PROBE_EXTS.includes(ext) && isProbeFile(candidate)) return candidate;
  for (const e of PROBE_EXTS) if (isProbeFile(candidate + e)) return candidate + e;
  for (const e of PROBE_EXTS) {
    const index = join(candidate, `index${e}`);
    if (isProbeFile(index)) return index;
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
    if (parent === cur || cur === repoRoot) break;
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
  if (hit.matched && hit.matched.split('/').some((s) => BAD_SEGMENTS.has(s))) return undefined;
  return resolveImportTarget(scope.imports[hit.key], hit.matched, scope.dir);
}

/**
 * 조건 객체는 Node처럼 첫 일치 조건에서 멈추지 않는다. 그 대상이 파일로 안 풀리면 다음 조건을 본다.
 * `types`가 빌드 산출물(.d.ts)을 가리켜 아직 없을 때 `default`의 소스로 엣지를 잇기 위해서다.
 */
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
      if (!CONDITIONS.has(cond)) continue;
      const hit = resolveImportTarget(t, matched, pkgDir);
      if (hit) return hit;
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
  const visited: string[] = [];
  let cur = fromDir;
  let found: string | null = null;
  for (;;) {
    const cached = nodeModuleCache.get(`${name}\0${cur}`);
    if (cached !== undefined) {
      found = cached;
      break;
    }
    visited.push(cur);
    const real = followLink(join(cur, 'node_modules', name));
    if (real) {
      found = real;
      break;
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  // 지나온 아래 디렉토리에는 node_modules/<name>이 없어서 위에서 찾은 결과와 같다
  for (const d of visited) nodeModuleCache.set(`${name}\0${d}`, found);
  return found ?? undefined;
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

/**
 * 가장 가까운 tsconfig.json부터 위로 올라가며 별칭 설정을 찾는다.
 * paths 키가 extends 체인 어디에도 없을 때만 더 올라간다. `paths: {}`로 껐으면 거기서 별칭 없음으로 멈춘다.
 * clearAliasCache에 준 레포 루트 위로는 올라가지 않는다.
 */
function findTsconfig(dir: string): PathsConfig | null {
  configLoads = 0;
  loadLimitHit = false;
  lookupMemo.clear();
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
      const decided = toPathsConfig(loadTsconfig(configPath).layer, new Set([configPath]), 0);
      // 덜 읽은 설정으로 상위 tsconfig까지 올라가면 엉뚱한 설정으로 정해진다. 다음 조회에서는 더 읽을 수 있어 캐시하지 않는다
      if (loadLimitHit) return null;
      if (decided !== undefined) {
        found = decided;
        break;
      }
    }
    const parent = dirname(cur);
    if (parent === cur || cur === repoRoot) break;
    cur = parent;
  }
  for (const d of visited) tsconfigCache.set(d, found);
  return found;
}

/**
 * undefined는 이 설정이 별칭을 정하지 않았다는 뜻이라 상위 설정을 더 본다.
 * references는 서로 가리킬 수 있어 이미 본 설정(seen)은 다시 보지 않고 깊이도 제한한다.
 */
function toPathsConfig(
  layer: TsconfigLayer,
  seen: Set<string>,
  depth: number,
): PathsConfig | null | undefined {
  if (layer.paths) {
    if (Object.keys(layer.paths.map).length === 0) return null;
    return { baseDir: layer.baseUrl ?? layer.paths.dir, paths: layer.paths.map };
  }
  // paths 없이 baseUrl만 있으면 TS는 비상대 import를 baseUrl 기준으로 푼다
  if (layer.baseUrl) return { baseDir: layer.baseUrl, paths: { '*': ['*'] } };
  if (depth >= MAX_EXTENDS_DEPTH) return undefined;
  for (const ref of layer.references ?? []) {
    if (seen.has(ref)) continue;
    seen.add(ref);
    const decided = toPathsConfig(loadTsconfig(ref).layer, seen, depth + 1);
    if (decided) return decided;
  }
  return undefined;
}

/**
 * extends를 따라 paths와 baseUrl을 모은다. 뒤 항목과 자식 설정이 앞의 값을 덮는다.
 * 지금 내려가는 조상 경로(stack)에 다시 나오면 순환이라 건너뛴다.
 * 순환이나 제한에 걸려 덜 모은 결과는 어디서 읽기 시작했느냐에 따라 달라지므로 layerCache에 넣지 않는다.
 * 조회 안에서 다시 쓸 때는 같거나 얕은 깊이에서 만든 결과만 쓴다. 더 깊은 데서 만든 결과는 깊이 제한에 잘렸을 수 있다.
 * 순환 때문에 덜 모은 결과는 다른 경로에서도 다시 쓴다. extends 순환은 TS에서도 TS18000 오류다.
 * tsc도 설정마다 처음 계산한 결과를 extendedConfigCache에 두고 다시 쓴다. 그래서 tsc는 캐시를 같이 쓰는 동안 순환이 낀 설정의 결과가 어느 설정을 먼저 읽었느냐에 따라 달라진다.
 * 여기서는 조회 한 번 안에서만 그렇다. 조회가 바뀌면 덜 모은 결과를 처음부터 다시 모은다.
 */
function loadTsconfig(configPath: string, depth = 0, stack = new Set<string>()): LoadedLayer {
  const cached = layerCache.get(configPath);
  if (cached) return { layer: cached, partial: false };
  const memo = lookupMemo.get(configPath);
  if (memo && memo.depth <= depth) return memo.loaded;
  if (depth > MAX_EXTENDS_DEPTH || stack.has(configPath)) return { layer: {}, partial: true };
  const config = readRawConfig(configPath);
  if (config === null) return { layer: {}, partial: true };
  if (!config) return { layer: {}, partial: false };
  const dir = dirname(configPath);
  const merged: TsconfigLayer = {};
  let partial = false;
  const parents =
    typeof config.extends === 'string'
      ? [config.extends]
      : Array.isArray(config.extends)
        ? config.extends
        : [];
  stack.add(configPath);
  for (const ext of parents) {
    if (typeof ext !== 'string') continue;
    const parentPath = resolveExtends(ext, dir);
    if (!parentPath) {
      logger.warn('code_graph.tsconfig_extends_unresolved', {
        module: 'code-graph/typescript-alias',
        config: configPath,
        extends: ext,
      });
      continue;
    }
    const parent = loadTsconfig(parentPath, depth + 1, stack);
    if (parent.partial) partial = true;
    if (parent.layer.paths) merged.paths = parent.layer.paths;
    if (parent.layer.baseUrl) merged.baseUrl = parent.layer.baseUrl;
  }
  stack.delete(configPath);
  const opts = config.compilerOptions ?? {};
  if (typeof opts.baseUrl === 'string') merged.baseUrl = resolve(dir, opts.baseUrl);
  if (opts.paths && typeof opts.paths === 'object' && !Array.isArray(opts.paths)) {
    merged.paths = { map: opts.paths as Record<string, unknown>, dir };
  }
  if (Array.isArray(config.files) && config.files.length === 0) {
    merged.references = readReferences(config.references, dir);
  }
  if (!partial) layerCache.set(configPath, merged);
  const loaded = { layer: merged, partial };
  lookupMemo.set(configPath, { loaded, depth });
  return loaded;
}

/** 읽기 제한에 걸리면 null이다. 파일이 없거나 JSON이 깨졌으면 undefined다 */
function readRawConfig(configPath: string): RawTsconfig | undefined | null {
  if (rawConfigCache.has(configPath)) return rawConfigCache.get(configPath);
  if (++configLoads > MAX_CONFIG_LOADS) {
    loadLimitHit = true;
    if (!loadLimitWarned) {
      loadLimitWarned = true;
      logger.warn('code_graph.tsconfig_load_limit', {
        module: 'code-graph/typescript-alias',
        config: configPath,
        limit: MAX_CONFIG_LOADS,
      });
    }
    return null;
  }
  const { config } = ts.readConfigFile(configPath, ts.sys.readFile) as { config?: RawTsconfig };
  rawConfigCache.set(configPath, config);
  return config;
}

function readReferences(refs: unknown, dir: string): string[] {
  if (!Array.isArray(refs)) return [];
  const out: string[] = [];
  for (const ref of refs) {
    const p: unknown =
      ref && typeof ref === 'object' ? (ref as { path?: unknown }).path : undefined;
    if (typeof p !== 'string') continue;
    const abs = resolve(dir, p);
    const file = abs.endsWith('.json') ? abs : join(abs, 'tsconfig.json');
    if (outsideRoot(file) || inNodeModules(file)) continue;
    if (isFile(file)) out.push(file);
  }
  return out;
}

/**
 * extends 값을 설정 파일 경로로 푼다. 상대 경로와 절대 경로는 그대로 쓴다. 패키지 이름은 node_modules에서
 * `<pkg>/tsconfig.json`이나 적힌 하위 경로만 찾는다. 패키지의 exports와 package.json `tsconfig` 필드는 보지 않는다.
 */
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
  const targets = config.paths[hit.key];
  if (!Array.isArray(targets)) return undefined;
  for (const target of targets) {
    if (typeof target !== 'string') continue;
    const found = probe(resolve(config.baseDir, target.replaceAll('*', hit.matched)));
    if (found) return found;
  }
  return undefined;
}
