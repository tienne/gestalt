import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { type Readable, type Writable } from 'node:stream';
import { isAbsolute } from 'node:path';
import { isPlainObject } from '#core/core/json-file.js';

const VERSION = 1;
const MAX_FRAME = 12 * 1024 * 1024;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_ID = 0xffff_ffff;
const HELLO_TIMEOUT_MS = 3_000;
// 브리지가 먼저 기기 요청을 중단하고 실패 종류를 돌려줄 시간을 둔다.
const REQUEST_TIMEOUT_MS = 21_000;
const CLOSE_GRACE_MS = 300;
const USB_UDID = /^(?:[0-9a-f]{8}-?[0-9a-f]{16}|[0-9a-f]{40})$/i;

const BRIDGE_ERRORS = {
  version_mismatch: 'iOS USB 브리지의 통신 버전이 달라요. 브리지를 다시 빌드해 주세요',
  invalid_request: 'iOS USB 브리지에 보낼 요청을 확인해 주세요',
  usb_unavailable: 'macOS의 USB 기기 연결 서비스에 연결하지 못했어요',
  usb_not_found: '지정한 iPhone을 USB에서 찾지 못했어요. 케이블과 기기 선택을 확인해 주세요',
  usb_disconnected: '지정한 iPhone의 USB 연결이 끊겼어요. 케이블을 확인해 주세요',
  trust_required:
    '이 Mac의 기존 신뢰 기록을 사용할 수 없어요. Finder에서 기기 신뢰 상태를 확인해 주세요',
  device_locked: 'iPhone의 잠금을 풀고 다시 시도해 주세요',
  developer_services_unavailable:
    'iPhone의 개발자 서비스가 준비되지 않았어요. 개발자 모드와 Xcode의 기기 준비 상태를 확인해 주세요',
  connection_failed: 'iPhone 내장 서비스의 USB 연결을 열지 못했어요',
  service_not_found: '요청한 내장 서비스를 iPhone이 제공하지 않았어요',
  channel_error: 'iPhone 내장 서비스와 데이터를 주고받지 못했어요',
  tunnel_write_failed: 'iPhone의 USB 터널로 데이터를 보내지 못했어요',
  timeout: 'iPhone 내장 서비스의 응답 시간이 지났어요',
  message_too_large: 'iOS USB 브리지 메시지 크기 한도를 넘었어요',
} as const;

const ERRORS = {
  ...BRIDGE_ERRORS,
  bridge_unavailable: 'iOS USB 브리지를 실행하지 못했어요. 브리지 빌드와 실행 권한을 확인해 주세요',
  bridge_exited: 'iOS USB 브리지가 응답을 보내기 전에 종료됐어요',
  protocol_error: 'iOS USB 브리지의 응답 형식을 읽을 수 없어요',
  busy: '앞선 iOS USB 요청이 끝난 뒤 다음 요청을 보내 주세요',
  closed: 'iOS USB 연결이 닫혔어요',
} as const;

export type BuiltinTransportErrorCode = keyof typeof ERRORS;

/** 원인과 실행 여부를 따로 제공한다. unknown이면 화면을 확인하기 전 조작을 다시 보내지 않는다. */
export class BuiltinTransportError extends Error {
  constructor(
    readonly code: BuiltinTransportErrorCode,
    readonly outcome: 'not_sent' | 'rejected' | 'unknown',
  ) {
    const suffix = outcome === 'unknown' ? '. 기기에서 실행됐는지 알 수 없어요' : '';
    super(ERRORS[code] + suffix);
    this.name = 'BuiltinTransportError';
  }
}

/** 지정한 한 기기에 유지할 USB 연결과 호스트 쪽 브리지 위치. */
export interface BuiltinTransportOptions {
  executable: string;
  udid: string;
  /** 요청별 상한. 생략하거나 더 큰 값을 주면 기본 상한을 쓴다. */
  timeoutMs?: number;
}

export interface BuiltinService {
  name: string;
  usesRemoteXpc: boolean;
}

/** RemoteXPC 값. 정수는 부호와 64비트 정밀도를 보존하도록 10진 문자열로 보낸다. */
export type BuiltinXpcValue =
  | { type: 'null' }
  | { type: 'boolean'; value: boolean }
  | { type: 'signed' | 'unsigned' | 'string' | 'uuid'; value: string }
  | { type: 'double'; value: number }
  | { type: 'data'; value: string } // base64
  | { type: 'array'; value: BuiltinXpcValue[] }
  | { type: 'dictionary'; value: Record<string, BuiltinXpcValue> };

export type BuiltinXpcStream = 'root' | 'reply' | 'any';

type Op =
  | { op: 'hello' }
  | { op: 'connect'; udid: string }
  | { op: 'services' }
  | { op: 'open'; service: string; mode: 'raw' | 'xpc' }
  | { op: 'read'; channel: number; length: number }
  | { op: 'write'; channel: number; data: string }
  | { op: 'receive_xpc'; channel: number; stream: BuiltinXpcStream }
  | { op: 'send_xpc'; channel: number; message: BuiltinXpcValue; reply: boolean }
  | { op: 'close'; channel: number };

interface Pending {
  id: number;
  timer: ReturnType<typeof setTimeout>;
  resolve(value: unknown): void;
  reject(error: BuiltinTransportError): void;
}

function isBridgeCode(code: unknown): code is keyof typeof BRIDGE_ERRORS {
  return typeof code === 'string' && Object.hasOwn(BRIDGE_ERRORS, code);
}

function isService(value: unknown): value is BuiltinService {
  return (
    isPlainObject(value) &&
    typeof value['name'] === 'string' &&
    typeof value['usesRemoteXpc'] === 'boolean'
  );
}

function validChannel(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_ID;
}

function encode(bytes: Buffer): string {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > MAX_BYTES) {
    throw new BuiltinTransportError('invalid_request', 'not_sent');
  }
  return bytes.toString('base64');
}

/** 한 번에 요청 하나를 보낸다. 작업 종료 시 close()로 브리지와 그 안의 채널을 닫는다. */
export class BuiltinTransport {
  readonly transport = 'usb';
  private nextId = 1;
  private pending: Pending | undefined;
  private failure: BuiltinTransportErrorCode | undefined;
  private closing = false;
  private closePromise: Promise<void> | undefined;
  private readonly exited: Promise<void>;
  private readonly frameParts: Buffer[] = [];
  private readonly writtenChannels = new Set<number>();
  private frameLength = 0;

  private constructor(
    private readonly child: ChildProcessByStdio<Writable, Readable, null>,
    private readonly timeoutMs: number,
  ) {
    this.exited = new Promise<void>((resolve) => {
      child.once('close', () => {
        this.fail('bridge_exited');
        resolve();
      });
    });
    child.once('error', () => this.fail('bridge_unavailable', 'not_sent'));
    child.stdin.on('error', () => this.fail('bridge_exited'));
    child.stdout.on('error', () => this.fail('bridge_exited'));
    child.stdout.on('data', (chunk: Buffer) => this.accept(chunk));
  }

  /** 버전을 먼저 맞춘 뒤 지정한 기기의 USB 연결을 연다. */
  static async connect({
    executable,
    udid,
    timeoutMs,
  }: BuiltinTransportOptions): Promise<BuiltinTransport> {
    if (
      !isAbsolute(executable) ||
      typeof udid !== 'string' ||
      !USB_UDID.test(udid) ||
      (timeoutMs !== undefined && (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1))
    ) {
      throw new BuiltinTransportError('invalid_request', 'not_sent');
    }
    let child: ChildProcessByStdio<Writable, Readable, null>;
    try {
      child = spawn(executable, [], { shell: false, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      throw new BuiltinTransportError('bridge_unavailable', 'not_sent');
    }
    const connection = new BuiltinTransport(
      child,
      Math.min(timeoutMs ?? REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS),
    );
    try {
      connection.expectNull(await connection.call({ op: 'hello' }, HELLO_TIMEOUT_MS));
      const result = await connection.call({ op: 'connect', udid });
      if (!isPlainObject(result) || result['transport'] !== 'usb') connection.invalidReply();
      return connection;
    } catch (error) {
      await connection.close();
      throw error;
    }
  }

  /** RSD에 광고된 서비스 이름과 RemoteXPC 사용 여부를 읽는다. */
  async listServices(): Promise<BuiltinService[]> {
    const result = await this.call({ op: 'services' });
    if (!Array.isArray(result) || !result.every(isService)) this.invalidReply();
    return result;
  }

  /** RSD에서 이름으로 찾은 서비스 채널을 연다. raw는 DTX처럼 호출자가 프레임을 처리하는 경우에 쓴다. */
  async openService(name: string, mode: 'raw' | 'xpc'): Promise<number> {
    if (name.length === 0 || Buffer.byteLength(name) > 256 || (mode !== 'raw' && mode !== 'xpc')) {
      throw new BuiltinTransportError('invalid_request', 'not_sent');
    }
    const result = await this.call({ op: 'open', service: name, mode });
    if (!validChannel(result)) this.invalidReply();
    return result;
  }

  /** raw 채널에서 정해진 길이를 채울 때까지 읽는다. */
  async read(channel: number, length: number): Promise<Buffer> {
    if (!validChannel(channel) || !Number.isInteger(length) || length < 1 || length > MAX_BYTES) {
      throw new BuiltinTransportError('invalid_request', this.readOutcome(channel, 'not_sent'));
    }
    return this.readResponse(channel, { op: 'read', channel, length }, length);
  }

  /** raw 채널에 데이터를 모두 쓰고 끝난다. 서비스의 응답은 read()로 받는다. */
  async write(channel: number, bytes: Buffer): Promise<void> {
    if (!validChannel(channel)) throw new BuiltinTransportError('invalid_request', 'not_sent');
    this.expectNull(await this.call({ op: 'write', channel, data: encode(bytes) }));
    this.writtenChannels.add(channel);
  }

  /** RemoteXPC 값을 보낸다. 응답은 receiveXpc()의 reply 스트림에서 받는다. */
  async sendXpc(channel: number, message: BuiltinXpcValue, reply: boolean): Promise<void> {
    if (!validChannel(channel) || typeof reply !== 'boolean') {
      throw new BuiltinTransportError('invalid_request', 'not_sent');
    }
    this.expectNull(await this.call({ op: 'send_xpc', channel, message, reply }));
    this.writtenChannels.add(channel);
  }

  /** 선택한 RemoteXPC 스트림에서 메시지 하나를 binary plist로 돌려준다. */
  async receiveXpc(channel: number, stream: BuiltinXpcStream): Promise<Buffer> {
    if (!validChannel(channel) || (stream !== 'root' && stream !== 'reply' && stream !== 'any')) {
      throw new BuiltinTransportError('invalid_request', 'not_sent');
    }
    return this.readResponse(channel, { op: 'receive_xpc', channel, stream });
  }

  /** 서비스 채널 하나를 닫는다. */
  async closeService(channel: number): Promise<void> {
    if (!validChannel(channel)) throw new BuiltinTransportError('invalid_request', 'not_sent');
    this.expectNull(await this.call({ op: 'close', channel }));
    this.writtenChannels.delete(channel);
  }

  /** stdin을 닫고 브리지 프로세스가 끝날 때까지 기다린다. */
  close(): Promise<void> {
    if (this.closePromise) return this.closePromise;
    this.closing = true;
    const pending = this.takePending();
    pending?.reject(new BuiltinTransportError('closed', 'unknown'));
    this.child.stdin.end();
    const timer = setTimeout(() => this.child.kill('SIGKILL'), CLOSE_GRACE_MS);
    this.closePromise = this.exited.finally(() => clearTimeout(timer));
    return this.closePromise;
  }

  private async readResponse(channel: number, operation: Op, length?: number): Promise<Buffer> {
    const terminalBeforeRead = this.closing || this.failure !== undefined;
    try {
      return this.decode(await this.call(operation), length);
    } catch (error) {
      if (
        error instanceof BuiltinTransportError &&
        !terminalBeforeRead &&
        this.readOutcome(channel, error.outcome) !== error.outcome
      ) {
        throw new BuiltinTransportError(error.code, 'unknown');
      }
      throw error;
    }
  }

  private readOutcome(
    channel: number,
    outcome: BuiltinTransportError['outcome'],
  ): BuiltinTransportError['outcome'] {
    // raw 응답의 헤더와 본문을 나눠 읽을 수 있다. 채널을 닫기 전까지 송신 사실을 기억한다.
    return this.writtenChannels.has(channel) ? 'unknown' : outcome;
  }

  private call(operation: Op, timeoutMs = this.timeoutMs): Promise<unknown> {
    if (this.failure) return Promise.reject(new BuiltinTransportError(this.failure, 'not_sent'));
    if (this.closing) return Promise.reject(new BuiltinTransportError('closed', 'not_sent'));
    if (this.pending) return Promise.reject(new BuiltinTransportError('busy', 'not_sent'));
    if (this.nextId > MAX_ID)
      return Promise.reject(new BuiltinTransportError('closed', 'not_sent'));

    const id = this.nextId++;
    let line: string;
    try {
      line = JSON.stringify({ version: VERSION, id, ...operation });
    } catch {
      return Promise.reject(new BuiltinTransportError('invalid_request', 'not_sent'));
    }
    if (Buffer.byteLength(line) > MAX_FRAME) {
      return Promise.reject(new BuiltinTransportError('message_too_large', 'not_sent'));
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail('timeout'), timeoutMs);
      this.pending = { id, timer, resolve, reject };
      this.child.stdin.write(line + '\n');
    });
  }

  private accept(chunk: Buffer): void {
    let offset = 0;
    while (!this.closing && offset < chunk.length) {
      const end = chunk.indexOf(0x0a, offset);
      const part = chunk.subarray(offset, end < 0 ? chunk.length : end);
      this.frameLength += part.length;
      if (this.frameLength > MAX_FRAME) {
        this.fail('message_too_large');
        return;
      }
      this.frameParts.push(part);
      if (end < 0) return;
      const frame = Buffer.concat(this.frameParts, this.frameLength);
      this.frameParts.length = 0;
      this.frameLength = 0;
      this.receive(frame);
      offset = end + 1;
    }
  }

  private receive(frame: Buffer): void {
    let response: unknown;
    try {
      response = JSON.parse(frame.toString('utf8'));
    } catch {
      this.fail('protocol_error');
      return;
    }
    if (!isPlainObject(response) || !this.pending || response['id'] !== this.pending.id) {
      this.fail('protocol_error');
      return;
    }
    if (response['version'] !== VERSION) {
      this.fail('version_mismatch');
      return;
    }
    const error = response['error'];
    if (
      isPlainObject(error) &&
      isBridgeCode(error['code']) &&
      typeof error['unknown'] === 'boolean' &&
      !Object.hasOwn(response, 'result')
    ) {
      const code = error['code'];
      let outcome: BuiltinTransportError['outcome'] =
        code === 'tunnel_write_failed' ? 'not_sent' : 'rejected';
      if (error['unknown']) outcome = 'unknown';
      this.takePending()?.reject(new BuiltinTransportError(code, outcome));
      if (
        error['unknown'] ||
        code === 'usb_disconnected' ||
        code === 'usb_unavailable' ||
        code === 'tunnel_write_failed'
      ) {
        this.fail(code);
      }
    } else if (Object.hasOwn(response, 'result') && !Object.hasOwn(response, 'error')) {
      this.takePending()?.resolve(response['result']);
    } else {
      this.fail('protocol_error');
    }
  }

  private takePending(): Pending | undefined {
    const pending = this.pending;
    this.pending = undefined;
    if (pending) clearTimeout(pending.timer);
    return pending;
  }

  private fail(code: BuiltinTransportErrorCode, outcome: 'unknown' | 'not_sent' = 'unknown'): void {
    if (this.closing) return;
    this.failure = code;
    this.frameParts.length = 0;
    this.takePending()?.reject(new BuiltinTransportError(code, outcome));
    void this.close();
  }

  private invalidReply(): never {
    this.fail('protocol_error');
    throw new BuiltinTransportError('protocol_error', 'unknown');
  }

  private expectNull(value: unknown): void {
    if (value !== null) this.invalidReply();
  }

  private decode(value: unknown, length?: number): Buffer {
    if (typeof value !== 'string' || value.length > Math.ceil(MAX_BYTES / 3) * 4) {
      this.invalidReply();
    }
    const bytes = Buffer.from(value, 'base64');
    if (
      bytes.length === 0 ||
      bytes.length > MAX_BYTES ||
      bytes.toString('base64') !== value ||
      (length !== undefined && bytes.length !== length)
    ) {
      this.invalidReply();
    }
    return bytes;
  }
}
