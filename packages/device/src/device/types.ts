export type Platform = 'android' | 'ios';

export type DeviceKind = 'real' | 'emulator' | 'simulator';

export interface Device {
  id: string;
  platform: Platform;
  kind: DeviceKind;
  /** 읽지 못했으면 null */
  osVersion: string | null;
  name: string;
  /** ready가 아니면 붙어 있어도 조작할 수 없다. 이유는 stateDetail에 있다 */
  state: 'ready' | 'unavailable';
  stateDetail?: string;
}

/** 화면 기준 좌표. 지금 방향의 왼쪽 위가 0,0이고 단위는 ScreenTree.screenSize와 같다 */
export interface Point {
  x: number;
  y: number;
}

export interface Frame extends Point {
  width: number;
  height: number;
}

export interface ScreenSize {
  width: number;
  height: number;
}

export type Orientation = 'portrait' | 'landscape';

export type ElementRole =
  | 'button'
  | 'text'
  | 'text_field'
  | 'checkbox'
  | 'radio'
  | 'switch'
  | 'slider'
  | 'image'
  | 'progress'
  | 'web_view'
  | 'other';

export interface Element {
  label: string;
  /** 입력 칸의 글자나 켜짐 상태(on, off). 값이 없는 요소는 null */
  value: string | null;
  role: ElementRole;
  frame: Frame;
  enabled: boolean;
}

export type TreeSource = 'adb' | 'android-helper' | 'ios-runner' | 'ios-builtin';

export interface ScreenTree {
  elements: Element[];
  screenSize: ScreenSize;
  orientation: Orientation;
  foregroundApp: string | null;
  source: TreeSource;
}

export type Purpose = 'default' | 'research';

export type Action =
  | { type: 'list_devices' }
  | { type: 'read_screen' }
  | { type: 'tap'; targetLabel: string }
  | { type: 'tap'; coordinates: Point }
  | { type: 'input_text'; text: string }
  | { type: 'swipe'; from: Point; to: Point; durationMs?: number }
  | { type: 'back' }
  | { type: 'launch_app'; appId: string }
  /** outputPath가 없으면 임시 폴더에 찍는다. 지우는 쪽은 부른 쪽이다 */
  | { type: 'capture'; purpose: 'default'; outputPath?: string }
  /** slug와 captureId는 가린 사본을 둘 자리를 정하는 값이다. 뜻은 가리는 구현만 안다 */
  | { type: 'capture'; purpose: 'research'; slug?: string; captureId?: string }
  | { type: 'dnd'; mode: 'on' | 'off' | 'status' }
  /** 다음 명령이 이어 쓰려고 켜 둔 세션을 끈다 */
  | { type: 'stop' };

export type ActionType = Action['type'];

/**
 * - done: 기기가 동작을 받았다
 * - not_sent: 기기에 아무것도 안 보냈거나 기기가 거절했다. 다시 보내도 된다
 * - unknown: 보냈는데 받았는지 모른다. 두 번 눌릴 수 있어 자동으로 다시 보내지 않는다
 */
export type ActionStatus = 'done' | 'not_sent' | 'unknown';

export type FailCode =
  | 'unsupported'
  | 'helper_required'
  | 'tool_missing'
  | 'device_not_found'
  | 'device_unavailable'
  | 'permission_denied'
  | 'invalid_input'
  | 'app_not_found'
  | 'timeout'
  | 'connection_failed'
  | 'rejected'
  | 'failed';

export interface FailReason {
  code: FailCode;
  message: string;
}

export const ABORTED: FailReason = { code: 'failed', message: '도중에 중단했어요' };

/** 실제로 누른 자리. 좌표로 눌렀으면 label이 없다 */
export interface PressedTarget {
  label?: string;
  coordinates: Point;
}

export interface ActionResult {
  status: ActionStatus;
  pressedTarget?: PressedTarget;
  /** 조작 뒤 다시 읽은 화면 */
  screenAfter?: ScreenTree;
  warnings: string[];
  failReason?: FailReason;
  driverUsed?: string;
}

/** 화면이나 기기 목록처럼 읽기만 하는 동작이 실패했을 때 던진다 */
export class DeviceError extends Error {
  constructor(
    readonly code: FailCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'DeviceError';
  }

  get failReason(): FailReason {
    return { code: this.code, message: this.message };
  }
}
