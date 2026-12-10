import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { matchingSelectors, tsSources } from './css-rules.js';

const SRC = join(import.meta.dirname, '../../../src');
/** viewer가 그리는 Blick 화면 CSS는 design-system에 있어서 같이 본다 */
const BLICK_UI = join(import.meta.dirname, '../../../../design-system/src/ui/blick');
const SHADOW_VAR =
  /var\(--(?:gestalt-shadow-overlay|gestalt-shadow-raised|shadow-pop|gestalt-popover-shadow)\)/;
/** 화면 위를 덮는 팝오버: 아키텍처 메뉴(.pmenu, .pop), 검색 목록, 테마 선택 */
const POPOVER = /(\.pmenu|\.pop|\.search-list|\.theme-switch)(?![\w-])/;

/**
 * 흐림 값이 0보다 큰 바깥 그림자 층이 있는지. 색이 길이 앞에 와도, 단위가 em이나 rem이어도 본다.
 * inset, 0 0 0 Npx 고리, 흐림 없는 한 줄 선은 테두리 대용이라 뺀다
 */
function hasDropShadow(decl: string): boolean {
  const m = /^\s*box-shadow\s*:(.*)$/s.exec(decl);
  if (!m) return false;
  return m[1]!.split(/,(?![^(]*\))/).some((layer) => {
    if (/\binset\b/.test(layer)) return false;
    const lengths =
      layer
        .replace(/[a-z-]+\((?:[^()]|\([^()]*\))*\)/gi, ' ')
        .replace(/#[0-9a-f]{3,8}\b/gi, ' ')
        .match(/-?(?:\d*\.)?\d+(?:px|r?em)?(?![\w%])/g) ?? [];
    return lengths.length >= 3 && parseFloat(lengths[2]!) > 0;
  });
}

const isOuterShadow = (d: string) => SHADOW_VAR.test(d) || hasDropShadow(d);

function misuse(text: string): string[] {
  return matchingSelectors(text, isOuterShadow).filter((sel) => !POPOVER.test(sel));
}

describe('viewer 화면의 바깥 그림자', () => {
  it('overlay 그림자는 팝오버(메뉴, 검색 목록, 테마 선택)에만 쓰고 떠 있는 컨트롤과 시트는 테두리로 나눈다', () => {
    const found: string[] = [];
    let used = 0;
    for (const [name, text] of [...tsSources(SRC), ...tsSources(BLICK_UI)]) {
      used += matchingSelectors(text, isOuterShadow).length;
      found.push(...misuse(text).map((sel) => `${name}: ${sel}`));
    }
    expect(used).toBeGreaterThan(0);
    expect(found).toEqual([]);
  });

  it('이름만 비슷한 선택자와 여러 줄 선택자, 숫자로 적은 그림자도 단위와 색 위치에 상관없이 잡는다', () => {
    const css = [
      '.popular{box-shadow:var(--shadow-pop)}',
      '.drawer,\n.pmenu{box-shadow:var(--gestalt-shadow-overlay)}',
      '.sheet{box-shadow:var(--gestalt-shadow-raised)}',
      '.card{box-shadow:0 8px 24px rgba(0,0,0,.2)}',
      '.ring{box-shadow:0 0 0 3px var(--line)}',
      '.edge{box-shadow:inset 0 0 0 1px var(--line)}',
      '.lift{box-shadow:0 .5rem 1rem rgba(0,0,0,.15)}',
      '.tip{box-shadow:rgba(0,0,0,.2) 0 8px 24px}',
      '.rule{box-shadow:0 1px 0 #000}',
    ].join('\n');
    expect(misuse(css)).toEqual(['.popular', '.drawer', '.sheet', '.card', '.lift', '.tip']);
  });
});
