// 투어 페이지 스크립트의 포커스 이동과 키보드 처리를 happy-dom에서 실제로 돌려 확인한다
import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { judgeLayers } from '#viewer/architecture/layer-evidence.js';
import { matchStack } from '#viewer/architecture/stack-match.js';
import {
  sketchScenario,
  treemapFiles,
  TOUR_SCHEMA_VERSION,
  type TourData,
  type TourStop,
} from '#viewer/architecture/tour.js';
import { TOUR_CLIENT_SCRIPT } from '#viewer/architecture/tour-client.js';
import { renderTourHtml } from '#viewer/architecture/tour-renderer.js';
import { buildStructureSketch } from '#viewer/architecture/tour-sketch.js';

const WALK_HTML = '<!doctype html><html><body><p>따라가기</p></body></html>';

function stop(path: string): TourStop {
  return {
    path,
    role: 'hub',
    hotSpotKinds: ['hub'],
    fanIn: 6,
    fanOut: 2,
    hops: 1,
    lines: 120,
    code: 'export const x = 1;',
    codeTruncated: false,
    facts: [],
  };
}

function tourData(): TourData {
  const stack = matchStack({ npm: [{ name: 'express', source: 'package.json' }] });
  const layers = judgeLayers({ stack, imports: [{ file: 'api/server.ts', specifier: 'express' }] });
  const files = [
    { path: 'api/server.ts', lines: 80, fanIn: 0, entry: true },
    { path: 'core/order.ts', lines: 200, fanIn: 6 },
  ];
  const sketch = buildStructureSketch({ files, layers, stack });
  return {
    schemaVersion: TOUR_SCHEMA_VERSION,
    repoName: 'shop',
    generatedAt: '2026-12-09T00:00:00.000Z',
    entrySource: 'name',
    counts: { codeFiles: 2, testFiles: 0, reachable: 2 },
    layers,
    sketch,
    tools: stack.map((m) => ({ toolId: m.entry.id, evidence: m.evidence })),
    hotSpots: { sentences: [], items: [] },
    stops: [stop('api/server.ts'), stop('core/order.ts')],
    scenarios: [sketchScenario(sketch)],
    treemap: treemapFiles(files, layers),
  };
}

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
});

function open() {
  const window = new Window({
    url: 'http://127.0.0.1/tour.html',
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  const html = renderTourHtml(tourData(), { walkHtml: WALK_HTML });
  window.document.write(html.replace(/<script>[\s\S]*?<\/script>/g, ''));
  window.eval(TOUR_CLIENT_SCRIPT);
  const doc = window.document;
  const key = (k: string, shiftKey = false) =>
    doc.activeElement!.dispatchEvent(
      new window.KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true }),
    );
  return { window, doc, key };
}

describe('투어 시나리오 따라가기', () => {
  it('처음 열 때까지 드릴다운 문서를 iframe에 싣지 않는다', () => {
    const { doc } = open();
    const frame = doc.getElementById('walk-frame') as HTMLIFrameElement;
    expect(frame.hasAttribute('srcdoc')).toBe(false);
    expect(frame.getAttribute('data-srcdoc')).toContain('따라가기');
    doc.querySelector<HTMLElement>('[data-scenario]')!.click();
    expect(frame.getAttribute('srcdoc')).toBe(WALK_HTML);
  });

  it('열면 포커스가 닫기 단추로 가고 Escape로 닫으면 연 단추로 돌아온다', () => {
    const { doc, key } = open();
    const wrap = doc.getElementById('walk-wrap')!;
    const btn = doc.querySelector<HTMLElement>('[data-scenario]')!;
    btn.focus();
    btn.click();
    expect(wrap.hidden).toBe(false);
    expect(doc.activeElement).toBe(wrap.querySelector('.walk-close'));
    key('Escape');
    expect(wrap.hidden).toBe(true);
    expect(doc.activeElement).toBe(btn);
  });

  it('iframe 안에서 올라온 walk-escape로 닫고 연 단추로 포커스를 돌려준다', () => {
    const { window, doc } = open();
    const wrap = doc.getElementById('walk-wrap')!;
    const frame = doc.getElementById('walk-frame')!;
    const btn = doc.querySelector<HTMLElement>('[data-scenario]')!;
    btn.focus();
    btn.click();
    expect(wrap.hidden).toBe(false);
    frame.dispatchEvent(new window.CustomEvent('walk-escape'));
    expect(wrap.hidden).toBe(true);
    expect(doc.activeElement).toBe(btn);
  });

  it('따라가기가 닫혀 있으면 walk-escape가 아무것도 바꾸지 않는다', () => {
    const { window, doc } = open();
    const wrap = doc.getElementById('walk-wrap')!;
    const btn = doc.querySelector<HTMLElement>('[data-scenario]')!;
    btn.focus();
    doc.getElementById('walk-frame')!.dispatchEvent(new window.CustomEvent('walk-escape'));
    expect(wrap.hidden).toBe(true);
    expect(doc.activeElement).toBe(btn);
  });

  it('두 번 열고 닫아도 walk-escape 한 번에 한 번만 닫는다', () => {
    const { window, doc } = open();
    const wrap = doc.getElementById('walk-wrap')!;
    const frame = doc.getElementById('walk-frame')!;
    const btn = doc.querySelector<HTMLElement>('[data-scenario]')!;
    const other = doc.querySelectorAll<HTMLElement>('[data-scenario]')[1] ?? btn;
    btn.focus();
    btn.click();
    frame.dispatchEvent(new window.CustomEvent('walk-escape'));
    expect(wrap.hidden).toBe(true);
    other.focus();
    other.click();
    expect(wrap.hidden).toBe(false);
    frame.dispatchEvent(new window.CustomEvent('walk-escape'));
    expect(wrap.hidden).toBe(true);
    expect(doc.activeElement).toBe(other);
    btn.focus();
    frame.dispatchEvent(new window.CustomEvent('walk-escape'));
    expect(doc.activeElement).toBe(btn);
  });

  it('닫기 단추로 닫아도 연 단추로 포커스를 돌려준다', () => {
    const { doc } = open();
    const btn = doc.querySelector<HTMLElement>('[data-scenario]')!;
    btn.focus();
    btn.click();
    doc.querySelector<HTMLElement>('.walk-close')!.click();
    expect(doc.getElementById('walk-wrap')!.hidden).toBe(true);
    expect(doc.activeElement).toBe(btn);
  });
});

describe('투어 파일 서랍', () => {
  it('열린 파일 제목으로 이름을 단 대화 상자이고 Tab이 서랍 밖으로 빠지지 않는다', () => {
    const { doc, key } = open();
    const drawer = doc.getElementById('tour-drawer')!;
    expect(drawer.getAttribute('role')).toBe('dialog');
    expect(drawer.getAttribute('aria-modal')).toBe('true');
    const opener = doc.querySelector<HTMLElement>('button[data-stop="1"]')!;
    opener.focus();
    opener.click();
    expect(drawer.getAttribute('aria-labelledby')).toBe('stop-title-1');
    expect(doc.getElementById('stop-title-1')!.textContent).toBe('core/order.ts');

    const close = drawer.querySelector<HTMLElement>('.drawer-close')!;
    expect(close.getAttribute('aria-label')).toBe('파일 서랍 닫기');
    expect(doc.activeElement).toBe(close);
    const code = drawer.querySelector<HTMLElement>('[data-stop-detail="1"] pre.code')!;
    expect(code.getAttribute('tabindex')).toBe('0');

    key('Tab', true);
    expect(doc.activeElement).toBe(code);
    key('Tab');
    expect(doc.activeElement).toBe(close);

    key('Escape');
    expect(drawer.hidden).toBe(true);
    expect(doc.activeElement).toBe(opener);
  });
});
