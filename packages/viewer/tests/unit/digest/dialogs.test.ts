import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { DIALOG_JS, POPOVER_JS } from '#design-system/ui/script.js';
import { SLIDE_VIEWER_JS, slideDialogHtml } from '#viewer/digest/render-slides.js';
import type { SlideSource } from '#viewer/digest/slides.js';
import { VIEWER_JS } from '#viewer/digest/viewer-js.js';

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
});

function page(body: string) {
  const window = new Window({
    url: 'https://viewer.example/',
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  window.document.write(`<!doctype html><body>${body}</body>`);
  const query = (selector: string) => {
    const el = window.document.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`요소 누락: ${selector}`);
    return el;
  };
  return { window, query };
}

const deck = {
  transcript: {
    meta: { title: '발표 슬라이드', url: '' },
    segments: [{ i: 0, text: '첫 문단', page: 1 }],
  },
  source: { pages: [] },
} as unknown as SlideSource;

// 확대 보기는 VIEWER_JS 한가운데 있어서 그 함수만 떼어 돌린다
function zoomSetupJs(): string {
  const from = VIEWER_JS.indexOf('function setupZoom');
  const to = VIEWER_JS.indexOf('function showWidgetState');
  expect(from).toBeGreaterThan(-1);
  expect(to).toBeGreaterThan(from);
  return `function wrapShots(){}\n${VIEWER_JS.slice(from, to)}\nsetupZoom();`;
}

describe('DIALOG_JS', () => {
  it('showModal로 열고 닫기 버튼에 초점을 두며 닫히면 연 버튼으로 초점을 돌려준다', () => {
    const { window, query } = page(
      '<button id="opener">열기</button><dialog class="ui-dialog" aria-labelledby="t"><h2 id="t">제목</h2><button class="ui-button ui-dialog-close">닫기</button></dialog>',
    );
    window.eval(DIALOG_JS);
    const dialog = query('dialog') as unknown as HTMLDialogElement;
    let modal = 0;
    const showModal = dialog.showModal.bind(dialog);
    dialog.showModal = () => {
      modal++;
      showModal();
    };
    const opener = query('#opener');
    opener.focus();
    (
      window as unknown as { gestaltDialog: { open(d: unknown, o: unknown): boolean } }
    ).gestaltDialog.open(dialog, opener);
    expect(modal).toBe(1);
    expect(dialog.open).toBe(true);
    expect(window.document.activeElement).toBe(query('.ui-dialog-close'));
    query('.ui-dialog-close').click();
    expect(dialog.open).toBe(false);
    expect(window.document.activeElement).toBe(opener);
  });

  it('여러 번 실려도 처음 한 번만 돈다', () => {
    const { window } = page('');
    window.eval(DIALOG_JS);
    const first = (window as unknown as { gestaltDialog: unknown }).gestaltDialog;
    window.eval(DIALOG_JS);
    expect((window as unknown as { gestaltDialog: unknown }).gestaltDialog).toBe(first);
  });
});

describe('확대 보기 대화상자', () => {
  it('제목을 aria-labelledby로 잇고 DIALOG_JS로 열고 닫는다', () => {
    const { window, query } = page(
      '<figure class="diagram"><button data-zoom>크게</button><svg></svg></figure>',
    );
    window.eval(DIALOG_JS);
    window.eval(zoomSetupJs());
    const dialog = query('#zoom-dialog') as unknown as HTMLDialogElement;
    expect(dialog.classList.contains('ui-dialog')).toBe(true);
    const title = query(`#${dialog.getAttribute('aria-labelledby')!}`);
    expect(title.textContent).toBe('그림 크게 보기');

    const opener = query('[data-zoom]');
    opener.focus();
    opener.click();
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector('.zoom-body svg')).not.toBeNull();
    expect(window.document.activeElement).toBe(query('.zoom-close'));
    query('.zoom-close').click();
    expect(dialog.open).toBe(false);
    expect(window.document.activeElement).toBe(opener);
    expect(dialog.querySelector('.zoom-body')!.childNodes).toHaveLength(0);
  });
});

describe('슬라이드 원문 대화상자', () => {
  it('제목을 aria-labelledby로 잇고 짚은 문단을 강조한 채 닫기 버튼에 초점을 둔다', () => {
    const { window, query } = page(
      `<button class="slide-cite" data-slide-source="deck-1" data-slide-key="0">슬라이드 1</button>${slideDialogHtml('deck-1', deck, true)}`,
    );
    window.eval(SLIDE_VIEWER_JS);
    const dialog = query('#deck-1') as unknown as HTMLDialogElement;
    expect(dialog.classList.contains('ui-dialog')).toBe(true);
    expect(query(`#${dialog.getAttribute('aria-labelledby')!}`).textContent).toBe('발표 슬라이드');
    expect(dialog.outerHTML).not.toContain('autofocus');

    const cite = query('.slide-cite');
    cite.focus();
    cite.click();
    expect(dialog.open).toBe(true);
    expect(query('[data-slide-unit="0"]').classList.contains('is-slide-key')).toBe(true);
    expect(window.document.activeElement).toBe(query('.slide-close'));
    query('.slide-close').click();
    expect(dialog.open).toBe(false);
    expect(window.document.activeElement).toBe(cite);
  });
});

describe('POPOVER_JS', () => {
  it('Escape로 닫고 summary로 초점을 돌려주며 바깥 클릭으로도 닫는다', () => {
    const { window, query } = page(
      '<details class="ui-popover" open><summary>테마</summary><div class="ui-popover-panel"><button>안</button></div></details><main>바깥</main>',
    );
    window.eval(POPOVER_JS);
    const pop = query('details');
    window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
    expect(pop.hasAttribute('open')).toBe(false);
    expect(window.document.activeElement).toBe(query('summary'));

    pop.setAttribute('open', '');
    query('.ui-popover-panel button').dispatchEvent(
      new window.MouseEvent('click', { bubbles: true }),
    );
    expect(pop.hasAttribute('open')).toBe(true);
    query('main').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    expect(pop.hasAttribute('open')).toBe(false);
  });
});

describe('대화상자 뒷배경', () => {
  it('viewer 코드에 뒷배경 색을 직접 적지 않는다', () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src');
    const hits = readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile() && d.name.endsWith('.ts'))
      .flatMap((d) => {
        const text = readFileSync(join(d.parentPath, d.name), 'utf8');
        return /rgba\(0,\s*0,\s*0,\s*\.5\)|::backdrop\{background:#0009/.test(text) ? [d.name] : [];
      });
    expect(hits).toEqual([]);
  });
});
