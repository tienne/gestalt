import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DESIGN_TOKENS, SHADOW_TONE_TOKENS } from '#design-system/theme/tokens.js';
import { COMPONENTS, componentTokens } from '#design-system/visual/catalog.js';

const ROOT = resolve(import.meta.dirname, '../../../../..');

// 클래스 이름이나 data-scope 대신 만드는 함수를 부르는 화면이 있어서 그 함수 이름도 같이 찾는다
const MARKERS: Record<string, string[]> = {
  badge: ['badgeClass'],
  'toggle-group': ['toggleGroupHtml'],
  disclosure: ['disclosureHtml'],
  popover: ['graphThemePicker'],
};

/** 화면 소스에서 그 컴포넌트를 찍는 흔적. .vs- 클래스는 이름, 일반 UI는 data-scope를 찍는 세 꼴이다 */
function markers(selector: string, id: string): string[] {
  const scope = /^\[data-scope="([\w-]+)"\]$/.exec(selector)?.[1];
  if (!scope) return [selector.slice(1), ...(MARKERS[id] ?? [])];
  return [
    `data-scope="${scope}"`,
    `uiAttrs('${scope}'`,
    `'data-scope', '${scope}'`,
    `'data-scope','${scope}'`,
    ...(MARKERS[id] ?? []),
  ];
}

describe('COMPONENTS', () => {
  it('id가 겹치지 않고 선택자는 .vs- 클래스나 data-scope다', () => {
    const ids = COMPONENTS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of COMPONENTS)
      expect(c.selector, c.id).toMatch(/^\.vs-[\w-]+$|^\[data-scope="[\w-]+"\]$/);
  });

  it('쓰는 화면 파일이 있고 그 파일이 컴포넌트를 실제로 부른다', () => {
    for (const c of COMPONENTS) {
      expect(c.origins.length, c.id).toBeGreaterThan(0);
      for (const o of c.origins) {
        const path = resolve(ROOT, o.file);
        expect(existsSync(path), `${c.id} ${o.file}`).toBe(true);
        const text = readFileSync(path, 'utf8');
        const found = markers(c.selector, c.id).some((m) => text.includes(m));
        expect(found, `${c.id} ${o.file}`).toBe(true);
      }
    }
  });

  it('CSS가 읽는 토큰은 정의된 토큰이나 색 역할, 테마별 그림자다', () => {
    // 그림자는 테마마다 값이 달라 DESIGN_TOKENS가 아니라 SHADOW_TONE_TOKENS에 있다
    const shadows = new Set(Object.keys(SHADOW_TONE_TOKENS.dark));
    for (const c of COMPONENTS) {
      const tokens = componentTokens(c);
      expect(tokens.length, c.id).toBeGreaterThan(0);
      for (const t of tokens)
        expect(
          t in DESIGN_TOKENS || t.startsWith('--gestalt-color-') || shadows.has(t),
          `${c.id} ${t}`,
        ).toBe(true);
    }
  });

  it('CSS에 숫자 길이나 색을 직접 적지 않는다', () => {
    for (const c of COMPONENTS)
      expect(c.css, c.id).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|:\s*\d+(\.\d+)?px/i);
  });
});
