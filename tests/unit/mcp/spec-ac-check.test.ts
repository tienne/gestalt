import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AcceptanceCriterion, AcceptanceCriterionInput } from '#core/core/types.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import type { LLMAdapter } from '#core/llm/types.js';
import { InterviewEngine } from '#engine/interview/engine.js';
import { PassthroughEngine } from '#engine/interview/passthrough-engine.js';
import { SpecGenerator } from '#engine/spec/generator.js';
import { PassthroughSpecGenerator } from '#engine/spec/passthrough-generator.js';
import { findExistingSpec, listSpecRecords } from '#engine/spec/repository.js';
import { specInputSchema } from '../../../src/mcp/schemas.js';
import { handleSpec } from '../../../src/mcp/tools/spec.js';
import { handleSpecPassthrough } from '../../../src/mcp/tools/spec-passthrough.js';
import { makeSpec } from '../../helpers/execute-fixture.js';

interface Reply {
  status?: string;
  error?: string;
  warnings?: string[];
  spec?: { acceptanceCriteria: AcceptanceCriterion[] };
}

const buildCheck = { run: 'pnpm build', judge: 'exit-code' } as const;

let store: EventStore;
let cwd: string;

beforeEach(() => {
  cwd = resolve(`.gestalt-test/spec-ac-check-${randomUUID()}`);
  mkdirSync(cwd, { recursive: true });
  store = new EventStore(`${cwd}/events.db`);
});

afterEach(() => {
  store.close();
  if (existsSync(cwd)) rmSync(cwd, { recursive: true, force: true });
});

function specBody(acceptanceCriteria: unknown[]) {
  return {
    goal: '목표',
    constraints: [],
    acceptanceCriteria: acceptanceCriteria as AcceptanceCriterionInput[],
    ontologySchema: { entities: [], relations: [] },
    gestaltAnalysis: [],
  };
}

function generate(acceptanceCriteria: unknown[]): Reply {
  const input = specInputSchema.parse({ text: '설명', spec: specBody(acceptanceCriteria), cwd });
  const generator = new PassthroughSpecGenerator(store);
  return JSON.parse(handleSpecPassthrough(new PassthroughEngine(store), generator, input)) as Reply;
}

describe('ges_generate_spec 응답의 AC 검증 방법', () => {
  it('command AC의 check와 서버가 붙인 id를 싣고 고친 게 없으면 warnings를 뺀다', () => {
    const reply = generate([{ criterion: '빌드된다', verifyBy: 'command', check: buildCheck }]);
    expect(reply.status).toBe('generated');
    expect(reply.spec!.acceptanceCriteria).toEqual([
      { id: 'AC-1', criterion: '빌드된다', verifyBy: 'command', check: buildCheck },
    ]);
    expect(reply).not.toHaveProperty('warnings');
  });

  it.each([
    ['check가 없는 command', { verifyBy: 'command' }],
    ['run이 빈 command', { verifyBy: 'command', check: { run: '', judge: 'exit-code' } }],
    ['run이 여러 줄인 command', { verifyBy: 'command', check: { run: 'a\nb' } }],
    ['run이 501자인 command', { verifyBy: 'command', check: { run: 'a'.repeat(501) } }],
    ['check가 없는 test', { verifyBy: 'test' }],
  ])('%s AC는 Spec validation failed로 거절하고 이벤트를 안 남긴다', (_name, fields) => {
    const reply = generate([{ criterion: '가', ...fields }]);
    expect(reply.error).toMatch(/^Spec validation failed/);
    expect(store.getByType(EventType.SPEC_GENERATED)).toHaveLength(0);
  });

  it('AC 배열이 비면 거절한다', () => {
    expect(generate([]).error).toMatch(/^Spec validation failed/);
  });

  it('모르는 judge는 입력 스키마가 거절한다', () => {
    const ac = { criterion: '가', verifyBy: 'command', check: { run: 'pnpm build', judge: 'llm' } };
    expect(specInputSchema.safeParse({ text: '설명', spec: specBody([ac]) }).success).toBe(false);
  });

  it('고쳐서 저장한 AC는 저장된 모양과 함께 warnings에 id를 싣는다', () => {
    const reply = generate([
      { criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' },
      { criterion: 'verifyBy가 없다' },
      { criterion: '문구가 자연스럽다', verifyBy: 'manual', check: 'pnpm demo' },
    ]);
    expect(reply.spec!.acceptanceCriteria).toEqual([
      { id: 'AC-1', criterion: '빌드된다', verifyBy: 'command', check: buildCheck },
      { id: 'AC-2', criterion: 'verifyBy가 없다', verifyBy: 'manual' },
      { id: 'AC-3', criterion: '문구가 자연스럽다', verifyBy: 'manual' },
    ]);
    for (const id of ['AC-1', 'AC-2', 'AC-3']) {
      expect(reply.warnings!.some((line) => line.startsWith(`${id}: `))).toBe(true);
    }
  });

  it('normal 모드 응답에도 warnings가 실린다', async () => {
    const body = specBody([{ criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' }]);
    const llm: LLMAdapter = {
      chat: async () => ({
        content: JSON.stringify(body),
        usage: { inputTokens: 0, outputTokens: 0 },
      }),
    };
    const reply = JSON.parse(
      await handleSpec(
        new InterviewEngine(llm, store),
        new SpecGenerator(llm, store),
        specInputSchema.parse({ text: '설명', cwd }),
      ),
    ) as Reply;
    expect(reply.spec!.acceptanceCriteria[0]!.check).toEqual(buildCheck);
    expect(reply.warnings).toEqual([expect.stringMatching(/^AC-1: /)]);
  });
});

describe('거절 규칙이 생기기 전에 저장한 스펙', () => {
  it('문자열 check와 규칙에 어긋난 AC가 든 SPEC_GENERATED도 계속 읽는다', () => {
    const spec = {
      ...makeSpec(),
      acceptanceCriteria: [
        '옛 문자열',
        { id: 'AC-2', criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' },
        { id: 'AC-3', criterion: 'check가 없다', verifyBy: 'test' },
      ],
    };
    const { specId } = spec.metadata;
    store.append('spec', specId, EventType.SPEC_GENERATED, { spec });

    const expected = [
      { id: 'AC-1', criterion: '옛 문자열', verifyBy: 'manual' },
      { id: 'AC-2', criterion: '빌드된다', verifyBy: 'command', check: buildCheck },
      { id: 'AC-3', criterion: 'check가 없다', verifyBy: 'manual' },
    ];
    expect(findExistingSpec(store, { specId })!.acceptanceCriteria).toEqual(expected);
    expect(listSpecRecords(store)[0]!.spec.acceptanceCriteria).toEqual(expected);
  });

  it('AC가 빈 스펙도 찾는다', () => {
    const spec = { ...makeSpec(), acceptanceCriteria: [] };
    store.append('spec', spec.metadata.specId, EventType.SPEC_GENERATED, { spec });
    expect(findExistingSpec(store, { specId: spec.metadata.specId })).not.toBeNull();
  });
});
