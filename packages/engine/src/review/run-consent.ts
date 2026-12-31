import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { withFileLock } from '#core/core/file-lock.js';
import { writeJsonAtomic } from '#core/core/json-file.js';
import { GIT_READ_CONFIG, runGit, spawnGit } from '#core/utils/git.js';

/**
 * 리뷰가 이 PR의 코드를 이 컴퓨터에서 실행해도 되는지 사용자가 한 답.
 *
 * git 공용 디렉토리에 PR마다 파일 하나로 둔다. git이 추적하지 않는 자리라 PR에 파일을 넣어
 * 답을 심을 수 없고 워크트리 여럿이 같은 답을 본다.
 */

const STORE_DIR = 'gestalt-run-consent';
const LOCK_DIR = 'run-consent.lock';
const VERSION = 1;

export type RunConsentTarget =
  | { kind: 'local'; id: string }
  | { kind: 'github'; owner: string; repo: string; number: number }
  /** 로컬 PR을 만들기 전에 받은 답. PR이 생기면 link가 그 PR로 옮기고 지운다 */
  | { kind: 'branch'; name: string };

export type RunConsentAnswer = 'yes' | 'no';

/**
 * - `out-of-scope`: 실행해도 된다는 답은 있지만 물어본 커밋이 답한 범위 밖이다
 * - `none`: 답이 없거나 파일을 읽지 못했다
 */
export type RunConsentState = RunConsentAnswer | 'out-of-scope' | 'none';

export interface RunConsentResult {
  state: RunConsentState;
  /** 상태만으로 까닭을 알 수 없을 때 붙는 설명 */
  reason?: string;
}

/** 줄이지 않은 커밋 해시 */
export const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const CommitSchema = z.string().regex(COMMIT_RE);
const AnswerSchema = z.discriminatedUnion('answer', [
  z.object({
    version: z.literal(VERSION),
    target: z.string(),
    answer: z.literal('yes'),
    /** 실행해도 된다고 답한 마지막 커밋. 이 커밋과 그 조상까지만 실행한다 */
    head: CommitSchema,
    decidedAt: z.string(),
  }),
  z.object({
    version: z.literal(VERSION),
    target: z.string(),
    answer: z.literal('no'),
    decidedAt: z.string(),
  }),
]);
const PointerSchema = z.object({
  version: z.literal(VERSION),
  target: z.string(),
  /** 이 GitHub PR로 이어진 로컬 PR의 target */
  sameAs: z.string().regex(/^local:[0-9a-f]{8}$/),
});

type AnswerRecord = z.infer<typeof AnswerSchema>;
type StoredFile = AnswerRecord | z.infer<typeof PointerSchema>;
/** 파일이 있는데 못 읽은 것이다. 답이 없는 것으로 보지만 합칠 때는 거절이었을 수 있어 가른다 */
interface Broken {
  broken: string;
}
type Loaded = { record: AnswerRecord } | Broken | { missing: true };

function unreadable({ broken }: Broken): RunConsentResult {
  return {
    state: 'none',
    reason:
      `답 파일을 읽지 못했어요(${broken}). 거절이 들어 있었을 수 있어요. ` +
      '사용자에게 알리고 사용자가 답을 새로 정하겠다고 하면 그때 reset해 주세요',
  };
}

function targetKey(target: RunConsentTarget): string {
  switch (target.kind) {
    case 'local':
      return `local:${target.id.toLowerCase()}`;
    case 'github':
      return `github:${target.owner}/${target.repo}#${target.number}`.toLowerCase();
    case 'branch':
      return `branch:${target.name}`;
  }
}

function git(cwd: string, args: string[]): string {
  return runGit(cwd, args, { config: GIT_READ_CONFIG }).trim();
}

function storeDir(cwd: string): string {
  return join(git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']), STORE_DIR);
}

// 브랜치 이름의 `/`와 대소문자를 구분하지 않는 파일 시스템 때문에 이름을 그대로 쓰지 않는다
function fileName(key: string): string {
  return `${createHash('sha256').update(key).digest('hex').slice(0, 32)}.json`;
}

function filePath(dir: string, key: string): string {
  return join(dir, fileName(key));
}

/** 까닭에는 파일 이름과 원인 종류만 넣는다. 이 글이 리뷰 코멘트에 실릴 수 있다 */
function brokenFile(key: string, cause: string): Broken {
  return { broken: `${fileName(key)}, ${cause}` };
}

/** 파일이 없으면 null이다 */
function readStored(dir: string, key: string): StoredFile | Broken | null {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(filePath(dir, key), 'utf-8'));
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    return code === 'ENOENT' ? null : brokenFile(key, code ?? 'JSON이 아님');
  }
  const parsed = z.union([AnswerSchema, PointerSchema]).safeParse(raw);
  return parsed.success && parsed.data.target === key
    ? parsed.data
    : brokenFile(key, '모르는 형식');
}

/** 이어진 GitHub PR이면 답이 실제로 있는 로컬 PR의 key를, 아니면 받은 key를 돌려준다 */
function answerKey(dir: string, target: RunConsentTarget): string | Broken {
  const key = targetKey(target);
  const stored = readStored(dir, key);
  if (stored && 'broken' in stored) return stored;
  return stored && 'sameAs' in stored ? stored.sameAs : key;
}

function load(dir: string, key: string): Loaded {
  const stored = readStored(dir, key);
  if (stored === null) return { missing: true };
  if ('broken' in stored) return stored;
  // 답은 한 번만 건너가면 나온다. 건너간 자리가 또 다른 자리를 가리키면 잘못된 파일이다
  return 'sameAs' in stored ? brokenFile(key, '모르는 형식') : { record: stored };
}

function write(dir: string, file: StoredFile): void {
  writeJsonAtomic(filePath(dir, file.target), file, {
    mode: 0o600,
    dirMode: 0o700,
    trailingNewline: true,
  });
}

function locked<T>(cwd: string, fn: (dir: string) => T): T {
  const dir = storeDir(cwd);
  return withFileLock(join(dir, LOCK_DIR), () => fn(dir));
}

function assertCommit(rev: string): void {
  if (!COMMIT_RE.test(rev)) throw new Error(`커밋은 줄이지 않은 해시로 적어 주세요: ${rev}`);
}

function resolveCommit(cwd: string, rev: string): string {
  assertCommit(rev);
  return git(cwd, ['rev-parse', '--verify', `${rev}^{commit}`]);
}

function isAncestor(cwd: string, ancestor: string, descendant: string): boolean {
  return (
    spawnGit(cwd, ['merge-base', '--is-ancestor', ancestor, descendant], {
      config: GIT_READ_CONFIG,
    }).status === 0
  );
}

/**
 * 브랜치에 남은 허락이 지난 작업의 것인가. 브랜치 이름은 다시 쓰일 수 있어서 답한 커밋과
 * 이어지지 않는 커밋이면 다른 작업으로 본다. 거절은 이름만 같아도 지킨다
 */
function isLeftover(cwd: string, record: AnswerRecord, head: string): boolean {
  return (
    record.answer === 'yes' &&
    record.target.startsWith('branch:') &&
    !isAncestor(cwd, head, record.head) &&
    !isAncestor(cwd, record.head, head)
  );
}

function stateOf(cwd: string, loaded: Loaded, head: string): RunConsentResult {
  if ('missing' in loaded) return { state: 'none' };
  if ('broken' in loaded) return unreadable(loaded);
  const { record } = loaded;
  if (record.answer === 'no') return { state: 'no' };
  if (isAncestor(cwd, head, record.head)) return { state: 'yes' };
  if (isLeftover(cwd, record, head)) return { state: 'none' };
  return {
    state: 'out-of-scope',
    reason: `답은 ${record.head.slice(0, 9)}까지예요. 그 뒤에 들어온 커밋은 이 답으로는 실행하지 않아요`,
  };
}

/** 이 커밋을 실행해도 되는지. `yes`일 때만 실행한다 */
export function checkRunConsent(
  target: RunConsentTarget,
  head: string,
  cwd = process.cwd(),
): RunConsentResult {
  assertCommit(head);
  const dir = storeDir(cwd);
  const key = answerKey(dir, target);
  return typeof key === 'string' ? stateOf(cwd, load(dir, key), head) : unreadable(key);
}

/**
 * 사용자가 한 답을 남긴다. 거절은 늘 저장하고 허락은 저장된 답이 없을 때만 저장한다.
 *
 * 허락을 다시 저장해 범위를 옮길 수 있으면 그 사이에 들어온 남의 커밋까지 허락한 것이 된다.
 * 답을 바꾸려면 resetRunConsent로 먼저 지운다.
 * 읽지 못하는 파일에는 거절이 들어 있었을 수 있어 허락을 덮어쓰지 않는다
 */
export function saveRunConsent(
  target: RunConsentTarget,
  answer: RunConsentAnswer,
  head: string,
  cwd = process.cwd(),
): RunConsentResult {
  const commit = resolveCommit(cwd, head);
  return locked(cwd, (dir) => {
    const found = answerKey(dir, target);
    const key = typeof found === 'string' ? found : targetKey(target);
    if (answer === 'yes') {
      if (typeof found !== 'string') return unreadable(found);
      const loaded = load(dir, key);
      if ('broken' in loaded) return unreadable(loaded);
      const saved = stateOf(cwd, loaded, commit);
      if (saved.state === 'no') {
        return { ...saved, reason: '이미 실행하지 말라는 답이 있어서 그대로 뒀어요' };
      }
      if (saved.state !== 'none') return saved;
    }
    const base = { version: VERSION, target: key, decidedAt: new Date().toISOString() } as const;
    write(dir, answer === 'yes' ? { ...base, answer, head: commit } : { ...base, answer });
    return { state: answer };
  });
}

/**
 * from부터 to까지 이 워크트리에서 `git commit`으로 만든 커밋인가.
 * pull, merge, cherry-pick, rebase로 들어온 커밋은 reflog에 다른 이름으로 남아 걸러진다.
 * `cherry-pick -n`이나 `merge --squash` 뒤에 `git commit`한 것은 직접 만든 커밋과 똑같이 남아 못 가린다
 */
function committedHere(cwd: string, from: string, to: string): boolean {
  const range = git(cwd, ['rev-list', to, `^${from}`])
    .split('\n')
    .filter(Boolean);
  const made = new Set(
    git(cwd, ['log', '-g', '--format=%H %gs', 'HEAD', '--'])
      .split('\n')
      .filter((line) => /^[0-9a-f]+ commit: /.test(line))
      .map((line) => line.slice(0, line.indexOf(' '))),
  );
  return range.every((commit) => made.has(commit));
}

/**
 * 스킬이 직접 만든 수정 커밋까지 답의 범위를 늘린다.
 *
 * 누가 쓴 코드인지는 커밋 기록만으로 못 가린다. 그래서 고치기 전 커밋(from)이 이미 답한 범위
 * 안일 때만 늘린다. 그 사이에 남의 커밋이 들어왔으면 from이 범위 밖이라 안 늘어난다.
 */
export function extendRunConsent(
  target: RunConsentTarget,
  from: string,
  to: string,
  cwd = process.cwd(),
): RunConsentResult {
  const before = resolveCommit(cwd, from);
  const after = resolveCommit(cwd, to);
  return locked(cwd, (dir) => {
    const key = answerKey(dir, target);
    if (typeof key !== 'string') return unreadable(key);
    const loaded = load(dir, key);
    if (!('record' in loaded) || loaded.record.answer === 'no') return stateOf(cwd, loaded, after);
    const { record } = loaded;
    if (
      isAncestor(cwd, before, record.head) &&
      isAncestor(cwd, record.head, after) &&
      committedHere(cwd, before, after)
    ) {
      write(dir, { ...record, head: after });
      return { state: 'yes' };
    }
    return stateOf(cwd, loaded, after);
  });
}

/** 하나라도 no면 no다. 둘 다 yes면 head까지 허락한 쪽을, 그걸로 못 가리면 더 뒤까지 허락한 쪽을 쓴다 */
function merge(cwd: string, kept: AnswerRecord, other: AnswerRecord, head: string): AnswerRecord {
  const moved = { ...other, target: kept.target };
  if (kept.answer === 'no') return kept;
  if (other.answer === 'no') return moved;
  const keptCovers = isAncestor(cwd, head, kept.head);
  if (keptCovers !== isAncestor(cwd, head, other.head)) return keptCovers ? kept : moved;
  return isAncestor(cwd, kept.head, other.head) ? moved : kept;
}

/**
 * 같은 작업의 답을 로컬 PR 하나로 모은다.
 *
 * 브랜치에 받아 둔 답은 로컬 PR로 옮기고 지운다. 지우지 않으면 같은 이름의 브랜치로 만든
 * 다음 PR이 이 답을 쓴다. GitHub PR에는 로컬 PR을 가리키는 파일을 두어 둘이 같은 답을 본다.
 */
export function linkRunConsent(
  local: Extract<RunConsentTarget, { kind: 'local' }>,
  other: Exclude<RunConsentTarget, { kind: 'local' }>,
  head: string,
  cwd = process.cwd(),
): RunConsentResult {
  const commit = resolveCommit(cwd, head);
  return locked(cwd, (dir) => {
    const localKey = targetKey(local);
    const otherKey = targetKey(other);
    const from = answerKey(dir, other);
    if (typeof from !== 'string') return unreadable(from);
    const mine = load(dir, localKey);
    if (from !== localKey) {
      const theirs = load(dir, from);
      // 못 읽은 파일이 거절이었을 수 있다. 다른 쪽 허락을 옮기면 그 거절이 풀린다
      if ('broken' in mine) return unreadable(mine);
      if ('broken' in theirs) return unreadable(theirs);
      if ('record' in theirs && !isLeftover(cwd, theirs.record, commit)) {
        write(
          dir,
          'record' in mine
            ? merge(cwd, mine.record, theirs.record, commit)
            : { ...theirs.record, target: localKey },
        );
      }
    }
    if (other.kind === 'github') {
      write(dir, { version: VERSION, target: otherKey, sameAs: localKey });
    } else {
      rmSync(filePath(dir, otherKey), { force: true });
    }
    return stateOf(cwd, load(dir, localKey), commit);
  });
}

/** 답을 지운다. 사용자가 답을 바꾸겠다고 직접 말했을 때만 쓴다. 다음에는 다시 묻는다 */
export function resetRunConsent(target: RunConsentTarget, cwd = process.cwd()): void {
  if (!existsSync(storeDir(cwd))) return;
  locked(cwd, (dir) => {
    const key = answerKey(dir, target);
    rmSync(filePath(dir, typeof key === 'string' ? key : targetKey(target)), { force: true });
  });
}
