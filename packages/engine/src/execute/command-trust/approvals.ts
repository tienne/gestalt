import { realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { withFileLock } from '#core/core/file-lock.js';
import { gestaltHome } from '#core/core/home.js';
import { isPlainObject, readJsonOrQuarantine, writeJsonAtomic } from '#core/core/json-file.js';
import { GIT_READ_CONFIG, tryGit } from '#core/utils/git.js';
import { detectDangers, type DangerPatternName } from './danger.js';
import { splitCommand } from './shell-split.js';

/**
 * 사람이 승인하거나 거절한 명령을 `~/.gestalt` 아래에 레포 단위로 남긴다.
 *
 * 컨덕터 상태 저장소와 따로 둔다. 컨덕터 없이 CLI만으로 조회와 승인, 거절이 돼야 하고
 * 컨덕터 승인도 같은 함수를 부른다.
 */

const STORE_DIR = 'command-trust';
const RECORDS_FILE = 'records.json';
const LOCK_DIR = 'records.lock';
const RECORDS_VERSION = 1;

export interface CommandApproval {
  command: string;
  /**
   * true면 같은 문자열에만 통한다. 위험 패턴이 들었거나 조각으로 못 나누는 명령을 승인하면 true다.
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
}

interface CommandRecordsFile {
  version: typeof RECORDS_VERSION;
  repos: Record<string, RepoCommandRecords>;
}

export interface CommandStoreOptions {
  /** `~/.gestalt` 자리. 없으면 gestaltHome()이다. 테스트는 `.gestalt-test/` 아래 고유 경로를 넘긴다 */
  home?: string;
}

export interface CommandDecisionOptions extends CommandStoreOptions {
  /**
   * 기록을 묶을 레포 열쇠. 없으면 repoRoot로 구한다.
   * 대기 목록에 오른 뒤 워크트리가 지워지면 repoRoot로는 같은 열쇠를 못 구해서 올릴 때 구한 값을 넘긴다
   */
  repoKey?: string;
}

/** 승인 기록 파일 경로 */
export function commandRecordsPath(opts: CommandStoreOptions = {}): string {
  return join(opts.home ?? gestaltHome(), STORE_DIR, RECORDS_FILE);
}

/**
 * 승인 기록을 묶는 레포 열쇠. 같은 레포의 워크트리끼리 같은 값이 나오게 git 공용 디렉토리를 쓴다.
 * 컨덕터 워커는 워크트리마다 루트가 달라서 루트로 묶으면 한 워크트리의 승인이 다른 워크트리에 안 통한다.
 * git 레포가 아니면 루트의 실제 경로를 쓴다.
 */
export function commandRepoKey(repoRoot: string): string {
  const common = tryGit(repoRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    config: GIT_READ_CONFIG,
  });
  const raw = common?.trim() || repoRoot;
  try {
    return realpathSync(raw);
  } catch {
    // 지워진 자리면 실제 경로를 못 푼다. 그래도 같은 입력엔 같은 열쇠가 나오게 정규화만 한다
    return resolve(raw);
  }
}

function emptyRepo(repoRoot: string): RepoCommandRecords {
  return { repoRoot, approved: [], rejected: [] };
}

function isRecordsFile(value: unknown): value is CommandRecordsFile {
  return (
    isPlainObject(value) && value['version'] === RECORDS_VERSION && isPlainObject(value['repos'])
  );
}

function readFile(path: string, quarantine: boolean): CommandRecordsFile {
  const raw = readJsonOrQuarantine(path, isRecordsFile, { quarantine });
  return isRecordsFile(raw) ? raw : { version: RECORDS_VERSION, repos: {} };
}

/** 그 레포의 지금 승인과 거절 기록. 매번 파일을 다시 읽는다 */
export function readCommandRecords(
  repoRoot: string,
  opts: CommandStoreOptions = {},
): RepoCommandRecords {
  const file = readFile(commandRecordsPath(opts), false);
  const entry = file.repos[commandRepoKey(repoRoot)];
  if (!entry) return emptyRepo(repoRoot);
  return {
    repoRoot: entry.repoRoot,
    approved: Array.isArray(entry.approved) ? entry.approved : [],
    rejected: Array.isArray(entry.rejected) ? entry.rejected : [],
  };
}

function update(
  repoRoot: string,
  opts: CommandDecisionOptions,
  change: (repo: RepoCommandRecords) => void,
): void {
  const path = commandRecordsPath(opts);
  const lock = join(opts.home ?? gestaltHome(), STORE_DIR, LOCK_DIR);
  const key = opts.repoKey ?? commandRepoKey(repoRoot);
  withFileLock(lock, () => {
    const file = readFile(path, true);
    const repo = file.repos[key] ?? emptyRepo(repoRoot);
    repo.repoRoot = repoRoot;
    change(repo);
    file.repos[key] = repo;
    writeJsonAtomic(path, file, { mode: 0o600, dirMode: 0o700, trailingNewline: true });
  });
}

function normalize(command: string): string {
  const text = command.trim();
  if (text === '') throw new Error('빈 명령은 승인하거나 거절할 수 없어요');
  return text;
}

/**
 * 명령을 승인 기록에 넣는다. 같은 명령의 거절 기록은 지운다.
 * 위험 패턴이 들었거나 조각으로 못 나누는 명령은 같은 문자열에만 통하게 exact로 남긴다.
 */
export function approveCommand(
  repoRoot: string,
  command: string,
  opts: CommandDecisionOptions = {},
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
    repo.rejected = repo.rejected.filter((r) => r.command !== text);
    repo.approved = [...repo.approved.filter((a) => a.command !== text), approval];
  });
  return approval;
}

/** 명령을 거절 기록에 넣는다. 같은 명령의 승인 기록은 지운다 */
export function rejectCommand(
  repoRoot: string,
  command: string,
  opts: CommandDecisionOptions = {},
): CommandRejection {
  const text = normalize(command);
  const rejection: CommandRejection = { command: text, decidedAt: new Date().toISOString() };
  update(repoRoot, opts, (repo) => {
    repo.approved = repo.approved.filter((a) => a.command !== text);
    repo.rejected = [...repo.rejected.filter((r) => r.command !== text), rejection];
  });
  return rejection;
}
