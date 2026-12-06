import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as source from '#design-system/ui/blick/stage-canvas.js';
import * as view from '#design-system/ui/blick/view.js';
import * as copy from '../../../orca-plugin/src/stage-canvas.js';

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

  it('복사본은 import 없이 혼자 선다', () => {
    const text = readFileSync(join(__dirname, '../../../orca-plugin/src/stage-canvas.ts'), 'utf8');
    expect(text).not.toMatch(/^import\s/m);
  });
});
