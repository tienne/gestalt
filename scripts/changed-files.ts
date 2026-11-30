/**
 * 로컬 빠른 루프(test:related, gate:fast)가 함께 쓰는 바뀐 파일 목록.
 *
 * origin/main에서 갈라진 뒤의 커밋 변경과 작업 트리 변경(스테이징, 미스테이징, 새 파일)을 합친다.
 * 직접 실행하면 목록을 한 줄에 하나씩 출력한다. `--base <ref>`로 기준 브랜치를 바꾼다.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_BASE = 'origin/main';

/** git 인자를 받아 stdout을 돌려준다. 실패하면 throw한다 */
export type GitRunner = (args: readonly string[]) => string;

export interface CollectOptions {
  cwd: string;
  base?: string;
  git?: GitRunner;
  exists?: (path: string) => boolean;
  warn?: (message: string) => void;
}

const CODE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs'];
const FORMAT_DIRS = ['src/', 'tests/', 'scripts/', 'packages/'];

/** plugin/ 아래 md가 바뀌면 이 테스트 디렉토리를 함께 돈다 */
export const PLUGIN_DOC_TEST_DIRS = [
  'tests/unit/skills/',
  'tests/unit/agent/',
  'packages/engine/tests/unit/skills/',
];

/** `--base <ref>`나 `--base=<ref>`로 준 기준 브랜치. 없으면 undefined */
export function parseBaseArg(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith('--base=')) return arg.slice('--base='.length) || undefined;
    if (arg === '--base') return argv[i + 1];
  }
  return undefined;
}

/** `git ... -z` 출력을 경로 목록으로 나눈다 */
export function parseNulList(stdout: string): string[] {
  return stdout.split('\0').filter((path) => path.length > 0);
}

/** 여러 목록을 합쳐 중복을 없애고 정렬한다 */
export function mergeFileLists(lists: readonly (readonly string[])[]): string[] {
  return [...new Set(lists.flat())].sort();
}

function defaultGit(cwd: string): GitRunner {
  return (args) =>
    execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });
}

export function collectChangedFiles(options: CollectOptions): string[] {
  const { cwd, base = DEFAULT_BASE } = options;
  const git = options.git ?? defaultGit(cwd);
  const exists = options.exists ?? ((path: string) => existsSync(resolve(cwd, path)));
  const warn = options.warn ?? ((message: string) => console.error(message));

  const lists: string[][] = [];
  try {
    lists.push(parseNulList(git(['diff', '--name-only', '-z', `${base}...HEAD`])));
  } catch {
    // 원격을 한 번도 안 받았거나 얕은 클론이면 기준 브랜치가 없다. 작업 트리 변경만으로 이어간다
    warn(`[changed-files] ${base}를 찾지 못해 작업 트리 변경만 모았어요`);
  }
  lists.push(parseNulList(git(['diff', '--name-only', '-z', '--cached'])));
  lists.push(parseNulList(git(['diff', '--name-only', '-z'])));
  lists.push(parseNulList(git(['ls-files', '--others', '--exclude-standard', '-z'])));

  // 지운 파일은 린트나 테스트에 넘길 수 없다
  return mergeFileLists(lists).filter((path) => exists(path));
}

function hasExtension(path: string, extensions: readonly string[]): boolean {
  return extensions.some((ext) => path.endsWith(ext));
}

/** eslint에 넘길 파일. 무시 대상은 eslint 설정이 거른다 */
export function lintTargets(files: readonly string[]): string[] {
  return files.filter((path) => hasExtension(path, CODE_EXTENSIONS));
}

/** prettier에 넘길 파일. format:check와 같은 범위(src, tests, scripts의 ts)만 고른다 */
export function formatTargets(files: readonly string[]): string[] {
  return files.filter(
    (path) => path.endsWith('.ts') && FORMAT_DIRS.some((dir) => path.startsWith(dir)),
  );
}

export interface RelatedPlan {
  /** vitest related에 넘길 코드 파일 */
  relatedTargets: string[];
  /** plugin/ 아래에서 바뀐 md */
  pluginDocs: string[];
  /** verify:* 스크립트와 PLUGIN_DOC_TEST_DIRS를 돌지 */
  runPluginChecks: boolean;
}

export function planRelatedRun(files: readonly string[]): RelatedPlan {
  const pluginDocs = files.filter((path) => path.startsWith('plugin/') && path.endsWith('.md'));
  return {
    relatedTargets: lintTargets(files),
    pluginDocs,
    runPluginChecks: pluginDocs.length > 0,
  };
}

const __filename = fileURLToPath(import.meta.url);
const isDirectRun = process.argv[1] !== undefined && resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  for (const path of collectChangedFiles({
    cwd: process.cwd(),
    base: parseBaseArg(process.argv.slice(2)),
  }))
    console.log(path);
}
