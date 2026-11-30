import type { ExecuteConfig } from '#core/core/config.js';
import type { EventStore } from '#core/events/store.js';
import type { AgentRegistry } from '#engine/agent/registry.js';
import type { RoleAgentRegistry } from '#engine/agent/role-agent-registry.js';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { codeGraphEngine } from '#code-graph/code-graph/index.js';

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
    codeGraphEngine,
  );
}
