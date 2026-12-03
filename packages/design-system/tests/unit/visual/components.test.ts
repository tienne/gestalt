import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DESIGN_TOKENS } from '#design-system/theme/tokens.js';
import { COMPONENTS, componentTokens } from '#design-system/visual/catalog.js';

const ROOT = resolve(import.meta.dirname, '../../../../..');

// 클래스 이름 대신 만드는 함수를 부르는 화면이 있어서 그 함수 이름도 같이 찾는다
const MARKERS: Record<string, string[]> = {
  badge: ['badgeClass'],
  'toggle-group': ['toggleGroupHtml'],
  field: ['ui-select'],
  disclosure: ['disclosureHtml'],
  popover: ['graphThemePicker'],
};

describe('COMPONENTS', () => {
  it('id가 겹치지 않고 클래스는 .ui-나 .vs- 접두어다', () => {
    const ids = COMPONENTS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of COMPONENTS) expect(c.className, c.id).toMatch(/^(ui|vs)-/);
  });

  it('쓰는 화면 파일이 있고 그 파일이 컴포넌트를 실제로 부른다', () => {
    for (const c of COMPONENTS) {
      expect(c.origins.length, c.id).toBeGreaterThan(0);
      for (const o of c.origins) {
        const path = resolve(ROOT, o.file);
        expect(existsSync(path), `${c.id} ${o.file}`).toBe(true);
        const text = readFileSync(path, 'utf8');
        const found = [c.className, ...(MARKERS[c.id] ?? [])].some((m) => text.includes(m));
        expect(found, `${c.id} ${o.file}`).toBe(true);
      }
    }
  });

  it('CSS가 읽는 토큰은 정의된 토큰이나 색 역할이다', () => {
    for (const c of COMPONENTS) {
      const tokens = componentTokens(c);
      expect(tokens.length, c.id).toBeGreaterThan(0);
      for (const t of tokens)
        expect(t in DESIGN_TOKENS || t.startsWith('--gestalt-color-'), `${c.id} ${t}`).toBe(true);
    }
  });

  it('CSS에 숫자 길이나 색을 직접 적지 않는다', () => {
    for (const c of COMPONENTS)
      expect(c.css, c.id).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|:\s*\d+(\.\d+)?px/i);
  });
});
