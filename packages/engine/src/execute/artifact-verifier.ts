import { execFile } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { ArtifactCheck, ArtifactVerification, WorkingTreeBaseline } from '#core/core/types.js';
import { ARTIFACT_GIT_TIMEOUT_MS, LOCK_FILE_NAMES } from '#core/core/constants.js';
import { changeCheckIgnoreSchema } from '#core/core/config.js';
import { isPlainObject } from '#core/core/json-file.js';
import { log } from '#core/core/log.js';
import {
  AGENTS_FILE,
  CLAUDE_RULE_FILE,
  GROK_RULE_FILE,
  stripAgentsSection,
} from './rule-writer.js';

// Passthrough라 파일을 바꾸는 건 호스트다. 서버가 볼 수 있는 건 호스트가 남긴 git 작업 트리뿐이라
// 완료 보고를 받으면 그 트리를 기준점(태스크별 또는 실행 시작)과 대조한다.

// MCP 서버는 한 프로세스에서 모든 도구 호출을 받으므로 git을 기다리는 동안 다른 호출을 막지 않게 비동기로 부른다.
// core.fsmonitor는 레포 설정이 외부 명령을 돌리게 하는 자리라 끈다.
// hash-object의 clean 필터는 끄면 HEAD blob과 해시가 어긋나서 못 끈다. 그래서 cwd 레포의 filter 설정은 대조 중에 돈다.
function git(cwd: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const child = execFile(
      'git',
      ['-c', 'core.fsmonitor=false', ...args],
      {
        cwd,
        encoding: 'utf-8',
        timeout: ARTIFACT_GIT_TIMEOUT_MS,
        maxBuffer: 64 * 1024 * 1024,
      },
      (error, stdout) => {
        if (error) {
          reject(new Error(`git ${args[0]} failed: ${error.message}`, { cause: error }));
          return;
        }
        resolvePromise(stdout);
      },
    );
    // git이 입력을 다 읽기 전에 끝나면 EPIPE가 stdin 스트림 에러로 따로 올라온다. 리스너가 없으면 서버가 죽는다.
    // 실패 자체는 위 콜백이 reject하고 덜 읽힌 출력은 splitLines가 줄 수로 잡는다
    child.stdin?.on('error', () => {});
    child.stdin?.end(input ?? '');
  });
}

async function tryGit(cwd: string, args: string[], input?: string): Promise<string | null> {
  try {
    return await git(cwd, args, input);
  } catch {
    return null;
  }
}

const UNSAFE_PATH = /[\n\r\0]/;
const BATCH_CHECK_LINE = /^([0-9a-f]{40}|[0-9a-f]{64}) (\w+) \d+$/;

/** 줄 단위 stdin에 실을 수 없는 경로가 섞이면 출력 줄과 짝이 어긋난다 */
function splitLines(raw: string, expected: number, what: string): string[] {
  const lines = raw.trim().split('\n');
  if (lines.length !== expected) {
    throw new Error(`${what}: expected ${expected} lines, got ${lines.length}`);
  }
  return lines;
}

function lstatOrNull(abs: string) {
  try {
    return lstatSync(abs, { throwIfNoEntry: false }) ?? null;
  } catch (e) {
    // 폴더가 파일로 바뀌면 그 아래 경로는 ENOENT가 아니라 ENOTDIR로 실패한다
    if ((e as NodeJS.ErrnoException).code === 'ENOTDIR') return null;
    throw e;
  }
}

/** 상위 폴더가 심볼릭 링크인지. git은 링크 너머를 추적하지 않아 check-ignore가 거절하고 blob도 없다 */
function isBehindSymlink(repoRoot: string, rel: string): boolean {
  for (let dir = dirname(rel); dir !== '.'; dir = dirname(dir)) {
    if (lstatOrNull(resolve(repoRoot, dir))?.isSymbolicLink()) return true;
  }
  return false;
}

/** 서버가 파일을 쓰는 폴더의 접두어. 레포 루트와 실행 폴더다 */
function serverPrefixes(repoRoot: string, cwd: string): string[] {
  const rel = relative(repoRoot, cwd).split(sep).join('/');
  return rel && !rel.startsWith('..') ? ['', `${rel}/`] : [''];
}

function isServerAgentsFile(repoRoot: string, cwd: string, path: string): boolean {
  return serverPrefixes(repoRoot, cwd).some((prefix) => path === prefix + AGENTS_FILE);
}

/**
 * 서버가 AGENTS.md에 쓰는 활성 세션 구간을 뺀 내용. 태스크가 넘어갈 때마다 서버가 그 구간을 고쳐서
 * 그대로 견주면 태스크가 바꾼 것처럼 보인다. 구간을 넣고 빼면 파일 끝 빈 줄도 달라져서 구간이 없어도 끝을 맞춘다.
 * 남는 내용이 없으면 파일이 없는 것과 같은 null이다
 */
function normalizeAgents(text: string): string | null {
  const stripped = stripAgentsSection(text) ?? text;
  return stripped.trim() ? stripped.trimEnd() + '\n' : null;
}

/** 상대 경로들의 현재 blob 해시. 없거나 일반 파일이 아니면 null */
async function hashFiles(
  repoRoot: string,
  cwd: string,
  paths: string[],
): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  for (const p of paths) result.set(p, null);

  const batch: string[] = [];
  const single: string[] = [];
  for (const p of paths) {
    if (isBehindSymlink(repoRoot, p)) continue;
    const abs = resolve(repoRoot, p);
    const st = lstatOrNull(abs);
    if (st?.isSymbolicLink()) {
      // hash-object에 경로를 주면 링크를 따라간다. git이 담는 건 링크가 가리키는 경로 문자열이다
      const out = await git(repoRoot, ['hash-object', '--stdin'], readlinkSync(abs));
      result.set(p, out.trim());
      continue;
    }
    if (!st?.isFile()) continue;
    if (isServerAgentsFile(repoRoot, cwd, p)) {
      const text = normalizeAgents(readFileSync(abs, 'utf-8'));
      if (text !== null) {
        const out = await git(repoRoot, ['hash-object', '--stdin', '--path', p], text);
        result.set(p, out.trim());
      }
      continue;
    }
    (UNSAFE_PATH.test(p) ? single : batch).push(p);
  }

  if (batch.length > 0) {
    const out = await git(repoRoot, ['hash-object', '--stdin-paths'], batch.join('\n') + '\n');
    const lines = splitLines(out, batch.length, 'hash-object');
    batch.forEach((p, i) => result.set(p, lines[i]!));
  }
  for (const p of single) {
    result.set(p, (await git(repoRoot, ['hash-object', '--', p])).trim());
  }
  return result;
}

/** HEAD 기준 blob 해시. HEAD에 없는 경로는 null */
async function headBlobs(
  repoRoot: string,
  head: string,
  paths: string[],
): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  if (paths.length === 0) return result;

  const out = await git(
    repoRoot,
    ['cat-file', '--batch-check'],
    paths.map((p) => `${head}:${p}`).join('\n') + '\n',
  );
  const lines = splitLines(out, paths.length, 'cat-file');
  // 없는 객체는 `<입력> missing`으로 나온다. 경로에 공백이 있으면 그 입력이 sha 자리처럼 읽히므로 hex로 확인한다
  paths.forEach((p, i) => {
    const m = BATCH_CHECK_LINE.exec(lines[i]!);
    result.set(p, m && m[2] === 'blob' ? m[1]! : null);
  });
  return result;
}

/** 커밋에 든 AGENTS.md를 hashFiles와 같은 모양으로 맞춘 해시 */
async function normalizedAgentsBlob(
  repoRoot: string,
  rel: string,
  sha: string,
): Promise<string | null> {
  const text = normalizeAgents(await git(repoRoot, ['cat-file', 'blob', sha]));
  if (text === null) return null;
  // CRLF로 커밋된 파일도 작업 트리 쪽과 같은 줄바꿈 변환을 거쳐야 해시가 맞는다
  return (await git(repoRoot, ['hash-object', '--stdin', '--path', rel], text)).trim();
}

/** `git status -z` 출력에서 경로만 뽑는다. rename은 새 경로와 옛 경로가 둘 다 나온다 */
function parseStatusPaths(raw: string): string[] {
  const entries = raw.split('\0').filter(Boolean);
  const paths: string[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const code = entry.slice(0, 2);
    paths.push(entry.slice(3));
    if (code.includes('R') || code.includes('C')) {
      const from = entries[i + 1];
      if (from) paths.push(from);
      i++;
    }
  }
  return paths;
}

/** 폴더가 든 워크트리의 최상위. 폴더가 없거나 git 작업 트리가 아니면 null이다 */
export async function worktreeRootOf(cwd: string): Promise<string | null> {
  if (!existsSync(cwd)) return null;
  return (await tryGit(cwd, ['rev-parse', '--show-toplevel']))?.trim() ?? null;
}

/** 커밋을 함께 쓰는 레포의 git 폴더. 하위 모듈은 그것을 품은 레포의 것으로 친다 */
async function repositoryOf(root: string): Promise<string | null> {
  const outer = (await tryGit(root, ['rev-parse', '--show-superproject-working-tree']))?.trim();
  if (outer) return repositoryOf(outer);
  const dir = (await tryGit(root, ['rev-parse', '--git-common-dir']))?.trim();
  return dir ? realpathSync(resolve(root, dir)) : null;
}

/** 두 폴더가 한 레포의 워크트리인지. 어느 한쪽이라도 확인하지 못하면 false다 */
export async function sharesRepository(a: string, b: string): Promise<boolean> {
  const [left, right] = await Promise.all([repositoryOf(a), repositoryOf(b)]);
  return left !== null && left === right;
}

/**
 * 지금 작업 트리를 기준점으로 잡아둔다. git 레포가 아니면 null이다.
 * 레포인데 git 호출이 실패하면 예외를 던진다. 부르는 쪽이 두 경우를 나눠 응답에 드러낸다.
 */
export async function captureWorkingTreeBaseline(cwd: string): Promise<WorkingTreeBaseline | null> {
  const repoRoot = await worktreeRootOf(cwd);
  if (repoRoot === null) return null;

  const head = (await tryGit(repoRoot, ['rev-parse', '--verify', '-q', 'HEAD']))?.trim() || null;
  const dirtyPaths = parseStatusPaths(
    await git(repoRoot, ['status', '--porcelain=v1', '-z', '--untracked-files=all']),
  );

  const realCwd = realpathSync(cwd);
  return {
    repoRoot,
    cwd: realCwd,
    head,
    dirty: Object.fromEntries(await hashFiles(repoRoot, realCwd, dirtyPaths)),
    capturedAt: new Date().toISOString(),
  };
}

/** 아직 없는 파일도 있어서 존재하는 가장 가까운 조상까지 올라가 realpath를 푼다 (macOS의 /var → /private/var) */
function toRealPath(absPath: string): string {
  let current = absPath;
  const tail: string[] = [];
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) return absPath;
    tail.unshift(current.slice(parent.length + 1));
    current = parent;
  }
  return resolve(realpathSync(current), ...tail);
}

function relativeToRoot(baseline: WorkingTreeBaseline, abs: string): string | null {
  const rel = relative(baseline.repoRoot, abs);
  if (rel === '' || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

/** 산출물 경로를 레포 루트 기준 `/` 경로로 바꾼다. 레포 밖이면 null */
export function toRepoRelative(baseline: WorkingTreeBaseline, artifact: string): string | null {
  return relativeToRoot(baseline, toRealPath(resolve(baseline.cwd, artifact)));
}

/** 레포 루트 기준 경로를 artifacts에 그대로 적을 수 있는 cwd 기준 경로로 바꾼다 */
export function toArtifactPath(baseline: WorkingTreeBaseline, path: string): string {
  return relative(baseline.cwd, resolve(baseline.repoRoot, path)).split(sep).join('/');
}

/**
 * 링크를 따라가면 놓치는 산출물의 레포 기준 경로. 산출물이 심볼릭 링크면 링크 자신이고
 * 상위 폴더가 링크로 바뀌었으면 적은 그대로의 경로(이제 없는 옛 파일)다
 */
export function linkPathsOf(baseline: WorkingTreeBaseline, artifact: string): string[] {
  const abs = resolve(baseline.cwd, artifact);
  const paths: Array<string | null> = [];
  if (lstatOrNull(abs)?.isSymbolicLink()) {
    paths.push(relativeToRoot(baseline, resolve(toRealPath(dirname(abs)), basename(abs))));
  }
  const written = relativeToRoot(baseline, abs);
  if (written && isBehindSymlink(baseline.repoRoot, written)) paths.push(written);
  return paths.filter((p) => p !== null);
}

/** gitignore에 걸리는 경로. check-ignore는 걸린 게 없으면 exit 1이다 */
async function ignoredPaths(repoRoot: string, rels: string[]): Promise<Set<string>> {
  // 링크 너머의 경로가 하나라도 섞이면 check-ignore가 전체를 거절한다
  const inputs = rels.filter((rel) => !isBehindSymlink(repoRoot, rel));
  if (inputs.length === 0) return new Set();
  // -z가 없으면 비ASCII 경로가 따옴표와 8진수 이스케이프로 나와 이름이 안 맞는다
  const args = ['check-ignore', '-z', '--stdin'];
  try {
    const out = await git(repoRoot, args, inputs.join('\0') + '\0');
    return new Set(out.split('\0').filter(Boolean));
  } catch (e) {
    const cause = e instanceof Error ? (e.cause as { code?: unknown } | undefined) : undefined;
    if (cause?.code === 1) return new Set();
    throw e;
  }
}

/** 기준점과 지금의 blob 해시가 다른 경로만 남긴다. 둘 다 없으면 missing에 담는다 */
async function compareWithBaseline(
  baseline: WorkingTreeBaseline,
  rels: string[],
): Promise<{ changed: Set<string>; missing: Set<string> }> {
  const { repoRoot, cwd } = baseline;
  const current = await hashFiles(repoRoot, cwd, rels);
  const fromHead = baseline.head
    ? await headBlobs(
        repoRoot,
        baseline.head,
        rels.filter((r) => !Object.hasOwn(baseline.dirty, r)),
      )
    : new Map<string, string | null>();
  for (const [rel, sha] of fromHead) {
    if (!sha || !isServerAgentsFile(repoRoot, cwd, rel)) continue;
    // 링크로 커밋된 AGENTS.md는 blob이 경로 문자열이라 본문처럼 맞추면 해시가 어긋난다
    if (lstatOrNull(resolve(repoRoot, rel))?.isSymbolicLink()) continue;
    fromHead.set(rel, await normalizedAgentsBlob(repoRoot, rel, sha));
  }

  const changed = new Set<string>();
  const missing = new Set<string>();
  for (const rel of rels) {
    const now = current.get(rel) ?? null;
    const before = Object.hasOwn(baseline.dirty, rel)
      ? (baseline.dirty[rel] ?? null)
      : (fromHead.get(rel) ?? null);
    if (now === null && before === null) missing.add(rel);
    else if (now !== before) changed.add(rel);
  }
  return { changed, missing };
}

/**
 * artifacts로 주장된 파일이 기준점 뒤로 실제로 바뀌었는지 확인한다.
 * 지워진 파일도 기준점에 있었다면 바뀐 것으로 친다.
 */
export async function verifyArtifacts(
  baseline: WorkingTreeBaseline,
  artifacts: string[],
): Promise<ArtifactVerification> {
  const files: ArtifactCheck[] = [];
  const candidates: Array<{ path: string; rel: string }> = [];
  const links = new Map<string, string[]>();

  for (const path of new Set(artifacts)) {
    if (UNSAFE_PATH.test(path)) {
      files.push({ path, status: 'invalid_path' });
      continue;
    }
    links.set(path, linkPathsOf(baseline, path));
  }
  // 링크를 새로 걸거나 바꾼 산출물은 가리키는 파일이 그대로여도 바뀐 것이다
  const linkRels = [...new Set([...links.values()].flat())];
  const changedLinks =
    linkRels.length > 0
      ? (await compareWithBaseline(baseline, linkRels)).changed
      : new Set<string>();

  for (const path of new Set(artifacts)) {
    if (UNSAFE_PATH.test(path)) continue;
    const link = links.get(path)?.find((l) => changedLinks.has(l));
    if (link) {
      candidates.push({ path, rel: link });
      continue;
    }
    const rel = toRepoRelative(baseline, path);
    if (rel === null) {
      files.push({ path, status: 'outside_repo' });
      continue;
    }
    const abs = resolve(baseline.repoRoot, rel);
    if (existsSync(abs) && statSync(abs).isDirectory()) {
      files.push({ path, status: 'directory' });
      continue;
    }
    if (existsSync(abs) && !lstatOrNull(abs)?.isFile()) {
      files.push({ path, status: 'not_regular_file' });
      continue;
    }
    candidates.push({ path, rel });
  }

  const rels = [...new Set(candidates.map((c) => c.rel))];
  if (rels.length === 0) return { verified: false, files: sortByInput(files, artifacts) };

  const ignored = await ignoredPaths(baseline.repoRoot, rels);
  const { changed, missing } = await compareWithBaseline(baseline, rels);

  for (const { path, rel } of candidates) {
    if (ignored.has(rel)) files.push({ path, status: 'ignored' });
    else if (missing.has(rel)) files.push({ path, status: 'missing' });
    else files.push({ path, status: changed.has(rel) ? 'changed' : 'unchanged' });
  }

  const sorted = sortByInput(files, artifacts);
  return { verified: sorted.every((f) => f.status === 'changed'), files: sorted };
}

/** `/`로 끝나는 항목은 폴더 아래 전부, 나머지는 같은 경로만 맞는다 */
export function matchesPathEntry(path: string, entry: string): boolean {
  const normalized = entry.replace(/^\.\//, '');
  if (!normalized) return false;
  return normalized.endsWith('/') ? path.startsWith(normalized) : path === normalized;
}

/**
 * 커밋에 든 gestalt.json의 execute.changeCheckIgnore를 읽는다.
 * 작업 트리의 파일을 읽으면 실행 중에 목록을 고쳐 대조를 피할 수 있다. 파일이 없거나 못 읽는 모양이면 빈 목록이다
 */
export async function readChangeCheckIgnore(
  repoRoot: string,
  commit: string | null,
): Promise<string[]> {
  if (!commit) return [];
  const sha = (await headBlobs(repoRoot, commit, ['gestalt.json'])).get('gestalt.json');
  if (!sha) return [];
  const text = await git(repoRoot, ['cat-file', 'blob', sha]);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    log(`gestalt.json at ${commit} is not valid JSON, so execute.changeCheckIgnore is empty`);
    return [];
  }
  const execute = isPlainObject(parsed) ? parsed['execute'] : undefined;
  const raw = isPlainObject(execute) ? execute['changeCheckIgnore'] : undefined;
  if (raw === undefined) return [];
  const list = changeCheckIgnoreSchema.safeParse(raw);
  if (!list.success) {
    log(`execute.changeCheckIgnore at ${commit} is invalid and ignored: ${list.error.message}`);
    return [];
  }
  return list.data;
}

/** 실행하는 동안 서버와 훅이 스스로 쓰는 자리. 태스크가 바꾼 게 아니다 */
const SERVER_WRITTEN = [CLAUDE_RULE_FILE, GROK_RULE_FILE, '.gestalt/'];

/** 제외 목록과 상관없이 늘 빼는 파일인지 */
function isAlwaysExcluded(baseline: WorkingTreeBaseline, path: string): boolean {
  if ((LOCK_FILE_NAMES as readonly string[]).includes(path.slice(path.lastIndexOf('/') + 1))) {
    return true;
  }
  return serverPrefixes(baseline.repoRoot, baseline.cwd).some((prefix) =>
    SERVER_WRITTEN.some((e) => matchesPathEntry(path, prefix + e)),
  );
}

/** 바뀐 파일 대조에서 빼는 경로인지. 잠금 파일, 서버가 쓰는 파일, 설정한 제외 목록이 여기 든다 */
export function isExcludedChange(
  baseline: WorkingTreeBaseline,
  path: string,
  ignore: readonly string[],
): boolean {
  return isAlwaysExcluded(baseline, path) || ignore.some((entry) => matchesPathEntry(path, entry));
}

/**
 * 기준점 뒤로 내용이 달라진 파일을 레포 루트 기준 경로로 돌려준다. 커밋했어도 잡는다.
 * artifacts에 적을 수 없는 경로(개행이 든 이름, 디렉토리나 FIFO로 바뀐 자리)는 요구할 수 없어 뺀다
 */
export async function listChangedFiles(
  baseline: WorkingTreeBaseline,
  ignore: readonly string[],
): Promise<string[]> {
  const { repoRoot } = baseline;
  const candidates = new Set([
    ...Object.keys(baseline.dirty),
    ...parseStatusPaths(
      await git(repoRoot, ['status', '--porcelain=v1', '-z', '--untracked-files=all']),
    ),
  ]);
  const head = (await tryGit(repoRoot, ['rev-parse', '--verify', '-q', 'HEAD']))?.trim() || null;
  if (head && head !== baseline.head) {
    const out = baseline.head
      ? await git(repoRoot, ['diff', '--name-only', '-z', '--no-renames', baseline.head, head])
      : await git(repoRoot, ['ls-tree', '-r', '--name-only', '-z', head]);
    for (const path of out.split('\0').filter(Boolean)) candidates.add(path);
  }

  const paths = [...candidates].filter((path) => {
    if (UNSAFE_PATH.test(path) || isExcludedChange(baseline, path, ignore)) return false;
    const st = lstatOrNull(resolve(repoRoot, path));
    return !st || st.isFile() || st.isSymbolicLink();
  });
  const { changed } = await compareWithBaseline(baseline, paths);
  const ignored = await ignoredPaths(repoRoot, [...changed]);
  return [...changed].filter((path) => !ignored.has(path)).sort();
}

function sortByInput(files: ArtifactCheck[], artifacts: string[]): ArtifactCheck[] {
  const order = new Map<string, number>();
  artifacts.forEach((a, i) => {
    if (!order.has(a)) order.set(a, i);
  });
  return [...files].sort((a, b) => order.get(a.path)! - order.get(b.path)!);
}
