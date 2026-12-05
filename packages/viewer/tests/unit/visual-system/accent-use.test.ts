import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIGEST = join(import.meta.dirname, '../../../src/digest');
const REPORT_CSS =
  /^(render-html|render-lens|render-slides|prd-css|theme-diary|render-widgets.*)\.ts$/;
const ACCENT =
  /var\(--(?:accent|accent-fill|accentbg|on-accent|gestalt-color-(?:accent-[a-z]+|on-accent))\)/;

/** 강조색을 남겨도 되는 자리. 장식 테두리와 강조 글자는 line-strong과 text-primary로 옮겼다 */
const ALLOWED: Array<{ re: RegExp; reason: string }> = [
  {
    re: /(^|\s)(a|\.ts|\.cite|\.kw|\.loc|\.w-cell-ref|\.slide-cite)(:hover|\[aria-expanded="true"\])?$/,
    reason: '링크와 누르면 원문으로 가는 참조',
  },
  {
    re: /is-current|\.on\b|aria-pressed|\[open\]|w-focus|is-slide-key|doc-hl|is-ref|thumb-hl/,
    reason: '현재 위치, 지금 가리키는 원문 자리, 눌린 상태',
  },
  { re: /focus-visible/, reason: '포커스 고리' },
  { re: /busy|dg-scan/, reason: '진행 중 표시' },
  { re: /is-new/, reason: '새 내용이 온 탭' },
  { re: /\binput$/, reason: '체크박스와 슬라이더의 현재 값' },
];

/** 템플릿 보간(${...})을 지워 CSS 중괄호만 남긴 뒤 강조색 선언이 든 규칙의 선택자를 모은다 */
function accentSelectors(text: string): string[] {
  const css = text.replace(/\$\{[^{}]*\}/g, '');
  const out: string[] = [];
  for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    const used = m[2]!.split(';').some((d) => !d.trim().startsWith('--') && ACCENT.test(d));
    if (used) out.push(m[1]!.trim().split('\n').pop()!.trim());
  }
  return out;
}

describe('리포트 화면의 강조색', () => {
  it('강조색은 링크와 활성 표시에만 쓰고 장식 테두리와 강조 글자에는 쓰지 않는다', () => {
    const misuse: string[] = [];
    let found = 0;
    for (const name of readdirSync(DIGEST)) {
      if (!REPORT_CSS.test(name)) continue;
      for (const sel of accentSelectors(readFileSync(join(DIGEST, name), 'utf8'))) {
        found += 1;
        const parts = sel.split(',').map((p) => p.trim());
        if (!parts.every((p) => ALLOWED.some(({ re }) => re.test(p))))
          misuse.push(`${name}: ${sel}`);
      }
    }
    expect(found).toBeGreaterThan(0);
    expect(misuse).toEqual([]);
  });
});
