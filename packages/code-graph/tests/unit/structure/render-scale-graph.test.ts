import { describe, expect, it } from 'vitest';
import type { StructureItem } from '#code-graph/structure/types.js';
import {
  GRAPH_RENDERER_ID,
  defaultRendererId,
  projectionFromDocument,
  DEFAULT_SANDBOX_LIMITS,
} from '#code-graph/structure/render/index.js';
import { docOf, draw, item, rel, texts } from './render-scale-helpers.js';

// 기본 한도의 절반이다. 상한이 빠지면 여기서 시간을 넘겨 실패한다
const TIGHT = { ...DEFAULT_SANDBOX_LIMITS, timeoutMs: 2500 };

// 묶음 apps개가 첫 페이지끼리 사슬로 이어지고 묶음마다 페이지가 pages개다
function appChain(apps: number, pages: number) {
  const page = (app: number, p: number) => `page:apps/app${app}#/p${p}`;
  const items: StructureItem[] = [];
  const relations: ReturnType<typeof rel>[] = [];
  for (let a = 0; a < apps; a++) {
    for (let p = 0; p < pages; p++) {
      items.push(item(page(a, p), 'page'));
      if (p > 0) relations.push(rel('uses', page(a, p - 1), page(a, p)));
    }
    if (a > 0) relations.push(rel('uses', page(a - 1, 0), page(a, 0)));
  }
  return projectionFromDocument(docOf(items, relations), 't', 'all');
}

describe('관계 그래프 렌더러의 큰 입력', () => {
  it('묶음 150개가 사슬로 이어져도 접고 빼서 샌드박스 시간 안에 그린다', async () => {
    const model = appChain(150, 4);
    expect(model.groups.length).toBe(150);
    expect(defaultRendererId(model)).toBe(GRAPH_RENDERER_ID);

    const scene = await draw(model, GRAPH_RENDERER_ID, TIGHT);

    expect(texts(scene).some((s) => /^그림이 커서 묶음 \d+개를 접었어요$/.test(s))).toBe(true);
    expect(scene.height).toBeLessThanOrEqual(6000);
  });

  it('다 접어도 넘치면 순위가 낮은 묶음을 빼고 그린다', async () => {
    const scene = await draw(appChain(600, 2), GRAPH_RENDERER_ID, TIGHT);
    const all = texts(scene);
    const count = (re: RegExp) => Number(all.map((s) => re.exec(s)?.[1]).find(Boolean) ?? 0);
    const dropped = count(/^묶음 (\d+)개는 수가 많아 그리지 않았어요$/);
    const folded = count(/^그림이 커서 묶음 (\d+)개를 접었어요$/);
    expect(dropped).toBeGreaterThan(0);
    // 빠진 묶음은 접은 수에 다시 들어가지 않는다
    expect(folded + dropped).toBeLessThanOrEqual(600);
    expect(scene.height).toBeLessThanOrEqual(6000);
    expect(scene.width).toBeLessThanOrEqual(6000);
  });

  it('id가 Object.prototype 이름이어도 그린다', async () => {
    const names = ['constructor', '__proto__', 'toString'];
    const items = names.map((n) => item(`page:${n}`, 'page'));
    const relations = [
      rel('uses', 'page:constructor', 'page:__proto__'),
      rel('uses', 'page:__proto__', 'page:toString'),
    ];
    const scene = await draw(
      projectionFromDocument(docOf(items, relations), 't', 'all'),
      GRAPH_RENDERER_ID,
    );
    const all = texts(scene);
    for (const n of names) expect(all.some((x) => x.includes(n))).toBe(true);
  });
});
