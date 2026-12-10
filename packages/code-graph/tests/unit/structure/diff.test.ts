import { describe, expect, it } from 'vitest';
import {
  countChanges,
  diffStructure,
  diffStructureSets,
  isEmptyDiff,
} from '#code-graph/structure/diff.js';
import { normalizeDocument } from '#code-graph/structure/serialize.js';
import { relationId, stableId } from '#code-graph/structure/stable-id.js';
import type { ExtractedStructure, StructureItem } from '#code-graph/structure/types.js';

function pkg(name: string, attributes: StructureItem['attributes'] = {}): StructureItem {
  return { id: stableId('pkg', name), kind: 'pkg', name, attributes };
}

function doc(raw: Partial<ExtractedStructure>) {
  return normalizeDocument('test', { items: raw.items ?? [], relations: raw.relations ?? [] });
}

describe('diffStructure', () => {
  it('이름은 그대로이고 내용만 바뀌면 같은 ID의 수정으로 나온다', () => {
    const before = doc({ items: [pkg('core', { version: '1.0.0', private: true })] });
    const after = doc({ items: [pkg('core', { version: '2.0.0', private: true })] });
    const diff = diffStructure(before, after);
    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
    expect(diff.modified).toHaveLength(1);
    expect(diff.modified[0]!.id).toBe('pkg:core');
    expect(diff.modified[0]!.changedFields).toEqual(['attributes.version']);
  });

  it('항목이 사라지고 생기면 삭제와 추가로 나온다', () => {
    const before = doc({ items: [pkg('core'), pkg('old')] });
    const after = doc({ items: [pkg('core'), pkg('new')] });
    const diff = diffStructure(before, after);
    expect(diff.removed.map((i) => i.id)).toEqual(['pkg:old']);
    expect(diff.added.map((i) => i.id)).toEqual(['pkg:new']);
    expect(diff.modified).toEqual([]);
  });

  it('path만 바뀐 건 수정으로 안 본다', () => {
    const before = doc({ items: [{ ...pkg('core'), path: 'a/index.ts' }] });
    const after = doc({ items: [{ ...pkg('core'), path: 'b/index.ts' }] });
    expect(isEmptyDiff(diffStructure(before, after))).toBe(true);
  });

  it('관계의 추가와 삭제, 속성 수정을 따로 낸다', () => {
    const a = pkg('a');
    const b = pkg('b');
    const c = pkg('c');
    const rel = (from: StructureItem, to: StructureItem, type: string) => ({
      id: relationId('depends-on', from.id, to.id),
      kind: 'depends-on',
      from: from.id,
      to: to.id,
      attributes: { type },
    });
    const before = doc({ items: [a, b, c], relations: [rel(a, b, 'dev'), rel(a, c, 'prod')] });
    const after = doc({ items: [a, b, c], relations: [rel(a, b, 'prod'), rel(b, c, 'prod')] });
    const diff = diffStructure(before, after);
    expect(diff.relations.added.map((r) => r.id)).toEqual(['depends-on(pkg:b -> pkg:c)']);
    expect(diff.relations.removed.map((r) => r.id)).toEqual(['depends-on(pkg:a -> pkg:c)']);
    expect(diff.relations.modified.map((r) => r.changedFields)).toEqual([['attributes.type']]);
    expect(countChanges(diff)).toBe(3);
  });

  it('한쪽 시점에 문서가 없으면 빈 문서로 본다', () => {
    const after = doc({ items: [pkg('core')] });
    expect(diffStructure(undefined, after).added).toHaveLength(1);
    expect(diffStructure(after, undefined).removed).toHaveLength(1);
  });

  it('다른 추출기끼리는 비교하지 않는다', () => {
    const a = normalizeDocument('one', { items: [], relations: [] });
    const b = normalizeDocument('two', { items: [], relations: [] });
    expect(() => diffStructure(a, b)).toThrow(/다른 추출기/);
  });
});

describe('diffStructureSets', () => {
  it('추출기 ID로 짝지어 추출기 순으로 낸다', () => {
    const one = normalizeDocument('one', { items: [pkg('x')], relations: [] });
    const two = normalizeDocument('two', { items: [pkg('y')], relations: [] });
    const diffs = diffStructureSets([two], [one, two]);
    expect(diffs.map((d) => d.extractor)).toEqual(['one', 'two']);
    expect(diffs[0]!.added).toHaveLength(1);
    expect(isEmptyDiff(diffs[1]!)).toBe(true);
  });
});
