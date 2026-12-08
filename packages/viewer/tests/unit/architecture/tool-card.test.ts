import { describe, expect, it } from 'vitest';
import { STACK_CATALOG, STACK_CATALOG_BY_ID } from '#viewer/architecture/stack-catalog.js';
import {
  renderToolCard,
  TOOL_CARD_CSS,
  TOOL_CARD_FIELDS,
  toolCardModel,
} from '#viewer/architecture/tool-card.js';
import { escapeHtml } from '#viewer/architecture/html-renderer.js';

describe('도구 카드', () => {
  it('세 칸 문구가 카탈로그 항목과 같다', () => {
    for (const entry of STACK_CATALOG) {
      const model = toolCardModel(entry);
      expect(model.what).toBe(entry.role);
      expect(model.when).toBe(entry.when);
      expect(model.alternatives).toEqual(
        entry.alternatives.map((id) => STACK_CATALOG_BY_ID.get(id)!.name),
      );
      const html = renderToolCard(model);
      expect(html).toContain(escapeHtml(entry.role));
      expect(html).toContain(escapeHtml(entry.when));
      for (const alt of model.alternatives) expect(html).toContain(escapeHtml(alt));
    }
  });

  it('모든 카드가 세 칸 제목을 다 갖는다', () => {
    for (const entry of STACK_CATALOG) {
      const html = renderToolCard(toolCardModel(entry));
      for (const label of Object.values(TOOL_CARD_FIELDS)) expect(html).toContain(label);
    }
  });

  it('근거는 세 개까지 보이고 나머지는 개수로 접는다', () => {
    const entry = STACK_CATALOG_BY_ID.get('react')!;
    const html = renderToolCard(
      toolCardModel(
        entry,
        ['a', 'b', 'c', 'd'].map((dir) => ({
          matcher: 'npm:react',
          kind: 'npm' as const,
          source: `${dir}/package.json`,
        })),
      ),
    );
    expect(html).toContain('c/package.json');
    expect(html).not.toContain('d/package.json');
    expect(html).toContain('외 1곳');
  });

  it('카드 색은 테마 토큰만 쓴다', () => {
    expect(TOOL_CARD_CSS).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  });
});
