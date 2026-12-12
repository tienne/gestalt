import {
  ENTER_KEYFRAMES,
  ENTER_RUNTIME_JS,
  VISUAL_ENTER_ROLES,
  WIDGET_REVEAL_CSS,
  enterMotionCss,
} from '#design-system/visual/enter-motion.js';
import { ISO_SCENE_CSS, ISO_SCENE_JS } from '#design-system/visual/iso-scene/index.js';
import { diagramEnterCss } from '#viewer/digest/diagram-css.js';
import { parseVisual } from '#viewer/onboarding/lint.js';
import { VISUAL_CATALOG_IDS, type VisualCatalogId } from '#viewer/onboarding/schema.js';
import {
  ENTER_TARGETS,
  VISUAL_SCRIPTS,
  drawVisual,
  visualsCss,
} from '#viewer/onboarding/visuals.js';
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
  'iso-scene': {
    groups: ['사람', '서버'],
    nodes: [
      { id: 'dev', label: '개발자', group: 0, x: 40, y: 80, human: true },
      { id: 'db', label: 'DB', group: 1, x: 280, y: 80, shape: 'cylinder', glyph: 'gear' },
    ],
    edges: [{ from: 'dev', to: 'db', label: '쿼리' }],
  },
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

  it('도식은 본문 글자 크기를 넘지 않는 폭 범위를 달고 감싼다', () => {
    const html = drawVisual(parseVisual({ catalogId: 'hub', data: SAMPLE_DATA.hub })!, 'x');
    const m = html.match(/^<div class="ob-fit" style="--ob-fit-min:(\d+)px;--ob-fit-max:(\d+)px">/);
    expect(m).not.toBeNull();
    expect(Number(m![2])).toBeGreaterThan(Number(m![1]));
  });

  it('비교 칸의 긴 문장은 말줄임 없이 줄을 바꿔 다 보인다', () => {
    const label = '생각하는 쪽과 고치는 쪽이 갈라져 맥락을 두 번 넘겨야 하고 호출 비용이 따로 든다';
    const data = {
      columns: [
        { title: '전', items: [{ label }] },
        { title: '후', items: [{ label: '키 없이 돈다' }] },
      ],
    };
    const html = drawVisual(parseVisual({ catalogId: 'compare-columns', data })!, 'x');
    const svg = html.slice(html.indexOf('<svg'), html.indexOf('</svg>'));
    expect(svg).not.toContain('…');
    expect(svg).toContain('<tspan');
  });

  it('다섯 단계 흐름도 그림 칸에 들면 가로로 눕힌다', () => {
    const data = { steps: ['읽기', '묻기', '점수', '쓰기', '검사'].map((label) => ({ label })) };
    const html = drawVisual(parseVisual({ catalogId: 'flow', data })!, 'x');
    const m = html.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)!;
    expect(Number(m[1])).toBeGreaterThan(Number(m[2]));
  });

  it('시퀀스 목록은 접힌 목록으로 넣고 늘 보이는 낭독 목록은 안 붙인다', () => {
    const html = drawVisual(
      parseVisual({ catalogId: 'sequence', data: SAMPLE_DATA.sequence })!,
      'ob-w2',
    );
    expect(html).toMatch(
      /<details class="dg-outline"><summary>목록으로 보기<\/summary><ul><li>[^<]*요청/,
    );
    expect(html).not.toContain('sr-only');
  });

  it('그림 스크립트는 디자인 시스템 런타임 넷과 진입 호출이다', () => {
    expect(VISUAL_SCRIPTS).toHaveLength(5);
    expect(VISUAL_SCRIPTS[2]).toBe(ISO_SCENE_JS);
    expect(VISUAL_SCRIPTS[3]).toBe(ENTER_RUNTIME_JS);
    expect(VISUAL_SCRIPTS[4]).toContain(`window.gestaltEnter(${JSON.stringify(ENTER_TARGETS)})`);
  });

  it('입체 장면은 노드에 적은 도형과 아이콘으로 그리고 장면 CSS를 싣는다', () => {
    const html = drawVisual(
      parseVisual({ catalogId: 'iso-scene', data: SAMPLE_DATA['iso-scene'] })!,
      'ob-iso',
    );
    expect(html).toContain('class="vs-fig');
    expect(html).toMatch(/iso-k-cylinder/);
    expect(html).toMatch(/iso-k-figure/);
    expect(visualsCss('.ob ')).toContain(ISO_SCENE_CSS);
  });

  it('그림 CSS는 공용 그림과 도식, 위젯 본문의 진입 규칙을 싣는다', () => {
    const css = visualsCss('.tour-main ');
    expect(css).toContain(ENTER_KEYFRAMES);
    expect(css).toContain(enterMotionCss(VISUAL_ENTER_ROLES, { scope: '.tour-main ' }));
    expect(css.split(WIDGET_REVEAL_CSS).length - 1).toBe(1);
    expect(css).not.toContain(enterMotionCss(VISUAL_ENTER_ROLES));
    expect(css).toContain(diagramEnterCss('.tour-main '));
    expect(css).toContain('.tour-main .vs-armed.vs-play .w-body{animation:vs-enter-up');
  });
});
