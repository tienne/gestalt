import { describe, expect, it } from 'vitest';
import { relationId, stableId } from '#code-graph/structure/stable-id.js';
import {
  normalizeDocument,
  parseDocument,
  serializeDocument,
} from '#code-graph/structure/serialize.js';
import type { StructureItem } from '#code-graph/structure/types.js';

describe('stableId', () => {
  it('자연 키로만 만들어 내용이 바뀌어도 같은 ID가 나온다', () => {
    expect(stableId('gha-job', '.github/workflows/ci.yml', 'test')).toBe(
      'gha-job:.github/workflows/ci.yml#test',
    );
    expect(stableId('workspace-package', '@acme/core')).toBe('workspace-package:@acme/core');
  });

  it('경로 구분자를 / 로 맞춘다', () => {
    expect(stableId('plugin-skill', 'plugin\\skills\\review')).toBe(
      'plugin-skill:plugin/skills/review',
    );
  });

  it('종류 이름이 규칙을 어기거나 키가 비면 던진다', () => {
    expect(() => stableId('Bad Kind', 'x')).toThrow();
    expect(() => stableId('ok-kind')).toThrow();
    expect(() => stableId('ok-kind', ' ')).toThrow();
  });

  it('관계 ID는 종류와 양 끝으로 만든다', () => {
    expect(relationId('depends-on', 'a:x', 'a:y')).toBe('depends-on(a:x -> a:y)');
    expect(() => relationId('depends-on', '', 'a:y')).toThrow();
  });
});

describe('serializeDocument', () => {
  const item = (id: string, attributes: StructureItem['attributes']): StructureItem => ({
    id,
    kind: 'k',
    name: id,
    attributes,
  });

  it('항목 순서와 키 순서가 달라도 같은 바이트를 낸다', () => {
    const a = normalizeDocument('x', {
      items: [item('k:b', { z: 1, a: [2, 1] }), item('k:a', { b: true, a: 'v' })],
      relations: [],
    });
    const b = normalizeDocument('x', {
      items: [item('k:a', { a: 'v', b: true }), item('k:b', { a: [2, 1], z: 1 })],
      relations: [],
    });
    expect(serializeDocument(a)).toBe(serializeDocument(b));
    expect(serializeDocument(a).endsWith('}\n')).toBe(true);
  });

  it('직렬화한 문서를 다시 읽으면 같은 문서가 된다', () => {
    const doc = normalizeDocument('x', {
      items: [item('k:a', { n: 1 }), item('k:b', {})],
      relations: [{ id: 'r(k:a -> k:b)', kind: 'r', from: 'k:a', to: 'k:b', attributes: {} }],
    });
    expect(parseDocument(serializeDocument(doc))).toEqual(doc);
  });

  it('ID가 겹치거나 관계 끝이 없는 항목을 가리키면 던진다', () => {
    expect(() =>
      normalizeDocument('x', { items: [item('k:a', {}), item('k:a', {})], relations: [] }),
    ).toThrow(/겹칩니다/);
    expect(() =>
      normalizeDocument('x', {
        items: [item('k:a', {})],
        relations: [{ id: 'r', kind: 'r', from: 'k:a', to: 'k:none', attributes: {} }],
      }),
    ).toThrow(/항목에 없습니다/);
  });

  it('형식 버전이 다르면 읽지 않는다', () => {
    expect(() =>
      parseDocument(JSON.stringify({ schemaVersion: 999, extractor: 'x', items: [] })),
    ).toThrow(/형식 버전/);
  });
});
