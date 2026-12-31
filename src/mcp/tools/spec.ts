import type { IEventStore } from '#core/events/store.js';
import type { InterviewEngine } from '#engine/interview/engine.js';
import type { SpecGenerator } from '#engine/spec/generator.js';
import { TextBasedSpecGenerator } from '#engine/spec/text-based-spec-generator.js';
import type { AgentRegistry } from '#engine/agent/registry.js';
import { ProjectMemoryStore } from '#core/memory/project-memory-store.js';
import type { SpecInput } from '../schemas.js';
import { resolveInterviewSessionId } from '../session-selector.js';
import { errorMessage } from '#core/core/errors.js';
import { generatedSpecReply, reusedSpecReply, storedSpecReply } from './spec-common.js';
import { pendingDecisionFields } from './pending-decisions.js';
import { formatError } from './tool-failure.js';

export async function handleSpec(
  engine: InterviewEngine,
  generator: SpecGenerator,
  rawInput: SpecInput,
  store?: IEventStore,
  agentRegistry?: AgentRegistry,
): Promise<string> {
  const stored = storedSpecReply(store, rawInput.specId);
  if (stored) return stored;
  const resolved = resolveInterviewSessionId(engine, rawInput.sessionId);
  if (!resolved.ok) return formatError(resolved.error);
  const input: SpecInput = { ...rawInput, sessionId: resolved.sessionId };

  try {
    // 텍스트 경로가 읽는 메모리와 스펙을 기록할 메모리를 호출한 쪽의 레포로 맞춘다
    const memoryStore = new ProjectMemoryStore(input.cwd);
    // 인터뷰 없이 텍스트 설명만으로 만든다. 프롬프트는 passthrough 텍스트 경로와 같은 것을 쓴다
    if (input.text) {
      const context = new TextBasedSpecGenerator(agentRegistry).buildSpecContext(
        input.text,
        memoryStore.read(),
        input.template ?? undefined,
      );
      const result = await generator.generateFromText(context, {
        cwd: input.cwd,
        bugfix: input.bugfix,
      });
      if (!result.ok) return formatError(result.error.message);
      return generatedSpecReply(result.value, null, memoryStore, pendingDecisionFields(input.cwd));
    }

    if (!input.sessionId) return formatError('sessionId or text is required');
    const session = engine.getSession(input.sessionId);
    const reused = reusedSpecReply(session, input.reuse, store);
    if (reused) return reused;

    const result = await generator.generate(session, input.force, {
      cwd: input.cwd,
      bugfix: input.bugfix,
    });
    if (!result.ok) return formatError(result.error.message);
    return generatedSpecReply(result.value, session, memoryStore, pendingDecisionFields(input.cwd));
  } catch (e) {
    return formatError(errorMessage(e));
  }
}
