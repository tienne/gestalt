import { warmPaperThemeCss } from '#design-system/theme/warm-paper.js';
import { esc } from '#design-system/visual/render.js';
import { cspMeta } from '../architecture/csp.js';
import { renderTokenCss } from '../architecture/html-theme.js';
import {
  TOUR_FOCUS_CSS,
  TOUR_FOLD_CSS,
  TOUR_SHELL_LAYOUT_CSS,
  TOUR_SHELL_NARROW_CSS,
  TOUR_SHELL_ROOT_CSS,
  shellSidebar,
  shellTabs,
  sideOnlyCss,
  sideToggle,
  type ShellSection,
} from '../architecture/tour-shell.js';
import { ONBOARDING_BODY_SCRIPTS, ONBOARDING_HEAD_SCRIPT, ONBOARDING_SCRIPTS } from './client.js';
import { parseVisual } from './lint.js';
import {
  READERS,
  type Copy,
  type Evidence,
  type Explanation,
  type Feature,
  type FeatureStage,
  type Onboarding,
  type QuestionKey,
  type Reader,
} from './schema.js';
import { drawVisual, visualsCss } from './visuals.js';

/**
 * 온보딩 IR을 HTML 한 장으로 그린다. 모델을 부르지 않고 같은 IR이면 같은 HTML이 나온다.
 * 틀(장면 순서, 토글, 근거 자리)은 레포와 상관없이 같고 IR의 글과 그림만 바뀐다.
 * 개발자 말과 비개발자 말을 둘 다 싣고 토글은 `<html data-tour-side>`만 바꿔 한쪽을 숨긴다
 */

export const READER_NAMES: Record<Reader, string> = {
  developer: '개발자',
  nontech: '비개발자',
};

export const QUESTION_TITLES: Record<QuestionKey, string> = {
  what: '무엇을 하나',
  principle: '어떻게 도나',
  why: '왜 이렇게 만들었나',
  start: '어디서 시작하나',
};

export const STAGE_TITLES: Record<FeatureStage, string> = {
  flow: '흐름',
  example: '예를 들면',
  why: '왜 이렇게',
  more: '더 알아보기',
};

const EVIDENCE_KIND_NAMES: Record<Evidence['kind'], string> = {
  doc: '문서',
  commit: '커밋',
  pr: 'PR',
  code: '코드',
};

/** 화면 장면 순서. 질문 셋으로 그림을 잡고 기능을 본 뒤 어디서 시작할지와 명령을 보이고 근거로 끝낸다 */
export const SCENES: readonly ShellSection[] = [
  { id: 'what', title: QUESTION_TITLES.what },
  { id: 'principle', title: QUESTION_TITLES.principle },
  { id: 'why', title: QUESTION_TITLES.why },
  { id: 'features', title: '기능' },
  { id: 'start', title: QUESTION_TITLES.start },
  { id: 'commands', title: '명령' },
  { id: 'evidence', title: '근거' },
];

const ONBOARDING_CSS = `.ob-copy { margin: 0; overflow-wrap: anywhere; }
.ob-hero-traits { display: flex; flex-wrap: wrap; gap: 6px; margin: 16px 0 0; padding: 0; list-style: none; }
.ob-chip { display: inline-block; padding: 0 8px; border: 1px solid var(--border-strong); border-radius: var(--gestalt-radius-pill); font-size: var(--gestalt-type-caption-size); line-height: 1.6; color: var(--text-2); }
.ob-chip code, .ob-place, .ob-cmd { font-family: var(--mono); }
.ob-body { max-width: 680px; margin: 10px 0 0; color: var(--text-2); }
.ob-figure { min-width: 0; margin: 20px 0 0; overflow-x: auto; }
.ob-unverified { display: inline-block; margin-left: 8px; padding: 0 8px; border-radius: var(--gestalt-radius-pill); background: var(--gestalt-color-warning-subtle); color: var(--gestalt-color-warning-text); font-size: var(--gestalt-type-caption-size); font-weight: var(--gestalt-weight-semibold); line-height: 1.6; vertical-align: middle; }
.ob-evidence { margin-top: 12px; }
.ob-evidence a { color: var(--text-2); overflow-wrap: anywhere; }
.ob-feature { padding: 24px 0 8px; }
.ob-feature + .ob-feature { border-top: 1px dashed var(--border); }
.ob-feature-name { margin: 0; font: var(--gestalt-weight-semibold) var(--gestalt-type-title-size)/1.3 var(--font); color: var(--text); }
.ob-feature-cmds { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 0; padding: 0; list-style: none; }
.ob-stages { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; margin: 16px 0 0; padding: 0; list-style: none; counter-reset: ob-stage; }
.ob-stage { min-width: 0; padding: 16px 18px; border: 1px solid var(--border); border-radius: var(--gestalt-radius-panel); background: var(--sheet); }
.ob-stage-head { margin: 4px 0 0; font-size: var(--gestalt-type-title-size); font-weight: var(--gestalt-weight-semibold); color: var(--text); }
.ob-table-wrap { margin-top: 16px; overflow-x: auto; }
.ob-table { width: 100%; border-collapse: collapse; font-size: var(--gestalt-type-body-size); }
.ob-table th, .ob-table td { padding: 10px 12px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
.ob-table th { color: var(--text-3); font-size: var(--gestalt-type-caption-size); font-weight: var(--gestalt-weight-semibold); }
.ob-ev-list { display: grid; gap: 8px; margin: 16px 0 0; padding: 0; list-style: none; }
.ob-ev-list li { padding: 8px 12px; overflow-wrap: anywhere; border: 1px solid var(--border); border-radius: var(--gestalt-radius-input); background: var(--sheet); scroll-margin-top: var(--tour-tabs-h); }
.ob-ev-list li:target { border-color: var(--mark); }
.tour-tabs a { white-space: nowrap; }
.ob-ev-kind { margin-right: 8px; color: var(--text-3); font-size: var(--gestalt-type-caption-size); }
`;

/**
 * 시퀀스 그림은 단계를 넘겨도 상자 높이가 안 바뀌게 모든 단계를 다 그린 높이로 잡고 아직 안 온 메시지만 숨긴다.
 * 그래서 첫 단계에서는 화살표 하나 아래가 비어 보인다. 온보딩은 숨기는 대신 흐리게 미리 보여 빈칸을 채운다
 */
const SEQUENCE_PREVIEW_CSS = `.ob-figure .wg-msg.w-hide, .ob-figure .wg-actor.w-hide { visibility: visible; opacity: .3; }
`;

/**
 * 그림을 그림 칸 폭에 맞게 키워 가운데에 둔다. 폭 범위는 visuals.ts의 fit이 그림마다 style 속성으로 넘긴다.
 * 범위를 안 받은 그림(디자인 시스템 그림)은 이 규칙에 안 걸린다
 */
const FIT_CSS = `.ob-fit .dg-svg, .ob-fit .wg-svg { width: clamp(var(--ob-fit-min), 100%, var(--ob-fit-max)); height: auto; margin-inline: auto; }
`;

/**
 * 시퀀스 모양. 참여자 머리는 채운 칩으로, 반복 구간은 섹션 머리표 색 틀로 그려 눈에 띄게 한다.
 * 메시지 라벨은 굵게, 그 아래 설명 줄(wg-enote)은 보조 글자로 둔다. 설명 줄은 온보딩만 쓰는 칸이라 규칙도 여기 둔다
 */
const SEQUENCE_LOOK_CSS = `.ob-figure .wg-actor rect { fill: var(--gestalt-color-surface-2); stroke: var(--gestalt-color-line-subtle); }
.ob-figure .wg-svg .wg-actor text { font-weight: var(--gestalt-weight-semibold); }
.ob-figure .wg-loop rect { stroke: var(--gestalt-color-mark); }
.ob-figure .wg-loop-tab { fill: var(--gestalt-color-mark-subtle); stroke: var(--gestalt-color-mark); }
.ob-figure .wg-svg .wg-elabel { font-weight: var(--gestalt-weight-semibold); }
.ob-figure .wg-svg .wg-enote { font-weight: var(--gestalt-weight-regular); fill: var(--muted); }
`;

/** 두 쪽 말을 다 싣고 한쪽은 CSS가 숨긴다. tag는 블록이면 p, 줄 안이면 span */
function copyHtml(c: Copy, tag: 'p' | 'span', cls: string): string {
  return READERS.map(
    (r) => `<${tag} class="${cls}" data-side-only="${r}">${esc(c[r])}</${tag}>`,
  ).join('');
}

const unverifiedMark = (x: Explanation): string =>
  x.verified ? '' : '<span class="ob-unverified">확인 안 됨</span>';

function evidenceFold(ids: readonly string[], byId: Map<string, Evidence>): string {
  const found = ids.map((id) => byId.get(id)).filter((e): e is Evidence => e !== undefined);
  if (found.length === 0) return '';
  const items = found
    .map(
      (e) =>
        `<li><a href="#ev-${esc(e.id)}"><span class="ob-ev-kind">${EVIDENCE_KIND_NAMES[e.kind]}</span><code>${esc(e.location)}</code></a></li>`,
    )
    .join('');
  return `<details class="hs-raw ob-evidence"><summary>근거 ${found.length}개 보기</summary><ul class="hs-sentences">${items}</ul></details>`;
}

interface DrawContext {
  byId: Map<string, Evidence>;
  /** 위젯 id가 한 페이지에서 안 겹치게 세는 번호 */
  next: () => string;
}

/** 가로로 넘치면 스크롤하는 자리. 키보드로도 스크롤하게 초점을 받고 화면 낭독기가 자리 이름을 읽는다 */
const scrollRegion = (label: string): string =>
  ` tabindex="0" role="region" aria-label="${esc(label)}"`;

function figureHtml(x: Explanation, ctx: DrawContext, label: string): string {
  if (!x.visual) return '';
  const v = parseVisual(x.visual);
  // lint를 통과한 IR만 오므로 여기서 null이면 렌더러보다 lint가 먼저 고쳐야 한다
  if (!v) throw new Error(`그림 데이터를 읽지 못했다: ${x.visual.catalogId}`);
  return `<div class="ob-figure" data-catalog="${esc(v.catalogId)}"${scrollRegion(label)}>${drawVisual(v, ctx.next())}</div>`;
}

function questionScene(
  key: Exclude<QuestionKey, 'start'>,
  x: Explanation,
  ctx: DrawContext,
  /** 제목 아래 붙일 조각. 첫 장면에 레포 성격 칩을 단다 */
  headExtra = '',
): string {
  const head =
    key === 'what'
      ? `<h1 class="display">${copyHtml(x.head, 'span', 'ob-copy')}${unverifiedMark(x)}</h1>`
      : `<h2 class="headline">${copyHtml(x.head, 'span', 'ob-copy')}${unverifiedMark(x)}</h2>`;
  return (
    `<section id="${key}" class="tour-section" data-section data-scene="${key}">` +
    `<header class="sec-head"><p class="eyebrow">${esc(QUESTION_TITLES[key])}</p>${head}${headExtra}</header>` +
    copyHtml(x.body, 'p', key === 'what' ? 'lede' : 'ob-body') +
    figureHtml(x, ctx, `${QUESTION_TITLES[key]} 그림`) +
    evidenceFold(x.evidence, ctx.byId) +
    '</section>'
  );
}

function commandChips(names: readonly string[], plainOf: Map<string, string>): string {
  if (names.length === 0) return '';
  return `<ul class="ob-feature-cmds" aria-label="이 기능의 명령">${names
    .map(
      (n) =>
        `<li class="ob-chip"><code class="ob-cmd">${esc(n)}</code> <span>${esc(plainOf.get(n) ?? '')}</span></li>`,
    )
    .join('')}</ul>`;
}

function featureHtml(f: Feature, ctx: DrawContext, plainOf: Map<string, string>): string {
  const stages = f.stages
    .map(
      (s) =>
        `<li class="ob-stage" data-stage="${s.kind}"><p class="eyebrow">${esc(STAGE_TITLES[s.kind])}</p>` +
        `<h4 class="ob-stage-head">${copyHtml(s.head, 'span', 'ob-copy')}${unverifiedMark(s)}</h4>` +
        copyHtml(s.body, 'p', 'ob-body') +
        figureHtml(s, ctx, `${f.name} ${STAGE_TITLES[s.kind]} 그림`) +
        evidenceFold(s.evidence, ctx.byId) +
        '</li>',
    )
    .join('');
  return (
    `<article id="feature-${esc(f.id)}" class="ob-feature" data-feature="${esc(f.id)}">` +
    `<h3 class="ob-feature-name">${esc(f.name)}</h3>` +
    copyHtml(f.summary, 'p', 'ob-body') +
    commandChips(f.commands, plainOf) +
    `<ol class="ob-stages">${stages}</ol></article>`
  );
}

function startScene(ir: Onboarding, ctx: DrawContext): string {
  const x = ir.questions.start;
  const rows = x.entries
    .map(
      (en) =>
        `<tr><td>${copyHtml(en.task, 'span', 'ob-copy')}</td><td><code class="ob-place">${esc(en.place)}</code></td>` +
        `<td>${en.command ? `<code class="ob-cmd">${esc(en.command)}</code>` : ''}</td>` +
        `<td>${evidenceFold(en.evidence, ctx.byId)}</td></tr>`,
    )
    .join('');
  return (
    '<section id="start" class="tour-section" data-section data-scene="start">' +
    `<header class="sec-head"><p class="eyebrow">${esc(QUESTION_TITLES.start)}</p>` +
    `<h2 class="headline">${copyHtml(x.head, 'span', 'ob-copy')}${unverifiedMark(x)}</h2></header>` +
    copyHtml(x.body, 'p', 'ob-body') +
    figureHtml(x, ctx, `${QUESTION_TITLES.start} 그림`) +
    `<div class="ob-table-wrap"${scrollRegion('시작할 자리 표')}><table class="ob-table" data-start-table><thead><tr><th scope="col">하고 싶은 일</th><th scope="col">볼 자리</th><th scope="col">명령</th><th scope="col">근거</th></tr></thead><tbody>${rows}</tbody></table></div>` +
    evidenceFold(x.evidence, ctx.byId) +
    '</section>'
  );
}

function commandsScene(ir: Onboarding): string {
  const rows = ir.commands
    .map(
      (c) =>
        `<tr><td><code class="ob-cmd">${esc(c.name)}</code></td><td>${esc(c.plain ?? '')}</td>` +
        `<td><span data-side-only="developer">${esc(c.detail ?? '')}</span></td></tr>`,
    )
    .join('');
  return (
    '<section id="commands" class="tour-section" data-section data-scene="commands">' +
    '<header class="sec-head"><p class="eyebrow">명령</p><h2 class="headline">이 레포에서 쓰는 명령</h2></header>' +
    (ir.commands.length
      ? `<div class="ob-table-wrap"${scrollRegion('명령 표')}><table class="ob-table" data-commands><thead><tr><th scope="col">명령</th><th scope="col">쉽게 말하면</th><th scope="col"><span data-side-only="developer">덧붙임</span></th></tr></thead><tbody>${rows}</tbody></table></div>`
      : '<p class="ob-body">따로 적은 명령이 없다.</p>') +
    '</section>'
  );
}

function evidenceScene(ir: Onboarding): string {
  const items = ir.evidence
    .map(
      (e) =>
        `<li id="ev-${esc(e.id)}"><span class="ob-ev-kind">${EVIDENCE_KIND_NAMES[e.kind]}</span><code>${esc(e.location)}</code>${
          e.note ? ` <span class="ob-body">${esc(e.note)}</span>` : ''
        }</li>`,
    )
    .join('');
  return (
    '<section id="evidence" class="tour-section" data-section data-scene="evidence">' +
    '<header class="sec-head"><p class="eyebrow">근거</p><h2 class="headline">설명이 기댄 자료</h2>' +
    '<p class="sec-lede">"확인 안 됨"이 붙은 설명은 근거를 직접 열어 보지 않았다.</p></header>' +
    `<ul class="ob-ev-list">${items}</ul></section>`
  );
}

/** 모든 설명. 사이드바의 확인 안 된 설명 수를 센다 */
function explanations(ir: Onboarding): Explanation[] {
  return [
    ir.questions.what,
    ir.questions.principle,
    ir.questions.why,
    ir.questions.start,
    ...ir.features.flatMap((f) => f.stages),
  ];
}

const SCOPE = '.tour-main ';

/** lint 오류가 없는 IR만 넘긴다 */
export function renderOnboardingHtml(ir: Onboarding): string {
  let widgetNo = 0;
  const ctx: DrawContext = {
    byId: new Map(ir.evidence.map((e) => [e.id, e])),
    next: () => `ob-w${++widgetNo}`,
  };
  const plainOf = new Map(ir.commands.map((c) => [c.name, c.plain ?? '']));
  const side = ir.reader;

  const traits = `<ul class="ob-hero-traits" aria-label="레포 성격">${ir.repo.traits
    .map((t) => `<li class="ob-chip">${esc(t)}</li>`)
    .join('')}</ul>`;
  const what = questionScene('what', ir.questions.what, ctx, traits);
  const sections = [
    what,
    questionScene('principle', ir.questions.principle, ctx),
    questionScene('why', ir.questions.why, ctx),
    '<section id="features" class="tour-section" data-section data-scene="features">' +
      `<header class="sec-head"><p class="eyebrow">기능</p><h2 class="headline">기능 ${ir.features.length}개</h2></header>` +
      ir.features.map((f) => featureHtml(f, ctx, plainOf)).join('') +
      '</section>',
    startScene(ir, ctx),
    commandsScene(ir),
    evidenceScene(ir),
  ].join('\n');

  const toggle = sideToggle(
    READERS.map((r) => ({ side: r, reader: r, name: READER_NAMES[r], pressed: r === side })),
  );
  const unverified = explanations(ir).filter((x) => !x.verified).length;
  const sidebar = shellSidebar({
    brand: '레포 온보딩',
    repo: ir.repo.name,
    toggle,
    sections: SCENES,
    facts: [
      ['기능', String(ir.features.length)],
      ['명령', String(ir.commands.length)],
      ['근거', String(ir.evidence.length)],
      ['확인 안 된 설명', String(unverified)],
    ],
    label: '온보딩 정보',
  });

  const styleBody = `${renderTokenCss()}\n${warmPaperThemeCss()}\n${TOUR_SHELL_ROOT_CSS}${sideOnlyCss(READERS)}${TOUR_SHELL_LAYOUT_CSS}${TOUR_FOLD_CSS}${TOUR_FOCUS_CSS}${visualsCss(SCOPE)}${ONBOARDING_CSS}${SEQUENCE_PREVIEW_CSS}${FIT_CSS}${SEQUENCE_LOOK_CSS}@media (max-width: 900px) {\n${TOUR_SHELL_NARROW_CSS}}\n`;

  return [
    '<!doctype html>',
    `<html lang="ko" data-reader="${side}" data-tour-side="${side}">`,
    '<head>',
    '<meta charset="utf-8">',
    cspMeta('shared', { scripts: ONBOARDING_SCRIPTS, styles: [styleBody] }),
    `<script>${ONBOARDING_HEAD_SCRIPT}</script>`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(ir.repo.name)} 온보딩</title>`,
    `<style>${styleBody}</style>`,
    '</head>',
    `<body data-onboarding="${esc(ir.slug)}">`,
    '<div class="tour-shell">',
    sidebar,
    `<div class="tour-main">${shellTabs(SCENES)}<main>${sections}</main></div>`,
    '</div>',
    ...ONBOARDING_BODY_SCRIPTS.map((s) => `<script>${s}</script>`),
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
