import { jsonForScript } from '#core/utils/html-escape.js';
import { sectionDiagramHtml, type BlockHtmlContext } from '../render-blocks.js';
import type { UiArtifact } from './artifact.js';
import { programExpression } from './runtime-js.js';
import { uiStaticHtml, uiTree } from './tree-js.js';

/** 응답에 화면 문서용 CSP를 붙일지 서버가 보는 표식 */
export const UI_MARK = '<!--gestalt-ui-doc-->';

export interface UiHtmlContext {
  escape: (s: string) => string;
  /** 문단 번호를 원문으로 가는 버튼으로 바꾼다 */
  loc: (unit: number) => string;
  block: BlockHtmlContext;
}

const LEGEND = `<p class="ud-legend-origin ud-muted">숫자 밑줄은 <span class="ud-v ud-v-s">원문 숫자</span>, <span class="ud-v ud-v-a">가정값이 들어간 숫자</span>, <span class="ud-v ud-v-c">원문으로 계산한 값</span>을 뜻해요.</p>`;

/** 원문과 맞춰 보지 못한 계산은 접지 않고 보여 준다. 통과한 화면과 섞이면 안 된다 */
function checkHtml(a: UiArtifact, e: UiHtmlContext['escape']): string {
  if (!a.formulas.length) return '';
  const box = (title: string, body: string) =>
    `<div class="ud-callout ud-callout-warning ud-check"><b>${title}</b>${body}</div>`;
  if (!a.check) {
    return box(
      '아직 원문과 맞춰 보지 않은 계산',
      `<p>이 화면에는 모델이 쓴 계산과 조건이 ${a.formulas.length}개 있어요. 식이 원문과 맞는지는 확인하지 않았어요.</p>`,
    );
  }
  const unsure = new Map<string, Set<string>>();
  for (const x of a.check.items) {
    if (x.verdict === 'ok') continue;
    const label = a.formulas.find((f) => f.id === x.id)?.label ?? x.id;
    unsure.set(label, (unsure.get(label) ?? new Set()).add(x.reason));
  }
  if (!unsure.size) return '';
  const rows = [...unsure].map(
    ([label, reasons]) => `<li><b>${e(label)}</b> ${e([...reasons].join(' '))}</li>`,
  );
  return box('원문에서 확인하지 못한 계산', `<ul>${rows.join('')}</ul>`);
}

function checkedFact(a: UiArtifact): string {
  const passed = a.check?.items.filter((x) => x.verdict === 'ok') ?? [];
  if (!passed.length) return '';
  const tried = passed.filter((x) => x.examples.some((r) => r.status === 'match')).length;
  const more = tried ? ` 그중 ${tried}개는 원문에 나온 예를 넣어 값도 맞춰 봤어요.` : '';
  return `<p><b>계산식 확인</b> 다른 에이전트가 계산과 조건 ${a.formulas.length}개 가운데 ${passed.length}개를 원문과 맞는다고 봤어요.${more}</p>`;
}

/** 문서 화면 하나. 정적 첫 화면이 먼저 보이고 serve로 열었을 때만 살아 있는 화면으로 바뀐다 */
export function uiDocHtml(a: UiArtifact, title: string, ctx: UiHtmlContext): string {
  const e = ctx.escape;
  const slots = a.diagrams.map((d) => sectionDiagramHtml(d, title, ctx.block));
  const nodes = uiTree.uiCheckTree(a.first) ?? [];
  const still = uiStaticHtml(uiTree.uiRender(nodes, slots.length), slots);
  const facts = [
    a.sources.length
      ? `<p><b>원문에서 가져온 값</b> ${a.sources.map((s) => `${e(String(s.value))} ${ctx.loc(s.unit)}`).join(', ')}</p>`
      : '',
    a.assumptions.length
      ? `<p><b>가정한 값</b> ${a.assumptions.map((x) => `${x.value} (${e(x.reason)})`).join(', ')}</p>`
      : '',
    checkedFact(a),
  ].join('');
  return `<div class="ud"><p class="ud-kind">모델이 내용을 읽고 직접 그린 화면</p>
<div class="ud-still ud-body">${still}</div><div class="ud-live ud-body" hidden></div>
<div class="ud-note" role="status"><span class="ud-note-text">멈춰 있는 첫 화면이에요. gestalt digest serve로 열면 조작할 수 있어요.</span> <button type="button" class="ud-again" data-scope="button" data-part="root" hidden>다시 실행</button></div>
${checkHtml(a, e)}${LEGEND}${facts ? `<details class="ud-facts" data-scope="disclosure" data-part="root" data-variant="quiet"><summary data-scope="disclosure" data-part="trigger">숫자가 나온 자리</summary>${facts}</details>` : ''}
${slots.map((s) => `<template class="ud-slot">${s}</template>`).join('')}<script type="application/json" class="ud-program">${jsonForScript(programExpression(a.code))}</script></div>`;
}

/** 같은 소섹션에 기존 위젯이 있으면 비교할 수 있게 같이 둔다. 넓은 창에서는 좌우로 놓인다 */
export function uiBesideWidgets(ui: string, widgets: string): string {
  if (!widgets) return ui;
  return `<div class="ud-pair"><div class="ud-side"><p class="ud-side-name">기존 위젯판</p>${widgets}</div><div class="ud-side"><p class="ud-side-name">모델이 쓴 화면판</p>${ui}</div></div>`;
}
