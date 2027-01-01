import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { errorMessage } from '#core/core/errors.js';
import { isPlainObject } from '#core/core/json-file.js';
import { log } from '#core/core/log.js';
import type { CleanupRegistrar } from '../cleanup.js';
import { runCommand, type CommandRunner } from '../command.js';
import type { Capability, DeviceQuery, DndReading, Driver, SendResult } from '../driver.js';
import { LocalTransportError } from '../local-transport.js';
import {
  ABORTED,
  DeviceError,
  type Device,
  type FailCode,
  type FailReason,
  type Point,
  type ScreenTree,
} from '../types.js';
import { listRealDevices, listSimulators, REAL_DEVICE_ID, SIMULATOR_ID } from './devices.js';
import { findBuiltRunner, RUNNER_STATE_MESSAGE, type RunnerTarget } from './runner-build.js';
import type { RunnerClient } from './runner-client.js';
import { RunnerConnector, stopRunnerSessions, type RunnerLaunch } from './runner-session.js';
import { treeFromRunner } from './runner-tree.js';
import { readIosSigningConfig } from './signing-config.js';
import { runsRunner } from './steps.js';
import { rememberXcode, runXcodeTool, type Xcode } from './xcode.js';

const CAPTURE_FILE_MODE = 0o600;
/** MCP 서버는 호출마다 드라이버를 새로 만들어서 드라이버 밖에 둔다 */
const findRecentXcode = rememberXcode();
const DND_UNSUPPORTED =
  'iOS는 제어 센터의 집중 모드를 다른 앱이 확실하게 바꿀 방법이 없어 gestalt가 방해 금지를 켜거나 끄지 않아요';

export interface IosRunnerDriverOptions {
  cleanup: CleanupRegistrar;
  signal?: AbortSignal;
  run?: CommandRunner;
  findXcode?: () => Promise<Xcode>;
  /** 러너에 잇는 자리. 테스트에서 바꾼다 */
  connector?: Pick<RunnerConnector, 'connect'>;
}

function notSent(code: FailCode, message: string): SendResult {
  return { status: 'not_sent', failReason: { code, message } };
}

function isScreenPoint({ x, y }: Point): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0;
}

function transportFailCode({ code }: LocalTransportError): FailCode {
  if (code === 'timeout' || code === 'unsupported') return code;
  if (code === 'internal') return 'failed';
  if (code === 'rejected' || code === 'bad_request') return 'rejected';
  return 'connection_failed';
}

/** 러너가 조작을 시작한 뒤 실패했으면 어디까지 됐는지 알 수 없다 */
function sendFailure(error: unknown): SendResult {
  if (!(error instanceof LocalTransportError)) throw error;
  const code = transportFailCode(error);
  if (!error.mayHaveRun) {
    return notSent(code, `iOS 러너가 조작하지 않았어요 (${error.message})`);
  }
  return {
    status: 'unknown',
    failReason: { code, message: `iOS 러너가 조작했는지 알 수 없어요 (${error.message})` },
  };
}

function readFailure(error: unknown, doing: string): DeviceError {
  if (error instanceof DeviceError) return error;
  const code = error instanceof LocalTransportError ? transportFailCode(error) : 'failed';
  return new DeviceError(code, `${doing} 못했어요 (${errorMessage(error)})`, { cause: error });
}

/** 시뮬레이터와 실기기에서 XCUITest 러너로 읽고 조작한다 */
export class IosRunnerDriver implements Driver {
  readonly kind = 'ios-runner';
  readonly platform = 'ios';
  readonly priority = 0;
  readonly capabilities: ReadonlySet<Capability> = new Set<Capability>([
    'list_devices',
    'read_screen',
    'tap',
    'input_text',
    'swipe',
    'back',
    'launch_app',
    'capture',
    // 못 바꾸지만 이유와 직접 켜 달라는 안내는 readDnd가 준다
    'dnd',
  ]);

  private readonly run: CommandRunner;
  private readonly connector: Pick<RunnerConnector, 'connect'>;
  private xcode: Promise<Xcode> | undefined;
  private readonly devices = new Map<string, Device>();
  private readonly clients = new Map<string, RunnerClient>();

  constructor(private readonly options: IosRunnerDriverOptions) {
    this.run = options.run ?? runCommand;
    this.connector = options.connector ?? new RunnerConnector(options);
  }

  supports(device: Device): boolean {
    return runsRunner(device);
  }

  async listDevices({ deviceId, kind }: DeviceQuery = {}): Promise<Device[]> {
    const mayBe = (wanted: RunnerTarget['kind'], id: RegExp): boolean =>
      (kind === undefined || kind === wanted) && (deviceId === undefined || id.test(deviceId));
    const sources = [
      ...(mayBe('simulator', SIMULATOR_ID) ? [listSimulators] : []),
      ...(mayBe('real', REAL_DEVICE_ID) ? [listRealDevices] : []),
    ];
    if (sources.length === 0) return [];
    const xcode = await this.findXcode();
    const lists = await Promise.allSettled(sources.map((list) => list(xcode, this.run)));
    const failures = lists.flatMap((list) => (list.status === 'rejected' ? [list.reason] : []));
    if (failures.length === lists.length) throw failures[0];
    for (const failure of failures) {
      log(`iOS 기기 일부를 못 찾았을 수 있어요 (${errorMessage(failure)})`);
    }
    const found = lists
      .flatMap((list) => (list.status === 'fulfilled' ? list.value : []))
      // 꺼진 시뮬레이터는 수십 개씩 있어서 콕 집어 물을 때만 알려준다
      .filter((device) =>
        deviceId === undefined
          ? device.kind !== 'simulator' || device.state === 'ready'
          : device.id === deviceId,
      );
    for (const device of found) this.devices.set(device.id, device);
    return found;
  }

  async readScreen(deviceId: string, timeoutMs?: number): Promise<ScreenTree> {
    try {
      const client = await this.connect(deviceId);
      return treeFromRunner(await client.readTree(timeoutMs));
    } catch (e) {
      throw readFailure(e, '화면을 읽지');
    }
  }

  async tap(deviceId: string, point: Point): Promise<SendResult> {
    if (!isScreenPoint(point)) return notSent('invalid_input', '좌표가 잘못됐어요');
    return this.send(deviceId, (client) => client.tap(point));
  }

  async inputText(deviceId: string, text: string): Promise<SendResult> {
    if (text === '') return notSent('invalid_input', '입력할 글이 비어 있어요');
    return this.send(deviceId, (client) => client.inputText(text));
  }

  async swipe(deviceId: string, from: Point, to: Point, durationMs?: number): Promise<SendResult> {
    const timeIsWrong = durationMs !== undefined && !(durationMs > 0);
    if (!isScreenPoint(from) || !isScreenPoint(to) || timeIsWrong) {
      return notSent('invalid_input', '스와이프 좌표나 시간이 잘못됐어요');
    }
    return this.send(deviceId, (client) => client.swipe(from, to, durationMs));
  }

  async back(deviceId: string): Promise<SendResult> {
    return this.send(deviceId, (client) => client.back());
  }

  async prepareForBack(deviceId: string): Promise<FailReason | undefined> {
    try {
      await this.connect(deviceId);
      return undefined;
    } catch (e) {
      return readFailure(e, 'iOS 러너에 연결하지').failReason;
    }
  }

  async launchApp(deviceId: string, appId: string): Promise<SendResult> {
    if (!/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(appId)) {
      return notSent('invalid_input', `앱의 번들 ID가 아니에요: ${appId}`);
    }
    try {
      const { kind } = await this.describe(deviceId);
      // 러너가 앱이 없는지 알 수 있는 건 시뮬레이터뿐이다
      const missing = kind === 'real' && !(await this.isInstalled(deviceId, appId));
      if (missing) return notSent('app_not_found', `${appId} 앱이 기기에 없어요`);
    } catch (e) {
      // 여기까지는 읽기만 했다
      return { status: 'not_sent', failReason: readFailure(e, '앱을 찾지').failReason };
    }
    const sent = await this.send(deviceId, (client) => client.launchApp(appId));
    return sent.status === 'not_sent' && sent.failReason?.code === 'rejected'
      ? notSent('app_not_found', `${appId} 앱이 기기에 없어요`)
      : sent;
  }

  async capture(deviceId: string, outputPath: string): Promise<void> {
    try {
      const client = await this.connect(deviceId);
      await writeFile(outputPath, await client.capture(), { mode: CAPTURE_FILE_MODE });
    } catch (e) {
      throw readFailure(e, '화면을 캡처하지');
    }
  }

  async readDnd(): Promise<DndReading> {
    return { supported: false, reason: DND_UNSUPPORTED };
  }

  async setDnd(): Promise<SendResult> {
    return notSent('unsupported', DND_UNSUPPORTED);
  }

  closeSessions(query?: DeviceQuery): Promise<string[]> {
    return stopRunnerSessions(query);
  }

  private findXcode(): Promise<Xcode> {
    this.xcode ??= (this.options.findXcode ?? findRecentXcode)();
    return this.xcode;
  }

  private async describe(deviceId: string): Promise<Device> {
    const known = this.devices.get(deviceId) ?? (await this.listDevices({ deviceId }))[0];
    if (known) return known;
    throw new DeviceError('device_not_found', `iOS 기기를 못 찾았어요: ${deviceId}`);
  }

  private async connect(deviceId: string): Promise<RunnerClient> {
    const existing = this.clients.get(deviceId);
    if (existing) return existing;
    const client = await this.connector.connect(await this.prepareLaunch(deviceId));
    this.clients.set(deviceId, client);
    return client;
  }

  private async prepareLaunch(deviceId: string): Promise<RunnerLaunch> {
    const [xcode, device] = [await this.findXcode(), await this.describe(deviceId)];
    const kind = device.kind === 'simulator' ? 'simulator' : 'real';
    const runner = findBuiltRunner(xcode, this.targetOf(kind, deviceId));
    if (runner.state === 'current') {
      return { xcode, kind, deviceId, xctestrun: runner.built.xctestrun };
    }
    throw new DeviceError(
      'helper_required',
      `${RUNNER_STATE_MESSAGE[runner.state]}. device setup을 하면 쓸 수 있어요`,
    );
  }

  private targetOf(kind: RunnerTarget['kind'], deviceId: string): RunnerTarget {
    if (kind === 'simulator') return { kind };
    const signing = readIosSigningConfig();
    if (signing.appId !== null) return { kind, deviceId, signing };
    throw new DeviceError(
      'helper_required',
      '실기기용 러너를 아직 안 만들었어요. device setup을 하면 쓸 수 있어요',
    );
  }

  private async isInstalled(deviceId: string, appId: string): Promise<boolean> {
    const dir = mkdtempSync(join(tmpdir(), 'gestalt-devicectl-'));
    const file = join(dir, `${randomUUID()}.json`);
    try {
      await runXcodeTool(
        await this.findXcode(),
        'devicectl',
        [
          ...['device', 'info', 'apps', '--device', deviceId],
          ...['--bundle-id', appId, '--include-all-apps', '--json-output', file],
        ],
        this.run,
      );
      const output: unknown = JSON.parse(readFileSync(file, 'utf8'));
      const result = isPlainObject(output) ? output['result'] : undefined;
      const apps = isPlainObject(result) ? result['apps'] : undefined;
      if (!Array.isArray(apps)) throw new Error('devicectl이 앱 목록을 안 돌려줬어요');
      return apps.some((app) => isPlainObject(app) && app['bundleIdentifier'] === appId);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  private async send(
    deviceId: string,
    request: (client: RunnerClient) => Promise<void>,
  ): Promise<SendResult> {
    let client: RunnerClient;
    try {
      client = await this.connect(deviceId);
    } catch (e) {
      return { status: 'not_sent', failReason: readFailure(e, 'iOS 러너에 연결하지').failReason };
    }
    if (this.options.signal?.aborted) return { status: 'not_sent', failReason: ABORTED };
    try {
      await request(client);
      return { status: 'done' };
    } catch (e) {
      return sendFailure(e);
    }
  }
}
