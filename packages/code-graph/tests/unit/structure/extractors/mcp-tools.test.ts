import { describe, expect, it } from 'vitest';
import { mcpToolsExtractor } from '#code-graph/structure/extractors/mcp-tools.js';
import { parseDocument } from '#code-graph/structure/serialize.js';
import type { StructureDocument } from '#code-graph/structure/types.js';
import {
  expectFixtureMatches,
  extractFixture,
  fixtureDeterminism,
} from '../../../helpers/structure-fixture.js';

async function fixtureDoc(options?: Record<string, unknown>): Promise<StructureDocument> {
  return parseDocument(await extractFixture(mcpToolsExtractor, options ? { options } : undefined));
}

function attrs(doc: StructureDocument, id: string): Record<string, unknown> | undefined {
  return doc.items.find((i) => i.id === id)?.attributes as Record<string, unknown> | undefined;
}

describe('mcp-tools 추출기', () => {
  it('fixture 출력이 기대 JSON과 같다', async () => {
    await expectFixtureMatches(mcpToolsExtractor);
  });

  it('도구마다 액션과 입력 칸을 낸다', async () => {
    const doc = await fixtureDoc();
    expect(doc.items.filter((i) => i.kind === 'mcp-tool').map((i) => i.name)).toEqual([
      'notes',
      'search',
      'status',
    ]);
    expect(doc.items.filter((i) => i.kind === 'mcp-action').map((i) => i.name)).toEqual([
      'notes#create',
      'notes#delete',
      'notes#list',
      'search#create',
      'search#delete',
      'search#list',
    ]);
  });

  it('다른 파일과 # import를 따라가 zod 체인을 읽는다', async () => {
    const doc = await fixtureDoc();
    expect(attrs(doc, 'mcp-tool:notes')).toEqual({ fields: ['action', 'limit', 'tags', 'title'] });
    expect(attrs(doc, 'mcp-input-field:notes#title')).toEqual({ type: 'string', optional: true });
    expect(attrs(doc, 'mcp-input-field:notes#tags')).toEqual({
      type: 'array<string>',
      optional: true,
    });
    expect(attrs(doc, 'mcp-input-field:notes#limit')).toEqual({ type: 'number', optional: true });
    expect(attrs(doc, 'mcp-input-field:search#mode')).toEqual({
      type: 'enum',
      optional: true,
      enumValues: ['fast', 'deep'],
    });
    expect(attrs(doc, 'mcp-input-field:search#repoRoot')).toEqual({
      type: 'string',
      optional: true,
    });
  });

  it('정적 문자열 설명만 담고 registerTool 설정 꼴도 읽는다', async () => {
    const doc = await fixtureDoc();
    expect(attrs(doc, 'mcp-tool:notes')?.['description']).toBeUndefined();
    expect(attrs(doc, 'mcp-tool:search')?.['description']).toBe('Search things');
    expect(attrs(doc, 'mcp-tool:status')).toEqual({
      description: 'Show status',
      fields: ['verbose'],
    });
  });

  it('registrars 옵션으로 등록 함수를 좁힌다', async () => {
    const doc = await fixtureDoc({ registrars: ['registerTool'] });
    expect(doc.items.filter((i) => i.kind === 'mcp-tool').map((i) => i.name)).toEqual(['status']);
  });

  it('determinism check를 통과한다', async () => {
    const [report] = await fixtureDeterminism([mcpToolsExtractor]);
    expect(report!.ok).toBe(true);
  });
});
