import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { errorMessage, GestaltError } from '#core/core/errors.js';
import { withFileLock } from '#core/core/file-lock.js';
import { gestaltHome } from '#core/core/home.js';
import { writeJsonAtomic } from '#core/core/json-file.js';
import { GIT_READ_CONFIG, spawnGit } from '#core/utils/git.js';
import { detectDangers, type DangerPatternName } from './danger.js';
import { isSameCommand, rejectionCovers } from './rejections.js';
import { splitCommand, trimCommand } from './shell-split.js';

/**
 * 사람이 승인하거나 거절한 명령을 `~/.gestalt` 아래에 레포 단위로 남긴다.
 *
 * 컨덕터 상태 저장소와 따로 둔다. 컨덕터 없이도 승인하고 거절할 수 있어야 해서다.
 */

const STORE_DIR = 'command-trust';
const RECORDS_FILE = 'records.json';
const LOCK_DIR = 'records.lock';
const RECORDS_VERSION = 1;

export interface CommandApproval {
  command: string;
  /**
   * true면 같은 문자열에만 통한다. 위험 패턴이 들었거나 단순한 명령이 아니면 true다.
   * false면 조각마다 앞부분 일치 규칙으로 넓혀 믿는다
   */
  exact: boolean;
  /** 승인할 때 걸려 있던 위험 패턴 */
  dangers: DangerPatternName[];
  decidedAt: string;
}

export interface CommandRejection {
  command: string;
  decidedAt: string;
}

export interface RepoCommandRecords {
  /** 마지막으로 기록한 레포 루트. 사람이 읽으라고 남긴다 */
  repoRoot: string;
  approved: CommandApproval[];
  rejected: CommandRejection[];
  /** 기록 파일이 있는데 못 읽은 이유. 있으면 무엇을 거절했는지 모르니 어떤 명령도 믿으면 안 된다 */
  error?: string;
}

const DecisionSchema = z.object({
  command: z.string().min(1),
  // 판정이 승인과 거절의 앞뒤를 문자열로 비교한다. 자릿수가 섞이면 순서가 뒤집히니 toISOString 꼴만 받는다
  decidedAt: z.string().datetime({ precision: 3 }),
});
const RepoRecordsSchema = z.object({
  repoRoot: z.string(),
  approved: z.array(DecisionSchema.extend({ exact: z.boolean(), dangers: z.array(z.string()) })),
  rejected: z.array(DecisionSchema),
});
const RecordsFileSchema = z.object({
  version: z.literal(RECORDS_VERSION),
  repos: z.record(z.unknown()),
});

interface CommandRecordsFile {
  version: typeof RECORDS_VERSION;
  repos: Record<string, unknown>;
}

export interface CommandStoreOptions {
  /** `~/.gestalt` 자리. 없으면 gestaltHome()이다. 테스트는 `.gestalt-test/` 아래 고유 경로를 넘긴다 */
  home?: string;
}

/** 승인 기록 파일 경로 */
export function commandRecordsPath(opts: CommandStoreOptions = {}): string {
  return join(opts.home ?? gestaltHome(), STORE_DIR, RECORDS_FILE);
}

/** 레포의 git 공용 디렉토리. git 레포가 아니면 null이고 확인하지 못했으면 던진다 */
function gitCommonDir(repoRoot: string): string | null {
  if (!existsSync(repoRoot)) return null;
  const r = spawnGit(repoRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    config: GIT_READ_CONFIG,
    // 아래에서 에러 문구를 본다. git은 언어 설정에 따라 문구를 번역한다
    env: { ...process.env, LC_ALL: 'C', LANGUAGE: 'C' },
  });
  if (r.status === 0) return r.stdout.trim();
  if (/not a git repository/i.test(r.stderr)) return null;
  const reason = r.stderr.trim() || (r.error ? errorMessage(r.error) : `git rev-parse ${r.status}`);
  throw new Error(`승인 기록을 묶을 레포를 확인하지 못했어요: ${reason}`);
}

/**
 * 승인 기록을 묶는 레포 키. 같은 레포의 워크트리끼리 같은 값이 나오게 git 공용 디렉토리를 쓴다.
 * 컨덕터 워커는 워크트리마다 루트가 달라서 루트로 묶으면 한 워크트리의 승인이 다른 워크트리에 안 통한다.
 * git 레포가 아니면 루트의 실제 경로를 쓴다. git이 다른 이유로 실패하면 던진다. 그때 루트 경로로 넘어가면
 * 키가 바뀌어 거절한 기록이 안 보인다.
 */
export function commandRepoKey(repoRoot: string): string {
  const raw = gitCommonDir(repoRoot) ?? repoRoot;
  try {
    return realpathSync(raw);
  } catch {
    // 지워진 자리면 실제 경로를 못 푼다. 그래도 같은 입력엔 같은 키가 나오게 정규화만 한다
    return resolve(raw);
  }
}

function emptyRepo(repoRoot: string): RepoCommandRecords {
  return { repoRoot, approved: [], rejected: [] };
}

function unreadable(reason: string): GestaltError {
  return new GestaltError(
    `명령 승인 기록(${STORE_DIR}/${RECORDS_FILE})을 읽지 못했어요: ${reason}`,
    'COMMAND_RECORDS_UNREADABLE',
    '파일을 고치거나 지운 뒤 다시 해 주세요. 지우면 거절한 기록도 사라져요',
  );
}

/** 대상 없는 심링크도 읽으면 ENOENT라 파일이 없는 것과 구분한다 */
function isDanglingLink(path: string): boolean {
  const isLink = lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
  return isLink && !existsSync(path);
}

function loadText(path: string): string | null {
  try {
    return readFileSync(path, 'utf-8');
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    if (code === 'ENOENT') {
      const dir = dirname(path);
      if (![dirname(dir), dir, path].some(isDanglingLink)) return null;
      throw unreadable('심링크가 가리키는 자리가 없어요');
    }
    throw unreadable(code ?? errorMessage(e));
  }
}

/** 파일이 없으면 빈 기록이고 있는데 못 읽으면 던진다 */
function loadFile(path: string): CommandRecordsFile {
  const text = loadText(path);
  if (text === null) return { version: RECORDS_VERSION, repos: {} };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw unreadable('JSON이 깨졌어요');
  }
  if (!RecordsFileSchema.safeParse(raw).success) throw unreadable('모양이나 버전이 달라요');
  // 스키마가 모르는 칸을 버리지 않게 검사만 하고 원래 값을 쓴다
  return raw as CommandRecordsFile;
}

function repoRecords(file: CommandRecordsFile, key: string, repoRoot: string): RepoCommandRecords {
  const entry = Object.hasOwn(file.repos, key) ? file.repos[key] : undefined;
  if (entry === undefined) return emptyRepo(repoRoot);
  if (!RepoRecordsSchema.safeParse(entry).success) throw unreadable('이 레포 기록의 모양이 달라요');
  return entry as RepoCommandRecords;
}

/** 그 레포의 지금 승인과 거절 기록. 매번 파일을 다시 읽는다. 못 읽으면 던지지 않고 error에 이유를 담는다 */
export function readCommandRecords(
  repoRoot: string,
  opts: CommandStoreOptions = {},
): RepoCommandRecords {
  try {
    return repoRecords(loadFile(commandRecordsPath(opts)), commandRepoKey(repoRoot), repoRoot);
  } catch (e) {
    return { ...emptyRepo(repoRoot), error: errorMessage(e) };
  }
}

function update(
  repoRoot: string,
  opts: CommandStoreOptions,
  change: (repo: RepoCommandRecords) => void,
): void {
  const path = commandRecordsPath(opts);
  const dir = dirname(path);
  const lock = join(dir, LOCK_DIR);
  const key = commandRepoKey(repoRoot);
  // 잠금이 폴더를 먼저 만들면 권한이 umask대로 정해져 다른 사용자도 읽는다
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  withFileLock(lock, () => {
    // 깨진 파일을 새 파일로 덮으면 거절한 기록이 조용히 풀린다. 못 읽으면 쓰지 않고 던진다
    const file = loadFile(path);
    const repo = repoRecords(file, key, repoRoot);
    repo.repoRoot = repoRoot;
    change(repo);
    file.repos[key] = repo;
    writeJsonAtomic(path, file, { mode: 0o600, dirMode: 0o700, trailingNewline: true });
  });
}

function normalize(command: string): string {
  const text = trimCommand(command);
  if (text === '') throw new Error('빈 명령은 승인하거나 거절할 수 없어요');
  return text;
}

/**
 * 명령을 승인 기록에 넣는다. 표기만 다른 같은 명령의 거절 기록은 지운다.
 * 위험 패턴이 들었거나 단순한 명령이 아니면 같은 문자열에만 통하게 exact로 남긴다.
 * 기록 파일을 못 읽으면 쓰지 않고 던진다.
 */
export function approveCommand(
  repoRoot: string,
  command: string,
  opts: CommandStoreOptions = {},
): CommandApproval {
  const text = normalize(command);
  const dangers = detectDangers(text, repoRoot).map((d) => d.pattern);
  const approval: CommandApproval = {
    command: text,
    exact: dangers.length > 0 || splitCommand(text).unsplittable !== undefined,
    dangers: [...new Set(dangers)],
    decidedAt: new Date().toISOString(),
  };
  update(repoRoot, opts, (repo) => {
    repo.rejected = repo.rejected.filter((r) => !isSameCommand(r.command, text));
    repo.approved = [...repo.approved.filter((a) => a.command !== text), approval];
  });
  return approval;
}

/**
 * 명령을 거절 기록에 넣고 이 거절이 덮는 앞선 승인을 지운다. 여기서는 레포 출처를 안 읽어 단어만 비교한다.
 * `pnpm --filter @x/web test`와 `pnpm -C apps/web test`처럼 레포 출처를 봐야 같은 줄 아는 승인은 남는다.
 * 판정은 출처까지 보고 시각을 비교해 나중에 한 거절을 따른다.
 * 기록 파일을 못 읽으면 쓰지 않고 던진다.
 */
export function rejectCommand(
  repoRoot: string,
  command: string,
  opts: CommandStoreOptions = {},
): CommandRejection {
  const text = normalize(command);
  const rejection: CommandRejection = { command: text, decidedAt: new Date().toISOString() };
  update(repoRoot, opts, (repo) => {
    repo.approved = repo.approved.filter((a) => !rejectionCovers(text, a.command, []));
    repo.rejected = [...repo.rejected.filter((r) => r.command !== text), rejection];
  });
  return rejection;
}
