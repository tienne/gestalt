import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { errorMessage } from '#core/core/errors.js';
import { isPlainObject } from '#core/core/json-file.js';
import { createSessionToken, isSessionProof } from './session-token.js';
import {
  connectMessage,
  decodeUsbmux,
  encodeUsbmux,
  LIST_DEVICES,
  usbDeviceId,
  usbmuxResult,
} from './usbmux.js';

/**
 * Android 보조 앱, iOS 러너와 주고받는 형식.
 *
 * 연결 하나에 요청 하나다. 양쪽 다 한 줄짜리 JSON을 UTF-8로 쓰고 줄바꿈으로 끝낸다.
 *   확인 {"v":1,"nonce":"..."}
 *   증명 {"ok":true,"result":{"proof":"<HMAC-SHA256(token, nonce)의 hex>"}}
 *   요청 {"v":1,"token":"...","method":"...","params":{...}}
 *   성공 {"ok":true,"result":...}
 *   실패 {"ok":false,"error":{"code":"...","message":"..."}}
 * 보조 앱이 끝난 뒤 다른 프로그램이 같은 자리를 차지했을 수 있어서 증명이 맞을 때만 요청을 보낸다.
 * 요청을 거르는 규칙은 네이티브 쪽(native/)에 있다. 상수를 바꾸면 양쪽을 함께 고친다.
 */
export const PROTOCOL_VERSION = 1;

/** 이름을 적으면 hosts 파일이나 DNS로 다른 곳을 가리킬 수 있어 주소만 받는다 */
const LOCAL_ADDRESSES: ReadonlySet<string> = new Set(['127.0.0.1', '::1']);
const MAX_PORT = 65_535;

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

export interface LocalEndpoint {
  host: string;
  port: number;
}

/**
 * USB로 꽂은 iOS 기기 자신의 127.0.0.1에서 듣는 포트.
 * macOS의 usbmuxd가 케이블로 이어 주므로 기기나 이 컴퓨터의 포트를 네트워크에 열지 않는다.
 */
export interface UsbEndpoint {
  udid: string;
  port: number;
  /** usbmuxd가 듣는 유닉스 소켓. 테스트에서만 바꾼다 */
  socketPath?: string;
}

const USBMUXD_SOCKET = '/var/run/usbmuxd';

export interface LocalRequest {
  token: string;
  method: string;
  params?: Record<string, unknown>;
}

/**
 * - unauthorized, bad_request, unsupported, rejected: 받은 쪽이 아무것도 하지 않고 거절했다
 * - internal: 하던 중에 실패해서 어디까지 됐는지 모른다
 */
export const REMOTE_ERROR_CODES = [
  'unauthorized',
  'bad_request',
  'unsupported',
  'rejected',
  'internal',
] as const;

export type RemoteErrorCode = (typeof REMOTE_ERROR_CODES)[number];

export type TransportErrorCode =
  | RemoteErrorCode
  | 'not_local'
  | 'unverified'
  | 'connection_failed'
  | 'timeout'
  | 'bad_response';

export class LocalTransportError extends Error {
  constructor(
    readonly code: TransportErrorCode,
    message: string,
    /** 상대가 요청을 받아 처리했을 수도 있으면 true. 이때는 조작 결과가 unknown이다 */
    readonly mayHaveRun: boolean,
  ) {
    super(message);
    this.name = 'LocalTransportError';
  }
}

export function assertLocalEndpoint(endpoint: LocalEndpoint | UsbEndpoint): void {
  if ('host' in endpoint && !LOCAL_ADDRESSES.has(endpoint.host)) {
    throw new LocalTransportError(
      'not_local',
      `로컬 주소가 아니라 연결하지 않았어요: ${endpoint.host}`,
      false,
    );
  }
  if (!Number.isInteger(endpoint.port) || endpoint.port < 1 || endpoint.port > MAX_PORT) {
    throw new LocalTransportError('not_local', `포트가 잘못됐어요: ${endpoint.port}`, false);
  }
}

export function encodeGreeting(nonce: string): string {
  return `${JSON.stringify({ v: PROTOCOL_VERSION, nonce })}\n`;
}

export function encodeRequest(request: LocalRequest): string {
  const { token, method, params = {} } = request;
  return `${JSON.stringify({ v: PROTOCOL_VERSION, token, method, params })}\n`;
}

function decodeResponse(line: string): unknown {
  const bad = (): LocalTransportError =>
    new LocalTransportError('bad_response', '응답 형식을 알 수 없어요', true);
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw bad();
  }
  if (!isPlainObject(parsed)) throw bad();
  if (parsed['ok'] === true) return parsed['result'];
  const error = parsed['error'];
  if (!isPlainObject(error)) throw bad();
  const code = REMOTE_ERROR_CODES.find((c) => c === error['code']) ?? 'internal';
  throw new LocalTransportError(code, String(error['message'] ?? code), code === 'internal');
}

/** 지금 비어 있는 이 컴퓨터의 포트 하나 */
export async function findFreePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** 도중에 그만둘 때 끊을 수 있게 새로 연 소켓을 알린다 */
type OnSocket = (socket: Socket) => void;

function connected(socket: Socket): Promise<Socket> {
  return new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.once('close', () => reject(new Error('연결이 끊겼어요')));
    socket.once('connect', () => resolve(socket));
  });
}

async function askUsbmuxd(socket: Socket, message: Buffer): Promise<unknown> {
  let received = Buffer.alloc(0);
  return new Promise((resolve, reject) => {
    const finish = (settle: () => void): void => {
      socket.off('data', read);
      settle();
    };
    const read = (chunk: Buffer): void => {
      received = Buffer.concat([received, chunk]);
      try {
        const reply = decodeUsbmux(received);
        if (reply) finish(() => resolve(reply.payload));
      } catch (e) {
        finish(() => reject(e));
      }
    };
    socket.on('data', read);
    socket.once('error', reject);
    socket.once('close', () => reject(new Error('USB 연결을 맡은 usbmuxd가 연결을 끊었어요')));
    socket.write(message);
  });
}

async function openUsb(
  { udid, port, socketPath = USBMUXD_SOCKET }: UsbEndpoint,
  onSocket: OnSocket,
): Promise<Socket> {
  const open = (): Promise<Socket> => {
    const socket = connect({ path: socketPath });
    onSocket(socket);
    return connected(socket);
  };
  const listing = await open();
  const devices = await askUsbmuxd(listing, encodeUsbmux(LIST_DEVICES));
  listing.destroy();
  const message = connectMessage(usbDeviceId(devices, udid), port);
  // 잇기에 성공한 소켓은 그때부터 기기의 포트와 바로 이어진다
  const socket = await open();
  usbmuxResult(await askUsbmuxd(socket, encodeUsbmux(message)));
  return socket;
}

function openSocket(endpoint: LocalEndpoint | UsbEndpoint, onSocket: OnSocket): Promise<Socket> {
  if ('udid' in endpoint) return openUsb(endpoint, onSocket);
  const socket = connect({ host: endpoint.host, port: endpoint.port });
  onSocket(socket);
  return connected(socket);
}

/** 로컬 주소나 USB로 꽂은 기기로만 연결을 열어 요청 하나를 보내고 응답을 받는다. 다시 보내지 않는다 */
export async function callLocal(
  endpoint: LocalEndpoint | UsbEndpoint,
  request: LocalRequest,
  options: { timeoutMs?: number } = {},
): Promise<unknown> {
  assertLocalEndpoint(endpoint);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const nonce = createSessionToken();

  const line = await new Promise<string>((resolve, reject) => {
    let requested = false;
    let finished = false;
    let size = 0;
    let chunks: Buffer[] = [];
    const sockets: Socket[] = [];

    const finish = (): void => {
      finished = true;
      clearTimeout(timer);
      for (const socket of sockets) socket.destroy();
    };
    const fail = (code: TransportErrorCode, message: string): void => {
      finish();
      reject(new LocalTransportError(code, message, requested));
    };
    const timer = setTimeout(() => fail('timeout', `${timeoutMs}ms 안에 응답이 없어요`), timeoutMs);

    const verify = (socket: Socket, greeting: string): void => {
      let proof: unknown;
      try {
        proof = decodeResponse(greeting);
      } catch (e) {
        const { code, message } = e as LocalTransportError;
        fail(code, message);
        return;
      }
      if (!isPlainObject(proof) || !isSessionProof(proof['proof'], request.token, nonce)) {
        fail('unverified', '이번에 띄운 프로그램이 아니라서 요청을 보내지 않았어요');
        return;
      }
      requested = true;
      socket.write(encodeRequest(request));
    };

    const talk = (socket: Socket): void => {
      socket.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) {
          fail('bad_response', '응답이 너무 커요');
          return;
        }
        chunks.push(chunk);
        if (!chunk.includes('\n')) return;
        const received = Buffer.concat(chunks).toString('utf8').split('\n', 1)[0]!;
        chunks = [];
        if (!requested) {
          verify(socket, received);
          return;
        }
        finish();
        resolve(received);
      });
      socket.on('error', (e) => fail('connection_failed', errorMessage(e)));
      socket.on('close', () => fail('connection_failed', '응답 없이 연결이 끊겼어요'));
      socket.write(encodeGreeting(nonce));
    };

    const track: OnSocket = (socket) => {
      sockets.push(socket);
      if (finished) socket.destroy();
    };
    openSocket(endpoint, track).then(
      (socket) => {
        if (!finished) talk(socket);
      },
      (e: unknown) => {
        if (!finished) fail('connection_failed', errorMessage(e));
      },
    );
  });
  return decodeResponse(line);
}
