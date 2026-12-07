import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import { EventStore } from '#core/events/store.js';
import { SessionManager } from '#engine/interview/session.js';
import { snapshotBlick, type BlickBuildOptions } from '#viewer/blick/build.js';
import {
  blickStamp,
  createBlickSource,
  respondBlick,
  type BlickSource,
  type BlickSourceOptions,
} from '#viewer/blick/server.js';

interface View {
  stamp: string;
  list: string;
  hashes: Record<string, string>;
}

interface Reply {
  handled: boolean;
  status: number;
  headers: Record<string, string>;
  body: string;
}

const PATHS = { view: '/api/session-view', detail: '/api/session-detail/' };

// 요청 거르기와 리슨은 합친 뷰어 서버가 맡는다. 여기서는 접기 소스와 경로 응답만 본다
function ask(source: BlickSource, path: string): Reply {
  const reply: Reply = { handled: false, status: 0, headers: {}, body: '' };
  const res = {
    writeHead(status: number, headers: Record<string, string>) {
      reply.status = status;
      reply.headers = Object.fromEntries(
        Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
      );
      return this;
    },
    end(body?: string) {
      reply.body = body ?? '';
      return this;
    },
  } as unknown as ServerResponse;
  reply.handled = respondBlick(source, new URL(path, 'http://127.0.0.1'), PATHS, res);
  return reply;
}

const viewOf = (r: Reply) => JSON.parse(r.body) as View;
const since = (stamp: string) => `${PATHS.view}?since=${encodeURIComponent(stamp)}`;

describe('blick 접기 소스와 경로 응답', () => {
  let home: string;
  let dbPath: string;
  let folds: number;

  const countingSnapshot = (opts: BlickBuildOptions) => {
    folds++;
    return snapshotBlick(opts);
  };
  const source = (opts: Omit<BlickSourceOptions, 'dbPath' | 'all'> = {}) =>
    createBlickSource({ dbPath, all: true, ...opts });

  const seed = (topic: string) => {
    const writer = new EventStore(dbPath);
    const s = new SessionManager(writer).create(topic, 'greenfield', {
      repoRoot: '/work/repo-a',
      worktreePath: '/work/repo-a',
      branch: 'main',
    });
    writer.close();
    return s.sessionId;
  };

  beforeEach(() => {
    home = resolve(`.gestalt-test/blick-source-${randomUUID()}`);
    dbPath = join(home, 'events.db');
    folds = 0;
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  it('갱신 경로와 상세 경로가 아니면 아무것도 안 보내고 false다', () => {
    seed('경로');
    const r = ask(source(), '/api/view');
    expect(r.handled).toBe(false);
    expect(r.status).toBe(0);
  });

  it('주문 보기 출처의 스탬프가 바뀌면 db가 그대로여도 다시 접고 새 링크를 싣는다', () => {
    const id = seed('컨덕터 세션');
    let links: Record<string, string> = {};
    let stamp = 'links-1';
    const src = source({
      minFoldMs: 0,
      orderLinks: {
        stamp: () => stamp,
        resolver: () => (kind, sid) => {
          const order = links[`${kind}:${sid}`];
          return order ? { href: `#order/${order}` } : undefined;
        },
      },
    });
    const first = viewOf(ask(src, PATHS.view));
    expect(first.stamp).toBe(`${blickStamp(dbPath)}|links-1`);
    expect(first.list).not.toContain('blick-order-link');
    expect(ask(src, since(first.stamp)).status).toBe(204);

    links = { [`interview:${id}`]: 'ord-a' };
    stamp = 'links-2';
    const changed = ask(src, since(first.stamp));
    expect(changed.status).toBe(200);
    const next = viewOf(changed);
    expect(next.list).toContain('href="#order/ord-a"');
    expect(next.hashes[id]).not.toBe(first.hashes[id]);
    expect(ask(src, `${PATHS.detail}${encodeURIComponent(id)}`).body).toContain('#order/ord-a');
  });

  it('stampLinks가 false면 스탬프가 events.db만 본다', () => {
    seed('링크 스탬프');
    const src = source({
      minFoldMs: 0,
      stampLinks: false,
      orderLinks: { stamp: () => 'links-1', resolver: () => () => undefined },
    });
    expect(viewOf(ask(src, PATHS.view)).stamp).toBe(blickStamp(dbPath));
  });

  it('응답마다 iframe과 교차 출처 읽기를 막는 헤더를 싣는다. 204도 같다', () => {
    seed('헤더');
    const src = source();
    const full = ask(src, PATHS.view);
    const same = ask(src, since(viewOf(full).stamp));
    expect(same.status).toBe(204);
    for (const res of [full, same]) {
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
      expect(res.headers['content-security-policy']).toBe("frame-ancestors 'none'");
      expect(res.headers['cache-control']).toBe('no-store');
    }
  });

  it('db가 그대로면 다시 접지 않고 204를 낸다. 쓰기가 생기면 한 번만 다시 접는다', () => {
    seed('처음');
    const src = source({ snapshot: countingSnapshot, minFoldMs: 0 });
    const first = viewOf(ask(src, PATHS.view));
    expect(folds).toBe(1);
    expect(ask(src, since(first.stamp)).status).toBe(204);
    expect(folds).toBe(1);
    expect(src.folds).toBe(1);

    const added = seed('새로 생긴 인터뷰');
    const changed = ask(src, since(first.stamp));
    expect(changed.status).toBe(200);
    const next = viewOf(changed);
    expect(next.stamp).not.toBe(first.stamp);
    expect(next.list).toContain(added);
    expect(next).not.toHaveProperty('details');
    expect(Object.keys(next.hashes).sort()).toEqual(Object.keys(first.hashes).concat(added).sort());
    expect(folds).toBe(2);

    expect(ask(src, since(next.stamp)).status).toBe(204);
    expect(folds).toBe(2);
  });

  it('접기 사이 간격 안에서는 이전 접기를 돌려주고 스탬프를 덮지 않는다', () => {
    seed('간격');
    const src = source({ snapshot: countingSnapshot, minFoldMs: 60_000 });
    const first = viewOf(ask(src, PATHS.view));
    seed('간격 안에 생긴 인터뷰');
    expect(ask(src, since(first.stamp)).status).toBe(204);
    expect(folds).toBe(1);
  });

  it('시계가 뒤로 가면 간격을 믿지 않고 바로 다시 접는다', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-11-01T01:00:00.000Z'));
      seed('시계');
      const src = source({ snapshot: countingSnapshot, minFoldMs: 60_000 });
      const first = viewOf(ask(src, PATHS.view));
      vi.setSystemTime(new Date('2026-11-01T00:00:00.000Z'));
      seed('시계를 되돌린 뒤 생긴 인터뷰');
      expect(ask(src, since(first.stamp)).status).toBe(200);
      expect(folds).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('상세는 상세 경로로 하나씩 text/plain으로 내준다', () => {
    const id = seed('상세');
    const src = source();
    const view = viewOf(ask(src, PATHS.view));
    const detail = ask(src, `${PATHS.detail}${encodeURIComponent(id)}`);
    expect(detail.status).toBe(200);
    expect(detail.headers['content-type']).toContain('text/plain');
    expect(detail.headers['x-content-type-options']).toBe('nosniff');
    expect(detail.body).toContain(`data-detail="${id}"`);
    expect(detail.body).toContain(`data-hash="${view.hashes[id]}"`);
    expect(ask(src, `${PATHS.detail}nope`).status).toBe(404);
    expect(ask(src, `${PATHS.detail}%E0%A4%A`).status).toBe(404);
  });

  it('접을 때마다 소스 수명 동안 같은 레포 resolver를 넘긴다', () => {
    seed('리졸버');
    const seen: BlickBuildOptions['resolveRepo'][] = [];
    const src = source({
      minFoldMs: 0,
      snapshot: (opts) => {
        seen.push(opts.resolveRepo);
        return snapshotBlick(opts);
      },
    });
    src.view();
    seed('리졸버 둘');
    src.view();
    expect(seen).toHaveLength(2);
    expect(typeof seen[0]).toBe('function');
    expect(seen[1]).toBe(seen[0]);
  });

  it('스탬프는 본 파일과 -wal의 시각과 크기를 함께 본다', () => {
    expect(blickStamp(dbPath)).toBe('-|-');
    seed('스탬프');
    const stamp = blickStamp(dbPath);
    expect(stamp.split('|')).toHaveLength(2);
    expect(stamp.startsWith('-')).toBe(false);
  });

  it('db가 없으면 만들지 않고 빈 목록을 보이다가 생기면 갱신한다', () => {
    const src = source({ minFoldMs: 0 });
    expect(src.view().listHtml).toContain('아직 기록된 세션이 없어요');
    expect(existsSync(dbPath)).toBe(false);
    const stamp = blickStamp(dbPath);

    const id = seed('나중에 생긴 인터뷰');
    const res = ask(src, since(stamp));
    expect(res.status).toBe(200);
    expect(viewOf(res).list).toContain(id);
  });
});
