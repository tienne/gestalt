import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '../../../src');
const SHADOW = /var\(--(?:gestalt-shadow-overlay|shadow-pop|gestalt-popover-shadow)\)/;
const POPOVER = /pop|menu|search-list|theme-switch/;

/** 템플릿 보간(${...})을 지워 CSS 중괄호만 남긴 뒤 그림자 선언이 든 규칙의 선택자를 모은다 */
function shadowSelectors(text: string): string[] {
  const css = text.replace(/\$\{[^{}]*\}/g, '');
  const out: string[] = [];
  for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    const used = m[2]!.split(';').some((d) => !d.trim().startsWith('--') && SHADOW.test(d));
    if (used) out.push(m[1]!.trim().split('\n').pop()!.trim());
  }
  return out;
}

describe('viewer 화면의 바깥 그림자', () => {
  it('overlay 그림자는 팝오버(메뉴, 검색 목록, 테마 선택)에만 쓰고 떠 있는 컨트롤과 시트는 테두리로 나눈다', () => {
    const misuse: string[] = [];
    let found = 0;
    for (const e of readdirSync(SRC, { recursive: true, withFileTypes: true })) {
      if (!e.isFile() || !e.name.endsWith('.ts')) continue;
      const file = join(e.parentPath, e.name);
      for (const sel of shadowSelectors(readFileSync(file, 'utf8'))) {
        found += 1;
        if (!POPOVER.test(sel)) misuse.push(`${file.slice(SRC.length + 1)}: ${sel}`);
      }
    }
    expect(found).toBeGreaterThan(0);
    expect(misuse).toEqual([]);
  });
});
