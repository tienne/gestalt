import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPlainObject } from '#core/core/json-file.js';
import { runCommand, type CommandRunner } from '../command.js';
import { DeviceError, type Device } from '../types.js';
import { runXcodeTool, type Xcode } from './xcode.js';

function parseJson(text: string, tool: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text);
    if (isPlainObject(parsed)) return parsed;
  } catch {
    // 아래에서 같은 오류로 던진다
  }
  throw new DeviceError('failed', `${tool} 출력을 읽지 못했어요`);
}

function section(value: unknown, key: string): Record<string, unknown> {
  const found = isPlainObject(value) ? value[key] : undefined;
  return isPlainObject(found) ? found : {};
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** 쓸 수 있는 iOS 시뮬레이터 전부. 꺼져 있는 것도 unavailable로 들어 있다 */
export async function listSimulators(
  xcode: Xcode,
  run: CommandRunner = runCommand,
): Promise<Device[]> {
  const output = await runXcodeTool(xcode, 'simctl', ['list', 'devices', '--json'], run);
  const byRuntime = section(parseJson(output, 'simctl'), 'devices');
  return Object.entries(byRuntime).flatMap(([runtime, simulators]) => {
    const osVersion = /\.iOS-([\d-]+)$/.exec(runtime)?.[1]?.replaceAll('-', '.');
    if (osVersion === undefined || !Array.isArray(simulators)) return [];
    return simulators.filter(isPlainObject).flatMap((simulator): Device[] => {
      const id = text(simulator['udid']);
      if (id === null || simulator['isAvailable'] === false) return [];
      const booted = simulator['state'] === 'Booted';
      return [
        {
          id,
          platform: 'ios',
          kind: 'simulator',
          osVersion,
          name: text(simulator['name']) ?? id,
          state: booted ? 'ready' : 'unavailable',
          ...(!booted && { stateDetail: '시뮬레이터가 켜져 있지 않아요' }),
        },
      ];
    });
  });
}

function unavailableReason(device: Record<string, unknown>): string | null {
  const connection = section(device, 'connectionProperties');
  if (connection['pairingState'] !== 'paired') {
    return '기기에서 이 컴퓨터를 신뢰한다고 눌러 주세요';
  }
  if (connection['tunnelState'] === 'unavailable') return '기기를 연결하고 잠금을 풀어 주세요';
  if (section(device, 'deviceProperties')['developerModeStatus'] === 'disabled') {
    return '기기의 설정에서 개발자 모드를 켜 주세요';
  }
  return null;
}

/** 이 컴퓨터와 짝지은 적 있는 iPhone과 iPad 전부. 지금 못 쓰는 것은 이유가 들어 있다 */
export async function listRealDevices(
  xcode: Xcode,
  run: CommandRunner = runCommand,
): Promise<Device[]> {
  const dir = mkdtempSync(join(tmpdir(), 'gestalt-devicectl-'));
  // 사람이 읽는 출력은 형식이 바뀔 수 있다고 적혀 있어 파일로 받는 JSON만 읽는다
  const file = join(dir, `${randomUUID()}.json`);
  try {
    await runXcodeTool(xcode, 'devicectl', ['list', 'devices', '--json-output', file], run);
    const { devices } = section(parseJson(readFileSync(file, 'utf8'), 'devicectl'), 'result');
    if (!Array.isArray(devices)) return [];
    return devices.filter(isPlainObject).flatMap((device): Device[] => {
      const hardware = section(device, 'hardwareProperties');
      const id = text(hardware['udid']);
      if (id === null || !/^(iOS|iPadOS)$/.test(String(hardware['platform']))) return [];
      const properties = section(device, 'deviceProperties');
      const reason = unavailableReason(device);
      return [
        {
          id,
          platform: 'ios',
          kind: 'real',
          osVersion: text(properties['osVersionNumber']),
          name: text(properties['name']) ?? id,
          state: reason === null ? 'ready' : 'unavailable',
          ...(reason !== null && { stateDetail: reason }),
        },
      ];
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
