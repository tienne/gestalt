import { afterEach, describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import {
  BUCKET_ORDER,
  STATUS_PLACEMENT,
  placeOrder,
  renderOrderList,
} from '#conductor/conductor-web/list.js';
import { detailHashes, renderOrderDetail } from '#conductor/conductor-web/detail.js';
import { getOrderDetail, loadResults, type LoadedResults } from '#conductor/conductor/results.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { ORDER_STATUSES, type Worker } from '#conductor/conductor/types.js';
import { FILTERS } from '#design-system/ui/blick/view.js';
import { cleanupStateDirs, tempStateDir } from './fixtures.js';
import { cleanupOutsideDirs, put, seed } from './results-fixtures.js';

afterEach(() => {
  cleanupStateDirs();
  cleanupOutsideDirs();
});

const XSS = '<img src=x onerror=alert(1)>';

describe('주문 상태별 묶음', () => {
  it('주문 상태마다 자리가 하나씩 있다', () => {
    expect(Object.keys(STATUS_PLACEMENT).sort()).toEqual([...ORDER_STATUSES].sort());
  });

  it('상태를 세 묶음으로 나눈다', () => {
    const table = Object.fromEntries(
      ORDER_STATUSES.map((s) => {
        const p = placeOrder(s, false);
        return [s, [p.bucket, p.state, p.label]];
      }),
    );
    expect(table).toEqual({
      queued: ['running', 'running', '대기열'],
      running: ['running', 'running', '진행 중'],
      'human-owned': ['running', 'running', '사람이 맡음'],
      'waiting-gate': ['gate', 'gate', '사람 판단 대기'],
      escalated: ['gate', 'gate', '사람 판단 대기'],
      merged: ['recent', 'done', '머지됨'],
      done: ['recent', 'done', '완료'],
      failed: ['recent', 'failed', '실패'],
      cancelled: ['recent', 'idle', '취소'],
      parked: ['recent', 'idle', '보류'],
    });
  });

  it('열린 사람 확인이 있으면 상태와 상관없이 사람 판단 대기다', () => {
    for (const s of ['running', 'done', 'queued']) {
      expect(placeOrder(s, true).bucket, s).toBe('gate');
    }
  });

  it('표에 없는 상태는 추정하지 않고 최근에 모름으로 둔다', () => {
    expect(placeOrder('teleported', false)).toEqual({
      bucket: 'recent',
      state: 'idle',
      icon: 'idle',
      label: '모름',
    });
    expect(placeOrder('__proto__', false).label).toBe('모름');
  });

  it('필터 칩과 묶음이 어긋나지 않는다', () => {
    const chip = (key: string) => FILTERS.find((f) => f.key === key)!;
    const bucketOf: Record<string, string> = { running: 'running', gate: 'gate', done: 'recent' };
    for (const s of ORDER_STATUSES) {
      const p = placeOrder(s, false);
      for (const key of ['running', 'gate', 'done']) {
        const inChip = chip(key).match({ state: p.state } as never);
        expect(inChip, `${s} ${key}`).toBe(bucketOf[key] === p.bucket);
      }
    }
  });
});

describe('주문 목록 조각', () => {
  function results() {
    const { dir } = seed([
      { order: { id: 'ord-run', status: 'running', updatedAt: '2026-11-03T00:00:00.000Z' } },
      { order: { id: 'ord-old', status: 'done', updatedAt: '2026-11-01T00:00:00.000Z' } },
      {
        order: {
          id: 'ord-new',
          status: 'merged',
          title: XSS,
          repo: 'acme/web',
          issueKey: 'ACME-7',
          updatedAt: '2026-11-04T00:00:00.000Z',
        },
      },
      { order: { id: 'ord-gat', status: 'running', updatedAt: '2026-11-02T00:00:00.000Z' } },
    ]);
    ConductorStore.open(dir).openGate({
      id: 'gate-1',
      orderId: 'ord-gat',
      type: 'merge',
      status: 'open',
      reason: '머지 확인',
      refs: [],
      openedAt: '2026-11-02T00:00:00.000Z',
    });
    return loadResults({ stateDir: dir });
  }

  it('진행 중, 사람 판단 대기, 최근 순으로 묶고 묶음 안은 최근 갱신이 위다', () => {
    const html = renderOrderList(results());
    const groups = [...html.matchAll(/<tbody class="blick-group" data-group="([^"]+)">/g)].map(
      (m) => m[1],
    );
    expect(groups).toEqual([...BUCKET_ORDER]);
    const ids = [...html.matchAll(/<tr class="blick-row" data-id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(['ord-run', 'ord-gat', 'ord-new', 'ord-old']);
    expect(html.match(/vs-activity/g)).toHaveLength(1);
    expect(html).toMatch(
      /data-group="running"><tr class="blick-group-head"><th[^>]*><span class="vs-activity"/,
    );
  });

  it('칩 개수는 묶음과 같은 수를 싣는다', () => {
    const html = renderOrderList(results());
    const count = (key: string) =>
      new RegExp(`data-filter="${key}"[^>]*>[^<]*<b class="blick-chip-count">(\\d+)</b>`).exec(
        html,
      )![1];
    expect([count('all'), count('running'), count('gate'), count('done')]).toEqual([
      '4',
      '1',
      '1',
      '2',
    ]);
  });

  it('빈 묶음은 그리지 않는다', () => {
    const { dir } = seed([{ order: { id: 'ord-one', status: 'done' } }]);
    const html = renderOrderList(loadResults({ stateDir: dir }));
    expect(html).toContain('data-group="recent"');
    expect(html).not.toContain('data-group="running"');
    expect(html).not.toContain('data-group="gate"');
  });

  it('행은 다시 묶을 값과 주문 링크를 싣고 바깥 글자는 이스케이프한다', () => {
    const html = renderOrderList(results());
    const row = /<tr class="blick-row" data-id="ord-new"[^]*?<\/tr>/.exec(html)![0];
    expect(row).toContain('data-state="done" data-bucket="recent" data-status="merged"');
    expect(row).toContain('data-repo="acme/web" data-issue="ACME-7"');
    expect(row).toContain('data-updated="2026-11-04T00:00:00.000Z"');
    expect(row).toContain('href="#order/ord-new"');
    expect(row).toContain('title="머지됨"');
    expect(row).not.toContain('<img');
    expect(row).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(row).toContain('<span data-meta="ticket">ACME-7</span>');
  });

  it('section에 묶는 방식과 주문 없는 파일 수를 싣는다', () => {
    const base = tempStateDir();
    put(join(resolve(base), 'reports', 'loose.md'), '떠도는 파일');
    const { dir } = seed([{ order: { id: 'ord-one' } }], base);
    const html = renderOrderList(loadResults({ stateDir: dir }));
    expect(html).toMatch(
      /^<section id="blick-list" class="blick-list" data-mode="state" data-unlinked="1">/,
    );
  });

  it('주문이 없으면 빈 목록 안내를 싣는다', () => {
    // 이벤트 로그가 없으면 저장소를 못 연다. 주문 하나를 심었다가 지워 빈 목록을 만든다
    const { dir } = seed([
      { order: { id: 'ord-gone', status: 'done' }, worker: { status: 'finished' } },
    ]);
    ConductorStore.open(dir).removeOrder('ord-gone');
    const html = renderOrderList(loadResults({ stateDir: dir }));
    expect(html).toContain('data-empty="true"');
    expect(html).toContain('아직 주문이 없어요.');
    expect(html).not.toContain('<table');
  });
});

describe('주문 상세 조각', () => {
  function detail(over: Record<string, unknown> = {}) {
    const base = tempStateDir();
    const note = put(join(resolve(base), 'reports', 'final.md'), '# 최종');
    const { dir } = seed(
      [
        {
          order: {
            id: 'ord-a',
            title: XSS,
            description: `## 할 일\n\n${XSS}`,
            prRef: 'acme/app#12',
            ...over,
          },
          reports: [
            { summary: `끝 ${XSS}`, refs: [note, 'javascript:alert(1)', 'https://example.com/x'] },
          ],
        },
      ],
      base,
    );
    return getOrderDetail(loadResults({ stateDir: dir }), 'ord-a')!;
  }

  it('바깥 글자는 이스케이프하고 마크다운 본문도 원시 HTML을 글자로 바꾼다', () => {
    const html = renderOrderDetail(detail());
    expect(html).not.toContain('<img');
    expect(html).toContain('<h1>&lt;img src=x onerror=alert(1)&gt;</h1>');
    expect(html).toContain('<h2>할 일</h2>');
    expect(html).not.toMatch(/<script/i);
  });

  it('탭은 결과와 작업 내용 두 개이고 선택 표시는 화면이 단다', () => {
    const html = renderOrderDetail(detail());
    expect(html).toContain(
      '<nav class="vs-tabs" aria-label="주문 보기"><a data-tab="result" href="#order/ord-a">결과</a><a data-tab="work" href="#order/ord-a/work">작업 내용</a></nav>',
    );
    expect(html).not.toContain('aria-current');
  });

  it('펼침을 지킬 카드에 data-keep을 달고 본문은 열 때 받는다', () => {
    const html = renderOrderDetail(detail());
    expect(html).toContain('<details class="vs-card" data-keep="desc">');
    expect(html).toContain(
      '<details class="vs-card" id="ref-1" data-keep="ref-1" data-body="/api/orders/ord-a/refs/1">',
    );
    expect(html).toMatch(/<time data-stamp="full" datetime="[^"]+">/);
  });

  it('PR은 GitHub 주소로 잇고 http(s)가 아닌 링크는 열기 링크를 달지 않는다', () => {
    const html = renderOrderDetail(detail());
    expect(html).toContain('href="https://github.com/acme/app/pull/12"');
    expect(html).toContain('href="https://example.com/x"');
    expect(html).not.toContain('href="javascript:');
  });

  it('보고가 없으면 설명을 펼쳐 둔다', () => {
    const { dir } = seed([{ order: { id: 'ord-b', description: '설명' } }]);
    const html = renderOrderDetail(getOrderDetail(loadResults({ stateDir: dir }), 'ord-b')!);
    expect(html).toContain('<details class="vs-card" data-keep="desc" open>');
  });
});

describe('주문 상세 해시', () => {
  function store() {
    const { dir } = seed([
      {
        order: { id: 'ord-a', status: 'done', updatedAt: '2026-11-02T00:00:00.000Z' },
        worker: { status: 'finished' },
        reports: [{ summary: '끝' }],
      },
      {
        order: { id: 'ord-b', status: 'done', updatedAt: '2026-11-01T00:00:00.000Z' },
        worker: { status: 'finished' },
      },
    ]);
    return dir;
  }
  const workKey = (w: Worker) => w.id;
  const workerOf = (r: LoadedResults, orderId: string) =>
    Object.values(r.snapshot.workers).find((w) => w.orderId === orderId)!;

  // 상세가 그리는 값을 하나씩 바꿔 그 주문 해시만 바뀌는지 본다. 하나라도 payload에서 빠지면 화면이 상세를 다시 받지 않는다
  const changes: Array<[string, (r: LoadedResults) => void, ((w: Worker) => string)?]> = [
    ['주문', (r) => void (r.snapshot.orders['ord-a']!.title = '바뀐 제목')],
    ['보고', (r) => void (r.snapshot.reports['ord-a'] = [])],
    [
      '사람 확인',
      (r) =>
        void (r.snapshot.gates['gate-a'] = {
          id: 'gate-a',
          orderId: 'ord-a',
          type: 'merge',
          status: 'open',
          reason: '머지 확인',
          refs: [],
          openedAt: '2026-11-02T00:00:00.000Z',
        } as never),
    ],
    [
      'bypass',
      (r) =>
        void r.snapshot.bypasses.push({
          orderId: 'ord-a',
          need: 'merge',
          action: 'x',
          at: '2026-11-02T00:00:00.000Z',
        } as never),
    ],
    ['refs', (r) => void r.orderRefs.set('ord-a', { refs: [] } as never)],
    [
      '관련 파일',
      (r) =>
        void r.filesByOrder.set('ord-a', [
          { key: 'k', rel: 'a.md', size: 1, mtime: 1, orderId: 'ord-a' } as never,
        ]),
    ],
    ['워커', (r) => void (workerOf(r, 'ord-a').status = 'running' as never)],
    ['작업 내용 키', () => {}, (w) => (w.orderId === 'ord-a' ? 'grown' : w.id)],
  ];

  it.each(changes)('%s 값이 바뀌면 그 주문 해시만 바뀐다', (_, change, key) => {
    const dir = store();
    const before = detailHashes(loadResults({ stateDir: dir }), workKey);
    const r = loadResults({ stateDir: dir });
    change(r);
    const after = detailHashes(r, key ?? workKey);
    expect(after['ord-a']).not.toBe(before['ord-a']);
    expect(after['ord-b']).toBe(before['ord-b']);
  });
});
