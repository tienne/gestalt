import { VISUAL_CSS } from '#design-system/theme/css.js';
import { converge } from '#design-system/visual/render-combo.js';
import {
  barHorizontal,
  esc,
  groupMap,
  layerStack,
  nodeGraph,
  sourceCite,
} from '#design-system/visual/render.js';
import { VISUAL_STEP_JS, WIDGET_RUNTIME_JS } from '#design-system/visual/runtime.js';
import { diagramCss } from '../digest/diagram-css.js';
import type { Diagram } from '../digest/diagram-schema.js';
import {
  DIAGRAM_LABEL,
  diagramFigure,
  diagramParts,
  type BlockHtmlContext,
} from '../digest/render-blocks.js';
import { stepperFigure, type WidgetDrawContext } from '../digest/render-widgets-flow.js';
import { sequenceFigure } from '../digest/render-widgets-graph.js';
import { WIDGET_CSS } from '../digest/render-widgets.js';
import type { OnboardingVisual } from './schema.js';

/**
 * 온보딩 그림은 전부 기존 렌더러를 부른다. 여기서는 카탈로그 id를 렌더러 하나로 잇기만 하고
 * 온보딩 전용 그림 코드는 두지 않는다. 근거는 설명 단위로 따로 보여서 그림 안 출처 자리는 비운다
 */

const DIAGRAM_CTX: BlockHtmlContext = {
  escape: esc,
  cite: () => '',
  time: () => '',
  sec: () => 0,
};

const WIDGET_CTX: WidgetDrawContext<unknown> = { escape: esc, inline: esc, cite: () => '' };

function diagram(d: Diagram): string {
  const aria = d.caption ? `${DIAGRAM_LABEL[d.kind]}: ${d.caption}` : DIAGRAM_LABEL[d.kind];
  const { svg, outline } = diagramParts(d, aria, DIAGRAM_CTX);
  return diagramFigure(svg, outline, d.caption ? esc(d.caption) : undefined);
}

// 단계 런타임이 [data-widget] 상자 안에서 단계를 넘겨서 렌즈 위젯 틀과 같은 자리 표시를 단다
function widget(id: string, title: string, caption: string | undefined, inner: string): string {
  return `<figure class="widget" data-widget id="${esc(id)}"><p class="w-head"><b>${esc(title)}</b></p>${
    caption ? `<p class="w-caption">${esc(caption)}</p>` : ''
  }<div class="w-body">${inner}</div></figure>`;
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
    case 'sequence':
      return widget(id, v.data.title, v.data.caption, sequenceFigure(v.data, WIDGET_CTX));
  }
}

/**
 * 그림이 쓰는 CSS 전부. 디지스트 도식의 확대, 다시 보기 버튼은 디지스트 스크립트가 있어야 돌아서
 * 문서 사이트처럼 숨긴다. 진입 모션도 같은 스크립트가 켜서 싣지 않는다
 */
export function visualsCss(scope: string): string {
  return `${VISUAL_CSS}
${diagramCss(scope)}${scope}.zoom-btn,${scope}.replay-btn{display:none}
${WIDGET_CSS}`;
}

/** 그림 단계 넘기기 스크립트. 디자인 시스템 그림과 위젯이 각자 하나씩 쓴다 */
export const VISUAL_SCRIPTS: readonly string[] = [VISUAL_STEP_JS, WIDGET_RUNTIME_JS];
