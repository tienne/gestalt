import { diagramFigure, diagramParts, type BlockHtmlContext } from '../digest/render-blocks.js';
import { diagramSchema, type Diagram } from '../digest/diagram-schema.js';
import type { LensHtmlContext } from '../digest/render-lens.js';
import { widgetHtml } from '../digest/render-widgets.js';
import { widgetSchema, type Widget } from '../digest/lens-widget-schema.js';
import type { Transcript } from '../digest/schema.js';
import {
  ACCENT_PRESETS,
  BACKGROUND_PRESETS,
  resolveColorTheme,
} from '#design-system/theme/color.js';
import { esc } from '#design-system/visual/render.js';

/**
 * 제품 렌더러로 그린 예제. Video Digest 도식 17종은 render-blocks.ts의 diagramParts를,
 * Lens 위젯 11종은 render-widgets.ts의 widgetHtml을 그대로 부른다. 문서 사이트에서 보는 그림이 제품과 같은 코드에서 나온다.
 * 예제 값은 스키마로 한 번 통과시켜 제품이 받지 않는 모양이 문서에 실리지 않게 한다.
 */

const blockCtx: BlockHtmlContext = {
  escape: esc,
  cite: () => '',
  time: () => '',
  sec: () => 0,
};

const C = { key: 0, from: 0, to: 0 };

const lensCtx: LensHtmlContext = {
  escape: esc,
  inline: esc,
  cite: () => '<a class="cite" href="#">¶1</a>',
  loc: (i: number) => `<span class="loc">¶${i}</span>`,
  source: null,
  transcript: { segments: [] } as unknown as Transcript,
};

export const DIAGRAM_SAMPLES: Record<string, Diagram> = Object.fromEntries(
  (
    [
      {
        kind: 'flow',
        caption: 'Execute 한 회차',
        steps: [
          { label: '인터뷰' },
          { label: '스펙' },
          { label: '계획' },
          { label: '실행' },
          { label: '평가' },
        ],
      },
      {
        kind: 'cycle',
        caption: '개선 루프',
        steps: [{ label: '실행' }, { label: '평가' }, { label: '진화' }, { label: '재실행' }],
      },
      {
        kind: 'compare',
        caption: 'Passthrough와 직접 호출',
        columns: [
          {
            title: 'Passthrough',
            items: [{ label: '세션 모델이 실행' }, { label: 'API 키 불필요' }],
          },
          { title: '직접 호출', items: [{ label: '서버가 모델 호출' }, { label: 'API 키 필요' }] },
        ],
      },
      {
        kind: 'tree',
        caption: '플러그인 자산',
        root: {
          label: 'plugin/',
          children: [
            { label: 'skills', children: [{ label: 'lens' }, { label: 'video-digest' }] },
            { label: 'role-agents', children: [{ label: 'presentation-designer' }] },
          ],
        },
      },
      {
        kind: 'timeline',
        caption: '릴리스 흐름',
        events: [
          { when: '월', label: '브랜치 생성' },
          { when: '화', label: 'gate 통과' },
          { when: '수', label: '태그 푸시' },
          { when: '목', label: 'npm 배포' },
        ],
      },
      {
        kind: 'matrix',
        caption: '작업 분류',
        x: { low: '영향 작음', high: '영향 큼' },
        y: { low: '쉬움', high: '어려움' },
        cells: [
          [{ label: '보류' }],
          [{ label: '계획 수립' }],
          [{ label: '바로 처리' }],
          [{ label: '우선 처리' }],
        ],
      },
      {
        kind: 'causal',
        caption: '리뷰 라운드가 늘어나는 이유',
        inputs: [{ label: '제안 미검증' }, { label: 'PR 크기' }],
        center: { label: '리뷰 라운드 증가' },
        outputs: [{ label: '머지 지연' }],
      },
      {
        kind: 'beforeAfter',
        caption: '테마 선택',
        before: { title: '전', items: [{ label: '자동, 밝게, 어둡게' }] },
        after: { title: '후', items: [{ label: '배경 6개' }, { label: '강조색 34개' }] },
      },
      {
        kind: 'hub',
        caption: 'Execute 엔진',
        center: { label: 'Execute' },
        satellites: [
          { label: 'Planning' },
          { label: 'Evaluate', focus: true },
          { label: 'Evolve' },
          { label: 'Code Review' },
        ],
      },
      {
        kind: 'stat',
        caption: '대비 검사',
        value: '9,792건',
        label: '204개 테마의 역할별 대비 검사, 실패 0',
      },
      {
        kind: 'pickGrid',
        caption: '1차 적용 제품',
        cells: [
          { label: 'Presentation', picked: true },
          { label: 'Lens', picked: true },
          { label: 'Video Digest', picked: true },
          { label: 'PRD View' },
          { label: 'Local PR' },
          { label: 'Peer' },
        ],
      },
      {
        kind: 'swimlane',
        caption: '컨덕터 주문 처리',
        lanes: ['사람', '컨덕터', '워커'],
        steps: [
          { label: '주문', lane: 0 },
          { label: '워커 배정', lane: 1 },
          { label: '구현과 gate', lane: 2 },
          { label: 'PR 생성', lane: 2 },
          { label: '리뷰 확인', lane: 1 },
          { label: '머지 승인', lane: 0 },
          { label: '머지', lane: 1 },
        ],
      },
      {
        kind: 'gantt',
        caption: '요약 도식 추가 일정',
        periods: ['1일', '2일', '3일', '4일', '5일'],
        tasks: [
          { label: '스키마와 lint', start: 0, end: 1 },
          { label: 'SVG 그리기', start: 2, end: 3, after: 0 },
          { label: '문서 예제', start: 1, end: 3 },
          { label: '에이전트 기준', start: 3, end: 4 },
          { label: 'gate와 PR', start: 4, end: 4, after: 1 },
        ],
      },
      {
        kind: 'fishbone',
        caption: '리뷰 라운드가 길어지는 원인',
        effect: { label: '리뷰 라운드 반복' },
        causes: [
          { title: '제안', items: [{ label: '게시 전 검증 없음' }, { label: '근거 없는 제안' }] },
          {
            title: 'PR 크기',
            items: [{ label: '변경 파일이 많음' }, { label: '한 PR에 여러 목적' }],
          },
          { title: '요구사항', items: [{ label: '인터뷰 생략' }] },
          { title: '게이트', items: [{ label: '예외 플래그' }, { label: '로컬에 없는 CI 검사' }] },
          { title: '문서', items: [{ label: '룰과 예시가 다름' }] },
        ],
      },
      {
        kind: 'treemap',
        caption: '패키지별 TS 줄 수(2026년 12월)',
        unit: '줄',
        items: [
          {
            label: 'viewer',
            children: [
              { label: 'digest', value: 19147 },
              { label: 'lens', value: 2545 },
              { label: 'visual-system', value: 3733 },
              { label: 'blick', value: 1132 },
            ],
          },
          {
            label: 'engine',
            children: [
              { label: 'review', value: 1931 },
              { label: 'execute', value: 6625 },
              { label: 'interview', value: 1705 },
            ],
          },
          { label: 'conductor', value: 28577 },
          { label: 'code-graph', value: 9162 },
          { label: 'peer', value: 10998 },
          { label: 'local-pr', value: 3045 },
        ],
      },
      {
        kind: 'sankey',
        caption: 'main 커밋의 종류별 scope(2026년 11월)',
        unit: '개',
        nodes: [
          { label: 'feat' },
          { label: 'fix' },
          { label: 'docs' },
          { label: 'test' },
          { label: 'architecture' },
          { label: 'conductor' },
          { label: 'orca-plugin' },
          { label: '그 밖' },
        ],
        links: [
          { from: 0, to: 4, value: 32 },
          { from: 0, to: 5, value: 78 },
          { from: 0, to: 6, value: 36 },
          { from: 0, to: 7, value: 85 },
          { from: 1, to: 4, value: 20 },
          { from: 1, to: 5, value: 163 },
          { from: 1, to: 6, value: 38 },
          { from: 1, to: 7, value: 170 },
          { from: 2, to: 4, value: 45 },
          { from: 2, to: 5, value: 186 },
          { from: 2, to: 6, value: 17 },
          { from: 2, to: 7, value: 210 },
          { from: 3, to: 4, value: 12 },
          { from: 3, to: 5, value: 110 },
          { from: 3, to: 6, value: 14 },
          { from: 3, to: 7, value: 75 },
        ],
      },
      {
        kind: 'grid',
        caption: '로컬 PR은 레포 안 DB에만 남고 GitHub에는 ship 단계에서야 올라간다',
        columns: [
          { title: '구현', actor: 'ai', note: '워커가 커밋' },
          { title: '로컬 PR', actor: 'code', note: 'gestalt pr' },
          { title: '로컬 리뷰', actor: 'ai', note: '리뷰어 에이전트' },
          { title: '머지', actor: 'human', note: '승인 후' },
          { title: 'ship', actor: 'code', note: 'draft PR' },
        ],
        rows: [
          { title: '워크트리', note: '브랜치 작업 폴더' },
          { title: 'reviews.db', note: '워크트리끼리 공유' },
          { title: 'GitHub', note: '원격' },
        ],
        marks: [
          { row: 0, col: 0, label: '커밋' },
          { row: 1, col: 1, label: 'PR 행' },
          { row: 1, col: 2, label: '스레드' },
          { row: 0, col: 3, label: 'main 머지' },
          { row: 1, col: 3, label: '상태 갱신' },
          { row: 2, col: 4, label: 'draft PR' },
        ],
      },
    ] as const
  ).map((d) => [d.kind, diagramSchema.parse(d)]),
);

/** 같은 kind의 다른 모양. 키가 kind와 달라서 문서 제목에 어떤 모양인지 덧붙인다 */
export const DIAGRAM_SAMPLE_NOTE: Record<string, string> = { flowBranch: '조건 분기' };

DIAGRAM_SAMPLES.flowBranch = diagramSchema.parse({
  kind: 'flow',
  caption: '로컬 PR 머지',
  steps: [
    { label: '리뷰 요청' },
    {
      label: '승인됐나?',
      branch: { noSteps: [{ label: '수정 커밋' }, { label: '재리뷰' }], rejoin: true },
    },
    {
      label: '충돌 없나?',
      branch: { yes: '없음', no: '있음', noSteps: [{ label: '머지 보류' }] },
    },
    { label: '머지' },
  ],
});

export const diagramSampleKind = (key: string): string => DIAGRAM_SAMPLES[key]?.kind ?? key;

export function renderDiagramSample(kind: string): string {
  const d = DIAGRAM_SAMPLES[kind];
  if (!d) return '';
  const parts = diagramParts(d, `${d.caption ?? kind} 도식`, blockCtx);
  return diagramFigure(parts.svg, parts.outline, d.caption ? esc(d.caption) : undefined);
}

const v = (value: number) => ({ value });

const HEAT_BG = BACKGROUND_PRESETS.filter((b) =>
  ['charcoal', 'graphite', 'paper', 'white'].includes(b.id),
);
const adjusted = (bg: string, role: string): number =>
  ACCENT_PRESETS.filter((a) => {
    const adj = resolveColorTheme({ background: bg, accent: a.id }).adjustments.find(
      (x) => x.role === role,
    );
    return adj && adj.seed !== adj.value;
  }).length;

export const WIDGET_SAMPLES: Record<string, Widget> = Object.fromEntries(
  [
    {
      id: 'tb',
      class: 'A',
      title: '테스트 시간(초)',
      cite: C,
      kind: 'toggleBars',
      toggle: { off: '캐시 끔', on: '캐시 켬' },
      items: [
        { label: 'unit', off: v(212), on: v(96) },
        { label: 'plugin', off: v(88), on: v(41) },
        { label: 'lens', off: v(64), on: v(30) },
      ],
    },
    {
      id: 'hm',
      class: 'A',
      title: '배경별 대비 보정이 들어간 강조색 수',
      cite: C,
      kind: 'heatmap',
      x: { title: '역할', labels: ['강조 글자', '강조 채움'] },
      y: { title: '배경', labels: HEAT_BG.map((b) => b.name) },
      cells: HEAT_BG.map((b) => [
        v(adjusted(b.id, 'accent-text')),
        v(adjusted(b.id, 'accent-fill')),
      ]),
      better: 'low',
    },
    {
      id: 'ss',
      class: 'B',
      title: '공통 시스템 적용 차수',
      cite: C,
      kind: 'stepSlider',
      steps: [
        {
          label: '1차',
          nodes: [
            { id: 'sys', label: '공통 시스템' },
            { id: 'pr', label: 'Presentation' },
            { id: 'ln', label: 'Lens' },
          ],
          edges: [
            { from: 'sys', to: 'pr', strength: 'strong' },
            { from: 'sys', to: 'ln', strength: 'strong' },
          ],
        },
        {
          label: '2차',
          nodes: [
            { id: 'sys', label: '공통 시스템' },
            { id: 'prd', label: 'PRD View' },
            { id: 'arc', label: 'Architecture' },
          ],
          edges: [
            { from: 'sys', to: 'prd', strength: 'strong' },
            { from: 'sys', to: 'arc', strength: 'weak' },
          ],
        },
        {
          label: '3차',
          nodes: [
            { id: 'sys', label: '공통 시스템' },
            { id: 'cd', label: 'Conductor' },
            { id: 'orca', label: 'Orca 플러그인' },
          ],
          edges: [
            { from: 'sys', to: 'cd', strength: 'strong' },
            { from: 'sys', to: 'orca', strength: 'weak' },
          ],
        },
      ],
    },
    {
      id: 'ba',
      class: 'B',
      title: '테마 선택 전후',
      cite: C,
      kind: 'beforeAfter',
      before: { title: '전', items: [{ label: '자동, 밝게, 어둡게' }] },
      after: { title: '후', items: [{ label: '배경 6개' }, { label: '강조색 34개' }] },
    },
    {
      id: 'lg',
      class: 'D',
      title: '브랜치 흐름',
      cite: C,
      kind: 'laneGraph',
      lanes: [
        { id: 'main', label: 'main' },
        { id: 'rel', label: 'release' },
      ],
      nodes: [
        { id: 'm1', lane: 'main', label: 'v0.1' },
        { id: 'r1', lane: 'rel', label: '분기', parents: ['m1'] },
        { id: 'r2', lane: 'rel', label: 'QA 수정', parents: ['r1'] },
        { id: 'm2', lane: 'main', label: 'v0.2', parents: ['m1', 'r2'] },
      ],
    },
    {
      id: 'cal',
      class: 'D',
      title: '정기 배포 주간',
      cite: C,
      kind: 'calendar',
      columns: ['수', '목', '금', '월', '화'],
      tracks: [
        { id: 'qa', label: 'QA' },
        { id: 'dep', label: '배포' },
      ],
      spans: [
        { track: 'qa', from: 1, to: 3, label: 'alpha와 beta QA' },
        { track: 'dep', at: 4, label: '운영 배포', marker: 'release' },
      ],
    },
    {
      id: 'st',
      class: 'D',
      title: 'gate 순서',
      cite: C,
      kind: 'stepper',
      items: [
        { id: 'tc', label: 'typecheck' },
        { id: 'lint', label: 'lint' },
        { id: 'build', label: 'build' },
        { id: 'test', label: 'test' },
      ],
      sides: [
        {
          id: 'fmt',
          label: 'format --write',
          from: 'lint',
          to: 'build',
          detail: '포맷이 어긋나면 고치고 다시 흐름으로 돌아온다',
        },
      ],
    },
    {
      id: 'am',
      class: 'D',
      title: '테마 해석 비유',
      cite: C,
      kind: 'analogyMap',
      domain: '인쇄',
      rows: [
        { term: '배경', termCite: C, analog: '종이 색' },
        { term: '강조색', termCite: C, analog: '별색 잉크' },
        { term: '대비 보정', termCite: C, analog: '잉크 농도 조절' },
      ],
      breaks: ['화면은 빛을 내므로 종이와 달리 어두운 배경이 기본일 수 있다'],
    },
    {
      id: 'sm',
      class: 'D',
      title: '로컬 PR 상태',
      cite: C,
      kind: 'stateMachine',
      states: [
        { id: 'open', label: '열림', initial: true },
        { id: 'rev', label: '리뷰 중' },
        { id: 'merged', label: '머지됨', final: true },
      ],
      transitions: [
        { id: 't1', from: 'open', to: 'rev', label: '리뷰 요청' },
        { id: 't2', from: 'rev', to: 'open', label: '변경 요청' },
        { id: 't3', from: 'rev', to: 'merged', label: '승인' },
      ],
    },
    {
      id: 'sq',
      class: 'D',
      title: 'Passthrough 호출 순서',
      cite: C,
      kind: 'sequence',
      actors: [
        { id: 'cc', label: 'Claude Code' },
        { id: 'mcp', label: 'MCP 서버' },
      ],
      messages: [
        { id: 'a', from: 'cc', to: 'mcp', label: 'execute_start' },
        { id: 'b', from: 'mcp', to: 'cc', label: '계획', reply: true },
        { id: 'c', from: 'cc', to: 'mcp', label: 'execute_task' },
        { id: 'd', from: 'mcp', to: 'cc', label: '다음 태스크', reply: true },
      ],
      loops: [{ from: 'c', to: 'd', label: '태스크마다' }],
      steps: [
        { label: '실행을 열고 계획을 받는다', cite: C, focus: ['a', 'b'] },
        { label: '태스크마다 결과를 내고 다음 태스크를 받는다', cite: C, focus: ['c', 'd'] },
      ],
    },
    {
      id: 'sw',
      class: 'D',
      title: '주문 처리',
      cite: C,
      kind: 'swimlane',
      lanes: [
        { id: 'cd', label: '컨덕터' },
        { id: 'wk', label: '워커' },
      ],
      activities: [
        { id: 'a1', lane: 'cd', col: 0, label: '배정' },
        { id: 'a2', lane: 'wk', col: 1, label: '구현' },
        { id: 'a3', lane: 'cd', col: 2, label: '머지' },
      ],
      arrows: [
        { from: 'a1', to: 'a2' },
        { from: 'a2', to: 'a3' },
      ],
    },
  ].map((w) => [w.kind, widgetSchema.parse(w)]),
);

export function renderWidgetSample(kind: string): string {
  const w = WIDGET_SAMPLES[kind];
  return w ? widgetHtml(w, lensCtx) : '';
}
