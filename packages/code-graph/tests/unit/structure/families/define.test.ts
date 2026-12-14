import { describe, expect, it } from 'vitest';
import { StructureBuilder } from '#code-graph/structure/families/define.js';

describe('StructureBuilder', () => {
  it('같은 id로 두 번 넣으면 하나로 합치고 앞 값을 남긴다', () => {
    const b = new StructureBuilder();
    const first = b.item('module', ['a'], 'A', { lang: 'ts', size: 1 }, 'a.ts');
    const second = b.item('module', ['a'], 'B', { lang: 'js', extra: true }, 'b.ts');
    expect(second).toBe(first);
    expect(b.build().items).toEqual([
      {
        id: first,
        kind: 'module',
        name: 'A',
        path: 'a.ts',
        attributes: { lang: 'ts', size: 1, extra: true },
      },
    ]);
  });

  it('없는 id를 가리키는 관계는 build에서 뺀다', () => {
    const b = new StructureBuilder();
    const a = b.item('module', ['a'], 'a');
    const c = b.item('module', ['c'], 'c');
    b.relation('imports', a, c);
    b.relation('imports', a, 'module:missing');
    b.relation('imports', 'module:missing', c);
    expect(b.build().relations.map((r) => [r.from, r.to])).toEqual([[a, c]]);
  });

  it('같은 관계를 두 번 넣으면 하나만 남기고 앞 속성을 쓴다', () => {
    const b = new StructureBuilder();
    const a = b.item('module', ['a'], 'a');
    const c = b.item('module', ['c'], 'c');
    b.relation('imports', a, c, { weight: 1 });
    b.relation('imports', a, c, { weight: 2 });
    const { relations } = b.build();
    expect(relations).toHaveLength(1);
    expect(relations[0]!.attributes).toEqual({ weight: 1 });
  });
});
