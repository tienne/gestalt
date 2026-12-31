import { Window } from 'happy-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { buildDomRedactionScript } from '#viewer/research/pii-dom.js';
import { planRedaction, type OcrResult } from '#viewer/research/pii-image.js';
import { createPiiRedactor } from '#viewer/research/pii.js';

const pii = createPiiRedactor('detect-seed');

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
});

/** 라벨과 값이 떨어진 화면은 앞 원소가 라벨이다 */
type Screen = string | readonly [label: string, value: string];

const lineOf = (text: string, y: number): OcrResult['lines'][number] => ({
  text,
  box: { x: 20, y, w: text.length * 10, h: 20 },
  confidence: 1,
  tokens: [],
});

function viaImage(screen: Screen): string {
  const texts = typeof screen === 'string' ? [screen] : [...screen];
  const lines = texts.map((text, i) => lineOf(text, 100 + i * 30));
  const plan = planRedaction(
    { width: 900, height: 600, languages: [], lines, faces: [], barcodes: [] },
    pii,
  );
  // 안 덮은 단어는 이미지에 원문으로 남으므로 덮은 칸의 단어만 빼고 나머지에 가짜 값을 잇는다
  const value = lines.at(-1)!;
  const left = [...value.text.matchAll(/\S+/g)].filter((m) => {
    const center = 20 + (m.index + m[0].length / 2) * 10;
    return !plan.items.some(
      ({ box, cover = box }) =>
        box.y === value.box.y && center > cover.x && center < cover.x + cover.w,
    );
  });
  return [...left.map((m) => m[0]), ...plan.items.map((i) => i.text)].join(' ');
}

function viaText(screen: Screen): string {
  if (typeof screen === 'string') return pii.redactText(screen).text;
  return pii.redactText(screen[1], pii.labelKindOf(screen[0])).text;
}

function openPage(body: string) {
  const window = new Window({
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  window.document.write(`<!doctype html><body>${body}</body>`);
  window.eval(buildDomRedactionScript('detect-seed'));
  return window.document;
}

function viaDom(screen: Screen): string {
  const texts = typeof screen === 'string' ? [screen] : [...screen];
  const doc = openPage(texts.map((t) => `<span>${t}</span>`).join(''));
  return [...doc.querySelectorAll('span')].at(-1)!.textContent;
}

const ROUTES = [
  ['이미지', viaImage],
  ['텍스트', viaText],
  ['DOM', viaDom],
] as const;

describe.each(ROUTES)('%s 경로의 개인정보 찾기', (_, redact) => {
  it.each(['계좌번호', '주문번호', '사업자등록번호', '생년월일'])(
    '%s 라벨과 떨어진 이메일을 이메일 가명으로 바꾼다',
    (label) => {
      expect(redact([label, 'hong12@gmail.com'])).toMatch(/^user\d{3}@example\.com$/);
      expect(redact([label, 'hong12@example.com'])).not.toContain('hong');
    },
  );
});

describe('이메일이 든 입력칸', () => {
  it.each(['account', 'order', 'business', 'birth', 'cc-number'])(
    '%s 입력칸의 이메일을 이메일 가명으로 바꾼다',
    (name) => {
      const doc = openPage(`<input name="${name}" value="hong12@gmail.com">`);
      expect(doc.querySelector('input')!.value).toMatch(/^user\d{3}@example\.com$/);
    },
  );
});
