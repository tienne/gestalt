import { createServer, type Server } from 'node:net';
import type { AddressInfo } from 'node:net';
import { checkRequest, type LocalEndpoint } from '#device/device/local-transport.js';

export type CompanionHandler = (method: string, params: Record<string, unknown>) => unknown;

/** 보조 앱처럼 토큰을 확인하고 한 줄로 답하는 로컬 서버 */
export class FakeCompanion {
  readonly handled: { method: string; params: Record<string, unknown> }[] = [];

  private constructor(
    private readonly server: Server,
    readonly endpoint: LocalEndpoint,
  ) {}

  static async start(token: string, handler: CompanionHandler): Promise<FakeCompanion> {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const companion = new FakeCompanion(server, { host: '127.0.0.1', port });
    server.on('connection', (socket) => {
      socket.on('error', () => {});
      let received = '';
      socket.setEncoding('utf8');
      socket.on('data', (chunk: string) => {
        received += chunk;
        if (!received.includes('\n')) return;
        const check = checkRequest(received.split('\n', 1)[0]!, token);
        if (!check.ok) {
          const { code, message } = check;
          socket.end(`${JSON.stringify({ ok: false, error: { code, message } })}\n`);
          return;
        }
        companion.handled.push({ method: check.method, params: check.params });
        const result = handler(check.method, check.params);
        if (result === undefined) socket.destroy();
        else socket.end(`${JSON.stringify(result)}\n`);
      });
    });
    return companion;
  }

  async stop(): Promise<void> {
    await new Promise((resolve) => this.server.close(resolve));
  }
}
