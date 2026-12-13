import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse, Server } from 'node:http';
import type { CodeGraphNode, CodeGraphEdge } from '../code-graph/types.js';
import {
  HTML_TYPE,
  JSON_TYPE,
  TEXT_TYPE,
  rejectLocalRequest,
  sendLocal,
} from '#core/utils/local-server.js';
import { generateVisualizationHtml } from './html-generator.js';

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

  /** Start the server on the given port. Resolves when listening. */
  start(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server = createServer((req: IncomingMessage, res: ServerResponse) => {
        // 핸들러가 던지면 uncaughtException으로 프로세스가 죽는다. 아무 웹페이지가 img 태그로
        // 보낸 요청 하나에 뷰어가 내려가지 않게 여기서 잡아 로그를 남긴다. 응답 헤더를 아직 안
        // 보냈으면 500으로 응답한다
        try {
          this.handleRequest(req, res);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          process.stderr.write(`[graph-viz] request failed: ${msg}\n`);
          if (!res.headersSent) {
            sendLocal(res, 500, TEXT_TYPE, 'Internal Server Error');
          } else {
            res.end();
          }
        }
      });

      this.server.once('error', reject);

      this.server.listen(port, '127.0.0.1', () => {
        this.server!.off('error', reject);

        // Handle subsequent errors (e.g. socket errors) without crashing
        this.server!.on('error', (err) => {
          process.stderr.write(`[graph-viz] server error: ${err.message}\n`);
        });

        this.registerSigintHandler();
        resolve();
      });
    });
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
          const msg = err instanceof Error ? err.message : String(err);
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
