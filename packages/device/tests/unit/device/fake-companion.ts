import { createServer, type Server } from 'node:net';
import type { AddressInfo } from 'node:net';
import { createInterface } from 'node:readline';
import { isPlainObject } from '#core/core/json-file.js';
import {
  PROTOCOL_VERSION,
  type LocalEndpoint,
  type RemoteErrorCode,
} from '#device/device/local-transport.js';
import { sessionProof } from '#device/device/session-token.js';

export type CompanionHandler = (method: string, params: Record<string, unknown>) => unknown;

interface FakeCompanionOptions {
  /** 상대 확인에 답할 증명. 토큰을 모르는 다른 프로그램을 흉내 낼 때 바꾼다 */
  prove?: (nonce: string) => string;
  /** 상대 확인에 이 줄을 그대로 돌려준다. 거절하거나 깨진 응답을 흉내 낼 때 쓴다 */
  greeting?: string;
}

function refuse(code: RemoteErrorCode, message: string) {
  return { ok: false, error: { code, message } };
}

/** 보조 앱을 흉내 내는 로컬 서버. 상대 확인에 답한 뒤 요청의 토큰을 보고 한 줄로 답한다 */
export class FakeCompanion {
  /** 받은 줄 전부. 상대 확인과 거절한 요청도 들어 있다 */
  readonly received: string[] = [];
  readonly handled: { method: string; params: Record<string, unknown> }[] = [];

  private constructor(
    private readonly server: Server,
    readonly endpoint: LocalEndpoint,
  ) {}

  static async start(
    token: string,
    handler: CompanionHandler,
    { prove = (nonce) => sessionProof(token, nonce), greeting }: FakeCompanionOptions = {},
  ): Promise<FakeCompanion> {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const companion = new FakeCompanion(server, { host: '127.0.0.1', port });
    const answer = (line: string): unknown => {
      const message: unknown = JSON.parse(line);
      if (!isPlainObject(message)) return refuse('bad_request', 'JSON이 아니에요');
      const { v, nonce, method, params } = message;
      if (nonce !== undefined) {
        return v === PROTOCOL_VERSION
          ? { ok: true, result: { proof: prove(String(nonce)) } }
          : refuse('unsupported', '모르는 형식 버전이에요');
      }
      if (message['token'] !== token) return refuse('unauthorized', '세션 토큰이 달라요');
      const request = { method: String(method), params: params as Record<string, unknown> };
      companion.handled.push(request);
      return handler(request.method, request.params);
    };
    server.on('connection', (socket) => {
      socket.on('error', () => {});
      createInterface({ input: socket }).on('line', (line) => {
        companion.received.push(line);
        if (greeting !== undefined) {
          socket.write(`${greeting}\n`);
          return;
        }
        const reply = answer(line);
        if (reply === undefined) socket.destroy();
        else socket.write(`${JSON.stringify(reply)}\n`);
      });
    });
    return companion;
  }

  async stop(): Promise<void> {
    await new Promise((resolve) => this.server.close(resolve));
  }
}
