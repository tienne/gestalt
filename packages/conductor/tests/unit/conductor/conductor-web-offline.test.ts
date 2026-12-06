import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConductorWebServer } from '#conductor/conductor-web/server.js';
import { updateWorkerInfo } from '#conductor/conductor/activity.js';
import { cleanupStateDirs, tempStateDir } from './fixtures.js';
import { cleanupOutsideDirs, put, seed } from './results-fixtures.js';

// 화면 서버는 로컬 파일만 읽는다. gh 같은 프로세스를 띄우거나 바깥으로 연결하면 여기 남는다
const { calls } = vi.hoisted(() => ({ calls: [] as string[] }));

function trap(name: string) {
  return (..._args: unknown[]) => {
    calls.push(name);
    throw new Error(`${name}는 부르면 안 돼요`);
  };
}

function trapped<T extends object>(real: T, module: string, names: string[]): T {
  const out: Record<string, unknown> = { ...real };
  for (const n of names) out[n] = trap(`${module}.${n}`);
  return { ...out, default: out } as T;
}

vi.mock('node:child_process', async (load) =>
  trapped(await load<object>(), 'child_process', [
    'spawn',
    'spawnSync',
    'exec',
    'execSync',
    'execFile',
    'execFileSync',
    'fork',
  ]),
);
vi.mock('node:http', async (load) => trapped(await load<object>(), 'http', ['request', 'get']));
vi.mock('node:https', async (load) => trapped(await load<object>(), 'https', ['request', 'get']));
vi.mock('node:net', async (load) =>
  trapped(await load<object>(), 'net', ['connect', 'createConnection']),
);
vi.mock('node:dns', async (load) =>
  trapped(await load<object>(), 'dns', ['lookup', 'resolve', 'resolve4', 'resolve6']),
);

const servers: ConductorWebServer[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(servers.splice(0).map((s) => s.stop()));
  cleanupStateDirs();
  cleanupOutsideDirs();
  calls.length = 0;
});

const CWD = '/work/repo';
const A = 'ord-aaaaaaaa';

/** 테스트 쪽 요청은 가로채지 않은 진짜 http로 보낸다 */
async function call(port: number, path: string): Promise<{ status: number; body: string }> {
  const http = await vi.importActual<typeof import('node:http')>('node:http');
  return new Promise((done, fail) => {
    const req = http.request({ host: '127.0.0.1', port, path }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => done({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', fail);
    req.end();
  });
}

function fixture() {
  const base = tempStateDir();
  const abs = resolve(base);
  const note = put(join(abs, 'reports', 'final.md'), '# 최종 needle');
  put(join(abs, 'reports', 'loose.md'), '떠도는 needle');
  const { dir, workers } = seed(
    [
      {
        order: {
          id: A,
          status: 'running',
          prRef: 'acme/app#12',
          issueKey: 'ACME-1',
          description: '설명',
        },
        worker: {
          kind: 'git-worktree',
          agent: 'claude',
          handle: CWD,
          startedAt: '2026-11-20T10:00:00.000Z',
        },
        reports: [{ summary: '요약 needle', refs: [note, 'https://example.com/x'] }],
      },
    ],
    base,
  );
  updateWorkerInfo(dir, workers[0]!.id, { worktreePath: CWD });
  const roots = [join(tempStateDir(), 'projects')];
  const tdir = join(roots[0]!, CWD.replace(/[^A-Za-z0-9-]/g, '-'));
  mkdirSync(tdir, { recursive: true });
  writeFileSync(
    join(tdir, 'sess-1.jsonl'),
    JSON.stringify({
      type: 'assistant',
      timestamp: '2026-11-20T10:00:01.000Z',
      message: { role: 'assistant', content: [{ type: 'text', text: '도는 중' }] },
    }) + '\n',
  );
  return { dir, roots };
}

describe('바깥으로 나가지 않는다', () => {
  it('가로채기가 걸려 있다', () => {
    expect(() => execFileSync('gh', ['--version'])).toThrow('부르면 안 돼요');
    expect(() => request('https://example.com')).toThrow('부르면 안 돼요');
    expect(calls).toEqual(['child_process.execFileSync', 'https.request']);
  });

  it('화면이 부르는 경로를 다 돌아도 프로세스를 띄우거나 네트워크로 나가지 않는다', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('fetch는 부르면 안 돼요')));
    vi.stubGlobal('fetch', fetchSpy);
    const { dir, roots } = fixture();
    const server = new ConductorWebServer({ stateDir: dir, transcriptRoots: roots, minFoldMs: 0 });
    servers.push(server);
    await server.start(0);
    const port = server.port!;

    const view = JSON.parse((await call(port, '/api/view')).body) as { stamp: string };
    const work = JSON.parse((await call(port, `/api/orders/${A}/work`)).body) as {
      sections: { source: string }[];
    };
    // 트랜스크립트를 찾는 길까지 돌았는지 본다. 못 찾으면 이 테스트가 그 길을 안 지난다
    expect(work.sections[0]!.source).toBe('transcript');
    for (const path of [
      '/',
      '/api/view',
      `/api/view?since=${encodeURIComponent(view.stamp)}`,
      `/api/detail/${A}`,
      '/api/orders',
      `/api/orders/${A}`,
      `/api/orders/${A}/work`,
      `/api/orders/${A}/refs/1`,
      '/api/search?q=needle',
      '/api/unlinked',
    ]) {
      expect((await call(port, path)).status, path).toBeLessThan(400);
    }
    expect(calls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('파일로 뽑을 때도 프로세스를 띄우거나 네트워크로 나가지 않는다', () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('fetch는 부르면 안 돼요')));
    vi.stubGlobal('fetch', fetchSpy);
    const { dir, roots } = fixture();
    const html = new ConductorWebServer({ stateDir: dir, transcriptRoots: roots }).snapshot();
    expect(html).toContain(`<template data-detail="${A}"`);
    expect(calls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
