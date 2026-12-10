import { parseVisual } from '#viewer/onboarding/lint.js';
import { VISUAL_CATALOG_IDS, type VisualCatalogId } from '#viewer/onboarding/schema.js';
import { VISUAL_SCRIPTS, drawVisual, visualsCss } from '#viewer/onboarding/visuals.js';
import { describe, expect, it } from 'vitest';

/** 카탈로그 id마다 렌더러가 받는 가장 작은 데이터 */
const SAMPLE_DATA: Record<VisualCatalogId, unknown> = {
  flow: { steps: [{ label: '요청' }, { label: '<처리>' }] },
  cycle: { steps: [{ label: '읽기' }, { label: '쓰기' }, { label: '검사' }] },
  hub: { center: { label: '중심' }, satellites: [{ label: '하나' }, { label: '둘' }] },
  tree: { root: { label: '뿌리', children: [{ label: '가지' }] } },
  timeline: {
    events: [
      { when: '1단계', label: '시작' },
      { when: '2단계', label: '끝' },
    ],
  },
  'stat-card': { value: '12', label: '명령 수' },
  'compare-columns': {
    columns: [
      { title: '전', items: [{ label: '손으로' }] },
      { title: '후', items: [{ label: '자동으로' }] },
    ],
  },
  'group-map': { groups: [{ name: '만들기', when: '처음 쓸 때', items: ['init'] }] },
  'node-graph': {
    groups: ['안'],
    nodes: [
      { id: 'a', label: 'A', group: 0, x: 40, y: 40 },
      { id: 'b', label: 'B', group: 0, x: 200, y: 40 },
    ],
    edges: [{ from: 'a', to: 'b' }],
  },
  'bar-horizontal': { unit: '개', max: 10, items: [{ label: '파일', value: 4 }] },
  'layer-stack': {
    layers: [
      { name: '화면', value: 'ui' },
      { name: '저장', value: 'db' },
    ],
  },
  'combo-converge': { inputs: ['문서', '코드'], result: '설명' },
  'source-cite': { text: '설명은 근거를 단다', cites: [{ label: 'README' }] },
  stepper: {
    title: '순서',
    items: [
      { id: 'a', label: '하나' },
      { id: 'b', label: '둘' },
    ],
  },
  sequence: {
    title: '호출',
    actors: [
      { id: 'u', label: '사용자' },
      { id: 's', label: '서버' },
    ],
    messages: [{ id: 'm', from: 'u', to: 's', label: '요청' }],
  },
};

describe('drawVisual', () => {
  it.each(VISUAL_CATALOG_IDS)('%s를 기존 렌더러로 그린다', (id) => {
    const v = parseVisual({ catalogId: id, data: SAMPLE_DATA[id] });
    expect(v).not.toBeNull();
    const html = drawVisual(v!, `ob-${id}`);
    expect(html).toMatch(/^<(figure|div|section|p)/);
    expect(html).not.toMatch(/<script/i);
  });

  it('글자는 이스케이프한다', () => {
    const html = drawVisual(parseVisual({ catalogId: 'flow', data: SAMPLE_DATA.flow })!, 'x');
    expect(html).not.toContain('<처리>');
    expect(html).toContain('&lt;처리&gt;');
  });

  it('위젯은 단계 런타임이 찾는 상자로 감싼다', () => {
    const html = drawVisual(
      parseVisual({ catalogId: 'stepper', data: SAMPLE_DATA.stepper })!,
      'ob-w1',
    );
    expect(html).toContain('data-widget id="ob-w1"');
  });

  it('도식은 디지스트 틀을 쓰고 디지스트 스크립트가 필요한 버튼은 CSS로 숨긴다', () => {
    const html = drawVisual(parseVisual({ catalogId: 'cycle', data: SAMPLE_DATA.cycle })!, 'x');
    expect(html).toContain('class="diagram"');
    expect(visualsCss('.ob ')).toContain('.ob .zoom-btn,.ob .replay-btn{display:none}');
  });

  it('그림 스크립트는 디자인 시스템 런타임 둘이다', () => {
    expect(VISUAL_SCRIPTS).toHaveLength(2);
  });
});
