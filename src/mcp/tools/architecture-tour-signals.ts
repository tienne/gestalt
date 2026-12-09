/**
 * 투어가 레포에서 읽는 단서. 파일 목록, 매니페스트와 .env 예시에서 뽑는 스택 신호, 코드 파일의 외부 import,
 * package.json의 진입점 후보와 이름이다. viewer의 stack-match와 layer-evidence가 이 값을 받는다
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { isInsideRoot } from '#core/utils/inside-root.js';
import type { ImportEvidence } from '#viewer/architecture/layer-evidence.js';
import type { ManifestDependency, StackSignals } from '#viewer/architecture/stack-match.js';

/** 파일 하나를 읽는 크기 상한 */
export const SCAN_BYTES_LIMIT = 256 * 1024;
/** 매니페스트와 파일 목록을 찾을 때 내려가는 깊이와 파일 수 상한 */
const WALK_DEPTH = 4;
export const WALK_FILE_LIMIT = 20_000;
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  'vendor',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  '.nuxt',
  '.turbo',
  '.nx',
  '.gestalt',
  '.gestalt-test',
  'target',
]);
const ENV_EXAMPLE = /^\.env\.(example|sample|template|dist)$/i;

const byPath = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export interface RepoFiles {
  /** 레포 기준 상대 경로, 경로 순서다 */
  files: string[];
  /** WALK_FILE_LIMIT에 걸려 뒤쪽 파일이 빠졌으면 true */
  truncated: boolean;
}

/** git이 추적하는 파일. git 레포가 아니면 깊이를 제한해 직접 훑는다 */
export function listRepoFiles(repoRoot: string): RepoFiles {
  try {
    const out = execFileSync('git', ['-C', repoRoot, 'ls-files', '-z'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    });
    const files = out.split('\0').filter((f) => f.length > 0);
    if (files.length > 0) {
      return {
        files: files.sort(byPath).slice(0, WALK_FILE_LIMIT),
        truncated: files.length > WALK_FILE_LIMIT,
      };
    }
  } catch {
    // git 레포가 아니면 아래에서 직접 훑는다
  }
  const files: string[] = [];
  let truncated = false;
  const walk = (dir: string, rel: string, depth: number): void => {
    if (depth > WALK_DEPTH || truncated) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => byPath(a.name, b.name))) {
      const path = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(resolve(dir, e.name), path, depth + 1);
      } else if (e.isFile()) {
        if (files.length >= WALK_FILE_LIMIT) {
          truncated = true;
          return;
        }
        files.push(path);
      }
      if (truncated) return;
    }
  };
  walk(repoRoot, '', 0);
  return { files: files.sort(byPath), truncated };
}

function inSkippedDir(path: string): boolean {
  return path.split('/').some((part) => SKIP_DIRS.has(part));
}

/**
 * 레포 안 파일만 읽는다. git ls-files는 심링크도 돌려주므로 레포 밖을 가리키는 심링크는 건너뛴다.
 * 크기 상한을 넘거나 못 읽으면 undefined다
 */
export function readText(repoRoot: string, abs: string): string | undefined {
  try {
    if (!isInsideRoot(repoRoot, abs)) return undefined;
    if (statSync(abs).size > SCAN_BYTES_LIMIT) return undefined;
    return readFileSync(abs, 'utf-8');
  } catch {
    return undefined;
  }
}

export function npmDeps(source: string, text: string): ManifestDependency[] {
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return [];
  }
  const out: ManifestDependency[] = [];
  const add = (field: string, dev: boolean): void => {
    const deps = pkg[field];
    if (deps === null || typeof deps !== 'object') return;
    for (const name of Object.keys(deps).sort()) {
      out.push({ name, source, ...(dev ? { dev: true } : {}) });
    }
  };
  add('dependencies', false);
  add('peerDependencies', false);
  add('optionalDependencies', false);
  add('devDependencies', true);
  return out;
}

const PIP_NAME = /^\s*(?<name>[A-Za-z0-9][A-Za-z0-9._-]*)/;

function pipName(spec: string): string | undefined {
  return PIP_NAME.exec(spec)?.groups?.['name'];
}

export function pipDeps(source: string, text: string): ManifestDependency[] {
  const out: ManifestDependency[] = [];
  const dev = /(^|\/)requirements[-_.]?(dev|test|lint|docs)/i.test(source);
  if (/\.txt$/i.test(source)) {
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (t === '' || t.startsWith('#') || t.startsWith('-')) continue;
      const name = pipName(t);
      if (name !== undefined) out.push({ name, source, ...(dev ? { dev: true } : {}) });
    }
    return out;
  }
  // pyproject.toml. [project] dependencies 배열과 poetry 의존성 표만 본다
  const [arr] = delimitedBodies(text, /^[ \t]*dependencies[ \t]*=\s*\[/m, ']');
  if (arr !== undefined) {
    for (const m of arr.matchAll(/["'](?<spec>[^"']+)["']/g)) {
      const name = pipName(m.groups?.['spec'] ?? '');
      if (name !== undefined) out.push({ name, source });
    }
  }
  const poetry = /^\[tool\.poetry\.dependencies\]\s*$(?<body>[\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(
    text,
  )?.groups?.['body'];
  if (poetry !== undefined) {
    for (const line of poetry.split('\n')) {
      const name = /^\s*(?<name>[A-Za-z0-9][A-Za-z0-9._-]*)\s*=/.exec(line)?.groups?.['name'];
      if (name !== undefined && name.toLowerCase() !== 'python') out.push({ name, source });
    }
  }
  return out;
}

/**
 * 여는 꼴 뒤부터 닫는 문자열 앞까지의 본문들. 본문을 `[\s\S]*?`로 받으면 닫는 쪽이 없는 파일에서 여는 자리마다
 * 파일 끝까지 다시 훑어 제곱 시간이 된다. 남의 레포를 읽는 자리라 닫는 쪽은 indexOf로 한 번만 찾는다
 */
export function delimitedBodies(text: string, open: RegExp, close: string): string[] {
  const re = new RegExp(open.source, open.flags.includes('g') ? open.flags : `${open.flags}g`);
  const out: string[] = [];
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    const start = m.index + m[0].length;
    const end = text.indexOf(close, start);
    if (end < 0) break;
    out.push(text.slice(start, end));
    re.lastIndex = end + close.length;
  }
  return out;
}

export function goDeps(source: string, text: string): ManifestDependency[] {
  const out: ManifestDependency[] = [];
  const add = (line: string): void => {
    const name = /^\s*(?<name>[^\s()]+)\s+v[^\s]+/.exec(line)?.groups?.['name'];
    if (name !== undefined && !line.includes('// indirect')) out.push({ name, source });
  };
  for (const body of delimitedBodies(text, /^require\s*\(/m, '\n)')) {
    for (const line of body.split('\n')) add(line);
  }
  for (const m of text.matchAll(/^require\s+(?<line>[^(\s].*)$/gm)) add(m.groups?.['line'] ?? '');
  return out;
}

/** 환경 변수 이름만 읽는다. 값은 읽지도 싣지도 않는다 */
export function envNames(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split('\n')) {
    const name = /^\s*(?:export\s+)?(?<name>[A-Z][A-Z0-9_]*)\s*=/.exec(line)?.groups?.['name'];
    if (name !== undefined) names.push(name);
  }
  return names;
}

export function readStackSignals(repoRoot: string, files: readonly string[]): StackSignals {
  const npm: ManifestDependency[] = [];
  const pip: ManifestDependency[] = [];
  const go: ManifestDependency[] = [];
  const env = new Set<string>();
  for (const path of files) {
    if (inSkippedDir(path) || path.split('/').length > WALK_DEPTH + 1) continue;
    const name = basename(path);
    const isManifest =
      name === 'package.json' ||
      /^requirements[^/]*\.txt$/i.test(name) ||
      name === 'pyproject.toml' ||
      name === 'go.mod' ||
      ENV_EXAMPLE.test(name);
    if (!isManifest) continue;
    const text = readText(repoRoot, resolve(repoRoot, path));
    if (text === undefined) continue;
    if (name === 'package.json') npm.push(...npmDeps(path, text));
    else if (name === 'go.mod') go.push(...goDeps(path, text));
    else if (ENV_EXAMPLE.test(name)) for (const k of envNames(text)) env.add(k);
    else pip.push(...pipDeps(path, text));
  }
  return {
    npm,
    pip,
    go,
    env: [...env].sort(),
    files: files.filter((f) => !inSkippedDir(f)),
  };
}

// 남의 레포를 읽는 자리라 공백 덩어리에서 역추적이 커지지 않게 짠다. 공백 반복 둘이 이어 붙지 않게 하고
// 줄 머리 들여쓰기는 줄바꿈을 넘지 않는 [ \t]*로 받는다
const JS_IMPORT =
  /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*|\bexport\s+\*\s+from\s*)['"](?<spec>[^'"\n]+)['"]/g;
const PY_IMPORT =
  /^[ \t]*(?:from\s+(?<from>[A-Za-z_][\w.]*)\s+import\b|import\s+(?<plain>[A-Za-z_][\w.]*))/gm;
const GO_IMPORT_OPEN = /^import\s*\(/m;
const GO_IMPORT_LINE = /^import\s+(?:[\w.]+\s+)?"(?<spec>[^"]+)"/gm;

export function importsOf(path: string, text: string): ImportEvidence[] {
  const ext = extname(path).toLowerCase();
  const out: ImportEvidence[] = [];
  if (ext === '.py') {
    for (const m of text.matchAll(PY_IMPORT)) {
      const spec = m.groups?.['from'] ?? m.groups?.['plain'];
      if (spec !== undefined && !spec.startsWith('.'))
        out.push({ file: path, specifier: spec, ecosystem: 'pip' });
    }
  } else if (ext === '.go') {
    for (const body of delimitedBodies(text, GO_IMPORT_OPEN, '\n)')) {
      for (const m of body.matchAll(/"(?<spec>[^"]+)"/g)) {
        const spec = m.groups?.['spec'];
        if (spec !== undefined) out.push({ file: path, specifier: spec, ecosystem: 'go' });
      }
    }
    for (const m of text.matchAll(GO_IMPORT_LINE)) {
      const spec = m.groups?.['spec'];
      if (spec !== undefined) out.push({ file: path, specifier: spec, ecosystem: 'go' });
    }
  } else {
    for (const m of text.matchAll(JS_IMPORT)) {
      const spec = m.groups?.['spec'];
      if (spec !== undefined) out.push({ file: path, specifier: spec });
    }
  }
  return out;
}

/** package.json의 main, module, bin이 가리키는 파일. 빌드 결과를 가리키면 소스일 법한 경로도 후보로 넣는다. 그래프에 없는 후보는 tourFiles가 버린다 */
export function manifestEntryFiles(repoRoot: string): string[] {
  const text = readText(repoRoot, resolve(repoRoot, 'package.json'));
  if (text === undefined) return [];
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return [];
  }
  const raw: string[] = [];
  for (const field of ['main', 'module']) {
    const v = pkg[field];
    if (typeof v === 'string') raw.push(v);
  }
  const bin = pkg['bin'];
  if (typeof bin === 'string') raw.push(bin);
  else if (bin !== null && typeof bin === 'object') {
    for (const v of Object.values(bin)) if (typeof v === 'string') raw.push(v);
  }
  const out = new Set<string>();
  for (const r of raw) {
    const p = r.replace(/^\.\//, '');
    out.add(p);
    const built = /^(dist|build|lib|out)\//;
    if (!built.test(p)) continue;
    // dist/bin/cli.js는 bin/cli.ts에서, dist/index.js는 src/index.ts에서 나오는 일이 많다
    for (const src of [p.replace(built, ''), p.replace(built, 'src/')]) {
      out.add(src);
      for (const ext of ['.ts', '.tsx', '.mts']) out.add(src.replace(/\.[cm]?js$/, ext));
    }
  }
  return [...out].map((p) => resolve(repoRoot, p));
}

export function repoNameOf(repoRoot: string): string {
  const text = readText(repoRoot, resolve(repoRoot, 'package.json'));
  if (text !== undefined) {
    try {
      const name = (JSON.parse(text) as Record<string, unknown>)['name'];
      if (typeof name === 'string' && name.length > 0) return name;
    } catch {
      // 이름을 못 읽으면 폴더 이름을 쓴다
    }
  }
  return basename(repoRoot);
}
