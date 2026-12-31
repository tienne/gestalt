import { Window } from 'happy-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { buildDomRedactionScript } from '#viewer/research/pii-dom.js';

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
});

function redact(body: string) {
  const window = new Window({
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  window.document.write(`<!doctype html><body>${body}</body>`);
  window.eval(buildDomRedactionScript('dom-seed'));
  return window.document;
}

describe('DOM 전화번호 치환', () => {
  it('라벨 다음 글자에 있는 국가번호 붙은 번호를 바꾼다', () => {
    const doc = redact('<span>전화</span><span id="v">+82 1012345678</span>');
    expect(doc.getElementById('v')!.textContent).toMatch(/^\+82 100000(?!5678)\d{4}$/);
  });

  it('연락처 라벨 다음 글자에 있는 이메일을 바꾼다', () => {
    const doc = redact('<span>연락처</span><span id="v">hong12@gmail.com</span>');
    expect(doc.getElementById('v')!.textContent).toMatch(/^user\d{3}@example\.com$/);
  });

  it('전화번호 입력칸에 있는 국가번호 붙은 번호를 바꾼다', () => {
    const doc = redact('<input type="tel" value="+82 1012345678">');
    expect(doc.querySelector('input')!.value).toMatch(/^\+82 100000(?!5678)\d{4}$/);
  });

  it('번호를 칸마다 나눠 적은 화면도 끝까지 바꾼다', () => {
    const doc = redact(
      '<input type="tel" value="010"><input type="tel" value="1234"><input type="tel" value="5678">' +
        '<img class="avatar" src="https://example.com/a.png">',
    );
    const values = [...doc.querySelectorAll('input')].map((el) => el.value);
    expect(values).not.toContain('1234');
    expect(values).not.toContain('5678');
    expect(doc.querySelector('img')!.getAttribute('src')).toMatch(/^data:/);
  });
});
