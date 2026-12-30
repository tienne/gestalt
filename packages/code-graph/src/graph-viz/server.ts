import type { IncomingMessage, ServerResponse, Server } from 'node:http';
import type { CodeGraphNode, CodeGraphEdge } from '../code-graph/types.js';
import {
  HTML_TYPE,
  JSON_TYPE,
  TEXT_TYPE,
  createLocalServer,
  listenLocalInRange,
  logLocalServerErrors,
  rejectLocalRequest,
  sendLocal,
} from '#core/utils/local-server.js';
import { generateVisualizationHtml } from './html-generator.js';
import { errorMessage } from '#core/core/errors.js';

/**
 * HTTP server that serves the interactive graph visualization UI and a JSON data endpoint.
 *
 * Routes:
 *   GET /           → self-contained HTML (generated once at start)
 *   GET /api/graph  → { nodes, edges } JSON
 *   *               → 404
 */
export class GraphVisualizationServer {
  private server: Server | null = null;
  private html: string;
  private graphJson: string;
  private sigintHandler: (() => void) | null = null;

  constructor(nodes: CodeGraphNode[], edges: CodeGraphEdge[]) {
    this.html = generateVisualizationHtml(nodes, edges);
    this.graphJson = JSON.stringify({ nodes, edges });
  }

  /** port부터 attempts칸 안에서 처음 붙는 포트로 서버를 띄우고 그 포트를 돌려준다. */
  async start(port: number, attempts = 1): Promise<number> {
    this.server = createLocalServer('graph-viz', (req, res) => this.handleRequest(req, res));
    const bound = await listenLocalInRange(this.server, port, attempts);
    logLocalServerErrors(this.server, 'graph-viz');
    this.registerSigintHandler();
    return bound;
  }

  /** Stop the server gracefully. Safe to call even if server was never started. */
  stop(): Promise<void> {
    this.removeSigintHandler();

    return new Promise((resolve, reject) => {
      if (!this.server) {
        resolve();
        return;
      }
      this.server.close((err) => {
        if (err) {
          reject(err);
        } else {
          this.server = null;
          resolve();
        }
      });
    });
  }

  /** Port the server is listening on, or undefined if not started. */
  get port(): number | undefined {
    const addr = this.server?.address();
    if (addr && typeof addr === 'object') return addr.port;
    return undefined;
  }

  // ─── Private ───────────────────────────────────────────────────

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    if (rejectLocalRequest(req, res)) return;

    const url = req.url ?? '/';
    const path = url.split('?')[0]!;

    if (path === '/') {
      sendLocal(res, 200, HTML_TYPE, this.html);
      return;
    }

    // CORS 헤더를 안 붙인다. 와일드카드를 열면 127.0.0.1 바인딩으로 얻은 격리가 풀려
    // 사용자가 열어 둔 아무 웹페이지나 코드 그래프를 읽어 갈 수 있다
    if (path === '/api/graph') {
      sendLocal(res, 200, JSON_TYPE, this.graphJson);
      return;
    }

    sendLocal(res, 404, TEXT_TYPE, 'Not Found');
  }

  private registerSigintHandler(): void {
    this.sigintHandler = () => {
      process.stderr.write('\n[graph-viz] SIGINT received — shutting down server...\n');
      // close가 실패해도 종료는 해야 한다
      void this.stop()
        .catch((err: unknown) => {
          const msg = errorMessage(err);
          process.stderr.write(`[graph-viz] shutdown failed: ${msg}\n`);
        })
        .finally(() => {
          process.exit(0);
        });
    };
    process.once('SIGINT', this.sigintHandler);
  }

  private removeSigintHandler(): void {
    if (this.sigintHandler) {
      process.off('SIGINT', this.sigintHandler);
      this.sigintHandler = null;
    }
  }
}
