/**
 * 투어 화면 틀. 왼쪽 목차와 위쪽 섹션 탭, 장면 머리, 보는 사람 토글, 근거 접기를 투어 밖 화면도 쓰게 떼어 둔다.
 * 투어 렌더러와 투어 스크립트는 여기 조각을 같은 순서로 이어 붙여서 투어 HTML 바이트가 예전과 같다.
 * 조각은 토큰 CSS(renderTokenCss)와 종이 톤(warmPaperThemeCss)이 깔린 문서를 전제로 한다.
 * 섹션 마크업은 `<section id="…" class="tour-section" data-section="…">`이고 목차와 탭의 data-tab이 그 id를 가리킨다
 */
import { escapeHtml as esc } from './html-renderer.js';

/** 투어 변수와 본문 바탕. 역할 색 규칙(.tr-*)보다 앞에 둔다 */
export const TOUR_SHELL_ROOT_CSS = `:root { --tour-tabs-h: 60px; --sheet: var(--gestalt-color-sheet); --mark: var(--gestalt-color-mark); --mark-soft: var(--gestalt-color-mark-subtle); --serif: var(--gestalt-font-serif); }
body { margin: 0; background: var(--gestalt-color-surface-0); color: var(--text); font: var(--gestalt-type-body-size)/1.6 var(--font); -webkit-font-smoothing: antialiased; }
`;

/**
 * 보는 사람 값마다 다른 쪽 전용 칸을 숨기는 규칙. 투어는 developer와 planner, 온보딩은 developer와 nontech를 쓴다.
 * 값 이름이 화면마다 달라서 규칙을 값 목록에서 만든다
 */
export function sideOnlyCss(sides: readonly string[]): string {
  const sel = sides.flatMap((a) =>
    sides.filter((b) => b !== a).map((b) => `html[data-tour-side="${a}"] [data-side-only="${b}"]`),
  );
  return `${sel.join(', ')} { display: none; }\n`;
}

/** 왼쪽 목차, 섹션 탭, 본문 폭, 장면 머리 글자 */
export const TOUR_SHELL_LAYOUT_CSS = `.tour-shell { display: grid; grid-template-columns: 248px minmax(0, 1fr); min-height: 100vh; }
.tour-side { position: sticky; top: 0; align-self: start; display: grid; align-content: start; gap: 20px; height: 100vh; box-sizing: border-box; overflow-y: auto; padding: 24px 20px; border-right: 1px solid var(--border); background: var(--sheet); }
.side-brand { display: flex; align-items: center; gap: 8px; margin: 0; font-weight: var(--gestalt-weight-semibold); color: var(--text); }
.brand-mark { display: inline-grid; place-items: center; width: 26px; height: 26px; border-radius: var(--gestalt-radius-input); background: var(--mark-soft); color: var(--mark); font: italic var(--gestalt-weight-semibold) var(--gestalt-type-body-size)/1 var(--serif); }
.side-repo { margin: 2px 0 0; color: var(--text-3); font: var(--gestalt-type-caption-size) var(--mono); word-break: break-all; }
.side-label { margin: 0 0 6px; }
.side-toggle { display: flex; gap: 2px; padding: 3px; border: 1px solid var(--border); border-radius: var(--gestalt-radius-pill); background: var(--gestalt-color-surface-0); }
.side-pick { flex: 1; padding: 0 6px; white-space: nowrap; border: 0; border-radius: var(--gestalt-radius-pill); background: none; color: var(--text-2); font-size: var(--gestalt-type-caption-size); line-height: 26px; cursor: pointer; }
.side-pick[aria-pressed="true"] { background: var(--text); color: var(--gestalt-color-surface-0); font-weight: var(--gestalt-weight-semibold); }
.side-nav { display: grid; gap: 2px; }
.side-nav a { display: flex; justify-content: space-between; padding: 5px 10px; border-radius: var(--gestalt-radius-input); color: var(--text-2); text-decoration: none; font-size: var(--gestalt-type-body-size); }
.side-nav a:hover, .side-nav a[aria-current="true"] { background: var(--gestalt-color-surface-0); color: var(--text); }
.side-nav a[aria-current="true"] { font-weight: var(--gestalt-weight-semibold); }
.side-facts { display: grid; gap: 8px; margin: 0; }
.side-facts div { display: flex; justify-content: space-between; gap: 8px; font-size: var(--gestalt-type-caption-size); }
.side-facts dt { color: var(--text-3); }
.side-facts dd { margin: 0; color: var(--text); font-variant-numeric: tabular-nums; }
.tour-main { min-width: 0; }
.tour-tabs { position: sticky; top: 0; z-index: 2; display: flex; justify-content: center; padding: 12px 24px; background: color-mix(in srgb, var(--gestalt-color-surface-0) 88%, transparent); backdrop-filter: blur(8px); }
.tour-tabs ul { display: flex; gap: 2px; margin: 0; padding: 4px; list-style: none; border: 1px solid var(--border); border-radius: var(--gestalt-radius-pill); background: var(--sheet); }
.tour-tabs a { display: block; padding: 4px 16px; border-radius: var(--gestalt-radius-pill); color: var(--text-2); text-decoration: none; font-size: var(--gestalt-type-body-size); }
.tour-tabs a:hover { color: var(--text); }
.tour-tabs a[aria-current="true"] { background: var(--text); color: var(--gestalt-color-surface-0); font-weight: var(--gestalt-weight-semibold); }
main { max-width: 1040px; margin: 0 auto; padding: 8px 40px 96px; }
.tour-section { padding: 40px 0; scroll-margin-top: var(--tour-tabs-h); }
.tour-section + .tour-section { border-top: 1px solid var(--border); }
.eyebrow { margin: 0; color: var(--mark); font-size: var(--gestalt-type-eyebrow-size); font-weight: var(--gestalt-weight-semibold); letter-spacing: 0.08em; text-transform: uppercase; }
.display { margin: 10px 0 0; font: var(--gestalt-weight-regular) var(--gestalt-type-display-size)/1.1 var(--gestalt-font-heading); letter-spacing: -0.012em; color: var(--text); }
.headline { margin: 6px 0 0; font: var(--gestalt-weight-regular) var(--gestalt-type-headline-size)/1.2 var(--gestalt-font-heading); letter-spacing: -0.012em; color: var(--text); }
.display em, .headline em { font-style: italic; color: var(--mark); }
.lede { max-width: 680px; margin: 14px 0 0; font: var(--gestalt-type-title-size)/1.6 var(--serif); color: var(--text-2); }
.lede.muted { font-size: var(--gestalt-type-body-size); color: var(--text-3); }
.sec-head { margin-bottom: 20px; }
.sec-lede { max-width: 640px; margin: 6px 0 0; color: var(--text-2); }
`;

/** 투어의 보는 사람에 따라 숨기기와 레이아웃 */
export const TOUR_SHELL_CSS = sideOnlyCss(['developer', 'planner']) + TOUR_SHELL_LAYOUT_CSS;

/** 근거 접기(tourFold) */
export const TOUR_FOLD_CSS = `.hs-raw { margin: 0 0 12px; font-size: var(--gestalt-type-caption-size); color: var(--text-3); }
.hs-raw summary { cursor: pointer; }
.hs-sentences { display: grid; gap: 4px; margin: 8px 0 0; padding-left: 18px; color: var(--text-2); }
`;

export const TOUR_FOCUS_CSS = `:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
`;

/** 좁은 화면 규칙. `@media (max-width: 900px) {` 안에 넣는다 */
export const TOUR_SHELL_NARROW_CSS = `  .tour-shell { grid-template-columns: minmax(0, 1fr); }
  .tour-side { position: static; height: auto; border-right: 0; border-bottom: 1px solid var(--border); }
  .side-nav { display: none; }
  .tour-tabs { overflow-x: auto; justify-content: flex-start; }
  main { padding: 8px 20px 64px; }
`;

/** 보는 사람 단추를 누르면 `<html>`의 data-tour-side와 data-reader를 바꾼다. doc과 root 변수가 있는 함수 안에 넣는다 */
export const TOUR_SIDE_PICK_JS = `  function pickSide(btn) {
    var side = btn.getAttribute('data-side-pick');
    var reader = btn.getAttribute('data-reader-value');
    if (!side || !reader) return;
    root.setAttribute('data-tour-side', side);
    root.setAttribute('data-reader', reader);
    doc.querySelectorAll('[data-side-pick]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b === btn));
    });
  }
`;

/** 화면 위쪽 띠에 걸친 섹션의 목차와 탭에 aria-current를 단다. doc 변수가 있는 함수 안에 넣는다 */
export const TOUR_SECTION_SPY_JS = `  var tabs = doc.querySelectorAll('[data-tab]');
  function markTab(id) {
    tabs.forEach(function (a) {
      if (a.getAttribute('data-tab') === id) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
  }
  // 화면 위쪽 1/3 띠에 걸친 섹션을 지금 섹션으로 본다
  if (tabs.length > 0 && typeof IntersectionObserver === 'function') {
    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) markTab(en.target.id); });
    }, { rootMargin: '-20% 0px -70% 0px' });
    doc.querySelectorAll('section[data-section]').forEach(function (s) { spy.observe(s); });
  }
`;

/** 틀만 쓰는 화면의 스크립트. 투어는 서랍과 따라가기가 같이 든 TOUR_CLIENT_SCRIPT를 쓴다 */
export const TOUR_SHELL_SCRIPT = `(function () {
  'use strict';
  var doc = document;
  var root = doc.documentElement;
${TOUR_SIDE_PICK_JS}  doc.addEventListener('click', function (e) {
    var t = e.target instanceof Element ? e.target : null;
    var pick = t && t.closest('[data-side-pick]');
    if (pick) pickSide(pick);
  });
${TOUR_SECTION_SPY_JS}})();
`;

export interface ShellSection {
  id: string;
  title: string;
}

export interface SidePick {
  /** `<html data-tour-side>`에 들어갈 값 */
  side: string;
  /** `<html data-reader>`에 들어갈 값 */
  reader: string;
  name: string;
  pressed: boolean;
}

/** 스크립트가 돌기 전에는 첫 섹션이 켜져 있다 */
const currentAttr = (sections: readonly ShellSection[], id: string): string =>
  id === sections[0]?.id ? ' aria-current="true"' : '';

/** 보는 사람 토글. 고른 쪽만 aria-pressed가 true다 */
export function sideToggle(picks: readonly SidePick[], label = '보는 사람'): string {
  return (
    `<div><p class="eyebrow side-label">${esc(label)}</p>` +
    `<div class="side-toggle" role="group" aria-label="${esc(label)}">` +
    picks
      .map(
        (p) =>
          `<button type="button" class="side-pick" data-side-pick="${esc(p.side)}" data-reader-value="${esc(p.reader)}" aria-pressed="${p.pressed}">${esc(p.name)}</button>`,
      )
      .join('') +
    '</div></div>'
  );
}

export interface ShellSidebar {
  brand: string;
  repo: string;
  /** sideToggle 결과. 없으면 빈 문자열 */
  toggle: string;
  sections: readonly ShellSection[];
  /** 목차 아래 사실 목록. 값은 부르는 쪽이 이미 꼴을 맞춘 글자다 */
  facts: ReadonlyArray<readonly [string, string]>;
  /** aside의 aria-label */
  label?: string;
}

/** 왼쪽 목차. 좁은 화면에서는 목차를 숨기고 위쪽 탭만 남는다 */
export function shellSidebar(s: ShellSidebar): string {
  return (
    `<aside class="tour-side" aria-label="${esc(s.label ?? '투어 정보')}">` +
    `<div><p class="side-brand"><span class="brand-mark" aria-hidden="true">g</span>${esc(s.brand)}</p>` +
    `<p class="side-repo">${esc(s.repo)}</p></div>` +
    s.toggle +
    '<nav class="side-nav" aria-label="섹션 목록">' +
    s.sections
      .map(
        (x) =>
          `<a href="#${esc(x.id)}" data-tab="${esc(x.id)}"${currentAttr(s.sections, x.id)}>${esc(x.title)}</a>`,
      )
      .join('') +
    '</nav>' +
    `<dl class="side-facts">${s.facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` +
    '</aside>'
  );
}

/** 위쪽 섹션 탭 */
export function shellTabs(sections: readonly ShellSection[]): string {
  return (
    '<nav class="tour-tabs" aria-label="섹션"><ul>' +
    sections
      .map(
        (x) =>
          `<li><a href="#${esc(x.id)}" data-tab="${esc(x.id)}"${currentAttr(sections, x.id)}>${esc(x.title)}</a></li>`,
      )
      .join('') +
    '</ul></nav>'
  );
}

export interface SceneHead {
  eyebrow: string;
  /** 제목 HTML. em 한 단어가 강조색 기울임이 된다. 부르는 쪽이 이스케이프한 글자만 넣는다 */
  headHtml: string;
  lede: string;
}

/** 장면 머리. 머리표, 제목, 한 줄 설명 */
export function sceneHead(h: SceneHead): string {
  return (
    '<header class="sec-head">' +
    `<p class="eyebrow">${esc(h.eyebrow)}</p>` +
    `<h2 class="headline">${h.headHtml}</h2>` +
    `<p class="sec-lede">${esc(h.lede)}</p></header>`
  );
}

/** 근거 접기. 펼치면 근거 문장 목록이 보인다 */
export function tourFold(summary: string, items: readonly string[]): string {
  return (
    `<details class="hs-raw"><summary>${esc(summary)}</summary>` +
    `<ul class="hs-sentences">${items.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></details>`
  );
}
