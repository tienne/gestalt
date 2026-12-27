import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Decision } from '#core/core/decision.js';
import { GestaltError } from '#core/core/errors.js';
import { withFileLock } from '#core/core/file-lock.js';
import { gestaltHome } from '#core/core/home.js';
import { isPlainObject, readJsonOrQuarantine, writeJsonAtomic } from '#core/core/json-file.js';
import {
  approveCommand,
  commandRepoKey,
  isExactOnly,
  readCommandRecords,
  rejectCommand,
  type CommandApproval,
  type CommandRejection,
  type CommandStoreOptions,
} from './approvals.js';
import type { DangerPatternName } from './danger.js';
import { isSameCommand, rejectionCoversAll } from './rejections.js';
import { canHideFailure, splitCommand, trimCommand } from './shell-split.js';
import { allowedTrailingWords, isUsableEntry } from './sources/entry.js';

/**
 * 평가와 배포 뒤 확인이 믿지 못해 안 돌린 명령을 모아 두고 사람이 나중에 승인하거나 거절하게 한다.
 *
 * CLI와 MCP 응답이 이 파일 하나를 읽는다. 승인과 거절은 여기 함수로만 한다.
 */

const STORE_DIR = 'command-trust';
const PENDING_FILE = 'pending.json';
const LOCK_DIR = 'pending.lock';
const PENDING_VERSION = 1;
/** 다른 명령이 같은 id를 갖게 맞추지 못할 만큼 길게 둔다. 사람이 본 명령과 승인되는 명령이 갈리면 안 된다 */
const ID_HASH_LENGTH = 32;
/** 항목 하나에 남기는 AC와 세션 수. 오래된 것부터 버린다 */
const MAX_REFERENCES = 20;
/** 이 기간 동안 어느 평가나 배포 뒤 확인에도 안 나온 항목은 지운다 */
const EXPIRES_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

export interface PendingCommand {
  /** 레포와 명령으로 만든다. 같은 레포의 같은 명령이면 늘 같은 값이다 */
  id: string;
  /** 사람에게 보여 줄 레포 경로. 워크트리에서 올라왔으면 원래 체크아웃이다 */
  repo: string;
  /** 승인 기록과 같은 레포 열쇠(commandRepoKey) */
  repoKey: string;
  /** 마지막으로 평가한 체크아웃. 지워졌을 수 있다 */
  repoRoot: string;
  command: string;
  /** 믿지 못한 조각 */
  segments: string[];
  riskPatterns: DangerPatternName[];
  acIds: string[];
  sessionIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface PendingCommandInput {
  command: string;
  acId: string;
  sessionId: string;
  segments: string[];
  riskPatterns: DangerPatternName[];
}

export interface PendingCommandChanges {
  /** 믿지 못해 올릴 명령 */
  add: PendingCommandInput[];
  /** 이제 믿는 명령. 남아 있던 항목을 지운다. add에도 있으면 안 지운다 */
  settled: string[];
}

interface PendingFile {
  version: typeof PENDING_VERSION;
  items: PendingCommand[];
}

export class PendingCommandNotFoundError extends GestaltError {
  constructor(id: string) {
    super(
      `대기 목록에 없는 id예요: ${printableCommand(id)}`,
      'PENDING_COMMAND_NOT_FOUND',
      'gestalt commands pending으로 지금 대기 중인 id를 확인해 주세요',
    );
    this.name = 'PendingCommandNotFoundError';
  }
}

/** 대기 목록 파일 경로 */
export function pendingCommandsPath(opts: CommandStoreOptions = {}): string {
  return join(opts.home ?? gestaltHome(), STORE_DIR, PENDING_FILE);
}

/** 레포 열쇠와 명령으로 만든 항목 id */
export function pendingCommandId(repoKey: string, command: string): string {
  const hash = createHash('sha256').update(`${repoKey}\0${command}`).digest('hex');
  return `cmd-${hash.slice(0, ID_HASH_LENGTH)}`;
}

/**
 * 명령을 사람에게 보여 줄 꼴로 바꾼다. 터미널 제어 문자나 글자 방향을 뒤집는 문자가 섞이면
 * 승인하는 사람이 보는 명령과 실제로 도는 명령이 달라 보여서 코드 값으로 적는다.
 */
export function printableCommand(command: string): string {
  return command.replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (ch) => `\\u{${ch.codePointAt(0)!.toString(16)}}`,
  );
}

function isPendingFile(value: unknown): value is PendingFile {
  return (
    isPlainObject(value) && value['version'] === PENDING_VERSION && Array.isArray(value['items'])
  );
}

function emptyFile(): PendingFile {
  return { version: PENDING_VERSION, items: [] };
}

/** 깨진 파일을 빈 목록으로 읽으면 기다리는 명령이 없다고 잘못 알리게 돼서 던진다 */
function readFile(path: string): PendingFile {
  if (!existsSync(path)) return emptyFile();
  const raw = readJsonOrQuarantine(path, isPendingFile, { quarantine: false });
  if (isPendingFile(raw)) return raw;
  throw new GestaltError(
    `명령 대기 목록(${STORE_DIR}/${PENDING_FILE})을 읽지 못했어요`,
    'PENDING_COMMANDS_UNREADABLE',
    '다음 평가나 배포 뒤 확인이 이 파일을 옆에 옮겨 두고 목록을 새로 만들어요',
  );
}

/** 깨진 파일은 옆에 옮겨 두고 빈 목록에서 다시 시작한다. 목록은 다음 평가나 배포 뒤 확인이 다시 채운다 */
function readOrRestart(path: string): PendingFile {
  const raw = readJsonOrQuarantine(path, isPendingFile);
  return isPendingFile(raw) ? raw : emptyFile();
}

function update<T>(
  opts: CommandStoreOptions,
  read: (path: string) => PendingFile,
  change: (file: PendingFile) => T,
): T {
  const path = pendingCommandsPath(opts);
  const dir = dirname(path);
  // 잠금이 폴더를 먼저 만들면 권한이 umask대로 정해져 다른 사용자도 읽는다
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return withFileLock(join(dir, LOCK_DIR), () => {
    const file = read(path);
    const before = JSON.stringify(file);
    const result = change(file);
    if (JSON.stringify(file) !== before) {
      writeJsonAtomic(path, file, { mode: 0o600, dirMode: 0o700, trailingNewline: true });
    }
    return result;
  });
}

function displayRepo(repoKey: string, repoRoot: string): string {
  return basename(repoKey) === '.git' ? dirname(repoKey) : repoRoot;
}

function withRecent(values: readonly string[], value: string): string[] {
  return [...values.filter((v) => v !== value), value].slice(-MAX_REFERENCES);
}

/**
 * 한 레포의 판정 결과를 대기 목록에 반영하고 올라간 항목을 돌려준다. 같은 명령은 항목 하나로 모은다.
 *
 * 사람이 이미 답한 명령은 안 올리고 남아 있던 항목도 지운다. 거절은 같은 명령일 때만 답한 것으로 본다.
 * 거절한 명령과 이름만 겹쳐 막힌 명령은 사람이 답한 적이 없어서 올린다.
 */
export function syncPendingCommands(
  repoRoot: string,
  changes: PendingCommandChanges,
  opts: CommandStoreOptions = {},
): PendingCommand[] {
  if (changes.add.length === 0 && !existsSync(pendingCommandsPath(opts))) return [];
  const repoKey = commandRepoKey(repoRoot);
  return update(opts, readOrRestart, (file) => {
    // 판정한 뒤 잠금을 얻기 전에 사람이 답했을 수 있어 다시 읽는다
    const records = readCommandRecords(repoRoot, opts);
    if (records.error) throw new Error(records.error);
    const isAnswered = (command: string) =>
      records.approved.some((a) => a.command === command) ||
      records.rejected.some((r) => isSameCommand(r.command, command));
    const settled = new Set(changes.settled.map(trimCommand));
    for (const input of changes.add) settled.delete(trimCommand(input.command));

    const oldest = new Date(Date.now() - EXPIRES_AFTER_MS).toISOString();
    file.items = file.items.filter(
      (i) =>
        i.updatedAt >= oldest &&
        (i.repoKey !== repoKey || !(settled.has(i.command) || isAnswered(i.command))),
    );

    const touched = new Map<string, PendingCommand>();
    for (const input of changes.add) {
      const command = trimCommand(input.command);
      if (isAnswered(command)) continue;
      const id = pendingCommandId(repoKey, command);
      const now = new Date().toISOString();
      const found = file.items.find((i) => i.id === id);
      const item: PendingCommand = {
        id,
        repo: displayRepo(repoKey, repoRoot),
        repoKey,
        repoRoot,
        command,
        segments: input.segments,
        riskPatterns: input.riskPatterns,
        acIds: withRecent(found?.acIds ?? [], input.acId),
        sessionIds: withRecent(found?.sessionIds ?? [], input.sessionId),
        createdAt: found?.createdAt ?? now,
        updatedAt: now,
      };
      file.items = found ? file.items.map((i) => (i.id === id ? item : i)) : [...file.items, item];
      touched.set(id, item);
    }
    return [...touched.values()];
  });
}

export interface ListPendingOptions extends CommandStoreOptions {
  /** 이 레포 것만. 없으면 모든 레포 */
  repoRoot?: string;
}

/** 지금 대기 중인 명령. 먼저 올라온 것이 앞에 온다. 파일이 깨졌으면 던진다 */
export function listPendingCommands(opts: ListPendingOptions = {}): PendingCommand[] {
  const { items } = readFile(pendingCommandsPath(opts));
  if (items.length === 0 || opts.repoRoot === undefined) return items;
  const key = commandRepoKey(opts.repoRoot);
  return items.filter((i) => i.repoKey === key);
}

function resolvePending<T>(
  id: string,
  opts: CommandStoreOptions,
  decide: (item: PendingCommand) => T,
): { pending: PendingCommand; record: T } {
  return update(opts, readFile, (file) => {
    const pending = file.items.find((i) => i.id === id);
    if (!pending) throw new PendingCommandNotFoundError(id);
    // 기록을 먼저 남긴다. 중간에 끊기면 항목이 남아 다시 답할 수 있다
    const record = decide(pending);
    file.items = file.items.filter((i) => i.id !== id);
    return { pending, record };
  });
}

/** 대기 항목을 승인한다. 없는 id면 PendingCommandNotFoundError를 던지고 아무것도 안 바꾼다 */
export function approvePendingCommand(
  id: string,
  opts: CommandStoreOptions = {},
): { pending: PendingCommand; record: CommandApproval } {
  return resolvePending(id, opts, (item) =>
    approveCommand(item.repoRoot, item.command, { ...opts, repoKey: item.repoKey }),
  );
}

/** 대기 항목을 거절한다. 없는 id면 PendingCommandNotFoundError를 던지고 아무것도 안 바꾼다 */
export function rejectPendingCommand(
  id: string,
  opts: CommandStoreOptions = {},
): { pending: PendingCommand; record: CommandRejection } {
  return resolvePending(id, opts, (item) =>
    rejectCommand(item.repoRoot, item.command, { ...opts, repoKey: item.repoKey }),
  );
}

/** 이 명령을 승인하면 어디까지 믿게 되는지 사람에게 알려 줄 문장 */
export function approvalScopeNote(command: string, exact: boolean): string {
  const hidesFailure = canHideFailure(command)
    ? ' 앞 명령이 실패해도 검사는 통과로 나올 수 있어요.'
    : '';
  if (exact) return `이 레포에서 글자까지 똑같은 명령만 믿어요.${hidesFailure}`;
  // 승인 기록은 조각마다 믿는 항목이 된다(entriesFromApprovals)
  const { fragments } = splitCommand(command);
  const parts = fragments.filter((f) => isUsableEntry(f.tokens));
  const separately =
    fragments.length > 1 && parts.length > 0
      ? ` ${[...new Set(parts.map((f) => inlineCommand(f.text)))].join(', ')}만 따로 돌려도 믿어요.`
      : '';
  const trailing = parts.some(
    ({ tokens }) => allowedTrailingWords({ tokens, source: 'local-approval' }) !== 'none',
  )
    ? ' 뒤에 레포 안 파일이나 필터가 붙은 명령도 믿어요.'
    : '';
  return `이 레포에서 이 명령을 믿어요.${separately}${trailing}${hidesFailure}`;
}

/** 이 명령을 거절하면 어디까지 막히는지 사람에게 알려 줄 문장 */
export function rejectionScopeNote(command: string): string {
  return rejectionCoversAll(command)
    ? '이 레포에서 다른 명령도 모두 승인받기 전에는 안 돌리고 그동안 승인한 기록도 지워요.'
    : '이 레포에서 이 명령은 다시 안 묻고 이름이 겹치는 다른 명령도 승인받기 전에는 안 돌려요.';
}

/** 백틱으로 감싼 명령. 명령에 든 백틱이 감싼 자리를 먼저 닫으면 뒤가 질문 문장처럼 보인다 */
function inlineCommand(command: string): string {
  return `\`${printableCommand(command).replaceAll('`', '\\u{60}')}\``;
}

/** 대기 항목 하나를 사람에게 물을 결정으로 바꾼다. 묻는 자리는 모두 이 함수를 쓴다 */
export function pendingCommandDecision(item: PendingCommand): Decision {
  const scope = approvalScopeNote(item.command, isExactOnly(item.command, item.repoRoot));
  const risk = item.riskPatterns.length > 0 ? ` 위험 패턴: ${item.riskPatterns.join(', ')}.` : '';
  return {
    id: item.id,
    kind: 'command-approval',
    question: `${printableCommand(item.repo)}에서 다음 명령을 앞으로 승인 없이 돌려도 될까요? ${inlineCommand(item.command)} (검사 대상: ${item.acIds.join(', ')})${risk} 승인하면 ${scope} 거절하면 ${rejectionScopeNote(item.command)}`,
    options: [
      { id: 'approve', label: '승인' },
      { id: 'reject', label: '거절' },
    ],
    owner: null,
    onAnswer: {
      approve: { name: 'approve-command', args: { id: item.id } },
      reject: { name: 'reject-command', args: { id: item.id } },
    },
  };
}
