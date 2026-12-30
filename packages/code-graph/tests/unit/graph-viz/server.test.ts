import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { GraphVisualizationServer } from '#code-graph/graph-viz/server.js';
import { NodeKind, EdgeKind } from '#code-graph/code-graph/types.js';
import type { CodeGraphNode, CodeGraphEdge } from '#code-graph/code-graph/types.js';

function makeNode(id: string): CodeGraphNode {
  return {
    id,
    kind: NodeKind.File,
    name: id,
    filePath: `src/${id}.ts`,
    isTest: false,
    updatedAt: Date.now(),
  };
}

function makeEdge(sourceId: string, targetId: string): CodeGraphEdge {
  return { kind: EdgeKind.IMPORTS_FROM, sourceId, targetId, updatedAt: Date.now() };
}

// fetch는 Host 헤더를 못 바꾸고 경로를 다듬으니 날것 요청은 node:http로 보낸다
function rawRequest(
  port: number,
  path: string,
  { host = `127.0.0.1:${port}`, method = 'GET' }: { host?: string; method?: string } = {},
): Promise<{ status: number; allow: string | undefined }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path, method, headers: { Host: host } },
      (res) => {
        res.resume();
        res.on('end', () => {
          const allow = res.headers['allow'];
          resolve({ status: res.statusCode ?? 0, allow: Array.isArray(allow) ? allow[0] : allow });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

// 포트 번호를 직접 고르면 이미 쓰이는 포트와 겹칠 수 있어서 0을 넘겨 운영체제가 빈 포트를 고르게 한다
async function startOnFreePort(server: GraphVisualizationServer): Promise<number> {
  await server.start(0);
  return server.port!;
}

describe('GraphVisualizationServer', () => {
  const servers: GraphVisualizationServer[] = [];

  afterEach(async () => {
    await Promise.all(servers.map((s) => s.stop().catch(() => {})));
    servers.length = 0;
  });

  it('start() 후 port getter가 실제 포트를 반환한다', async () => {
    const server = new GraphVisualizationServer([], []);
    servers.push(server);

    expect(server.port).toBeUndefined();
    await server.start(0);

    expect(server.port).toBeGreaterThan(0);
    expect((await rawRequest(server.port!, '/')).status).toBe(200);
  });

  it('GET / 요청에 HTML을 반환한다', async () => {
    const nodes = [makeNode(`node-${randomUUID()}`)];
    const edges = [makeEdge(nodes[0]!.id, nodes[0]!.id)];
    const server = new GraphVisualizationServer(nodes, edges);
    servers.push(server);

    const port = await startOnFreePort(server);

    const res = await fetch(`http://127.0.0.1:${port}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');

    const body = await res.text();
    expect(body.trimStart()).toMatch(/^<!doctype html>/i);
  });

  it('GET /api/graph 요청에 nodes/edges JSON을 반환한다', async () => {
    const node = makeNode(`n-${randomUUID()}`);
    const edge = makeEdge(node.id, node.id);
    const server = new GraphVisualizationServer([node], [edge]);
    servers.push(server);

    const port = await startOnFreePort(server);

    const res = await fetch(`http://127.0.0.1:${port}/api/graph`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');

    const body = (await res.json()) as { nodes: unknown[]; edges: unknown[] };
    expect(body.nodes).toHaveLength(1);
    expect(body.edges).toHaveLength(1);
  });

  it('알 수 없는 경로는 404를 반환한다', async () => {
    const server = new GraphVisualizationServer([], []);
    servers.push(server);

    const port = await startOnFreePort(server);

    const res = await fetch(`http://127.0.0.1:${port}/unknown`);
    expect(res.status).toBe(404);
  });

  it('stop() 후 서버가 더 이상 응답하지 않는다', async () => {
    const server = new GraphVisualizationServer([], []);
    servers.pop(); // afterEach에 두면 already stopped이므로 수동 관리

    const port = await startOnFreePort(server);
    await server.stop();

    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow();
  });

  it('stop()은 미시작 상태에서 호출해도 에러가 없다', async () => {
    const server = new GraphVisualizationServer([], []);
    await expect(server.stop()).resolves.toBeUndefined();
  });

  it('/와 /api/graph 응답에 CORS 헤더를 붙이지 않고 보안 헤더를 붙인다', async () => {
    const server = new GraphVisualizationServer([], []);
    servers.push(server);

    const port = await startOnFreePort(server);

    for (const path of ['/', '/api/graph']) {
      const res = await fetch(`http://127.0.0.1:${port}${path}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('GET이 아닌 요청은 405와 Allow: GET으로 거절한다', async () => {
    const server = new GraphVisualizationServer([], []);
    servers.push(server);

    const port = await startOnFreePort(server);

    expect(await rawRequest(port, '/api/graph', { method: 'POST' })).toEqual({
      status: 405,
      allow: 'GET',
    });
  });

  it('Host가 127.0.0.1이나 localhost가 아니면 거절한다', async () => {
    const server = new GraphVisualizationServer([], []);
    servers.push(server);

    const port = await startOnFreePort(server);

    expect((await rawRequest(port, '/', { host: 'evil.example:80' })).status).toBe(403);
    expect((await rawRequest(port, '/', { host: `localhost:${port}` })).status).toBe(200);
  });

  it('다른 출처에서 보낸 요청은 거절하고 같은 출처와 주소창 요청은 받는다', async () => {
    const server = new GraphVisualizationServer([], []);
    servers.push(server);

    const port = await startOnFreePort(server);

    const send = (site: string) =>
      fetch(`http://127.0.0.1:${port}/api/graph`, { headers: { 'Sec-Fetch-Site': site } });
    expect((await send('cross-site')).status).toBe(403);
    expect((await send('same-origin')).status).toBe(200);
    expect((await send('none')).status).toBe(200);
  });

  it('핸들러가 던지면 500으로 응답하고 서버는 계속 응답한다', async () => {
    const server = new GraphVisualizationServer([], []);
    servers.push(server);

    const port = await startOnFreePort(server);

    const spy = vi
      .spyOn(GraphVisualizationServer.prototype as any, 'handleRequest')
      .mockImplementationOnce(() => {
        throw new Error('boom');
      });
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      expect((await rawRequest(port, '/')).status).toBe(500);
      expect(stderr).toHaveBeenCalledWith(expect.stringContaining('request failed: boom'));
    } finally {
      spy.mockRestore();
      stderr.mockRestore();
    }

    const res = await fetch(`http://127.0.0.1:${port}/`);
    expect(res.status).toBe(200);
  });
});
