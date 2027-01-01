import type {
  ActionStatus,
  ActionType,
  Device,
  DeviceKind,
  FailReason,
  Platform,
  Point,
  ScreenTree,
} from './types.js';

export type Capability = ActionType;

/** 조작을 보낸 결과. 화면을 다시 읽어 싣는 일은 공통 실행기가 한다 */
export interface SendResult {
  status: ActionStatus;
  failReason?: FailReason;
  warnings?: string[];
}

/** 찾는 기기를 좁히는 조건. 비어 있는 칸은 가리지 않는다 */
export interface DeviceQuery {
  deviceId?: string;
  kind?: DeviceKind;
}

export interface DndState {
  on: boolean;
  /** 드라이버만 아는 세부 모드. 되돌릴 때 받은 값을 그대로 넘긴다 */
  mode?: string;
}

export type DndReading =
  | { supported: true; state: DndState }
  | { supported: false; reason: string };

/**
 * 기기와 실제로 통신하는 쪽. 갈아끼울 수 있게 공통 코드는 이 계약만 본다.
 *
 * 읽기(listDevices, readScreen, capture, readDnd)는 실패하면 DeviceError를 던진다.
 * 조작은 던지지 않고 SendResult로 알린다. 보냈는지 모르는 상태를 호출하는 쪽이 놓치지 않게 하려는 것이다.
 * 드라이버는 스스로 조작을 다시 보내지 않는다.
 * 조작을 보내기 전에 준비가 필요하면 준비를 cleanup.open으로 감싸고 보내기 직전에 signal을 다시 본다.
 * 준비하는 사이에 중단됐는데 그대로 보내면 멈춘 작업이 기기를 바꾼다. 이때는 not_sent를 돌려준다.
 * setDnd는 정리할 때 켜기 전 상태로 되돌리는 데도 쓰여서 signal을 보지 않는다.
 */
export interface Driver {
  readonly kind: string;
  readonly platform: Platform;
  /** 같은 플랫폼에 여럿이면 큰 쪽을 먼저 쓴다 */
  readonly priority: number;
  readonly capabilities: ReadonlySet<Capability>;

  /** 이 기기를 맡을 수 있는지. 없으면 platform이 같은 기기를 모두 맡는다 */
  supports?(device: Device): boolean;

  /**
   * deviceId를 주면 그 기기만 본다. 지정하지 않은 기기에는 명령을 보내지 않는다.
   * kind는 필요 없는 도구를 안 부르려고 준다. 다른 종류가 섞여 나와도 호출하는 쪽이 거른다.
   */
  listDevices(query?: DeviceQuery): Promise<Device[]>;
  /** timeoutMs는 iOS에서 화면을 나눠 읽을 때 요청마다 남은 시간을 넘기는 데 쓴다 */
  readScreen(deviceId: string, timeoutMs?: number): Promise<ScreenTree>;
  tap(deviceId: string, point: Point): Promise<SendResult>;
  inputText(deviceId: string, text: string): Promise<SendResult>;
  swipe(deviceId: string, from: Point, to: Point, durationMs?: number): Promise<SendResult>;
  /** 뒤로 가기 전에 연결을 준비하고 연결하지 못하면 사유를 준다 */
  prepareForBack?(deviceId: string): Promise<FailReason | undefined>;
  back(deviceId: string): Promise<SendResult>;
  launchApp(deviceId: string, appId: string): Promise<SendResult>;
  /** 가리지 않은 PNG를 outputPath에 쓴다. 파일을 밖에 돌려줄지는 호출하는 쪽이 정한다 */
  capture(deviceId: string, outputPath: string): Promise<void>;
  readDnd(deviceId: string): Promise<DndReading>;
  /** mode 없이 on만 주면 드라이버가 정한 기본 방해 금지로 켠다 */
  setDnd(deviceId: string, state: DndState): Promise<SendResult>;
  /**
   * 명령이 끝나도 켜 두는 세션이 있는 드라이버만 둔다. 끈 기기의 id를 돌려준다.
   * 조건에 맞는 것만 끄고 조건이 없으면 gestalt가 켠 것을 모두 끈다.
   */
  closeSessions?(query?: DeviceQuery): Promise<string[]>;
}
