import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { withFileLock } from '#core/core/file-lock.js';
import { gestaltPath } from '#core/core/home.js';
import { isPlainObject, readJsonOrQuarantine, writeJsonAtomic } from '#core/core/json-file.js';
import { isProcessAlive } from '#core/core/process.js';
import type { CleanupRegistrar } from './cleanup.js';
import type { DndReading, DndState, Driver, SendResult } from './driver.js';
import { DeviceError, type ActionStatus, type FailReason } from './types.js';

export interface DndResult {
  status: ActionStatus;
  /** 동작 뒤의 상태. 읽지 못했으면 없다 */
  state?: DndState;
  warnings: string[];
  failReason?: FailReason;
}

export interface TurnOnDndOptions {
  /**
   * 이 옵션을 준 작업이 모두 끝날 때 켜기 전 상태로 되돌린다.
   * 이 옵션 없이 켠 것이 있으면 turnOffDnd를 부를 때까지 켜 둔다.
   */
  cleanup?: CleanupRegistrar;
}

interface DndOwner {
  id: string;
  pid: number;
}

interface DndRecord {
  before: DndState;
  /** 끝날 때 되돌리기로 한 작업들. 마지막 작업이 되돌린다 */
  owners: DndOwner[];
  /** cleanup 없이 켠 적이 있으면 작업이 끝나도 켜 둔다 */
  pinned: boolean;
}

function isDndRecord(value: unknown): value is DndRecord {
  if (!isPlainObject(value) || !isPlainObject(value['before'])) return false;
  const { on, mode } = value['before'];
  const { owners, pinned } = value;
  return (
    typeof on === 'boolean' &&
    (mode === undefined || typeof mode === 'string') &&
    typeof pinned === 'boolean' &&
    Array.isArray(owners) &&
    owners.every(
      (owner: unknown) =>
        isPlainObject(owner) && typeof owner['id'] === 'string' && typeof owner['pid'] === 'number',
    )
  );
}

/** CLI는 명령마다 프로세스가 끝나서 켜기 전 상태를 파일로 남긴다 */
function recordPath(driver: Driver, deviceId: string): string {
  const name = encodeURIComponent(`${driver.platform}:${deviceId}`);
  return gestaltPath('cache', 'device', 'dnd', `${name}.json`);
}

function readRecord(path: string): DndRecord | undefined {
  return readJsonOrQuarantine(path, isDndRecord) as DndRecord | undefined;
}

function writeRecord(path: string, record: DndRecord): void {
  writeJsonAtomic(path, record, { mode: 0o600, dirMode: 0o700 });
}

function lockRecord<T>(path: string, fn: () => T): T {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  return withFileLock(`${path}.lock`, fn, {
    busyMessage: '다른 작업이 방해 금지 기록을 쓰고 있어요. 잠시 뒤에 다시 해 주세요',
  });
}

function liveOwners(record: DndRecord): DndOwner[] {
  return record.owners.filter((owner) => isProcessAlive(owner.pid));
}

/** 켜기 전 상태를 남긴다. 다른 작업이 남긴 기록에 합쳤으면 합치기 전 기록을 돌려준다 */
function joinRecord(
  path: string,
  current: DndState,
  owner: DndOwner | null,
): DndRecord | undefined {
  return lockRecord(path, () => {
    const existing = readRecord(path);
    const owners = existing ? liveOwners(existing) : [];
    // 꺼져 있는데 켜는 중인 작업도 없으면 사람이 끈 것이라 지금 상태가 새 기준이다
    const joined = current.on || owners.length > 0 ? existing : undefined;
    writeRecord(path, {
      before: joined?.before ?? current,
      owners: owner ? [...owners, owner] : owners,
      pinned: owner === null || (joined?.pinned ?? false),
    });
    return joined;
  });
}

/** 기록에서 빠진다. 켜 둘 이유가 더 없어서 되돌려야 하면 true다 */
function leaveRecord(path: string, owner: DndOwner | null, { unpin = false } = {}): boolean {
  return lockRecord(path, () => {
    const record = readRecord(path);
    if (record === undefined) return false;
    const owners = liveOwners(record).filter(({ id }) => id !== owner?.id);
    const pinned = record.pinned && !unpin;
    writeRecord(path, { ...record, owners, pinned });
    return owners.length === 0 && !pinned;
  });
}

function sameState(a: DndState, b: DndState): boolean {
  if (a.on !== b.on) return false;
  return !a.on || a.mode === undefined || b.mode === undefined || a.mode === b.mode;
}

const MANUAL_GUIDE = {
  on: '기기 설정에서 방해 금지를 직접 켜 주세요',
  off: '기기 설정에서 방해 금지를 직접 꺼 주세요',
  status: '방해 금지 상태는 기기 설정에서 확인해 주세요',
} as const;

type DndAction = keyof typeof MANUAL_GUIDE;

function unsupported(action: DndAction, reason: string): DndResult {
  return {
    status: 'not_sent',
    warnings: [],
    failReason: {
      code: 'unsupported',
      message: `${reason.replace(/\.$/, '')}. ${MANUAL_GUIDE[action]}`,
    },
  };
}

function failed(status: ActionStatus, failReason: FailReason, warnings: string[] = []): DndResult {
  return { status, warnings, failReason };
}

function sendFailure(action: DndAction, sent: SendResult): DndResult {
  const reason = sent.failReason ?? {
    code: 'failed' as const,
    message: '방해 금지를 바꾸지 못했어요.',
  };
  if (reason.code === 'unsupported') return unsupported(action, reason.message);
  return failed(sent.status, reason, sent.warnings);
}

type ReadOutcome = { reading: DndReading } | { error: DndResult };

async function readState(driver: Driver, deviceId: string): Promise<ReadOutcome> {
  if (!driver.capabilities.has('dnd')) {
    return {
      reading: { supported: false, reason: `${driver.kind} 드라이버는 방해 금지를 못 바꿔요` },
    };
  }
  try {
    return { reading: await driver.readDnd(deviceId) };
  } catch (e) {
    if (e instanceof DeviceError) return { error: failed('not_sent', e.failReason) };
    throw e;
  }
}

export async function readDndStatus(driver: Driver, deviceId: string): Promise<DndResult> {
  const read = await readState(driver, deviceId);
  if ('error' in read) return read.error;
  if (!read.reading.supported) return unsupported('status', read.reading.reason);
  return { status: 'done', state: read.reading.state, warnings: [] };
}

/** 켜기 전 상태를 남기고 방해 금지를 켠다. 이미 켜져 있으면 모드를 바꾸지 않는다 */
export async function turnOnDnd(
  driver: Driver,
  deviceId: string,
  options: TurnOnDndOptions = {},
): Promise<DndResult> {
  const read = await readState(driver, deviceId);
  if ('error' in read) return read.error;
  if (!read.reading.supported) return unsupported('on', read.reading.reason);
  const current = read.reading.state;

  const { cleanup } = options;
  const turnOn = (): Promise<SendResult> => recordAndTurnOn(driver, deviceId, current, cleanup);
  const sent = await (cleanup ? cleanup.open('방해 금지 켜기', turnOn) : turnOn());
  if (sent.status !== 'done') return sendFailure('on', sent);
  if (current.on) return { status: 'done', state: current, warnings: [] };

  const after = await readDndStatus(driver, deviceId);
  if (after.status !== 'done') {
    return { status: 'unknown', warnings: sent.warnings ?? [], failReason: after.failReason };
  }
  if (!after.state?.on) {
    return failed('unknown', {
      code: 'rejected',
      message: '켜는 명령을 보냈는데 방해 금지가 여전히 꺼져 있어요. 기기에서 확인해 주세요.',
    });
  }
  return { status: 'done', state: after.state, warnings: sent.warnings ?? [] };
}

async function recordAndTurnOn(
  driver: Driver,
  deviceId: string,
  current: DndState,
  cleanup: CleanupRegistrar | undefined,
): Promise<SendResult> {
  const path = recordPath(driver, deviceId);
  const owner: DndOwner | null = cleanup ? { id: randomUUID(), pid: process.pid } : null;
  const joined = joinRecord(path, current, owner);

  if (!current.on) {
    const sent = await driver.setDnd(deviceId, { on: true });
    if (sent.status === 'not_sent') {
      const unpin = owner === null && !joined?.pinned;
      if (leaveRecord(path, owner, { unpin })) {
        // 켜는 명령을 보내는 사이에 다른 작업이 켜 두고 먼저 끝났으면 이쪽이 되돌린다
        const now = await readDndStatus(driver, deviceId);
        if (now.state?.on) await turnOffDnd(driver, deviceId);
        else if (now.state || !joined) rmSync(path, { force: true });
      }
      return sent;
    }
    // 켜졌는지 모를 때도 되돌려야 해서 unknown도 등록한다
    trackRestore(driver, deviceId, owner, cleanup);
    return sent;
  }
  trackRestore(driver, deviceId, owner, cleanup);
  return { status: 'done' };
}

function trackRestore(
  driver: Driver,
  deviceId: string,
  owner: DndOwner | null,
  cleanup: CleanupRegistrar | undefined,
): void {
  cleanup?.track('방해 금지 상태', async () => {
    if (!leaveRecord(recordPath(driver, deviceId), owner)) return;
    const restored = await turnOffDnd(driver, deviceId);
    if (restored.status !== 'done') {
      throw new Error(restored.failReason?.message ?? '방해 금지를 되돌리지 못했어요.');
    }
  });
}

/** 켜기 전 상태로 되돌린다. 원래 켜져 있었으면 켜진 채로 둔다 */
export async function turnOffDnd(driver: Driver, deviceId: string): Promise<DndResult> {
  const read = await readState(driver, deviceId);
  if ('error' in read) return read.error;
  if (!read.reading.supported) return unsupported('off', read.reading.reason);
  const current = read.reading.state;

  const path = recordPath(driver, deviceId);
  const record = readRecord(path);
  if (record === undefined) {
    if (!current.on) return { status: 'done', state: current, warnings: [] };
    return {
      ...failed('not_sent', {
        code: 'rejected',
        message: 'gestalt가 켠 기록이 없어서 그대로 뒀어요. 끄려면 기기 설정에서 직접 꺼 주세요.',
      }),
      state: current,
    };
  }

  const keptOn = record.before.on ? ['원래 켜져 있어서 켜진 채로 뒀어요.'] : [];
  if (sameState(current, record.before)) {
    rmSync(path, { force: true });
    return { status: 'done', state: current, warnings: keptOn };
  }

  const sent = await driver.setDnd(deviceId, record.before);
  if (sent.status !== 'done') return sendFailure('off', sent);
  const after = await readDndStatus(driver, deviceId);
  if (after.status !== 'done' || !after.state || !sameState(after.state, record.before)) {
    // 기록을 남겨 두어야 다음에 다시 되돌릴 수 있다
    return failed(
      'unknown',
      after.failReason ?? {
        code: 'rejected',
        message: '되돌리는 명령을 보냈는데 방해 금지 상태가 그대로예요. 기기에서 확인해 주세요.',
      },
    );
  }
  rmSync(path, { force: true });
  return { status: 'done', state: after.state, warnings: [...(sent.warnings ?? []), ...keptOn] };
}
