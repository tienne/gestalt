import { findExistingSpec } from '#engine/spec/repository.js';
import type { IEventStore } from '#core/events/store.js';
import type { PassthroughEngine } from '#engine/interview/passthrough-engine.js';
import type { PassthroughSpecGenerator } from '#engine/spec/passthrough-generator.js';
import { TextBasedSpecGenerator } from '#engine/spec/text-based-spec-generator.js';
import type { SpecInput } from '../schemas.js';
import type { AgentRegistry } from '#engine/agent/registry.js';
import { ProjectMemoryStore } from '#core/memory/project-memory-store.js';
import { log } from '#core/core/log.js';
import { READINESS_RULE_VERSION } from '#core/core/constants.js';
import { gestaltNotify } from '#core/utils/notifier.js';
import { sanitizeSurfaceContext } from '#core/gestalt/surface-labels.js';
import { resolveInterviewSessionId } from '../session-selector.js';
import { errorMessage } from '#core/core/errors.js';

export function handleSpecPassthrough(
  engine: PassthroughEngine,
  generator: PassthroughSpecGenerator,
  rawInput: SpecInput,
  agentRegistry?: AgentRegistry,
  store?: IEventStore,
): string {
  if (rawInput.specId && store) {
    const spec = findExistingSpec(store, { specId: rawInput.specId });
    return JSON.stringify(
      spec
        ? { status: 'existing', spec }
        : { error: '저장된 Spec을 찾지 못했어요. 보관한 Spec JSON을 사용해 주세요' },
    );
  }
  const resolved = resolveInterviewSessionId(engine, rawInput.sessionId);
  if (!resolved.ok) return JSON.stringify({ error: resolved.error }, null, 2);
  const input: SpecInput = { ...rawInput, sessionId: resolved.sessionId };

  try {
    // ─── Text-based path (no sessionId required) ──────────────────
    if (input.text) {
      const memoryStore = new ProjectMemoryStore();
      const memory = memoryStore.read();
      const textGenerator = new TextBasedSpecGenerator(agentRegistry);

      // Call 2: spec provided → validate and store
      if (input.spec) {
        const result = generator.validateAndStoreFromText(input.spec, input.cwd);
        if (!result.ok) {
          return JSON.stringify({ error: result.error.message }, null, 2);
        }

        // Update project memory with this spec
        try {
          memoryStore.addSpec({
            specId: result.value.metadata.specId,
            goal: result.value.goal,
            createdAt: result.value.metadata.generatedAt,
            sourceType: 'text',
            resolutionScore: null,
          });
        } catch (e) {
          // 메모리 기록이 실패해도 스펙 생성은 막지 않는다
          log('스펙을 메모리에 기록하지 못했어요:', e);
        }

        gestaltNotify({
          event: 'spec_generated',
          message: `Spec 생성 완료 — ${result.value.goal.slice(0, 50)}`,
        });
        return JSON.stringify(
          {
            status: 'generated',
            spec: result.value,
          },
          null,
          2,
        );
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
          message:
            'Use specContext.specPrompt with specContext.systemPrompt to generate the spec JSON, then call this tool again with both the text and spec parameters.',
        },
        null,
        2,
      );
    }

    // ─── Interview-based path (sessionId required) ────────────────
    if (!input.sessionId) {
      return JSON.stringify({ error: 'sessionId or text is required' }, null, 2);
    }
    const session = engine.getSession(input.sessionId);
    if (input.reuse && store) {
      if (session.status !== 'completed')
        return JSON.stringify({ error: '완료된 인터뷰만 사용할 수 있어요' });
      const existing = findExistingSpec(store, { sessionId: session.sessionId });
      if (existing) return JSON.stringify({ status: 'existing', spec: existing });
    }

    // Call 2: external spec provided → validate and store
    if (input.spec) {
      const result = generator.validateAndStore(session, input.spec, input.force, input.cwd);
      if (!result.ok) {
        return JSON.stringify({ error: result.error.message }, null, 2);
      }

      // Update project memory with this spec
      try {
        const memoryStore = new ProjectMemoryStore();
        memoryStore.addSpec({
          specId: result.value.metadata.specId,
          goal: result.value.goal,
          createdAt: result.value.metadata.generatedAt,
          interviewSessionId: session.sessionId,
          sourceType: 'interview',
          resolutionScore: result.value.metadata.resolutionScore,
          ...(session.resolutionScore?.signals && {
            resolutionSignals: session.resolutionScore.signals,
          }),
          readinessRuleVersion: READINESS_RULE_VERSION,
        });
      } catch (e) {
        // 메모리 기록이 실패해도 스펙 생성은 막지 않는다
        log('스펙을 메모리에 기록하지 못했어요:', e);
      }

      gestaltNotify({
        event: 'spec_generated',
        message: `Spec 생성 완료 — ${result.value.goal.slice(0, 50)}`,
      });
      return JSON.stringify(
        {
          status: 'generated',
          spec: result.value,
        },
        null,
        2,
      );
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
        message:
          'Use specContext.specPrompt with specContext.systemPrompt to generate the spec JSON, then call this tool again with the spec parameter.',
      },
      null,
      2,
    );
  } catch (e) {
    return JSON.stringify(
      {
        error: errorMessage(e),
      },
      null,
      2,
    );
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
