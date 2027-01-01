import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPlainObject } from '#core/core/json-file.js';
import { runCommand, type CommandRunner } from '../command.js';
import { DeviceError, type Device } from '../types.js';
import { runXcodeTool, type Xcode } from './xcode.js';

export const SIMULATOR_ID = /^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/i;
export const REAL_DEVICE_ID = /^([0-9A-F]{8}-[0-9A-F]{16}|[0-9A-F]{40})$/i;

function unreadable(tool: string, cause?: unknown): DeviceError {
  return new DeviceError('failed', `${tool} 출력을 읽지 못했어요`, { cause });
}

function parseJson(text: string, tool: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw unreadable(tool, cause);
  }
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
  const parsed = parseJson(output, 'simctl');
  const byRuntime = isPlainObject(parsed) ? parsed['devices'] : undefined;
  if (!isPlainObject(byRuntime)) throw unreadable('simctl');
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
  if (connection['transportType'] === 'localNetwork') {
    return '케이블로 연결해 주세요. Wi-Fi 연결은 아직 못 써요';
  }
  if (connection['tunnelState'] === 'unavailable') return '기기를 연결하고 잠금을 풀어 주세요';
  if (section(device, 'deviceProperties')['developerModeStatus'] === 'disabled') {
    return '기기의 설정에서 개발자 모드를 켜 주세요';
  }
  return null;
}

/** devicectl이 알려주는 iPhone과 iPad 가운데 시뮬레이터를 뺀 전부. 짝짓지 않았거나 지금 못 쓰는 것은 이유가 들어 있다 */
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
    if (!Array.isArray(devices)) throw unreadable('devicectl');
    return devices.filter(isPlainObject).flatMap((device): Device[] => {
      const hardware = section(device, 'hardwareProperties');
      const id = text(hardware['udid']);
      if (id === null || !/^(iOS|iPadOS)$/.test(String(hardware['platform']))) return [];
      // 시뮬레이터도 섞여 나온다. 연결이 끊긴 실기기는 reality가 없기도 해서 physical만 남기지 않는다
      if (hardware['reality'] === 'simulated') return [];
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
