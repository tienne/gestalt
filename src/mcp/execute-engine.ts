import type { ExecuteConfig } from '#core/core/config.js';
import type { EventStore } from '#core/events/store.js';
import type { AgentRegistry } from '#engine/agent/registry.js';
import type { RoleAgentRegistry } from '#engine/agent/role-agent-registry.js';
import type { ExecuteCodeGraph, StructureItemRef } from '#engine/execute/code-graph-port.js';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { codeGraphEngine } from '#code-graph/code-graph/index.js';
import {
  structureExtract,
  structureModuleExports,
  structureSourceMatchers,
  structureSummary,
} from '#code-graph/structure/index.js';

/**
 * execute 포트 구현. 코드 그래프 질의는 codeGraphEngine에 넘기고 구조 비교는 구조 추출기로 한다.
 * 신뢰가 필요한 추출기는 compareAt 기본값대로 안 돌고 요약의 건너뛴 추출기 칸에 이름이 남는다
 */
export const executeCodeGraph = {
  dbExists: (repoRoot) => codeGraphEngine.dbExists(repoRoot),
  blastRadius: (repoRoot, opts) => codeGraphEngine.blastRadius(repoRoot, opts),
  searchByKeywords: (repoRoot, keywords) => codeGraphEngine.searchByKeywords(repoRoot, keywords),
  searchByHybrid: (repoRoot, query, topK) => codeGraphEngine.searchByHybrid(repoRoot, query, topK),
  structureSummary: (repoRoot, req) => structureSummary(repoRoot, req),
  structureItemsAt: async (repoRoot, req) => {
    const extractors = structureSourceMatchers(repoRoot)
      .filter((m) => req.families.includes(m.family))
      .map((m) => m.id);
    // 빈 목록을 넘기면 structureExtract가 추출기를 다 돌린다
    if (extractors.length === 0) return [];
    const { documents } = await structureExtract(repoRoot, { ref: req.ref, extractors });
    return documents.flatMap((doc) =>
      doc.items.map((item) => {
        const ref: StructureItemRef = {
          extractor: doc.extractor,
          kind: item.kind,
          name: item.name,
        };
        const { kind, signature } = item.attributes;
        if (typeof kind === 'string') ref.declaration = kind;
        if (typeof signature === 'string') ref.signature = signature;
        return ref;
      }),
    );
  },
  moduleExportsAt: async (repoRoot, req) => structureModuleExports(repoRoot, req),
} satisfies ExecuteCodeGraph;

/**
 * engine은 code-graph를 import할 수 없어서 코드 그래프 구현을 여기서 넣는다.
 * 엔진 생성자에서 codeGraph는 선택 인자라 빠뜨려도 타입이 안 막는다. 그래서 넣는 자리를 이 함수 하나로 두고 테스트가 지킨다
 */
export function createExecuteEngine(
  eventStore: EventStore,
  agentRegistry: AgentRegistry,
  roleAgentRegistry: RoleAgentRegistry,
  executeConfig: ExecuteConfig,
): PassthroughExecuteEngine {
  return new PassthroughExecuteEngine(
    eventStore,
    agentRegistry,
    roleAgentRegistry,
    executeConfig,
    executeCodeGraph,
  );
}
