import { describe, expect, it } from 'vitest';
import { jsonForScript } from '#core/utils/html-escape.js';
import { renderBrowsePage } from '#conductor/conductor-web/html.js';
import { THEME_BOOT_JS, THEME_SWITCH_JS } from '#design-system/theme/theme-color.js';
import { ORDER_STATUS_ROLE } from '#design-system/theme/status.js';
import { BADGE_CSS, SHARED_COMPONENT_CSS, VISUAL_CSS } from '#design-system/theme/css.js';
import { UI_CSS } from '#design-system/ui/css.js';
import { BLICK_LIST_CSS, BLICK_STAGE_CSS, BP_STACK_PX } from '#design-system/ui/blick/css.js';
import {
  BLICK_CAMERA_JS,
  BLICK_LIST_JS,
  BLICK_LIVE_JS,
  STAGE_CANVAS_JS,
} from '#design-system/ui/blick/client.js';

const NONCE = 'test-nonce';
const html = renderBrowsePage(NONCE, '/state', {
  list: '<section id="blick-list" class="blick-list"></section>',
  stamp: 'st"amp',
});
const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
// 화면 본문 스크립트. 목록 필터와 실시간 갱신 사이에 돈다
const screenJs = scripts[2]![2]!;
const pageCss = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
// 공용 테마 CSS 뒤에 붙는 결과 웹 고유 규칙만 본다
const ownCss = pageCss.slice(pageCss.indexOf('* { box-sizing'));
const ownRoot = /\/\*[^*]*\*\/\s*:root \{[^}]*\}/.exec(pageCss)![0];

describe('컨덕터 결과 웹 테마', () => {
  it('스크립트는 전부 nonce를 달고 테마 부트가 본문보다 먼저 돈다', () => {
    expect(scripts.map((m) => m[1])).toEqual(Array(7).fill(` nonce="${NONCE}"`));
    expect(scripts[0]![2]).toBe(THEME_BOOT_JS);
    expect(scripts[6]![2]).toBe(THEME_SWITCH_JS);
    expect(html.indexOf(THEME_BOOT_JS)).toBeLessThan(html.indexOf('<body'));
  });

  it('목록 필터와 카메라, 단계 캔버스, 실시간 갱신은 Blick 스크립트를 그대로 싣고 갱신이 화면 본문보다 뒤에 돈다', () => {
    expect(scripts[1]![2]).toBe(BLICK_LIST_JS);
    expect(scripts[3]![2]).toBe(BLICK_CAMERA_JS);
    expect(scripts[4]![2]).toBe(STAGE_CANVAS_JS);
    expect(scripts[5]![2]).toBe(BLICK_LIVE_JS);
    expect(html).toContain('<body data-blick-live data-blick-stamp="st&quot;amp">');
    expect(html).toContain('<div id="blick-templates" hidden></div>');
  });

  it('화면 본문 스크립트는 주기를 따로 두지 않는다', () => {
    expect(screenJs).not.toMatch(/setTimeout|setInterval|WORK_POLL/);
  });

  it('머리줄에 테마 선택기가 있다', () => {
    expect(html).toMatch(
      /<header class="top">[\s\S]*<details class="theme-pop ui-popover" data-scope="popover" data-part="root"[^>]*>[\s\S]*<\/header>/,
    );
  });

  it('결과 웹 고유 규칙에는 원색이 없고 역할 변수만 쓴다', () => {
    expect(ownRoot + ownCss).not.toMatch(/#[0-9a-f]{3,6}\b|rgba?\(/i);
    expect(ownRoot).not.toMatch(/--(?:bg|fg|muted|line|hl):/);
  });

  it('상태 배지는 공통 배지 CSS를 싣고 주문 상태 표에서 역할을 찾는다', () => {
    expect(ownCss).toContain(BADGE_CSS);
    expect(ownCss).not.toMatch(/\.badge\b/);
    expect(html).toContain(`var ROLE = ${jsonForScript(ORDER_STATUS_ROLE)};`);
    expect(html).toContain("el('span', 'vs-badge vs-badge-' + role, status)");
  });

  it('인라인 스크립트에 싣는 JSON은 태그를 닫는 꺾쇠와 줄 구분 문자를 이스케이프한다', () => {
    const out = jsonForScript({ s: '</script>\u2028\u2029' });
    expect(out).not.toContain('<');
    expect(out).not.toMatch(/[\u2028\u2029]/);
    expect(JSON.parse(out)).toEqual({ s: '</script>\u2028\u2029' });
  });

  it('카드, 표, 탭은 공통 CSS를 싣고 고유 규칙에 모양을 다시 적지 않는다', () => {
    expect(ownCss).toContain(SHARED_COMPONENT_CSS);
    // 묶음 머리 고정은 모양이 아니라 스크롤할 때 머리가 남는 동작이라 뺀다
    const screenOnly = ownCss
      .replace(SHARED_COMPONENT_CSS, '')
      .replace(VISUAL_CSS, '')
      .replace(BLICK_LIST_CSS, '')
      .replace(
        '.orders .blick-group-head th { position:sticky; top:0; z-index:1; background:var(--side); }',
        '',
      );
    expect(screenOnly).not.toMatch(/(?:^|[\s,}])\.card\b/);
    expect(screenOnly).not.toMatch(/(?:^|[\s,}>])(?:th|td)\s*[,{]/);
    expect(screenOnly).not.toMatch(/\.(?:vs-)?tabs\s+a\b/);
    expect(html).not.toContain("className = 'sel'");
  });

  it('선택한 주문과 초점 보고는 바탕 대신 강조선으로 보인다', () => {
    expect(ownRoot).toContain('--mark:inset 3px 0 0 var(--accent)');
    expect(ownCss).toContain('.orders .blick-row.sel .blick-c-icon { box-shadow:var(--mark); }');
    expect(ownCss).toContain(
      '.timeline > li.focus { background:var(--card); box-shadow:var(--mark); }',
    );
  });

  it('보고 요약 안의 목록에는 타임라인 점을 찍지 않는다', () => {
    expect(ownCss).not.toMatch(/\.timeline li[ :.{]/);
    expect(ownCss).toContain('.timeline > li::before');
  });

  it('좁은 화면에서는 목록과 본문을 위아래로 쌓는다', () => {
    expect(ownCss).toMatch(
      /@media \(max-width: 640px\) \{[\s\S]*\.layout \{ flex-direction:column; height:auto; \}/,
    );
  });

  it('주문 목록은 안쪽 숨김 글자의 기준 상자라 페이지에 스크롤바를 더하지 않는다', () => {
    // .sr-only가 absolute라 스크롤하는 .orders에 position이 없으면 문서 높이가 목록 길이만큼 늘어난다
    expect(UI_CSS).toMatch(/\.sr-only\{position:absolute;/);
    const rule = /^\.orders \{([^}]*)\}/m.exec(ownCss)![1]!;
    expect(rule).toContain('overflow:auto;');
    expect(rule).toContain('position:relative;');
  });

  it('단계 캔버스 아래 두 칸은 창 폭과 상세 칸 폭 어느 쪽이 좁아도 한 줄씩 쌓는다', () => {
    const stack = '{ .order-stage .blick-d-body { grid-template-columns:minmax(0,1fr); } }';
    expect(ownCss).toContain(`@media (max-width:${BP_STACK_PX}px) ${stack}`);
    expect(ownCss).toContain('.order-stage { container-type:inline-size; }');
    expect(ownCss).toMatch(/@container \(max-width:\d+px\) \{ \.order-stage \.blick-d-body \{/);
  });

  it('일반 UI CSS를 싣고 버튼과 입력칸은 data-scope로 고른다', () => {
    expect(ownCss).toContain(UI_CSS);
    // 마우스 초점에서 윤곽선만 끄는 :not(:focus-visible)은 포커스 링 정의가 아니라서 뺀다
    const own = ownCss
      .replace(UI_CSS, '')
      .replace(VISUAL_CSS, '')
      .replace(BLICK_LIST_CSS, '')
      .replace(BLICK_STAGE_CSS, '');
    expect(own.replace(/:not\(:focus-visible\)/g, '')).not.toMatch(/:focus-visible|\.sr-only/);
    // 다시 읽기 뒤 초점을 받는 자리라 키보드 초점의 링까지 끄면 안 된다
    expect(ownCss).toContain('.work-box:focus:not(:focus-visible) { outline:none; }');
    expect(ownCss).not.toContain('.work-box:focus { outline:none; }');
    expect(ownCss).toContain('#main:focus:not(:focus-visible) { outline:none; }');
    expect(html).toMatch(/retry\.setAttribute\('data-scope', ?'button'\)/);
    expect(html).toContain('<input id="q" data-scope="field" data-part="root"');
    expect(html).toContain('<select id="f-status" data-scope="field" data-part="root">');
    expect(html).not.toMatch(/class="[^"]*\bui-(?!popover\b)/);
  });

  it('고친 파일 목록과 도는 중 표시에 역할 클래스를 단다', () => {
    expect(html).toContain(
      "listBlock('고친 파일 (' + s.changedFiles.length + ')', s.changedFiles, 'files')",
    );
    expect(html).toContain(
      "el('p', 'muted small live', '도는 중이에요. 트랜스크립트가 자라면 이어서 읽어요')",
    );
    expect(ownCss).toContain(
      '.work-lists .files li::marker { color:var(--gestalt-color-diff-changed-text); }',
    );
  });
});
