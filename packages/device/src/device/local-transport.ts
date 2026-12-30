import { connect } from 'node:net';
import { errorMessage } from '#core/core/errors.js';
import { isPlainObject } from '#core/core/json-file.js';
import { isSessionToken } from './session-token.js';

/**
 * Android 보조 앱, iOS 러너와 주고받는 형식.
 *
 * 연결 하나에 요청 하나다. 양쪽 다 한 줄짜리 JSON을 UTF-8로 쓰고 줄바꿈으로 끝낸다.
 *   요청 {"v":1,"token":"...","method":"...","params":{...}}
 *   성공 {"ok":true,"result":...}
 *   실패 {"ok":false,"error":{"code":"...","message":"..."}}
 * 네이티브 쪽(native/)도 같은 상수를 쓴다. 바꾸면 양쪽을 함께 고친다.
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

export function encodeRequest(request: LocalRequest): string {
  const { token, method, params = {} } = request;
  return `${JSON.stringify({ v: PROTOCOL_VERSION, token, method, params })}\n`;
}

export type RequestCheck =
  | { ok: true; method: string; params: Record<string, unknown> }
  | { ok: false; code: RemoteErrorCode; message: string };

/** 받는 쪽이 요청을 거르는 규칙. 토큰이 틀리면 나머지가 어떻게 틀렸는지 알려주지 않는다 */
export function checkRequest(line: string, sessionToken: string): RequestCheck {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return { ok: false, code: 'bad_request', message: 'JSON이 아니에요' };
  }
  if (!isPlainObject(parsed) || !isSessionToken(parsed['token'], sessionToken)) {
    return { ok: false, code: 'unauthorized', message: '세션 토큰이 달라요' };
  }
  const { v, method, params = {} } = parsed;
  if (v !== PROTOCOL_VERSION) {
    return { ok: false, code: 'unsupported', message: `모르는 형식 버전이에요: ${String(v)}` };
  }
  if (typeof method !== 'string' || !isPlainObject(params)) {
    return { ok: false, code: 'bad_request', message: 'method나 params가 잘못됐어요' };
  }
  return { ok: true, method, params };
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

  const line = await new Promise<string>((resolve, reject) => {
    let sent = false;
    let size = 0;
    const chunks: Buffer[] = [];
    const socket = connect({ host: endpoint.host, port: endpoint.port });

    const fail = (code: TransportErrorCode, message: string): void => {
      clearTimeout(timer);
      socket.destroy();
      reject(new LocalTransportError(code, message, sent));
    };
    const timer = setTimeout(() => fail('timeout', `${timeoutMs}ms 안에 응답이 없어요`), timeoutMs);

    socket.on('connect', () => {
      sent = true;
      socket.write(encodeRequest(request));
    });
    socket.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_RESPONSE_BYTES) {
        fail('bad_response', '응답이 너무 커요');
        return;
      }
      chunks.push(chunk);
      if (!chunk.includes('\n')) return;
      clearTimeout(timer);
      socket.destroy();
      resolve(Buffer.concat(chunks).toString('utf8').split('\n', 1)[0]!);
    });
    socket.on('error', (e) => fail('connection_failed', errorMessage(e)));
    socket.on('close', () => fail('connection_failed', '응답 없이 연결이 끊겼어요'));
  });
  return decodeResponse(line);
}
