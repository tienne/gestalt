import type { IEventStore } from '#core/events/store.js';
import type { PassthroughEngine } from '#engine/interview/passthrough-engine.js';
import type { PassthroughSpecGenerator } from '#engine/spec/passthrough-generator.js';
import { TextBasedSpecGenerator } from '#engine/spec/text-based-spec-generator.js';
import type { SpecInput } from '../schemas.js';
import type { AgentRegistry } from '#engine/agent/registry.js';
import { ProjectMemoryStore } from '#core/memory/project-memory-store.js';
import { sanitizeSurfaceContext } from '#core/gestalt/surface-labels.js';
import { resolveInterviewSessionId } from '../session-selector.js';
import { errorMessage } from '#core/core/errors.js';
import { generatedSpecReply, reusedSpecReply, storedSpecReply } from './spec-common.js';
import { pendingDecisionFields } from './pending-decisions.js';
import { formatError } from './tool-failure.js';

export function handleSpecPassthrough(
  engine: PassthroughEngine,
  generator: PassthroughSpecGenerator,
  rawInput: SpecInput,
  agentRegistry?: AgentRegistry,
  store?: IEventStore,
): string {
  const stored = storedSpecReply(store, rawInput.specId);
  if (stored) return stored;
  const resolved = resolveInterviewSessionId(engine, rawInput.sessionId);
  if (!resolved.ok) return formatError(resolved.error);
  const input: SpecInput = { ...rawInput, sessionId: resolved.sessionId };

  try {
    // 텍스트 경로가 읽는 메모리와 스펙을 기록할 메모리를 호출한 쪽의 레포로 맞춘다
    const memoryStore = new ProjectMemoryStore(input.cwd);
    // ─── Text-based path (no sessionId required) ──────────────────
    if (input.text) {
      const memory = memoryStore.read();
      const textGenerator = new TextBasedSpecGenerator(agentRegistry);

      // Call 2: spec provided → validate and store
      if (input.spec) {
        const result = generator.validateAndStoreFromText(input.spec, {
          cwd: input.cwd,
          bugfix: input.bugfix,
        });
        if (!result.ok) return formatError(result.error.message);
        return generatedSpecReply(result.value, null, memoryStore);
      }

      // Call 1: return prompt for caller LLM to generate spec
      const context = textGenerator.buildSpecContext(
        input.text,
        memory,
        input.template ?? undefined,
      );

      const verbose = input.verbose !== false;
      return JSON.stringify(
        {
          status: 'prompt',
          specContext: verbose
            ? sanitizeSurfaceContext(context)
            : stripSpecContextPrompts(
                sanitizeSurfaceContext(context) as unknown as Record<string, unknown>,
              ),
          ...pendingDecisionFields(input.cwd),
          message:
            'Use specContext.specPrompt with specContext.systemPrompt to generate the spec JSON, then call this tool again with both the text and spec parameters.',
        },
        null,
        2,
      );
    }

    // ─── Interview-based path (sessionId required) ────────────────
    if (!input.sessionId) {
      return formatError('sessionId or text is required');
    }
    const session = engine.getSession(input.sessionId);
    const reused = reusedSpecReply(session, input.reuse, store);
    if (reused) return reused;

    // Call 2: external spec provided → validate and store
    if (input.spec) {
      const result = generator.validateAndStore(session, input.spec, input.force, {
        cwd: input.cwd,
        bugfix: input.bugfix,
      });
      if (!result.ok) return formatError(result.error.message);
      return generatedSpecReply(result.value, session, memoryStore);
    }

    // Call 1: return prompt for caller LLM to generate spec
    const context = generator.buildSpecContext(session);

    const verbose = input.verbose !== false;
    return JSON.stringify(
      {
        status: 'prompt',
        specContext: verbose
          ? sanitizeSurfaceContext(context)
          : stripSpecContextPrompts(
              sanitizeSurfaceContext(context) as unknown as Record<string, unknown>,
            ),
        ...pendingDecisionFields(input.cwd),
        message:
          'Use specContext.specPrompt with specContext.systemPrompt to generate the spec JSON, then call this tool again with the spec parameter.',
      },
      null,
      2,
    );
  } catch (e) {
    return formatError(errorMessage(e));
  }
}

// ─── Verbose=false Helper ───────────────────────────────────────────────────
// When verbose=false, strip large prompt fields from specContext to reduce token usage.

const SPEC_PROMPT_KEYS = ['systemPrompt', 'specPrompt'] as const;

function stripSpecContextPrompts(
  ctx: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null | undefined {
  if (!ctx || typeof ctx !== 'object') return ctx;
  const result: Record<string, unknown> = { ...ctx };
  for (const key of SPEC_PROMPT_KEYS) {
    delete result[key];
  }
  return result;
}
