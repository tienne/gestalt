import { VISUAL_CSS } from '#design-system/theme/css.js';
import { TYPE_TOKENS } from '#design-system/theme/tokens.js';
import { converge } from '#design-system/visual/render-combo.js';
import {
  ENTER_KEYFRAMES,
  ENTER_RUNTIME_JS,
  VISUAL_ENTER_ROLES,
  WIDGET_REVEAL_CSS,
  enterMotionCss,
} from '#design-system/visual/enter-motion.js';
import {
  barHorizontal,
  esc,
  groupMap,
  layerStack,
  nodeGraph,
  sourceCite,
} from '#design-system/visual/render.js';
import { ISO_SCENE_CSS, ISO_SCENE_JS, isoScene } from '#design-system/visual/iso-scene/index.js';
import { VISUAL_STEP_JS, WIDGET_RUNTIME_JS } from '#design-system/visual/runtime.js';
import { diagramCss, diagramEnterCss } from '../digest/diagram-css.js';
import type { Diagram } from '../digest/diagram-schema.js';
import {
  DIAGRAM_LABEL,
  diagramFigure,
  diagramParts,
  type BlockHtmlContext,
} from '../digest/render-blocks.js';
import { stepperFigure, type WidgetDrawContext } from '../digest/render-widgets-flow.js';
import { sequenceFigureParts } from '../digest/render-widgets-graph.js';
import { DIAGRAM_FONT } from '../digest/svg.js';
import { WIDGET_CSS } from '../digest/render-widgets.js';
import { onboardingIsoScene } from './iso.js';
import type { OnboardingVisual } from './schema.js';

/**
 * 온보딩 그림은 전부 기존 렌더러를 부른다. 여기서는 카탈로그 id를 렌더러 하나로 잇기만 하고
 * 온보딩 전용 그림 코드는 두지 않는다. 근거는 설명 단위로 따로 보여서 그림 안 출처 자리는 비운다
 */

const px = (token: keyof typeof TYPE_TOKENS): number => Number.parseFloat(TYPE_TOKENS[token]);
const BODY_PX = px('--gestalt-type-body-size');
const CAPTION_PX = px('--gestalt-type-caption-size');

/**
 * 그림을 칸 폭에 맞춰 키우는 범위. 글자가 본문보다 커지지 않게 위를 막고 캡션보다 작아지지 않게 아래를 막는다.
 * 도식 글자는 DIAGRAM_FONT, 위젯 글자는 캡션 크기로 그려져서 둘의 범위가 다르다
 */
export const FIT_SCALE = {
  diagram: { min: CAPTION_PX / DIAGRAM_FONT, max: BODY_PX / DIAGRAM_FONT },
  widget: { min: 1, max: BODY_PX / CAPTION_PX },
} as const;

/** 1440 폭 화면에서 기능 단계 상자 안 그림 칸의 폭(px). 질문 장면의 그림 칸은 이보다 조금 넓다 */
const FIGURE_COLUMN = 980;

/**
 * 흐름도를 가로로 놓는 폭 한도(px). 가장 작게 줄였을 때 그림 칸에 드는 폭이라
 * 이 안에 드는 흐름은 단계가 다섯 넘어도 가로로 눕힌다
 */
export const FLOW_ROW_WIDTH = Math.floor(FIGURE_COLUMN / FIT_SCALE.diagram.min);
/** 비교표 칸 글자를 줄바꿈하는 폭(px). 세 열까지 그림 칸 한 줄에 든다 */
export const COMPARE_WRAP_WIDTH = 280;

const DIAGRAM_CTX: BlockHtmlContext = {
  escape: esc,
  cite: () => '',
  time: () => '',
  sec: () => 0,
  layout: { rowWidth: FLOW_ROW_WIDTH, wrapWidth: COMPARE_WRAP_WIDTH },
};

const WIDGET_CTX: WidgetDrawContext<unknown> = { escape: esc, inline: esc, cite: () => '' };

/** 렌더러가 그린 첫 SVG의 viewBox 폭. 그림 틀 안 SVG는 렌더러가 만든 것이라 viewBox가 늘 있다 */
export function svgWidth(html: string): number | undefined {
  const m = /viewBox="0 0 ([\d.]+) [\d.]+"/.exec(html);
  return m ? Number(m[1]!) : undefined;
}

/**
 * 그림을 칸 폭에 맞게 키워 가운데에 둔다. 폭은 CSS clamp가 정하고 여기서는 원래 폭에 범위를 곱한 값만 넘긴다.
 * 칸이 좁아 아래 한도에 닿으면 그 폭으로 두고 그림 칸이 가로 스크롤한다
 */
function fit(html: string, scale: { min: number; max: number }): string {
  const w = svgWidth(html);
  if (w === undefined) return html;
  const r = (n: number) => Math.round(n);
  return `<div class="ob-fit" style="--ob-fit-min:${r(w * scale.min)}px;--ob-fit-max:${r(w * scale.max)}px">${html}</div>`;
}

function diagram(d: Diagram): string {
  const aria = d.caption ? `${DIAGRAM_LABEL[d.kind]}: ${d.caption}` : DIAGRAM_LABEL[d.kind];
  const { svg, outline } = diagramParts(d, aria, DIAGRAM_CTX);
  return fit(
    diagramFigure(svg, outline, d.caption ? esc(d.caption) : undefined),
    FIT_SCALE.diagram,
  );
}

// 단계 런타임이 [data-widget] 상자 안에서 단계를 넘겨서 렌즈 위젯 틀과 같은 자리 표시를 단다
function widget(
  id: string,
  title: string,
  caption: string | undefined,
  inner: string,
  after = '',
): string {
  return `<figure class="widget" data-widget id="${esc(id)}"><p class="w-head"><b>${esc(title)}</b></p>${
    caption ? `<p class="w-caption">${esc(caption)}</p>` : ''
  }<div class="w-body">${inner}</div>${after}</figure>`;
}

/**
 * 렌즈는 시퀀스 줄 목록을 낭독기 전용으로 숨긴다. 온보딩에는 그 숨김 CSS가 없어 목록이 그림 아래 그대로 펼쳐졌다.
 * 다른 도식처럼 접힌 "목록으로 보기"에 넣어 보는 사람도 열어 볼 수 있게 한다
 */
function outlineFold(lines: readonly string[]): string {
  const items = lines
    .map((l) => l.trim().replace(/^- /, ''))
    .filter(Boolean)
    .map((l) => `<li>${esc(l)}</li>`)
    .join('');
  return items
    ? `<details class="dg-outline"><summary>목록으로 보기</summary><ul>${items}</ul></details>`
    : '';
}

/** 그림 하나를 그린다. id는 한 페이지 안에서 위젯을 가르는 데만 쓴다 */
export function drawVisual(v: OnboardingVisual, id: string): string {
  switch (v.catalogId) {
    case 'flow':
    case 'cycle':
    case 'hub':
    case 'tree':
    case 'timeline':
      return diagram({ kind: v.catalogId, ...v.data } as Diagram);
    case 'stat-card':
      return diagram({ kind: 'stat', ...v.data });
    case 'compare-columns':
      return diagram({ kind: 'compare', ...v.data });
    case 'group-map':
      return groupMap(v.data);
    case 'node-graph':
      return nodeGraph(v.data);
    case 'iso-scene':
      return isoScene(onboardingIsoScene(v.data), id);
    case 'bar-horizontal':
      return barHorizontal(v.data);
    case 'layer-stack':
      return layerStack(v.data);
    case 'combo-converge':
      return converge(v.data);
    case 'source-cite':
      return sourceCite(v.data);
    case 'stepper':
      return widget(id, v.data.title, v.data.caption, stepperFigure(v.data, WIDGET_CTX));
    case 'sequence': {
      const { figure, lines } = sequenceFigureParts(v.data, WIDGET_CTX);
      return widget(
        id,
        v.data.title,
        v.data.caption,
        fit(figure, FIT_SCALE.widget),
        outlineFold(lines),
      );
    }
  }
}

/**
 * 그림이 쓰는 CSS 전부. 디지스트 도식의 확대 버튼은 디지스트 스크립트가 있어야 돌아서 숨긴다.
 * 다시 재생 버튼은 공용 런타임이 [data-vs-replay]로 다루지만 온보딩은 문서 사이트처럼 버튼을 숨긴다. 진입 모션은 공용 그림과 도식, 위젯 본문이 각자 자리 규칙을 싣고 ENTER_SCRIPT가 무장한다
 */
export function visualsCss(scope: string): string {
  return `${VISUAL_CSS}
${diagramCss(scope)}${scope}.zoom-btn,${scope}.replay-btn{display:none}
${WIDGET_CSS}
${ISO_SCENE_CSS}
${ENTER_KEYFRAMES}
${enterMotionCss(VISUAL_ENTER_ROLES, { scope })}${WIDGET_REVEAL_CSS}${diagramEnterCss(scope)}${enterMotionCss({ up: '.w-body' }, { scope })}`;
}

/** 진입 모션을 켜는 그림. 질문 장면과 기능 단계의 그림 틀 셋이다 */
export const ENTER_TARGETS = 'figure.diagram, figure.widget, figure.vs-fig';

/** 그림 진입 런타임을 이 화면 그림에 건다 */
const ENTER_SCRIPT = `window.gestaltEnter && window.gestaltEnter(${JSON.stringify(ENTER_TARGETS)});`;

/** 그림 단계 넘기기와 진입 스크립트. 디자인 시스템 그림과 위젯이 단계 런타임을 하나씩 쓴다 */
export const VISUAL_SCRIPTS: readonly string[] = [
  VISUAL_STEP_JS,
  WIDGET_RUNTIME_JS,
  ISO_SCENE_JS,
  ENTER_RUNTIME_JS,
  ENTER_SCRIPT,
];
