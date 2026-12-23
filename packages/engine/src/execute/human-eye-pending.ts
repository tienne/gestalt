import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Decision } from '#core/core/decision.js';
import { GestaltError } from '#core/core/errors.js';
import { withFileLock } from '#core/core/file-lock.js';
import { gestaltHome } from '#core/core/home.js';
import { isPlainObject, readJsonOrQuarantine, writeJsonAtomic } from '#core/core/json-file.js';
import { printableCommand } from './command-trust/pending.js';

/**
 * 사람이 눈으로 볼 AC의 확인 대기 목록. 세션 하나에 항목 하나다.
 *
 * 명령 승인 대기 파일과 나눠 둔다. 옛 서버가 같은 파일을 읽으면 이 항목을 명령 승인으로 잘못 안다.
 */

const STORE_DIR = 'human-eye';
const PENDING_FILE = 'pending.json';
const LOCK_DIR = 'pending.lock';
const PENDING_VERSION = 1;
const ID_PREFIX = 'eye-';
const ID_HASH_LENGTH = 12;

export type HumanEyeAnswer = 'approved' | 'rejected';

export interface HumanEyeCheck {
  /** 세션 id로 만든다. 같은 세션이면 늘 같은 값이다 */
  id: string;
  sessionId: string;
  /** 사람에게 보여 줄 레포 경로. 워크트리에서 올라왔으면 원래 체크아웃이다 */
  repoRoot: string;
  /** 평가한 작업 폴더. 컨덕터가 이 값으로 주문을 찾는다 */
  worktreePath: string;
  branch?: string;
  acIds: string[];
  /** acIds와 같은 순서의 AC 문장 */
  criteria: string[];
  /** 이 세션이 처음 올린 시각 */
  createdAt: string;
  /** 평가 회차 표식. 값이 바뀌면 앞 회차의 답은 무효다 */
  requestedAt: string;
  answer?: HumanEyeAnswer;
  answeredAt?: string;
  /** 답한 때의 작업 폴더 HEAD. 못 읽었으면 없다 */
  confirmedCommit?: string;
  /** 새 평가가 시작돼 더는 답할 수 없다. 새 평가가 다시 묻거나 성공할 때까지 머지만 막는다 */
  expired?: true;
}

export type HumanEyeCheckInput = Pick<
  HumanEyeCheck,
  'sessionId' | 'repoRoot' | 'worktreePath' | 'branch' | 'acIds' | 'criteria' | 'requestedAt'
>;

export interface HumanEyeStoreOptions {
  /** `~/.gestalt` 대신 쓸 자리 */
  home?: string;
}

interface PendingFile {
  version: typeof PENDING_VERSION;
  items: HumanEyeCheck[];
}

export class HumanEyeCheckNotFoundError extends GestaltError {
  constructor(id: string) {
    super(
      `답을 기다리는 사람 확인이 아니에요: ${printableCommand(id)}`,
      'HUMAN_EYE_CHECK_NOT_FOUND',
      '이미 답했거나 다시 평가하는 중이거나 id가 달라요. ges_status나 컨덕터 tick의 decisions에서 id를 확인해 주세요',
    );
    this.name = 'HumanEyeCheckNotFoundError';
  }
}

/** 사람 확인 대기 파일 경로 */
export function humanEyeChecksPath(opts: HumanEyeStoreOptions = {}): string {
  return join(opts.home ?? gestaltHome(), STORE_DIR, PENDING_FILE);
}

/** 세션 id로 만든 항목 id */
export function humanEyeCheckId(sessionId: string): string {
  const hash = createHash('sha256').update(sessionId).digest('hex');
  return `${ID_PREFIX}${hash.slice(0, ID_HASH_LENGTH)}`;
}

/** 결정 id가 사람 확인의 것인지. 명령 승인과 게이트 id는 앞 글자가 다르다 */
export function isHumanEyeCheckId(id: string): boolean {
  return id.startsWith(ID_PREFIX);
}

const REQUIRED_TEXT = ['id', 'sessionId', 'repoRoot', 'worktreePath', 'createdAt', 'requestedAt'];

function isTextArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

function isHumanEyeCheck(value: unknown): value is HumanEyeCheck {
  if (!isPlainObject(value)) return false;
  const { answer, expired } = value;
  return (
    REQUIRED_TEXT.every((key) => typeof value[key] === 'string') &&
    isTextArray(value['acIds']) &&
    isTextArray(value['criteria']) &&
    (answer === undefined || answer === 'approved' || answer === 'rejected') &&
    (expired === undefined || expired === true)
  );
}

// 항목까지 본다. 모양이 틀린 항목을 건너뛰면 막아야 할 머지가 그대로 넘어간다
function isPendingFile(value: unknown): value is PendingFile {
  return (
    isPlainObject(value) &&
    value['version'] === PENDING_VERSION &&
    Array.isArray(value['items']) &&
    value['items'].every(isHumanEyeCheck)
  );
}

function emptyFile(): PendingFile {
  return { version: PENDING_VERSION, items: [] };
}

/** 읽기만 한다. 깨진 파일을 빈 목록으로 읽으면 기다리는 확인이 없다고 잘못 알리게 돼서 던진다 */
function readFile(path: string): PendingFile {
  if (!existsSync(path)) return emptyFile();
  const raw = readJsonOrQuarantine(path, isPendingFile, { quarantine: false });
  if (isPendingFile(raw)) return raw;
  throw new GestaltError(
    `사람 확인 대기 목록(${STORE_DIR}/${PENDING_FILE})을 읽지 못했어요`,
    'HUMAN_EYE_CHECKS_UNREADABLE',
    '다음 평가가 이 파일을 옆에 옮겨 두고 목록을 새로 만들어요',
  );
}

function update<T>(opts: HumanEyeStoreOptions, change: (file: PendingFile) => T): T {
  const path = humanEyeChecksPath(opts);
  const dir = dirname(path);
  // 잠금이 폴더를 먼저 만들면 권한이 umask대로 정해져 다른 사용자도 읽는다
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return withFileLock(join(dir, LOCK_DIR), () => {
    const raw = readJsonOrQuarantine(path, isPendingFile);
    const file = isPendingFile(raw) ? raw : emptyFile();
    const before = JSON.stringify(file);
    const result = change(file);
    if (JSON.stringify(file) !== before) {
      writeJsonAtomic(path, file, { mode: 0o600, dirMode: 0o700, trailingNewline: true });
    }
    return result;
  });
}

/** 항목을 올린다. 같은 회차를 다시 올리면 사람 답을 그대로 두고 회차가 바뀌면 답을 지운다 */
export function upsertHumanEyeCheck(
  input: HumanEyeCheckInput,
  opts: HumanEyeStoreOptions = {},
): HumanEyeCheck {
  return update(opts, (file) => {
    const id = humanEyeCheckId(input.sessionId);
    const found = file.items.find((i) => i.id === id);
    const kept = found?.requestedAt === input.requestedAt ? found : undefined;
    const { sessionId, repoRoot, worktreePath, branch, acIds, criteria, requestedAt } = input;
    const item: HumanEyeCheck = {
      id,
      sessionId,
      repoRoot,
      worktreePath,
      ...(branch !== undefined ? { branch } : {}),
      acIds,
      criteria,
      createdAt: found?.createdAt ?? new Date().toISOString(),
      requestedAt,
      ...(kept?.answer !== undefined ? { answer: kept.answer } : {}),
      ...(kept?.answeredAt !== undefined ? { answeredAt: kept.answeredAt } : {}),
      ...(kept?.confirmedCommit !== undefined ? { confirmedCommit: kept.confirmedCommit } : {}),
    };
    file.items = found ? file.items.map((i) => (i.id === id ? item : i)) : [...file.items, item];
    return item;
  });
}

function isAnswerable(item: HumanEyeCheck): boolean {
  return item.answer === undefined && !item.expired;
}

export interface ListHumanEyeOptions extends HumanEyeStoreOptions {
  /** 지금 답할 수 있는 것만 */
  unansweredOnly?: boolean;
}

/** 먼저 올라온 것이 앞에 온다. 파일이 깨졌으면 옮기지 않고 던진다 */
export function listHumanEyeChecks(opts: ListHumanEyeOptions = {}): HumanEyeCheck[] {
  const { items } = readFile(humanEyeChecksPath(opts));
  return opts.unansweredOnly ? items.filter(isAnswerable) : items;
}

/** 이 세션의 항목. 없으면 undefined, 파일이 깨졌으면 옮기지 않고 던진다 */
export function getHumanEyeCheckBySession(
  sessionId: string,
  opts: HumanEyeStoreOptions = {},
): HumanEyeCheck | undefined {
  return listHumanEyeChecks(opts).find((i) => i.sessionId === sessionId);
}

/** 사람 답을 적는다. 없는 id거나 이미 답했거나 만료된 항목이면 HumanEyeCheckNotFoundError를 던진다 */
export function answerHumanEyeCheck(
  id: string,
  answer: HumanEyeAnswer,
  at: { answeredAt: string; confirmedCommit?: string },
  opts: HumanEyeStoreOptions = {},
): HumanEyeCheck {
  return update(opts, (file) => {
    const found = file.items.find((i) => i.id === id);
    if (!found || !isAnswerable(found)) throw new HumanEyeCheckNotFoundError(id);
    const item: HumanEyeCheck = {
      ...found,
      answer,
      answeredAt: at.answeredAt,
      ...(at.confirmedCommit !== undefined ? { confirmedCommit: at.confirmedCommit } : {}),
    };
    file.items = file.items.map((i) => (i.id === id ? item : i));
    return item;
  });
}

/**
 * 이 세션의 항목을 지운다. 승인을 세션에 반영했거나 평가가 사람 확인 없이 성공했을 때 부른다.
 * 거절된 항목은 다음 평가가 다시 올릴 때까지 남겨 머지를 막는다
 */
export function closeHumanEyeCheck(sessionId: string, opts: HumanEyeStoreOptions = {}): void {
  if (!existsSync(humanEyeChecksPath(opts))) return;
  update(opts, (file) => {
    file.items = file.items.filter((i) => i.sessionId !== sessionId);
  });
}

/** 새 평가가 시작되면 앞 회차의 질문과 승인을 무효로 한다. 거절은 새 평가에서 승인받을 때까지 남긴다 */
export function expireHumanEyeCheck(sessionId: string, opts: HumanEyeStoreOptions = {}): void {
  if (!existsSync(humanEyeChecksPath(opts))) return;
  update(opts, (file) => {
    file.items = file.items.map((item) => {
      if (item.sessionId !== sessionId || item.answer === 'rejected') return item;
      const { answer: _answer, answeredAt: _at, confirmedCommit: _commit, ...asked } = item;
      return { ...asked, expired: true };
    });
  });
}

function oneLine(text: string): string {
  return printableCommand(text.replace(/\s+/g, ' ').trim());
}

/** 항목 하나를 사람에게 물을 결정으로 바꾼다. 어느 주문의 것인지는 컨덕터가 채운다 */
export function humanEyeDecision(item: HumanEyeCheck): Decision {
  const targets = item.acIds.map((id, i) => `${id} ${oneLine(item.criteria[i] ?? '')}`.trim());
  const branch = item.branch === undefined ? '' : `, 브랜치 ${oneLine(item.branch)}`;
  return {
    id: item.id,
    kind: 'human-eye-check',
    question: `다음 항목을 직접 눈으로 보고 맞는지 확인하셨나요? ${targets.join(' / ')} (작업 폴더 ${oneLine(item.worktreePath)}${branch}) 승인하면 모두 맞다고 기록해 평가를 끝낼 수 있어요. 거절하면 모두 다시 고칠 목록에 올라가고 머지는 계속 막혀요.`,
    options: [
      { id: 'approve', label: '봤고 맞아요' },
      { id: 'reject', label: '아니에요' },
    ],
    owner: null,
    onAnswer: {
      approve: { name: 'confirm-human-eye', args: { id: item.id } },
      reject: { name: 'reject-human-eye', args: { id: item.id } },
    },
  };
}
