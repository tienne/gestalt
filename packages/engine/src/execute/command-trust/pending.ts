import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Decision } from '#core/core/decision.js';
import { GestaltError } from '#core/core/errors.js';
import { withFileLock } from '#core/core/file-lock.js';
import { gestaltHome } from '#core/core/home.js';
import { isPlainObject, readJsonOrQuarantine, writeJsonAtomic } from '#core/core/json-file.js';
import {
  approveCommand,
  commandRepoKey,
  readCommandRecords,
  rejectCommand,
  type CommandApproval,
  type CommandRejection,
  type CommandStoreOptions,
} from './approvals.js';
import type { DangerPatternName } from './danger.js';

/**
 * 평가가 믿지 못해 안 돌린 명령을 모아 두고 사람이 나중에 승인하거나 거절하게 한다.
 *
 * CLI와 MCP 응답, 컨덕터가 이 파일 하나를 읽고 같은 승인과 거절 함수를 부른다.
 */

const STORE_DIR = 'command-trust';
const PENDING_FILE = 'pending.json';
const LOCK_DIR = 'pending.lock';
const PENDING_VERSION = 1;
const ID_HASH_LENGTH = 12;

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
  /** 이미 믿거나 거절한 명령. 남아 있던 항목을 지운다 */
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

function readFile(path: string, quarantine: boolean): PendingFile {
  const raw = readJsonOrQuarantine(path, isPendingFile, { quarantine });
  return isPendingFile(raw) ? raw : { version: PENDING_VERSION, items: [] };
}

function update<T>(opts: CommandStoreOptions, change: (file: PendingFile) => T): T {
  const path = pendingCommandsPath(opts);
  return withFileLock(join(dirname(path), LOCK_DIR), () => {
    const file = readFile(path, true);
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

function withValue(values: readonly string[], value: string): string[] {
  return values.includes(value) ? [...values] : [...values, value];
}

/**
 * 한 레포의 판정 결과를 대기 목록에 반영하고 올라간 항목을 돌려준다.
 * 같은 명령은 항목 하나로 모으고 거절한 명령은 올리지 않는다.
 */
export function syncPendingCommands(
  repoRoot: string,
  changes: PendingCommandChanges,
  opts: CommandStoreOptions = {},
): PendingCommand[] {
  if (changes.add.length === 0 && !existsSync(pendingCommandsPath(opts))) return [];
  const repoKey = commandRepoKey(repoRoot);
  return update(opts, (file) => {
    // 판정한 뒤 잠금을 얻기 전에 사람이 거절했을 수 있어 다시 읽는다
    const rejected = new Set(readCommandRecords(repoRoot, opts).rejected.map((r) => r.command));
    const settled = new Set(changes.settled.map((c) => c.trim()));
    file.items = file.items.filter((i) => i.repoKey !== repoKey || !settled.has(i.command));

    const touched = new Map<string, PendingCommand>();
    for (const input of changes.add) {
      const command = input.command.trim();
      if (rejected.has(command)) continue;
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
        acIds: withValue(found?.acIds ?? [], input.acId),
        sessionIds: withValue(found?.sessionIds ?? [], input.sessionId),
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

/** 지금 대기 중인 명령. 먼저 올라온 것이 앞에 온다 */
export function listPendingCommands(opts: ListPendingOptions = {}): PendingCommand[] {
  const { items } = readFile(pendingCommandsPath(opts), false);
  if (items.length === 0 || opts.repoRoot === undefined) return items;
  const key = commandRepoKey(opts.repoRoot);
  return items.filter((i) => i.repoKey === key);
}

function resolvePending<T>(
  id: string,
  opts: CommandStoreOptions,
  decide: (item: PendingCommand) => T,
): { pending: PendingCommand; record: T } {
  return update(opts, (file) => {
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

/** 대기 항목 하나를 사람에게 물을 결정으로 바꾼다. 묻는 자리는 모두 이 함수를 쓴다 */
export function pendingCommandDecision(item: PendingCommand): Decision {
  const risk = item.riskPatterns.length > 0 ? ` 위험 패턴: ${item.riskPatterns.join(', ')}.` : '';
  return {
    id: item.id,
    kind: 'command-approval',
    question: `${item.repo}에서 ${item.acIds.join(', ')}를 검사할 명령을 앞으로 승인 없이 돌려도 될까요? \`${printableCommand(item.command)}\`${risk}`,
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
