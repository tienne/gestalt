import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { matchingSelectors, tsSources } from './css-rules.js';

const DIGEST = join(import.meta.dirname, '../../../src/digest');
const REPORT_CSS =
  /^(render-html|render-lens|render-slides|prd-css|theme-diary|render-widgets.*)\.ts$/;
/** --accent, --accent-fill, --on-accent, --gestalt-color-accent-text처럼 이름에 accent가 든 변수. 폴백 인자가 붙어도 잡는다 */
const ACCENT = /var\(--(?:[a-z0-9-]*-)?(?:accent|accentbg)(?:-[a-z0-9]+)*\s*[,)]/;
const END = '(?![\\w-])';

/** 강조색을 남겨도 되는 자리. 이 밖의 장식 테두리는 line-strong, 강조 글자는 text-primary를 쓴다 */
const ALLOWED: Array<{ re: RegExp; reason: string }> = [
  {
    re: /(^|[\s>+~])(a|\.ts|\.cite|\.kw|\.loc|\.w-cell-ref|\.slide-cite)(:hover|\[aria-expanded="true"\])?$/,
    reason: '링크와 누르면 원문으로 가는 참조',
  },
  {
    re: new RegExp(
      `(\\.is-current|\\.on|\\[aria-pressed="?true"?\\]|\\[open\\]|\\.w-focus|\\.is-slide-key|\\.doc-hl|\\.is-ref|\\.thumb-hl)${END}`,
    ),
    reason: '현재 위치, 지금 가리키는 원문 자리, 눌린 상태',
  },
  { re: new RegExp(`:focus-visible${END}`), reason: '포커스 고리' },
  { re: new RegExp(`(\\.busy-dot|\\.busy-chip|\\.dg-scan)${END}`), reason: '진행 중 표시' },
  { re: new RegExp(`\\.is-new${END}`), reason: '새 내용이 온 탭' },
  { re: /(^|\s)input$/, reason: '체크박스와 슬라이더의 현재 값' },
];

function misuse(text: string): string[] {
  return matchingSelectors(text, (d) => ACCENT.test(d)).filter(
    (sel) => !ALLOWED.some(({ re }) => re.test(sel)),
  );
}

describe('리포트 화면의 강조색', () => {
  it('강조색은 링크와 활성 표시에만 쓰고 장식 테두리와 강조 글자에는 쓰지 않는다', () => {
    const found: string[] = [];
    let used = 0;
    for (const [name, text] of tsSources(DIGEST, REPORT_CSS)) {
      used += matchingSelectors(text, (d) => ACCENT.test(d)).length;
      found.push(...misuse(text).map((sel) => `${name}: ${sel}`));
    }
    expect(used).toBeGreaterThan(0);
    expect(found).toEqual([]);
  });

  it('이름만 비슷한 선택자와 여러 줄 선택자, 별칭 변수와 폴백 꼴도 잡는다', () => {
    const css = [
      '.on-hero{border-color:var(--accent)}',
      '.is-reference{color:var(--accent-fill)}',
      '.decor,\na{color:var(--accent)}',
      '.note{color:var(--polaroid-accent, #000)}',
      '.cite{color:var(--accent)}',
    ].join('\n');
    expect(misuse(css)).toEqual(['.on-hero', '.is-reference', '.decor', '.note']);
  });
});
