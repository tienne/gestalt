import { writeFile } from 'node:fs/promises';
import type {
  Capability,
  DeviceQuery,
  DndReading,
  DndState,
  Driver,
  SendResult,
} from '#device/device/driver.js';
import type { Device, Platform, Point, ScreenTree } from '#device/device/types.js';

type DriverMethod = {
  [K in keyof Driver]: Driver[K] extends (...args: never[]) => unknown ? K : never;
}[keyof Driver];

export interface FakeDriverOptions {
  platform?: Platform;
  devices?: Device[];
  screen?: ScreenTree;
  /** 조작이 돌려줄 결과. 안 주면 done */
  sendResult?: SendResult;
  dnd?: DndState;
  /** 주면 방해 금지를 지원하지 못하는 드라이버처럼 군다 */
  dndUnsupportedReason?: string;
}

const EMPTY_SCREEN: ScreenTree = {
  elements: [],
  screenSize: { width: 1080, height: 2400 },
  orientation: 'portrait',
  foregroundApp: null,
  source: 'adb',
};

/** 부른 순서와 인자를 calls에 남긴다 */
export class FakeDriver implements Driver {
  readonly kind = 'fake';
  readonly platform: Platform;
  readonly priority = 0;
  readonly capabilities: ReadonlySet<Capability>;
  readonly calls: { method: DriverMethod; args: unknown[] }[] = [];
  screen: ScreenTree;
  dnd: DndState;
  sendResult: SendResult;
  /** 방해 금지를 바꾸는 명령이 도는 사이에 일어나는 일 */
  beforeSetDnd: (() => Promise<void>) | undefined;
  /** 방해 금지를 읽은 뒤 답이 돌아오기 전에 일어나는 일 */
  afterReadDnd: (() => Promise<void>) | undefined;

  constructor(private readonly options: FakeDriverOptions = {}) {
    this.platform = options.platform ?? 'android';
    this.screen = options.screen ?? EMPTY_SCREEN;
    this.dnd = options.dnd ?? { on: false };
    this.sendResult = options.sendResult ?? { status: 'done' };
    const capabilities: Capability[] = [
      'list_devices',
      'read_screen',
      'tap',
      'input_text',
      'swipe',
      'back',
      'launch_app',
      'capture',
    ];
    if (options.dndUnsupportedReason === undefined) capabilities.push('dnd');
    this.capabilities = new Set(capabilities);
  }

  callCount(method: DriverMethod): number {
    return this.calls.filter((c) => c.method === method).length;
  }

  async listDevices(query: DeviceQuery = {}): Promise<Device[]> {
    this.record('listDevices', query);
    const { deviceId } = query;
    const devices = this.options.devices ?? [];
    return deviceId === undefined ? devices : devices.filter(({ id }) => id === deviceId);
  }

  async readScreen(deviceId: string, _timeoutMs?: number): Promise<ScreenTree> {
    this.record('readScreen', deviceId);
    return this.screen;
  }

  async tap(deviceId: string, point: Point): Promise<SendResult> {
    return this.send('tap', deviceId, point);
  }

  async inputText(deviceId: string, text: string): Promise<SendResult> {
    return this.send('inputText', deviceId, text);
  }

  async swipe(deviceId: string, from: Point, to: Point, durationMs?: number): Promise<SendResult> {
    return this.send('swipe', deviceId, from, to, durationMs);
  }

  async back(deviceId: string): Promise<SendResult> {
    return this.send('back', deviceId);
  }

  async launchApp(deviceId: string, appId: string): Promise<SendResult> {
    return this.send('launchApp', deviceId, appId);
  }

  async capture(deviceId: string, outputPath: string): Promise<void> {
    this.record('capture', deviceId, outputPath);
    await writeFile(outputPath, 'fake-png');
  }

  async readDnd(deviceId: string): Promise<DndReading> {
    this.record('readDnd', deviceId);
    const reason = this.options.dndUnsupportedReason;
    if (reason !== undefined) return { supported: false, reason };
    const state = { ...this.dnd };
    await this.afterReadDnd?.();
    return { supported: true, state };
  }

  async setDnd(deviceId: string, state: DndState): Promise<SendResult> {
    const result = this.send('setDnd', deviceId, state);
    await this.beforeSetDnd?.();
    if (result.status === 'done') this.dnd = { ...state };
    return result;
  }

  private send(method: DriverMethod, ...args: unknown[]): SendResult {
    this.record(method, ...args);
    return { ...this.sendResult };
  }

  private record(method: DriverMethod, ...args: unknown[]): void {
    this.calls.push({ method, args });
  }
}
