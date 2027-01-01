import { basename } from 'node:path';
import { errorMessage } from '#core/core/errors.js';
import { isPlainObject } from '#core/core/json-file.js';
import { LOCKFILES, pickPackageManager, type PackageManager } from '../structural-commands.js';
import type { RepoCommandRecords } from './approvals.js';
import {
  grepFiles,
  MAX_SOURCE_FILE_BYTES,
  readBlobs,
  readRepoTree,
  type RepoTree,
  type TreeFile,
} from './repo-tree.js';
import {
  entriesFromDockerfile,
  entriesFromJustfile,
  entriesFromMakefile,
} from './sources/build-files.js';
import { entriesFromLine, type TrustedEntry } from './sources/entry.js';
import { entriesFromExecSync } from './sources/exec-sync.js';
import { entriesFromGestaltJson } from './sources/gestalt-json.js';
import { entriesFromMarkdown } from './sources/markdown.js';
import { entriesFromPackageJson } from './sources/package-scripts.js';
import { entriesFromShellScript } from './sources/shell-script.js';
import { entriesFromWorkflow } from './sources/workflow.js';

/**
 * 믿는 명령 목록을 다섯 출처에서 모은다.
 *
 * 목록을 캐시하지 않는다. 부를 때마다 로컬 승인 기록은 지금 파일을, 레포 출처 넷은 넘겨받은 커밋을
 * 다시 읽는다. 실행 중에 바뀐 레포 내용이 그 실행의 판정에 섞이지 않게 하려고 작업 트리는 읽지 않는다.
 */

export interface CollectedTrust {
  entries: TrustedEntry[];
  /** 레포 출처에서 못 읽은 것과 그 이유. 못 읽은 파일이나 칸만 빼고 판정한다 */
  sourceErrors: string[];
}

/** exact 승인은 판정 함수가 문자열로 따로 맞춘다. 여기서는 조각으로 넓혀도 되는 승인만 항목으로 만든다 */
export function entriesFromApprovals(records: RepoCommandRecords): TrustedEntry[] {
  const out: TrustedEntry[] = [];
  for (const a of records.approved) {
    if (a.exact) continue;
    entriesFromLine(a.command, { source: 'local-approval' }, out);
  }
  return out;
}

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
  const name = basename(path);
  if (path === 'gestalt.json') return 'gestalt-json';
  if (name === 'package.json') return 'package-json';
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) return 'workflow';
  if (/^\.github\/actions\/.+\/action\.ya?ml$/s.test(path)) return 'workflow';
  if (/^readme(?:\.[^/]+)?\.md$/i.test(name) || name === 'CLAUDE.md') return 'markdown';
  if (/^docs\/.+\.mdx?$/s.test(path)) return 'markdown';
  if (/^scripts\/.+\.sh$/s.test(path)) return 'shell-script';
  if (/^(?:GNUmakefile|[Mm]akefile)$/.test(name) || name.endsWith('.mk')) return 'makefile';
  if (/^\.?[Jj]ustfile$/.test(name)) return 'justfile';
  if (/^(?:Dockerfile|Containerfile)(?:\..+)?$/s.test(name) || name.endsWith('.Dockerfile')) {
    return 'dockerfile';
  }
  return null;
}

function entriesFor(
  kind: FileKind,
  text: string,
  file: string,
  pm: PackageManager,
  errors: string[],
): TrustedEntry[] {
  switch (kind) {
    case 'gestalt-json':
      return entriesFromGestaltJson(text, file, errors);
    case 'package-json':
      return entriesFromPackageJson(text, file, pm, errors);
    case 'workflow':
      return entriesFromWorkflow(text, file, errors);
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

/** package.json의 packageManager 칸. 깨진 파일은 entriesFromPackageJson이 알린다 */
function declaredPackageManager(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    return isPlainObject(parsed) ? parsed['packageManager'] : undefined;
  } catch {
    // 필드를 못 읽으면 잠금 파일로 고른다
    return undefined;
  }
}

function findExecSyncFiles(repoRoot: string, tree: RepoTree, errors: string[]): TreeFile[] {
  let paths: Set<string>;
  try {
    paths = new Set(
      grepFiles(
        repoRoot,
        tree.commit,
        'execSync',
        SOURCE_EXTENSIONS.map((ext) => `*.${ext}`),
      ),
    );
  } catch (e) {
    errors.push(`execSync를 부르는 파일을 찾지 못했어요: ${errorMessage(e)}`);
    return [];
  }
  return tree.files.filter((f) => paths.has(f.path));
}

/** 의존성이 가져온 파일과 너무 큰 파일은 읽지 않는다. 너무 큰 파일은 이유를 남긴다 */
function isReadable(file: TreeFile, errors: string[]): boolean {
  if (file.path.split('/').includes('node_modules')) return false;
  if (file.size <= MAX_SOURCE_FILE_BYTES) return true;
  errors.push(`${file.path}: 1MB보다 커서 읽지 않았어요`);
  return false;
}

function readTree(repoRoot: string, commit: string, errors: string[]): RepoTree | null {
  try {
    const tree = readRepoTree(repoRoot, commit);
    if (!tree) errors.push(`커밋을 읽지 못했어요: ${commit}`);
    return tree;
  } catch (e) {
    errors.push(`커밋의 파일 목록을 읽지 못했어요: ${errorMessage(e)}`);
    return null;
  }
}

/** 레포 출처 넷(gestalt.json, 패키지 스크립트, CI 워크플로우, 레포 코드)을 그 커밋에서 읽는다 */
export function collectRepoEntries(repoRoot: string, commit: string): CollectedTrust {
  const sourceErrors: string[] = [];
  const tree = readTree(repoRoot, commit, sourceErrors);
  if (!tree) return { entries: [], sourceErrors };

  const picked = tree.files.flatMap((file) => {
    const kind = classify(file.path);
    return kind && isReadable(file, sourceErrors) ? [{ file, kind }] : [];
  });
  const execSyncFiles = findExecSyncFiles(repoRoot, tree, sourceErrors).filter((file) =>
    isReadable(file, sourceErrors),
  );
  const { texts, errors } = readBlobs(repoRoot, tree.commit, [
    ...picked.map((p) => p.file),
    ...execSyncFiles,
  ]);
  for (const error of errors) sourceErrors.push(error);

  const rootFiles = new Set(tree.files.filter((f) => !f.path.includes('/')).map((f) => f.path));
  // 잠금 파일을 하나도 커밋하지 않은 pnpm 워크스페이스도 pnpm으로 본다
  const isPnpmWithoutLockfile =
    rootFiles.has('pnpm-workspace.yaml') && !LOCKFILES.some(([name]) => rootFiles.has(name));
  const pm = pickPackageManager(
    declaredPackageManager(texts.get('package.json')),
    (name) => rootFiles.has(name) || (name === 'pnpm-lock.yaml' && isPnpmWithoutLockfile),
  );

  const entries: TrustedEntry[] = [];
  for (const { file, kind } of picked) {
    const text = texts.get(file.path);
    if (text === undefined) continue;
    for (const entry of entriesFor(kind, text, file.path, pm, sourceErrors)) entries.push(entry);
  }
  for (const { path } of execSyncFiles) {
    const text = texts.get(path);
    if (text === undefined) continue;
    for (const entry of entriesFromExecSync(text, path)) entries.push(entry);
  }
  return { entries, sourceErrors };
}
