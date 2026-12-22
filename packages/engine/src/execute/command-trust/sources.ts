import { basename, posix } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { isPlainObject } from '#core/core/json-file.js';
import type { RepoCommandRecords } from './approvals.js';
import {
  grepFiles,
  MAX_SOURCE_FILE_BYTES,
  readBlobs,
  readRepoTree,
  type TreeFile,
} from './repo-tree.js';
import { splitCommand } from './shell-split.js';

/**
 * 믿는 명령 목록을 다섯 출처에서 모은다.
 *
 * 목록을 캐시하지 않는다. 부를 때마다 로컬 승인 기록은 지금 파일을, 레포 출처 넷은 넘겨받은 커밋을
 * 다시 읽는다. 실행 중에 바뀐 레포 내용이 그 실행의 판정에 섞이지 않게 하려고 작업 트리는 읽지 않는다.
 */

export type TrustSource =
  | 'local-approval'
  | 'gestalt-json'
  | 'package-scripts'
  | 'ci-workflow'
  | 'repo-code';

/** repo-code 출처의 세부 자리 */
export type RepoCodeLocation = 'docs' | 'shell-script' | 'build-file' | 'exec-sync';

export interface TrustedEntry {
  /** 앞부분 일치에 쓰는 토큰열 */
  tokens: string[];
  source: TrustSource;
  location?: RepoCodeLocation;
  /** 그 명령을 주운 파일(레포 상대 경로) */
  file?: string;
}

export interface CollectedTrust {
  entries: TrustedEntry[];
  /** 레포 출처를 못 읽은 이유. 있으면 그 출처는 아무것도 믿지 않은 채로 판정한다 */
  sourceErrors: string[];
}

/** 목록 항목의 첫 토큰으로 오면 버리는 단어. 셸 문법이거나 뒤에 아무 명령이나 붙일 수 있다 */
const NEVER_FIRST = new Set([
  'if',
  'then',
  'else',
  'elif',
  'fi',
  'for',
  'while',
  'until',
  'do',
  'done',
  'case',
  'esac',
  'function',
  'select',
  'in',
  '{',
  '}',
  '[',
  '[[',
  '!',
  'eval',
  'exec',
  'source',
  '.',
  'command',
  'builtin',
  'sudo',
  'doas',
  'env',
  'xargs',
  'nohup',
  'time',
  'export',
  'local',
  'readonly',
  'declare',
  'typeset',
  'set',
  'unset',
  'shift',
  'trap',
  'return',
  'exit',
  'break',
  'continue',
]);

/**
 * 토큰 하나짜리 항목으로 두면 뒤에 아무 인자나 붙어 통과하는 명령.
 * 문서에 `pnpm`이나 `node`만 적힌 줄이 있다고 `node -e '...'`까지 믿지 않게 한다
 */
const TOO_BROAD_ALONE = new Set([
  'sh',
  'bash',
  'zsh',
  'dash',
  'ksh',
  'fish',
  'node',
  'python',
  'python3',
  'ruby',
  'perl',
  'deno',
  'bun',
  'tsx',
  'ts-node',
  'npx',
  'pnpx',
  'bunx',
  'npm',
  'pnpm',
  'yarn',
  'git',
  'docker',
]);

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** 목록에 올릴 만한 토큰열인가 */
export function isUsableEntry(tokens: readonly string[]): boolean {
  const first = tokens[0];
  if (first === undefined || first === '') return false;
  if (NEVER_FIRST.has(first) || ASSIGNMENT.test(first) || first.includes('$')) return false;
  if (tokens.length === 1 && TOO_BROAD_ALONE.has(basename(first))) return false;
  return true;
}

/** 명령 한 줄을 조각으로 나눠 쓸 만한 조각만 항목으로 만든다. 조각으로 못 나누면 그 줄은 버린다 */
function entriesFromLine(
  line: string,
  base: Omit<TrustedEntry, 'tokens'>,
  out: TrustedEntry[],
): void {
  const split = splitCommand(line);
  if (split.unsplittable) return;
  for (const f of split.fragments) {
    if (isUsableEntry(f.tokens)) out.push({ ...base, tokens: f.tokens });
  }
}

/** 줄 끝 역슬래시로 이어 쓴 줄을 하나로 합친다 */
function joinContinuations(lines: readonly string[]): string[] {
  const out: string[] = [];
  let acc = '';
  for (const line of lines) {
    if (/\\\s*$/.test(line)) {
      acc += `${line.replace(/\\\s*$/, '')} `;
      continue;
    }
    out.push(acc + line);
    acc = '';
  }
  if (acc !== '') out.push(acc);
  return out;
}

// ─── (1) 로컬 승인 기록 ───────────────────────────────────────────

/**
 * exact 승인은 판정 함수가 문자열로 따로 맞춘다. 여기서는 조각으로 넓혀도 되는 승인만 항목으로 만든다
 */
export function entriesFromApprovals(records: RepoCommandRecords): TrustedEntry[] {
  const out: TrustedEntry[] = [];
  for (const a of records.approved) {
    if (a.exact) continue;
    entriesFromLine(a.command, { source: 'local-approval' }, out);
  }
  return out;
}

// ─── (2) gestalt.json ────────────────────────────────────────────

/** `trustedCommands`와 화면 리뷰가 돌리는 `visualReview.local.install`, `visualReview.local.dev` */
export function entriesFromGestaltJson(text: string, file: string): TrustedEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // 깨진 gestalt.json은 아무것도 믿지 않는 쪽으로 둔다
    return [];
  }
  if (!isPlainObject(parsed)) return [];
  const commands: string[] = [];
  const trusted = parsed['trustedCommands'];
  if (Array.isArray(trusted)) {
    for (const c of trusted) if (typeof c === 'string') commands.push(c);
  }
  const visual = parsed['visualReview'];
  const local = isPlainObject(visual) ? visual['local'] : undefined;
  if (isPlainObject(local)) {
    for (const key of ['install', 'dev']) {
      const v = local[key];
      if (typeof v === 'string') commands.push(v);
    }
  }
  const out: TrustedEntry[] = [];
  for (const c of commands) entriesFromLine(c, { source: 'gestalt-json', file }, out);
  return out;
}

// ─── (3) 패키지 스크립트 ─────────────────────────────────────────

export type PackageManager = 'pnpm' | 'yarn' | 'bun' | 'npm';

export function detectPackageManager(
  rootFiles: ReadonlySet<string>,
  rootPackageJson: Record<string, unknown> | null,
): PackageManager {
  if (rootFiles.has('pnpm-lock.yaml') || rootFiles.has('pnpm-workspace.yaml')) return 'pnpm';
  if (rootFiles.has('yarn.lock')) return 'yarn';
  if (rootFiles.has('bun.lockb') || rootFiles.has('bun.lock')) return 'bun';
  const declared = rootPackageJson?.['packageManager'];
  if (typeof declared === 'string') {
    const name = declared.split('@')[0];
    if (name === 'pnpm' || name === 'yarn' || name === 'bun') return name;
  }
  return 'npm';
}

/** npm에서 run 없이 부를 수 있는 스크립트 */
const NPM_DIRECT = new Set(['test', 'start', 'stop', 'restart']);

function rootScriptForms(pm: PackageManager, name: string): string[][] {
  switch (pm) {
    case 'pnpm':
      return [
        ['pnpm', name],
        ['pnpm', 'run', name],
      ];
    case 'yarn':
      return [
        ['yarn', name],
        ['yarn', 'run', name],
      ];
    case 'bun':
      return [['bun', 'run', name]];
    case 'npm': {
      const forms = [
        ['npm', 'run', name],
        ['npm', 'run-script', name],
      ];
      if (NPM_DIRECT.has(name)) forms.push(['npm', name]);
      return forms;
    }
  }
}

function workspaceScriptForms(
  pm: PackageManager,
  pkg: string,
  dir: string,
  name: string,
): string[][] {
  switch (pm) {
    case 'pnpm':
      return [
        ['pnpm', '--filter', pkg, name],
        ['pnpm', '--filter', pkg, 'run', name],
        ['pnpm', '-F', pkg, name],
        ['pnpm', '-C', dir, name],
        ['pnpm', '--dir', dir, name],
      ];
    case 'yarn':
      return [['yarn', 'workspace', pkg, name]];
    case 'bun':
      return [['bun', 'run', '--filter', pkg, name]];
    case 'npm':
      return [
        ['npm', '-w', pkg, 'run', name],
        ['npm', `--workspace=${pkg}`, 'run', name],
      ];
  }
}

export function entriesFromPackageJson(
  text: string,
  file: string,
  pm: PackageManager,
): TrustedEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // 깨진 package.json은 건너뛴다
    return [];
  }
  if (!isPlainObject(parsed)) return [];
  const scripts = parsed['scripts'];
  if (!isPlainObject(scripts)) return [];

  const dir = posix.dirname(file);
  const isRoot = dir === '.';
  const pkgName = typeof parsed['name'] === 'string' ? parsed['name'] : null;
  const base = { source: 'package-scripts' as const, file };
  const out: TrustedEntry[] = [];

  for (const [name, body] of Object.entries(scripts)) {
    if (typeof body !== 'string') continue;
    if (isRoot) {
      for (const tokens of rootScriptForms(pm, name)) out.push({ ...base, tokens });
    } else if (pkgName) {
      for (const tokens of workspaceScriptForms(pm, pkgName, dir, name))
        out.push({ ...base, tokens });
    }
    entriesFromLine(body, base, out);
  }
  return out;
}

// ─── (4) CI 워크플로우 ───────────────────────────────────────────

function collectRunValues(node: unknown, out: string[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectRunValues(item, out);
    return;
  }
  if (!isPlainObject(node)) return;
  for (const [key, value] of Object.entries(node)) {
    if (key === 'run' && typeof value === 'string') out.push(value);
    else collectRunValues(value, out);
  }
}

/** GitHub Actions 워크플로우와 composite action의 `run` 값 */
export function entriesFromWorkflow(text: string, file: string): TrustedEntry[] {
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch {
    // 깨진 워크플로우는 건너뛴다
    return [];
  }
  const runs: string[] = [];
  collectRunValues(doc, runs);
  const out: TrustedEntry[] = [];
  for (const run of runs) {
    for (const line of joinContinuations(run.split('\n'))) {
      entriesFromLine(line, { source: 'ci-workflow', file }, out);
    }
  }
  return out;
}

// ─── (5) 레포 코드 ───────────────────────────────────────────────

const SHELL_FENCE_LANGS = new Set(['sh', 'bash', 'shell', 'zsh']);
/** 프롬프트가 붙은 줄만 명령으로 보는 블록 */
const PROMPT_FENCE_LANGS = new Set(['console', 'shell-session', 'sh-session', 'terminal']);

/** 마크다운의 셸 코드 블록에 든 명령 */
export function entriesFromMarkdown(text: string, file: string): TrustedEntry[] {
  const out: TrustedEntry[] = [];
  const base = { source: 'repo-code' as const, location: 'docs' as const, file };
  let fence: string | null = null;
  let lang = '';
  let block: string[] = [];

  const flush = (): void => {
    const promptOnly = PROMPT_FENCE_LANGS.has(lang);
    if (!promptOnly && !SHELL_FENCE_LANGS.has(lang)) return;
    for (const raw of joinContinuations(block)) {
      const line = raw.trim();
      const prompt = /^[$%]\s+/.exec(line);
      if (promptOnly && !prompt) continue;
      entriesFromLine(prompt ? line.slice(prompt[0].length) : line, base, out);
    }
  };

  for (const line of text.split('\n')) {
    const m = /^\s*(`{3,}|~{3,})\s*([^\s`]*)/.exec(line);
    if (fence === null) {
      if (m) {
        fence = m[1]!;
        lang = m[2]!.toLowerCase();
        block = [];
      }
      continue;
    }
    if (m && m[1]!.startsWith(fence[0]!) && m[1]!.length >= fence.length && m[2] === '') {
      flush();
      fence = null;
      continue;
    }
    block.push(line);
  }
  return out;
}

/** 셸 스크립트 본문의 명령과 스크립트를 부르는 꼴 */
export function entriesFromShellScript(text: string, file: string): TrustedEntry[] {
  const base = { source: 'repo-code' as const, location: 'shell-script' as const, file };
  const out: TrustedEntry[] = [
    { ...base, tokens: [`./${file}`] },
    { ...base, tokens: [file] },
    { ...base, tokens: ['bash', file] },
    { ...base, tokens: ['sh', file] },
    { ...base, tokens: ['bash', `./${file}`] },
    { ...base, tokens: ['sh', `./${file}`] },
  ];
  for (const line of joinContinuations(text.split('\n'))) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    entriesFromLine(trimmed, base, out);
  }
  return out;
}

const MAKE_TARGET =
  /^([A-Za-z0-9_][A-Za-z0-9_.\-/]*(?:\s+[A-Za-z0-9_][A-Za-z0-9_.\-/]*)*)\s*:(?!=)/;

/** Makefile의 타깃(`make <타깃>`)과 레시피 줄 */
export function entriesFromMakefile(text: string, file: string): TrustedEntry[] {
  const base = { source: 'repo-code' as const, location: 'build-file' as const, file };
  const dir = posix.dirname(file);
  const out: TrustedEntry[] = [];
  let inRecipe = false;
  for (const line of joinContinuations(text.split('\n'))) {
    if (line.startsWith('\t')) {
      if (inRecipe) entriesFromLine(line.trim().replace(/^[@+-]+/, ''), base, out);
      continue;
    }
    const m = MAKE_TARGET.exec(line);
    inRecipe = m !== null;
    if (!m) continue;
    for (const target of m[1]!.split(/\s+/)) {
      out.push({ ...base, tokens: ['make', target] });
      if (dir !== '.') out.push({ ...base, tokens: ['make', '-C', dir, target] });
    }
  }
  return out;
}

const JUST_RECIPE = /^@?([A-Za-z_][A-Za-z0-9_-]*)(?:\s+[^:]*)?:(?!=)/;
const JUST_SETTINGS = /^(?:set|alias|export|import|mod)\s/;

/** justfile의 레시피(`just <레시피>`)와 레시피 본문. shebang 레시피 본문은 셸이 아니라 건너뛴다 */
export function entriesFromJustfile(text: string, file: string): TrustedEntry[] {
  const base = { source: 'repo-code' as const, location: 'build-file' as const, file };
  const out: TrustedEntry[] = [];
  let inRecipe = false;
  let shebang = false;
  let firstBodyLine = false;
  for (const line of joinContinuations(text.split('\n'))) {
    if (/^[ \t]/.test(line)) {
      if (!inRecipe) continue;
      const body = line.trim();
      if (firstBodyLine) {
        shebang = body.startsWith('#!');
        firstBodyLine = false;
      }
      if (shebang || body === '' || body.startsWith('#')) continue;
      entriesFromLine(body.replace(/^[@-]+/, ''), base, out);
      continue;
    }
    inRecipe = false;
    if (JUST_SETTINGS.test(line)) continue;
    const m = JUST_RECIPE.exec(line);
    if (!m) continue;
    inRecipe = true;
    firstBodyLine = true;
    shebang = false;
    out.push({ ...base, tokens: ['just', m[1]!] });
  }
  return out;
}

/** Dockerfile의 RUN 명령. JSON 꼴이면 토큰을 그대로 쓰고 `sh -c` 꼴이면 그 문자열을 다시 나눈다 */
export function entriesFromDockerfile(text: string, file: string): TrustedEntry[] {
  const base = { source: 'repo-code' as const, location: 'build-file' as const, file };
  const out: TrustedEntry[] = [];
  for (const line of joinContinuations(text.split('\n'))) {
    const m = /^\s*RUN\s+(.*)$/i.exec(line);
    if (!m) continue;
    const rest = m[1]!.replace(/^(?:--[a-z-]+=\S+\s+)+/i, '').trim();
    if (rest.startsWith('<<')) continue;
    if (!rest.startsWith('[')) {
      entriesFromLine(rest, base, out);
      continue;
    }
    let argv: unknown;
    try {
      argv = JSON.parse(rest);
    } catch {
      // JSON 꼴이 깨진 RUN은 건너뛴다
      continue;
    }
    if (!Array.isArray(argv) || !argv.every((a): a is string => typeof a === 'string')) continue;
    const [cmd, flag, script] = argv;
    if (
      cmd !== undefined &&
      /(?:^|\/)(?:ba)?sh$/.test(cmd) &&
      flag === '-c' &&
      script !== undefined
    ) {
      entriesFromLine(script, base, out);
    } else if (isUsableEntry(argv)) {
      out.push({ ...base, tokens: argv });
    }
  }
  return out;
}

const EXEC_SYNC_CALL = /\bexecSync\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;

/** 소스의 `execSync('...')` 문자열. 보간(`${}`)이 든 템플릿 문자열은 무엇이 돌지 몰라 건너뛴다 */
export function entriesFromExecSync(text: string, file: string): TrustedEntry[] {
  const base = { source: 'repo-code' as const, location: 'exec-sync' as const, file };
  const out: TrustedEntry[] = [];
  for (const m of text.matchAll(EXEC_SYNC_CALL)) {
    const quote = m[1]!;
    const body = m[2]!;
    if (quote === '`' && body.includes('${')) continue;
    if (body.includes('\n')) continue;
    entriesFromLine(body.replace(/\\(.)/g, '$1'), base, out);
  }
  return out;
}

// ─── 레포에서 파일 고르기 ────────────────────────────────────────

const SOURCE_EXTENSIONS = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'];

type FileKind =
  | 'gestalt-json'
  | 'package-json'
  | 'workflow'
  | 'markdown'
  | 'shell-script'
  | 'makefile'
  | 'justfile'
  | 'dockerfile';

function classify(path: string): FileKind | null {
  if (path.split('/').includes('node_modules')) return null;
  const name = basename(path);
  if (path === 'gestalt.json') return 'gestalt-json';
  if (name === 'package.json') return 'package-json';
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) return 'workflow';
  if (/^\.github\/actions\/.+\/action\.ya?ml$/.test(path)) return 'workflow';
  if (/^readme(?:\.[^/]+)?\.md$/i.test(name) || name === 'CLAUDE.md') return 'markdown';
  if (/^docs\/.+\.mdx?$/.test(path)) return 'markdown';
  if (/^scripts\/.+\.sh$/.test(path)) return 'shell-script';
  if (/^(?:GNUmakefile|[Mm]akefile)$/.test(name) || name.endsWith('.mk')) return 'makefile';
  if (/^\.?[Jj]ustfile$/.test(name)) return 'justfile';
  if (/^(?:Dockerfile|Containerfile)(?:\..+)?$/.test(name) || name.endsWith('.Dockerfile')) {
    return 'dockerfile';
  }
  return null;
}

function entriesFor(
  kind: FileKind,
  text: string,
  file: string,
  pm: PackageManager,
): TrustedEntry[] {
  switch (kind) {
    case 'gestalt-json':
      return entriesFromGestaltJson(text, file);
    case 'package-json':
      return entriesFromPackageJson(text, file, pm);
    case 'workflow':
      return entriesFromWorkflow(text, file);
    case 'markdown':
      return entriesFromMarkdown(text, file);
    case 'shell-script':
      return entriesFromShellScript(text, file);
    case 'makefile':
      return entriesFromMakefile(text, file);
    case 'justfile':
      return entriesFromJustfile(text, file);
    case 'dockerfile':
      return entriesFromDockerfile(text, file);
  }
}

function parseObject(text: string | undefined): Record<string, unknown> | null {
  if (text === undefined) return null;
  try {
    const v: unknown = JSON.parse(text);
    return isPlainObject(v) ? v : null;
  } catch {
    // 루트 package.json이 깨졌으면 패키지 매니저를 잠금 파일로만 고른다
    return null;
  }
}

/** 레포 출처 넷(gestalt.json, 패키지 스크립트, CI 워크플로우, 레포 코드)을 그 커밋에서 읽는다 */
export function collectRepoEntries(repoRoot: string, commit: string): CollectedTrust {
  const tree = readRepoTree(repoRoot, commit);
  if (!tree) {
    return { entries: [], sourceErrors: [`커밋을 읽지 못했어요: ${commit}`] };
  }

  const picked: { file: TreeFile; kind: FileKind }[] = [];
  for (const file of tree.files) {
    if (file.size > MAX_SOURCE_FILE_BYTES) continue;
    const kind = classify(file.path);
    if (kind) picked.push({ file, kind });
  }

  const execSyncFiles = grepFiles(
    repoRoot,
    tree.commit,
    'execSync',
    SOURCE_EXTENSIONS.map((ext) => `*.${ext}`),
  ).filter((p) => !p.split('/').includes('node_modules'));
  const sizes = new Map(tree.files.map((f) => [f.path, f.size]));
  const execSyncPicked = execSyncFiles.filter((p) => (sizes.get(p) ?? 0) <= MAX_SOURCE_FILE_BYTES);

  const blobs = readBlobs(repoRoot, tree.commit, [
    ...picked.map((p) => p.file.path),
    ...execSyncPicked,
  ]);

  const rootFiles = new Set(tree.files.filter((f) => !f.path.includes('/')).map((f) => f.path));
  const pm = detectPackageManager(rootFiles, parseObject(blobs.get('package.json')));

  const entries: TrustedEntry[] = [];
  for (const { file, kind } of picked) {
    const text = blobs.get(file.path);
    if (text !== undefined) entries.push(...entriesFor(kind, text, file.path, pm));
  }
  for (const path of execSyncPicked) {
    const text = blobs.get(path);
    if (text !== undefined) entries.push(...entriesFromExecSync(text, path));
  }
  return { entries, sourceErrors: [] };
}
