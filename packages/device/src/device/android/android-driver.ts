import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import type { CleanupRegistrar, TrackedResource } from '../cleanup.js';
import type {
  Capability,
  DeviceQuery,
  DndReading,
  DndState,
  Driver,
  SendResult,
} from '../driver.js';
import { LocalTransportError } from '../local-transport.js';
import {
  ABORTED,
  DeviceError,
  type Device,
  type FailReason,
  type Point,
  type ScreenSize,
  type ScreenTree,
} from '../types.js';
import {
  ADB_STATE_MESSAGE,
  createAdbRunner,
  parseDeviceList,
  readOutput,
  sendFailureOf,
  sendResultOf,
  shellCommand,
  type AdbDeviceLine,
  type AdbResult,
  type AdbRunner,
} from './adb.js';
import { treeFromAdbDump, treeFromHelper, type HelperTree } from './tree-normalize.js';

const DEFAULT_SWIPE_MS = 300;
const LAUNCH_TIMEOUT_MS = 30_000;
const KEYCODE_BACK = '4';
const CAPTURE_FILE_MODE = 0o600;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const REMOTE_TEMP_DIR = '/data/local/tmp';

/** settings의 zen_mode 값 순서대로 set_dnd에 넘기는 이름 */
const DND_MODES = ['off', 'priority', 'none', 'alarms'] as const;
/** none은 앱 소리까지 끄므로 기본으로 쓰지 않는다 */
const DEFAULT_DND_MODE = 'priority';

/** 기기에서 도는 보조 앱과 맺은 세션 */
export interface AndroidHelper {
  /** 세션이 살아 있는지 본다. 조작을 보내기 전에 불러서 끊긴 세션에 보내는 일을 막는다 */
  ping(): Promise<void>;
  readTree(): Promise<HelperTree>;
  /** 거절이나 끊김은 LocalTransportError로 던진다 */
  inputText(text: string): Promise<void>;
  close(): Promise<void>;
}

export type HelperConnection =
  | { connected: true; helper: AndroidHelper }
  | { connected: false; reason: string };

/** 보조 앱을 쓰는 자리. 깔려 있지 않으면 던지지 않고 이유를 돌려준다 */
export interface AndroidHelperPort {
  connect(deviceId: string): Promise<HelperConnection>;
}

/**
 * cleanup은 기기에 만든 임시 파일과 보조 앱 세션을 등록할 자리다.
 * 보조 앱 세션은 등록하지 않으면 닫을 곳이 없어서 보조 앱을 쓰면 꼭 받는다.
 */
export type AndroidDriverOptions = { adb?: AdbRunner; signal?: AbortSignal } & (
  | { helper?: undefined; cleanup?: CleanupRegistrar }
  | { helper: AndroidHelperPort; cleanup: CleanupRegistrar }
);

interface HelperSession {
  helper: AndroidHelper;
  resource: TrackedResource;
}

const STATE_DETAIL: Record<string, string> = {
  ...ADB_STATE_MESSAGE,
  'no permissions': '이 컴퓨터에서 기기에 접근할 권한이 없어요',
};

function notSent(code: FailReason['code'], message: string): SendResult {
  return { status: 'not_sent', failReason: { code, message } };
}

function unknown(message: string): SendResult {
  return { status: 'unknown', failReason: { code: 'failed', message } };
}

function abortedBeforeSend(): SendResult {
  return { status: 'not_sent', failReason: ABORTED };
}

function isScreenPoint({ x, y }: Point): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0;
}

function pixel(value: number): string {
  return String(Math.round(value));
}

export class AndroidDriver implements Driver {
  readonly kind = 'android-adb';
  readonly platform = 'android';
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
    'dnd',
  ]);

  private readonly adb: AdbRunner;
  private readonly helper: { port: AndroidHelperPort; cleanup: CleanupRegistrar } | undefined;
  private readonly cleanup: CleanupRegistrar | undefined;
  private readonly signal: AbortSignal | undefined;
  private readonly sessions = new Map<string, HelperSession>();
  /** 보조 앱으로 못 읽은 기기. 화면을 읽을 때마다 연결을 다시 기다리지 않게 adb로 바로 읽는다 */
  private readonly readsWithAdb = new Set<string>();

  constructor(options: AndroidDriverOptions = {}) {
    this.adb = options.adb ?? createAdbRunner();
    this.helper = options.helper && { port: options.helper, cleanup: options.cleanup };
    this.cleanup = options.cleanup;
    this.signal = options.signal;
  }

  async listDevices({ deviceId, kind }: DeviceQuery = {}): Promise<Device[]> {
    if (kind === 'simulator') return [];
    const output = readOutput(await this.adb.run(['devices', '-l']), '기기 목록을 읽다가');
    const lines = parseDeviceList(output).filter(
      ({ serial }) => deviceId === undefined || serial === deviceId,
    );
    return Promise.all(lines.map((line) => this.describe(line)));
  }

  async readScreen(deviceId: string): Promise<ScreenTree> {
    if (this.readsWithAdb.has(deviceId)) return this.dumpScreen(deviceId);
    const session = await this.openHelper(deviceId);
    if (session.connected) {
      try {
        return treeFromHelper(await session.helper.readTree());
      } catch (e) {
        log(`보조 앱으로 화면을 못 읽어서 adb로 읽어요 (${errorMessage(e)})`);
        // 보조 앱이 접근성 연결을 쥐고 있으면 uiautomator 덤프가 실패한다
        await this.closeHelper(deviceId);
        this.readsWithAdb.add(deviceId);
      }
    }
    return this.dumpScreen(deviceId);
  }

  tap(deviceId: string, point: Point): Promise<SendResult> {
    if (!isScreenPoint(point))
      return Promise.resolve(notSent('invalid_input', '좌표가 잘못됐어요'));
    return this.send(deviceId, ['input', 'tap', pixel(point.x), pixel(point.y)]);
  }

  async inputText(deviceId: string, text: string): Promise<SendResult> {
    if (text === '') return notSent('invalid_input', '입력할 글이 비어 있어요');

    let session: HelperConnection;
    try {
      session = await this.openHelper(deviceId, { mustBeAlive: true });
    } catch (e) {
      return { ...sendFailureOf(e), status: 'not_sent' };
    }
    if (session.connected) {
      if (this.signal?.aborted) return abortedBeforeSend();
      try {
        await session.helper.inputText(text);
        return { status: 'done' };
      } catch (e) {
        return helperFailure(e);
      }
    }
    // adb의 input text는 키를 하나씩 눌러서 키보드에 없는 글자를 못 넣는다.
    // 줄바꿈은 Enter 키가 되어 검색이나 전송이 눌릴 수 있어 함께 막는다
    if (!/^[\x20-\x7e]+$/.test(text)) {
      return notSent(
        'helper_required',
        `한글, 이모지, 줄바꿈은 보조 앱이 있어야 입력할 수 있어요. ${session.reason}`,
      );
    }
    // input text는 %s를 공백으로 바꾼다. 원래 글에 있던 %s는 나눠 보내야 그대로 들어간다
    const pieces = text
      .split(/(?<=%)(?=s)/)
      .map((piece) => shellCommand(['input', 'text', piece.replaceAll(' ', '%s')]));
    // 입력할 글이 이 컴퓨터의 프로세스 목록에 남지 않게 표준 입력으로 넘긴다
    const script = pieces.map((piece) => `${piece} </dev/null`).join(' && ');
    if (this.signal?.aborted) return abortedBeforeSend();
    return this.attempt(() =>
      this.adb.run(['-s', deviceId, 'shell', 'sh'], { stdin: `${script}\n` }),
    );
  }

  swipe(
    deviceId: string,
    from: Point,
    to: Point,
    durationMs: number = DEFAULT_SWIPE_MS,
  ): Promise<SendResult> {
    if (!isScreenPoint(from) || !isScreenPoint(to) || !(durationMs > 0)) {
      return Promise.resolve(notSent('invalid_input', '스와이프 좌표나 시간이 잘못됐어요'));
    }
    const numbers = [from.x, from.y, to.x, to.y, durationMs].map(pixel);
    return this.send(deviceId, ['input', 'swipe', ...numbers]);
  }

  back(deviceId: string): Promise<SendResult> {
    return this.send(deviceId, ['input', 'keyevent', KEYCODE_BACK]);
  }

  async launchApp(deviceId: string, appId: string): Promise<SendResult> {
    if (!/^[A-Za-z]\w*(\.\w+)+$/.test(appId)) {
      return notSent('invalid_input', `앱 패키지 이름이 아니에요: ${appId}`);
    }
    let component: string | undefined;
    try {
      const output = await this.prepare(`${appId} 앱 찾기`, () =>
        this.shell(
          deviceId,
          shellCommand([
            ...['cmd', 'package', 'query-activities', '--brief'],
            ...['-a', 'android.intent.action.MAIN'],
            ...['-c', 'android.intent.category.LAUNCHER', appId],
          ]),
          '앱을 찾다가',
        ),
      );
      component = output
        .split('\n')
        .map((line) => line.trim())
        .find((line) => line.startsWith(`${appId}/`));
    } catch (e) {
      // 여기까지는 읽기만 해서 시간이 지났어도 앱에는 아무것도 안 보냈다
      return { ...sendFailureOf(e), status: 'not_sent' };
    }
    if (!component) {
      return notSent('app_not_found', `${appId} 앱이 없거나 홈 화면에서 열 수 없는 앱이에요`);
    }
    if (this.signal?.aborted) return abortedBeforeSend();
    try {
      const result = await this.runShell(
        deviceId,
        shellCommand(['am', 'start', '-W', '-n', component]),
        LAUNCH_TIMEOUT_MS,
      );
      const output = `${result.stdout.toString('utf8')}\n${result.stderr}`;
      const refused = /^Error: .*$/m.exec(output);
      if (refused) return notSent('rejected', `앱을 못 열었어요 (${refused[0]})`);
      const sent = sendResultOf(result);
      return /^Status: timeout$/m.test(output)
        ? { ...sent, warnings: ['앱이 아직 뜨는 중일 수 있어요. 화면을 다시 읽어 확인해 주세요'] }
        : sent;
    } catch (e) {
      return sendFailureOf(e);
    }
  }

  async capture(deviceId: string, outputPath: string): Promise<void> {
    const result = await this.adb.run(['-s', deviceId, 'exec-out', 'screencap', '-p']);
    readOutput(result, '화면을 캡처하다가');
    // 화면이 여럿인 기기는 PNG 앞에 경고 문장을 붙인다
    const start = result.stdout.indexOf(PNG_SIGNATURE);
    if (start < 0) throw new DeviceError('failed', '기기가 캡처 이미지를 안 돌려줬어요');
    try {
      await writeFile(outputPath, result.stdout.subarray(start), { mode: CAPTURE_FILE_MODE });
    } catch (e) {
      throw new DeviceError('failed', `캡처를 저장하지 못했어요 (${errorMessage(e)})`, {
        cause: e,
      });
    }
  }

  async readDnd(deviceId: string): Promise<DndReading> {
    // 도움말은 제대로 나와도 0이 아닌 값으로 끝난다
    const help = await this.shell(
      deviceId,
      'cmd notification help 2>&1; true',
      '방해 금지 지원 여부를 보다가',
    );
    if (!help.includes('set_dnd')) {
      return {
        supported: false,
        reason: '이 안드로이드 버전은 adb로 방해 금지를 바꿀 수 없어요',
      };
    }
    const mode = await this.readDndMode(deviceId);
    return { supported: true, state: { on: mode !== 'off', mode } };
  }

  async setDnd(deviceId: string, state: DndState): Promise<SendResult> {
    const wanted = state.on ? (state.mode ?? DEFAULT_DND_MODE) : 'off';
    if (!DND_MODES.some((mode) => mode === wanted)) {
      return notSent('invalid_input', `모르는 방해 금지 모드예요: ${wanted}`);
    }
    const sent = await this.send(deviceId, ['cmd', 'notification', 'set_dnd', wanted]);
    if (sent.status !== 'done') return sent;
    try {
      // set_dnd는 실패해도 0으로 끝난다
      const mode = await this.readDndMode(deviceId);
      if (mode === wanted) return sent;
      return unknown('명령은 보냈는데 기기의 방해 금지 설정이 그대로예요');
    } catch (e) {
      return unknown(`방해 금지가 바뀌었는지 못 읽었어요 (${errorMessage(e)})`);
    }
  }

  private async describe({ serial, state, model }: AdbDeviceLine): Promise<Device> {
    const looksEmulated = serial.startsWith('emulator-');
    const base = {
      id: serial,
      platform: 'android' as const,
      kind: looksEmulated ? ('emulator' as const) : ('real' as const),
      osVersion: null,
      name: model ?? serial,
    };
    if (state !== 'device') {
      const stateDetail = STATE_DETAIL[state] ?? `조작할 수 없는 상태예요 (${state})`;
      return { ...base, state: 'unavailable', stateDetail };
    }
    const properties = [
      'ro.build.version.release',
      'ro.product.model',
      'ro.boot.qemu.avd_name',
      'ro.kernel.qemu.avd_name',
      'ro.boot.qemu',
      'ro.kernel.qemu',
    ];
    try {
      const output = await this.shell(
        serial,
        properties.map((name) => `getprop ${name}`).join('; '),
        '기기 정보를 읽다가',
      );
      const [version, productModel, bootAvd, kernelAvd, bootQemu, kernelQemu] = output
        .split('\n')
        .map((line) => line.trim());
      const emulated = looksEmulated || bootQemu === '1' || kernelQemu === '1';
      return {
        ...base,
        kind: emulated ? 'emulator' : 'real',
        osVersion: version || null,
        name: bootAvd || kernelAvd || productModel || base.name,
        state: 'ready',
      };
    } catch (e) {
      // 한 대가 답하지 않아도 나머지 기기는 목록에 남긴다
      return { ...base, state: 'unavailable', stateDetail: errorMessage(e) };
    }
  }

  private dumpScreen(deviceId: string): Promise<ScreenTree> {
    const dump = (): Promise<ScreenTree> => this.dumpToTempFile(deviceId);
    return this.cleanup ? this.cleanup.open(`${deviceId}의 화면 덤프`, dump) : dump();
  }

  private async dumpToTempFile(deviceId: string): Promise<ScreenTree> {
    const path = `${REMOTE_TEMP_DIR}/gestalt-${randomUUID()}.xml`;
    let removed = false;
    const temp = this.track(`${deviceId}의 화면 덤프 ${path}`, async () => {
      if (!removed) await this.shell(deviceId, `rm -f ${path}`, '화면 덤프를 지우다가');
    });
    try {
      // 덤프가 실패해도 uiautomator는 0으로 끝난다. 파일이 없으면 cat이 실패한다
      const result = await this.runShell(
        deviceId,
        `wm size; uiautomator dump ${path} >&2; cat ${path}; code=$?; rm -f ${path}; exit $code`,
      );
      removed = result.code === 0;
      if (result.code !== 0 && /could not get idle state/i.test(result.stderr)) {
        throw new DeviceError(
          'failed',
          '화면이 계속 움직여서 못 읽었어요. 영상이나 애니메이션이 멈춘 뒤 다시 읽어 주세요',
        );
      }
      const output = readOutput(result, '화면을 읽다가');
      const xmlStart = output.indexOf('<?xml');
      return treeFromAdbDump(
        output.slice(Math.max(0, xmlStart)),
        parseScreenSize(output.slice(0, Math.max(0, xmlStart))),
      );
    } finally {
      await temp.release().catch((e: unknown) => {
        log(`기기에 남은 화면 덤프를 못 지웠어요 (${errorMessage(e)})`);
      });
    }
  }

  private async readDndMode(deviceId: string): Promise<string> {
    const output = await this.shell(
      deviceId,
      'settings get global zen_mode',
      '방해 금지 상태를 읽다가',
    );
    // 한 번도 안 바꾼 기기는 null을 돌려준다
    const value = output.trim() === 'null' ? 0 : Number(output.trim() || NaN);
    const mode = DND_MODES[value];
    if (!mode) {
      throw new DeviceError('failed', `방해 금지 상태를 알 수 없어요 (${output.trim()})`);
    }
    return mode;
  }

  /** 등록할 자리가 없으면 만든 메서드가 끝나기 전에 release를 불러 정리한다 */
  private track(label: string, release: () => Promise<void>): TrackedResource {
    return this.cleanup?.track(label, release) ?? { release };
  }

  /** 중단하면 준비가 끝나기를 기다려야 보내지 않았다는 답까지 결과에 실린다 */
  private prepare<T>(label: string, work: () => Promise<T>): Promise<T> {
    return this.cleanup ? this.cleanup.open(label, work) : work();
  }

  private async openHelper(
    deviceId: string,
    { mustBeAlive = false } = {},
  ): Promise<HelperConnection> {
    if (!this.helper) return { connected: false, reason: '보조 앱을 쓰지 않는 설정이에요' };

    const existing = this.sessions.get(deviceId);
    if (existing) {
      if (!mustBeAlive) return { connected: true, helper: existing.helper };
      try {
        await existing.helper.ping();
        return { connected: true, helper: existing.helper };
      } catch (e) {
        log(`보조 앱이 답하지 않아 다시 연결해요 (${errorMessage(e)})`);
        await this.closeHelper(deviceId);
      }
    }

    const { port, cleanup } = this.helper;
    const label = `${deviceId}의 보조 앱 세션`;
    return cleanup.open(label, async () => {
      let connection: HelperConnection;
      try {
        connection = await port.connect(deviceId);
      } catch (e) {
        const reason = `보조 앱에 연결하지 못했어요 (${errorMessage(e)})`;
        log(reason);
        this.readsWithAdb.add(deviceId);
        return { connected: false, reason };
      }
      if (connection.connected) {
        const { helper } = connection;
        const resource = cleanup.track(label, () => helper.close());
        this.sessions.set(deviceId, { helper, resource });
        this.readsWithAdb.delete(deviceId);
      } else {
        log(`보조 앱 없이 adb로 조작해요 (${connection.reason})`);
        this.readsWithAdb.add(deviceId);
      }
      return connection;
    });
  }

  private async closeHelper(deviceId: string): Promise<void> {
    const session = this.sessions.get(deviceId);
    this.sessions.delete(deviceId);
    await session?.resource.release().catch((e: unknown) => {
      log(`보조 앱 세션을 못 닫았어요 (${errorMessage(e)})`);
    });
  }

  private runShell(deviceId: string, script: string, timeoutMs?: number) {
    return this.adb.run(['-s', deviceId, 'shell', script], timeoutMs ? { timeoutMs } : {});
  }

  private async shell(deviceId: string, script: string, doing: string): Promise<string> {
    return readOutput(await this.runShell(deviceId, script), doing);
  }

  private send(deviceId: string, argv: readonly string[]): Promise<SendResult> {
    return this.attempt(() => this.runShell(deviceId, shellCommand(argv)));
  }

  private async attempt(command: () => Promise<AdbResult>): Promise<SendResult> {
    try {
      return sendResultOf(await command());
    } catch (e) {
      return sendFailureOf(e);
    }
  }
}

/** 사용자가 해상도를 바꿨으면 Override가 좌표 기준이다 */
function parseScreenSize(output: string): ScreenSize {
  const match =
    /Override size: (\d+)x(\d+)/.exec(output) ?? /Physical size: (\d+)x(\d+)/.exec(output);
  if (!match) throw new DeviceError('failed', '화면 크기를 못 읽었어요');
  return { width: Number(match[1]), height: Number(match[2]) };
}

function helperFailure(error: unknown): SendResult {
  if (!(error instanceof LocalTransportError)) throw error;
  if (error.mayHaveRun) {
    return {
      status: 'unknown',
      failReason: {
        code: error.code === 'timeout' ? 'timeout' : 'connection_failed',
        message: `보조 앱이 입력했는지 알 수 없어요 (${error.message})`,
      },
    };
  }
  return notSent('rejected', `보조 앱이 입력하지 못했어요 (${error.message})`);
}
