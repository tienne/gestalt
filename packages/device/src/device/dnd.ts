import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { gestaltPath } from '#core/core/home.js';
import { isPlainObject, readJsonOrQuarantine, writeJsonAtomic } from '#core/core/json-file.js';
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
  /** 주면 작업이 끝날 때 켜기 전 상태로 되돌린다. 안 주면 turnOffDnd를 부를 때까지 켜 둔다 */
  cleanup?: CleanupRegistrar;
}

interface DndRecord {
  before: DndState;
}

function isDndRecord(value: unknown): value is DndRecord {
  if (!isPlainObject(value) || !isPlainObject(value['before'])) return false;
  const { on, mode } = value['before'];
  return typeof on === 'boolean' && (mode === undefined || typeof mode === 'string');
}

/** CLI는 명령마다 프로세스가 끝나서 켜기 전 상태를 파일로 남긴다 */
function recordPath(driver: Driver, deviceId: string): string {
  const name = encodeURIComponent(`${driver.platform}:${deviceId}`);
  return gestaltPath('cache', 'device', 'dnd', `${name}.json`);
}

function readRecord(path: string): DndRecord | undefined {
  return readJsonOrQuarantine(path, isDndRecord) as DndRecord | undefined;
}

/** 다른 프로세스가 먼저 남긴 기록이 있으면 덮지 않고 false를 돌려준다 */
function createRecord(path: string, record: DndRecord): boolean {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(path, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  }
}

function sameState(a: DndState, b: DndState): boolean {
  if (a.on !== b.on) return false;
  return !a.on || a.mode === undefined || b.mode === undefined || a.mode === b.mode;
}

function unsupported(reason: string): DndResult {
  return {
    status: 'not_sent',
    warnings: [],
    failReason: {
      code: 'unsupported',
      message: `${reason}. 기기 설정에서 방해 금지를 직접 켜 주세요`,
    },
  };
}

function failed(status: ActionStatus, failReason: FailReason, warnings: string[] = []): DndResult {
  return { status, warnings, failReason };
}

function sendFailure(sent: SendResult): DndResult {
  const reason = sent.failReason ?? {
    code: 'failed' as const,
    message: '방해 금지를 바꾸지 못했어요.',
  };
  if (reason.code === 'unsupported') return unsupported(reason.message);
  return failed(sent.status, reason, sent.warnings);
}

type ReadOutcome = { reading: DndReading } | { error: DndResult };

async function readState(driver: Driver, deviceId: string): Promise<ReadOutcome> {
  if (!driver.capabilities.has('dnd')) {
    return {
      reading: { supported: false, reason: `${driver.kind} 드라이버는 방해 금지를 못 바꿔요.` },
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
  if (!read.reading.supported) return unsupported(read.reading.reason);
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
  if (!read.reading.supported) return unsupported(read.reading.reason);
  const current = read.reading.state;

  const path = recordPath(driver, deviceId);
  const record: DndRecord = { before: current };
  let created = createRecord(path, record);
  if (!created) {
    const existing = readRecord(path);
    // 켜 둔 뒤에 사람이 껐거나 기록이 깨졌으면 지금 상태가 새 기준이다
    if (existing === undefined || !current.on) {
      writeJsonAtomic(path, record, { mode: 0o600, dirMode: 0o700 });
      created = true;
    }
  }
  // 기록을 만든 작업만 되돌린다. 다른 작업이 켜 둔 것을 먼저 끝난 쪽이 끄지 않게 한다
  const restoreAtEnd = (): void => {
    if (!created) return;
    options.cleanup?.track('방해 금지 상태', async () => {
      const restored = await turnOffDnd(driver, deviceId);
      if (restored.status !== 'done') {
        throw new Error(restored.failReason?.message ?? '방해 금지를 되돌리지 못했어요.');
      }
    });
  };
  if (current.on) {
    restoreAtEnd();
    return { status: 'done', state: current, warnings: [] };
  }

  const sent = await driver.setDnd(deviceId, { on: true });
  if (sent.status === 'not_sent') {
    rmSync(path, { force: true });
    return sendFailure(sent);
  }
  // 켜는 명령이 끝난 뒤에 등록해야 중단된 작업이 늦게 켠 것도 바로 되돌아간다
  restoreAtEnd();
  if (sent.status === 'unknown') return sendFailure(sent);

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

/** 켜기 전 상태로 되돌린다. 원래 켜져 있었으면 켜진 채로 둔다 */
export async function turnOffDnd(driver: Driver, deviceId: string): Promise<DndResult> {
  const read = await readState(driver, deviceId);
  if ('error' in read) return read.error;
  if (!read.reading.supported) return unsupported(read.reading.reason);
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
  if (sent.status !== 'done') return sendFailure(sent);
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
