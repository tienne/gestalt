import { describe, expect, it } from 'vitest';
import { pluginAssetsExtractor } from '#code-graph/structure/extractors/plugin-assets.js';
import { parseDocument } from '#code-graph/structure/serialize.js';
import type { StructureDocument } from '#code-graph/structure/types.js';
import {
  expectFixtureMatches,
  extractFixture,
  fixtureDeterminism,
} from '../../../helpers/structure-fixture.js';

async function fixtureDoc(): Promise<StructureDocument> {
  return parseDocument(await extractFixture(pluginAssetsExtractor));
}

function idsOf(doc: StructureDocument, kind: string): string[] {
  return doc.items.filter((i) => i.kind === kind).map((i) => i.id);
}

describe('plugin-assets 추출기', () => {
  it('fixture 출력이 기대 JSON과 같다', async () => {
    await expectFixtureMatches(pluginAssetsExtractor);
  });

  it('스킬과 에이전트를 내고 _shared와 README는 뺀다', async () => {
    const doc = await fixtureDoc();
    expect(idsOf(doc, 'plugin-skill')).toEqual([
      'plugin-skill:plugin/skills/deploy',
      'plugin-skill:plugin/skills/review',
    ]);
    expect(idsOf(doc, 'plugin-agent')).toEqual([
      'plugin-agent:agents/code-reviewer.md',
      'plugin-agent:plugin/role-agents/architect/AGENT.md',
      'plugin-agent:plugin/role-agents/code-reviewer/AGENT.md',
    ]);
  });

  it('스킬이 부르는 에이전트를 같은 이름 사본까지 잇는다', async () => {
    const doc = await fixtureDoc();
    expect(doc.relations.map((r) => r.to)).toEqual([
      'plugin-agent:agents/code-reviewer.md',
      'plugin-agent:plugin/role-agents/architect/AGENT.md',
      'plugin-agent:plugin/role-agents/code-reviewer/AGENT.md',
    ]);
    expect(new Set(doc.relations.map((r) => r.from))).toEqual(
      new Set(['plugin-skill:plugin/skills/review']),
    );
  });

  it('훅은 이벤트와 matcher마다 나오고 같은 matcher는 순번을 붙인다', async () => {
    const doc = await fixtureDoc();
    expect(idsOf(doc, 'plugin-hook')).toEqual([
      'plugin-hook:hooks/hooks.json#PreToolUse#WebFetch',
      'plugin-hook:hooks/hooks.json#UserPromptSubmit#*',
      'plugin-hook:hooks/hooks.json#UserPromptSubmit#*#2',
    ]);
  });

  it('매니페스트는 버전 없이 칸 이름과 플러그인 목록만 담는다', async () => {
    const doc = await fixtureDoc();
    const plugin = doc.items.find((i) => i.id === 'plugin-manifest:.claude-plugin/plugin.json');
    expect(plugin?.attributes).toEqual({ fields: ['description', 'name', 'version'] });
    const market = doc.items.find(
      (i) => i.id === 'plugin-manifest:.claude-plugin/marketplace.json',
    );
    expect(market?.attributes).toEqual({ fields: ['name', 'plugins'], plugins: ['acme-plugin'] });
  });

  it('determinism check를 통과한다', async () => {
    const [report] = await fixtureDeterminism([pluginAssetsExtractor]);
    expect(report!.ok).toBe(true);
  });
});
