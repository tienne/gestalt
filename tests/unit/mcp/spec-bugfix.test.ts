import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Spec } from '#core/core/types.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import type { LLMAdapter } from '#core/llm/types.js';
import { InterviewEngine } from '#engine/interview/engine.js';
import { PassthroughEngine } from '#engine/interview/passthrough-engine.js';
import { SpecGenerator } from '#engine/spec/generator.js';
import { PassthroughSpecGenerator } from '#engine/spec/passthrough-generator.js';
import { findExistingSpec } from '#engine/spec/repository.js';
import { executeInputSchema, specInputSchema } from '../../../src/mcp/schemas.js';
import { handleSpec } from '../../../src/mcp/tools/spec.js';
import { handleSpecPassthrough } from '../../../src/mcp/tools/spec-passthrough.js';
import { makeSpec } from '../../helpers/execute-fixture.js';

const body = {
  goal: '목표',
  constraints: [],
  acceptanceCriteria: ['버그가 고쳐진다'],
  ontologySchema: { entities: [], relations: [] },
  gestaltAnalysis: [],
};

let store: EventStore;
let cwd: string;

beforeEach(() => {
  cwd = resolve(`.gestalt-test/spec-bugfix-${randomUUID()}`);
  mkdirSync(cwd, { recursive: true });
  store = new EventStore(`${cwd}/events.db`);
});

afterEach(() => {
  store.close();
  if (existsSync(cwd)) rmSync(cwd, { recursive: true, force: true });
});

/** 해상도 기준과 상관없이 완료로 승인한 인터뷰 */
function finishedInterview(): string {
  const interviews = new PassthroughEngine(store);
  const started = interviews.start('목록이 비어 보인다');
  if (!started.ok) throw started.error;
  const { sessionId } = started.value.session;
  const answered = interviews.respond(sessionId, '원래는 보여야 한다', '원래 동작인가요?');
  if (!answered.ok) throw answered.error;
  const completed = interviews.complete(sessionId, true);
  if (!completed.ok) throw completed.error;
  return sessionId;
}

function passthrough(extra: Record<string, unknown>, specExtra: Record<string, unknown> = {}) {
  const input = specInputSchema.parse({
    ...(!extra['sessionId'] && { text: '설명' }),
    cwd,
    spec: { ...body, ...specExtra },
    ...extra,
  });
  return JSON.parse(
    handleSpecPassthrough(
      new PassthroughEngine(store),
      new PassthroughSpecGenerator(store),
      input,
      undefined,
      store,
    ),
  ).spec as Spec;
}

async function normal(extra: Record<string, unknown>) {
  const llm: LLMAdapter = {
    chat: async () => ({
      content: JSON.stringify(body),
      usage: { inputTokens: 0, outputTokens: 0 },
    }),
  };
  const input = specInputSchema.parse({
    ...(!extra['sessionId'] && { text: '설명' }),
    cwd,
    ...extra,
  });
  return JSON.parse(
    await handleSpec(new InterviewEngine(llm, store), new SpecGenerator(llm, store), input, store),
  ).spec as Spec;
}

describe('버그 수정 표시의 저장', () => {
  it.each([
    ['passthrough', passthrough],
    ['normal', normal],
  ])(
    '%s 모드에서 표시한 스펙은 다시 읽어 execute에 넘길 때도 표시가 남는다',
    async (_mode, run) => {
      const spec = await run({ bugfix: true });
      expect(spec.bugfix).toBe(true);

      const stored = findExistingSpec(store, { specId: spec.metadata.specId })!;
      expect(stored.bugfix).toBe(true);
      expect(executeInputSchema.parse({ action: 'start', spec: stored }).spec!.bugfix).toBe(true);
    },
  );

  it.each([
    ['passthrough', passthrough],
    ['normal', normal],
  ])('%s 모드에서 인터뷰로 만든 스펙에도 표시가 저장된다', async (_mode, run) => {
    const sessionId = finishedInterview();
    const spec = await run({ sessionId, force: true, bugfix: true });
    expect(spec.metadata.interviewSessionId).toBe(sessionId);
    expect(spec.bugfix).toBe(true);
    expect(findExistingSpec(store, { specId: spec.metadata.specId })!.bugfix).toBe(true);
  });

  it.each([
    ['passthrough', passthrough],
    ['normal', normal],
  ])('%s 모드에서 표시하지 않으면 스펙에 칸이 안 생긴다', async (_mode, run) => {
    expect(await run({})).not.toHaveProperty('bugfix');
  });

  it('스펙 본문에 적은 표시는 받지 않는다', () => {
    expect(passthrough({}, { bugfix: true })).not.toHaveProperty('bugfix');
  });

  it('표시가 생기기 전에 저장한 스펙도 그대로 읽는다', () => {
    const spec = makeSpec();
    store.append('spec', spec.metadata.specId, EventType.SPEC_GENERATED, { spec });
    expect(findExistingSpec(store, { specId: spec.metadata.specId })).not.toHaveProperty('bugfix');
  });
});
