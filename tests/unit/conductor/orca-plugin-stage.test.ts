import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as source from '#design-system/ui/blick/stage-canvas.js';
import * as view from '#design-system/ui/blick/view.js';
import * as copy from '../../../orca-plugin/src/stage-canvas.js';
import { renderStageLine } from '../../../orca-plugin/src/stage-line.js';
import { TERMINAL_STYLE } from '../../../orca-plugin/src/terminal-markup.js';

// 오르카 플러그인은 레포 코드를 import하지 못해서 단계 캔버스 렌더 코드를 orca-plugin/src에 복사해 둔다.
// 한쪽만 고치면 browse 상세와 오르카 터미널 상세가 다른 카드를 그리니 같은 모델을 양쪽에 넣어 마크업을 맞춰 본다

const card = (id: string, extra: Partial<source.StageCardInput> = {}): source.StageCardInput => ({
  id,
  kind: 'skill',
  name: id,
  state: 'idle',
  active: false,
  ...extra,
});

/** 단일 체인. 카드 종류 여섯과 '모름' 값, 링크, 바깥 텍스트를 한 캔버스에 담는다 */
function chain(): source.StageCardInput[] {
  return [
    card('iv', {
      kind: 'interview',
      state: 'done',
      qa: {
        key: 'interview',
        items: [
          { question: '어느 화면인가요?', answer: '목록 <b>화면</b>' },
          { question: '갱신은요?' },
        ],
      },
    }),
    card('sp', { kind: 'spec', state: 'done', qa: { key: 'spec', items: [] } }),
    card('sp2', { kind: 'spec', state: 'done', qa: { key: 'spec', items: null } }),
    card('ex', {
      kind: 'execute',
      state: 'running',
      active: true,
      execute: {
        sessionId: 'sess-1234567890',
        done: 3,
        total: 4,
        score: '0.91',
        href: 'http://127.0.0.1:7931/#session/sess-1234567890',
      },
    }),
    card('ex2', {
      kind: 'execute',
      state: 'failed',
      execute: { sessionId: null, done: null, total: null },
    }),
    card('ex3', {
      kind: 'execute',
      state: 'done',
      execute: { sessionId: 's3', done: 0, total: 0, href: 'https://example.com/s3' },
    }),
    card('sh', {
      kind: 'ship',
      state: 'gate',
      ship: {
        rounds: [
          { round: 1, verdict: 'request_changes', comments: 4 },
          { round: 2, verdict: 'approve', comments: 0 },
          { round: 3, verdict: 'comment', comments: 1 },
          { round: 4, verdict: null, comments: 0 },
        ],
        ci: 'passed',
        ciAt: '2026-12-01T00:00:00.000Z',
        prRef: 'acme/app#12',
      },
    }),
    card('sh2', { kind: 'ship', state: 'idle', ship: { rounds: null, ci: null } }),
    card('sh3', { kind: 'ship', state: 'done', ship: { rounds: [], ci: 'failed' } }),
    card('sh4', { kind: 'ship', state: 'done', ship: { rounds: [], ci: 'pending' } }),
    card('sh5', { kind: 'ship', state: 'done', ship: { rounds: [], ci: 'none' } }),
    card('sk', { kind: 'skill', name: '<img src=x onerror=alert(1)>', state: 'idle' }),
  ];
}

/** 분할 부모. dependsOn 깊이와 순환, 목록에 없는 id, 자식 주문 링크 종류를 담는다 */
function split(): [Parameters<typeof source.layoutSplit>[0], source.StageCardInput] {
  const child = (id: string, href: string, status: string, prRef?: string) =>
    card(id, {
      kind: 'order',
      state: status === 'done' ? 'done' : 'running',
      order: {
        id,
        status,
        href,
        steps: [
          { name: 'interview', state: 'done' },
          { name: 'execute', state: 'running' },
          { name: 'ship', state: 'idle' },
        ],
        ...(prRef ? { prRef } : {}),
      },
    });
  return [
    [
      { card: child('u1', '#order/u1', 'done', 'acme/app#3'), dependsOn: [] },
      { card: child('u2', 'http://localhost:7914/#order/u2', 'running'), dependsOn: [] },
      { card: child('u3', 'javascript:alert(1)', 'running'), dependsOn: ['u1', 'u2'] },
      { card: child('u4', '#order/u4', 'running'), dependsOn: ['u5'] },
      { card: child('u5', '#order/u5', 'running'), dependsOn: ['u4'] },
      { card: child('u6', '#order/u6', 'running'), dependsOn: ['없는-id'] },
    ],
    card('ship', { kind: 'ship', state: 'idle', ship: { rounds: null, ci: null } }),
  ];
}

describe('오르카 플러그인 단계 캔버스 복사본', () => {
  it('단일 체인 배치와 마크업이 원본과 같다', () => {
    const a = source.layoutChain(chain());
    const b = copy.layoutChain(chain());
    expect(b).toEqual(a);
    for (const spinner of [true, false]) {
      expect(copy.renderStageCanvas(b, { spinner })).toBe(source.renderStageCanvas(a, { spinner }));
    }
  });

  it('분할 부모 배치와 마크업이 원본과 같다', () => {
    const a = source.layoutSplit(...split());
    const b = copy.layoutSplit(...split());
    expect(b).toEqual(a);
    expect(copy.renderStageCanvas(b, { spinner: true })).toBe(
      source.renderStageCanvas(a, { spinner: true }),
    );
  });

  it('빈 캔버스 안내가 원본과 같다', () => {
    expect(copy.renderStageCanvas(copy.layoutChain([]), { spinner: false })).toBe(
      source.renderStageCanvas(source.layoutChain([]), { spinner: false }),
    );
  });

  it('카드 크기와 줌 범위, 간격 상수가 원본과 같다', () => {
    const pick = (m: Record<string, unknown>) =>
      Object.fromEntries(
        [
          'CARD_W',
          'CARD_H',
          'CANVAS_PAD',
          'ZOOM_MIN',
          'ZOOM_MAX',
          'STAGE_GAP_X',
          'STAGE_GAP_Y',
          'STAGE_BODY_PX',
        ].map((k) => [k, m[k]]),
      );
    expect(pick(copy)).toEqual(pick({ ...view, ...source }));
  });

  it('복사본은 다른 파일을 import하지 않는다', () => {
    const text = readFileSync(join(__dirname, '../../../orca-plugin/src/stage-canvas.ts'), 'utf8');
    expect(text).not.toMatch(/^import\s/m);
  });
});

describe('오르카 터미널 CSS', () => {
  // 터미널 상세는 design-system의 css.ts를 못 싣고 terminal-markup.ts에 옮겨 둔 CSS로 그린다.
  // 단계 캔버스나 타임라인에 클래스가 새로 생기면 그 규칙도 옮겨 와야 해서 빠진 클래스를 찾는다
  // 아래 클래스는 css.ts에도 단계 캔버스용 규칙이 없다. 겉모양은 blick-canvas, blick-card와
  // data-role, data-kind 속성으로 잡고 이 이름들은 스크립트와 테스트가 고를 때만 쓴다
  const HOOK_ONLY = new Set([
    'blick-stage-canvas',
    'blick-stage-card',
    'is-done',
    'is-interview',
    'is-spec',
    'is-execute',
    'is-gate',
    'is-ship',
    'is-skill',
    'is-order',
  ]);

  it('단계 캔버스와 타임라인이 쓰는 클래스마다 규칙이 있다', () => {
    const chainCanvas = copy.layoutChain(chain());
    const splitCanvas = copy.layoutSplit(...split());
    // 터미널은 스피너 없이 그린다(terminal-markup.ts의 stageBlock)
    const html = [chainCanvas, splitCanvas, copy.layoutChain([])]
      .map((c) => copy.renderStageCanvas(c, { spinner: false }) + renderStageLine(c))
      .join('');
    const classes = new Set<string>();
    for (const m of html.matchAll(/class="([^"]+)"/g)) {
      for (const k of m[1]!.split(/\s+/)) if (k) classes.add(k);
    }
    expect(classes.size).toBeGreaterThan(10);
    const missing = [...classes].filter(
      (k) => !HOOK_ONLY.has(k) && !new RegExp(`\\.${k}(?![\\w-])`).test(TERMINAL_STYLE),
    );
    expect(missing).toEqual([]);
  });
});
