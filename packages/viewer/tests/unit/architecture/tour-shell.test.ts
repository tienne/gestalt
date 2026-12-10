// 투어 틀 조각을 투어 밖 화면에서 혼자 써도 목차, 장면 머리, 보는 사람 토글, 근거 접기가 그대로 도는지 본다
import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { TOUR_CLIENT_SCRIPT } from '#viewer/architecture/tour-client.js';
import {
  sceneHead,
  shellSidebar,
  shellTabs,
  sideToggle,
  tourFold,
  TOUR_FOCUS_CSS,
  TOUR_FOLD_CSS,
  TOUR_SECTION_SPY_JS,
  TOUR_SHELL_CSS,
  TOUR_SHELL_NARROW_CSS,
  TOUR_SHELL_ROOT_CSS,
  TOUR_SHELL_SCRIPT,
  TOUR_SIDE_PICK_JS,
} from '#viewer/architecture/tour-shell.js';

const SECTIONS = [
  { id: 'what', title: '무엇을 하나' },
  { id: 'how', title: '어떻게 도나' },
];

const picks = (pressed: 'dev' | 'biz') => [
  { side: 'dev', reader: 'developer', name: '개발자', pressed: pressed === 'dev' },
  { side: 'biz', reader: 'planner', name: '비개발자', pressed: pressed === 'biz' },
];

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
});

function page() {
  const window = new Window({
    url: 'http://127.0.0.1/shell.html',
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  window.document.write(
    '<!doctype html><html data-tour-side="dev" data-reader="developer"><body>' +
      shellSidebar({
        brand: '온보딩',
        repo: 'sample-repo',
        toggle: sideToggle(picks('dev')),
        sections: SECTIONS,
        facts: [['핵심 기능', '4']],
      }) +
      shellTabs(SECTIONS) +
      SECTIONS.map(
        (s) => `<section id="${s.id}" class="tour-section" data-section="${s.id}"></section>`,
      ).join('') +
      '</body></html>',
  );
  window.eval(TOUR_SHELL_SCRIPT);
  return window;
}

describe('투어 틀 마크업', () => {
  it('목차와 탭은 첫 섹션에만 aria-current를 달고 같은 data-tab으로 섹션을 가리킨다', () => {
    const side = shellSidebar({
      brand: '온보딩',
      repo: 'a<b>',
      toggle: '',
      sections: SECTIONS,
      facts: [['파일', '1,024']],
    });
    expect(side).toContain('<a href="#what" data-tab="what" aria-current="true">무엇을 하나</a>');
    expect(side).toContain('<a href="#how" data-tab="how">어떻게 도나</a>');
    expect(side).toContain('<p class="side-repo">a&lt;b&gt;</p>');
    expect(side).toContain('<dd>1,024</dd>');
    expect(shellTabs(SECTIONS)).toContain(
      '<li><a href="#what" data-tab="what" aria-current="true">무엇을 하나</a></li>',
    );
  });

  it('토글은 고른 쪽만 눌린 상태로 그린다', () => {
    const html = sideToggle(picks('biz'));
    expect(html).toContain(
      'data-side-pick="dev" data-reader-value="developer" aria-pressed="false"',
    );
    expect(html).toContain('data-side-pick="biz" data-reader-value="planner" aria-pressed="true"');
  });

  it('장면 머리는 제목 HTML만 그대로 두고 머리표와 설명은 이스케이프한다', () => {
    const html = sceneHead({ eyebrow: '<원리>', headHtml: '왜 <em>이렇게</em>', lede: 'a & b' });
    expect(html).toContain('<p class="eyebrow">&lt;원리&gt;</p>');
    expect(html).toContain('<h2 class="headline">왜 <em>이렇게</em></h2>');
    expect(html).toContain('<p class="sec-lede">a &amp; b</p>');
  });

  it('근거 접기는 접힌 채로 그리고 근거 문장을 이스케이프한다', () => {
    const html = tourFold('근거 보기', ['README.md <첫 줄>']);
    expect(html).toMatch(/^<details class="hs-raw"><summary>근거 보기<\/summary>/);
    expect(html).not.toContain(' open');
    expect(html).toContain('<li>README.md &lt;첫 줄&gt;</li>');
  });
});

describe('투어 틀 조각', () => {
  it('CSS 조각은 틀 선택자를 담고 좁은 화면 규칙은 미디어 쿼리 안쪽 들여쓰기다', () => {
    expect(TOUR_SHELL_ROOT_CSS).toContain('--tour-tabs-h');
    expect(TOUR_SHELL_CSS).toContain('html[data-tour-side="developer"] [data-side-only="planner"]');
    expect(TOUR_SHELL_CSS).toContain('.tour-side {');
    expect(TOUR_SHELL_CSS).toContain('.sec-head {');
    expect(TOUR_FOLD_CSS).toContain('.hs-raw summary {');
    expect(TOUR_FOCUS_CSS).toMatch(/^:focus-visible/);
    for (const line of TOUR_SHELL_NARROW_CSS.trimEnd().split('\n')) expect(line).toMatch(/^ {2}\S/);
  });

  it('투어 스크립트는 같은 토글과 목차 조각을 쓴다', () => {
    expect(TOUR_CLIENT_SCRIPT).toContain(TOUR_SIDE_PICK_JS);
    expect(TOUR_CLIENT_SCRIPT).toContain(TOUR_SECTION_SPY_JS);
  });

  it('틀 스크립트만으로 토글이 html의 보는 사람 값을 바꾼다', () => {
    const window = page();
    const doc = window.document;
    const biz = doc.querySelector<HTMLButtonElement>('[data-side-pick="biz"]')!;
    biz.click();
    expect(doc.documentElement.getAttribute('data-tour-side')).toBe('biz');
    expect(doc.documentElement.getAttribute('data-reader')).toBe('planner');
    expect(biz.getAttribute('aria-pressed')).toBe('true');
    expect(doc.querySelector('[data-side-pick="dev"]')!.getAttribute('aria-pressed')).toBe('false');
  });
});
