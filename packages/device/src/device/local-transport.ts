import { connect } from 'node:net';
import { errorMessage } from '#core/core/errors.js';
import { isPlainObject } from '#core/core/json-file.js';
import { createSessionToken, isSessionProof } from './session-token.js';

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

export function assertLocalEndpoint(endpoint: LocalEndpoint): void {
  if (!LOCAL_ADDRESSES.has(endpoint.host)) {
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

/** 로컬 주소로만 연결을 열어 요청 하나를 보내고 응답을 받는다. 다시 보내지 않는다 */
export async function callLocal(
  endpoint: LocalEndpoint,
  request: LocalRequest,
  options: { timeoutMs?: number } = {},
): Promise<unknown> {
  assertLocalEndpoint(endpoint);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const nonce = createSessionToken();

  const line = await new Promise<string>((resolve, reject) => {
    let requested = false;
    let size = 0;
    let chunks: Buffer[] = [];
    const socket = connect({ host: endpoint.host, port: endpoint.port });

    const finish = (): void => {
      clearTimeout(timer);
      socket.destroy();
    };
    const fail = (code: TransportErrorCode, message: string): void => {
      finish();
      reject(new LocalTransportError(code, message, requested));
    };
    const timer = setTimeout(() => fail('timeout', `${timeoutMs}ms 안에 응답이 없어요`), timeoutMs);

    const verify = (greeting: string): void => {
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

    socket.on('connect', () => socket.write(encodeGreeting(nonce)));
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
        verify(received);
        return;
      }
      finish();
      resolve(received);
    });
    socket.on('error', (e) => fail('connection_failed', errorMessage(e)));
    socket.on('close', () => fail('connection_failed', '응답 없이 연결이 끊겼어요'));
  });
  return decodeResponse(line);
}
