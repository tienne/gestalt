import { describe, expect, it } from 'vitest';
import { buildDocsSite } from '#viewer/visual-system/docs-site.js';
import { diagramMotionCss } from '#viewer/digest/diagram-css.js';
import { WIDGET_REVEAL_CSS } from '#design-system/visual/enter-motion.js';
import { examples } from '#viewer/visual-system/examples.js';
import {
  ISO_CONDUCTOR,
  ISO_DTS,
  ISO_FROM_GRAPH,
  ISO_INCIDENT,
  ISO_STEPS,
  ISO_TOKEN_FLOW,
  ISO_WKS,
  isoExamples,
} from '#viewer/visual-system/iso-examples.js';
import { lintIsoScene } from '#design-system/visual/iso-scene/index.js';
import { SCREENS, type ScreenEntry } from '#viewer/visual-system/inventory.js';
import {
  screenProgressProblems,
  statusBadgeProblems,
  verifyVisualSystem,
} from '#viewer/visual-system/verify.js';

describe('시각화 시스템', () => {
  it('전수 검사에서 문제가 없다', () => {
    const r = verifyVisualSystem();
    expect(r.problems).toEqual([]);
    expect(r.catalog).toBe(81);
  });

  it('상태 배지는 CSS 규칙만 있고 마크업이 없으면 잡는다', () => {
    const css =
      '<style>.vs-badge-success{} .vs-badge-warning{} .vs-badge-danger{} .vs-badge-info{}</style>';
    expect(statusBadgeProblems(css)).toHaveLength(4);
  });

  it('단계 있는 예제는 마지막 단계를 기본으로 그린다', () => {
    for (const e of examples()) {
      for (const m of e.html.matchAll(/data-vs-steps="(\d+)" data-vs-current="(\d+)"/g)) {
        expect(m[2], e.catalogId).toBe(m[1]);
      }
      // 정지본에서 흐리게 처리된 요소가 있으면 스크립트 없이 최종 값이 안 보인다
      expect(e.html, e.catalogId).not.toMatch(/class="[^"]*\bvs-off\b/);
    }
  });

  it('문서 사이트는 외부 스크립트와 스타일 없이 파일 하나로 열린다', () => {
    const { html } = buildDocsSite();
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html).not.toMatch(/<link[^>]+stylesheet/);
    const hosts = new Set([...html.matchAll(/href="https?:\/\/([^/"]+)/g)].map((m) => m[1]));
    expect([...hosts]).toEqual([]);
  });

  it('예제마다 모션 다시 보기 버튼이 있고 제품 도식은 요약 뷰어와 같은 진입 모션을 쓴다', () => {
    const { html } = buildDocsSite();
    const exs = html.match(/<article class="ex">/g) ?? [];
    const btns = html.match(/data-ex-replay hidden>모션 다시 보기<\/button>/g) ?? [];
    expect(exs.length).toBeGreaterThan(0);
    expect(btns).toHaveLength(exs.length);
    expect(html).toContain(diagramMotionCss('.vs-product '));
    expect(diagramMotionCss('.vs-product ')).not.toMatch(/(^|[^ ])\.vs-armed/m);
    // 위젯 단계 공개와 스캔 막대 정지 규칙은 도식 CSS가 한 번만 싣는다
    expect(diagramMotionCss('.vs-product ')).toContain(WIDGET_REVEAL_CSS);
    expect(html.split(WIDGET_REVEAL_CSS).length - 1).toBe(1);
    expect(html.split('.vs-product .dg-svg rect.dg-scan{fill:').length - 1).toBe(1);
    expect(
      () =>
        new Function(html.match(/<script>(\(function\(\)\{\n {2}var root[\s\S]*?)<\/script>/)![1]!),
    ).not.toThrow();
  });
});

describe('화면 이행 순서', () => {
  const at = (id: string, phase: 1 | 2 | 3, status: ScreenEntry['status'], evidence = ['근거']) =>
    ({ ...SCREENS[0]!, id, phase, status, evidence, motions: [] }) as ScreenEntry;

  it('2차 화면이 전부 검증돼야 3차를 연다', () => {
    expect(screenProgressProblems([at('a', 2, 'applied'), at('b', 3, 'in-progress')])).toEqual([
      'b: 3차를 열었는데 앞 단계에 검증 안 된 화면 있음 (a)',
    ]);
    expect(screenProgressProblems([at('a', 2, 'verified'), at('b', 3, 'in-progress')])).toEqual([]);
  });

  it('제외한 앞 단계 화면은 막지 않고 계획만 잡힌 다음 단계도 막지 않는다', () => {
    expect(
      screenProgressProblems([
        at('a', 2, 'out-of-scope'),
        at('b', 2, 'applied'),
        at('c', 3, 'planned'),
      ]),
    ).toEqual([]);
  });

  it('근거 없는 verified와 규칙에 없는 모션을 잡는다', () => {
    expect(
      screenProgressProblems([
        at('a', 1, 'verified', []),
        { ...at('b', 1, 'planned'), motions: ['motion-spin'] },
      ]),
    ).toEqual(['a: 검증 근거 없이 verified', 'b: 모션 motion-spin 정의 없음']);
  });

  it('제약을 비워 둔 verified를 잡는다', () => {
    expect(screenProgressProblems([{ ...at('a', 1, 'verified'), constraints: [] }])).toEqual([
      'a: 호스트 제약 기록 없이 verified',
    ]);
  });

  it('지금 이행표가 이행 순서 검사를 통과하고 2차는 전부 검증됐다', () => {
    expect(screenProgressProblems(SCREENS)).toEqual([]);
    expect(SCREENS.filter((s) => s.phase === 2).every((s) => s.status === 'verified')).toBe(true);
  });
});

describe('아이소메트릭 장면 예시', () => {
  const data = {
    ISO_DTS,
    ISO_WKS,
    ISO_FROM_GRAPH,
    ISO_STEPS,
    ISO_CONDUCTOR,
    ISO_INCIDENT,
    ISO_TOKEN_FLOW,
  };

  it.each(Object.entries(data))('%s는 lint 오류와 경고가 없다', (_, d) => {
    expect(lintIsoScene(d)).toEqual([]);
  });

  // 1200px 창에서 문서 본문 783px 중 장면이 쓰는 폭이다
  const DOCS_STAGE_WIDTH = 749;
  it.each(isoExamples().map((e) => [e.title, e.html]))(
    '%s 예시는 문서 본문 폭에서 가로로 스크롤되지 않는다',
    (_, html) => {
      const min = Number(/min-width:(\d+)px/.exec(html)![1]);
      expect(min).toBeLessThanOrEqual(DOCS_STAGE_WIDTH);
    },
  );

  it('예시를 더하면 위 lint 목록에도 데이터를 더한다', () => {
    expect(Object.keys(data)).toHaveLength(isoExamples().length);
  });
});
