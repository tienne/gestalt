import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { createMcpServer } from '../../../src/mcp/server.js';
import { executeInputSchema, specInputSchema } from '../../../src/mcp/schemas.js';
import { makeSpec } from '../../helpers/execute-fixture.js';

// z.object는 모르는 키를 소리 없이 지운다. AC 입력 칸 네 곳이 verifyBy와 check를 지우면
// 자동 검증이 읽을 정보가 MCP 경계에서 사라지므로 칸마다 파싱 결과를 확인한다.

const commandAc = {
  criterion: '빌드가 통과한다',
  verifyBy: 'command',
  check: { run: 'pnpm build', judge: 'human' },
};
const testAc = { criterion: '만료 토큰은 401', verifyBy: 'test', check: 'tests/auth.test.ts' };

const specBody = {
  goal: '목표',
  constraints: ['제약'],
  acceptanceCriteria: ['옛 문자열 AC', commandAc, testAc],
  ontologySchema: { entities: [], relations: [] },
  gestaltAnalysis: [],
};

let dbPaths: string[] = [];

afterEach(() => {
  for (const path of dbPaths) {
    for (const suffix of ['', '-wal', '-shm', '.jsonl']) {
      if (existsSync(path + suffix)) rmSync(path + suffix);
    }
  }
  dbPaths = [];
});

interface RegisteredTool {
  inputSchema?: z.ZodObject<z.ZodRawShape>;
}

async function registeredTools(): Promise<Record<string, RegisteredTool>> {
  const path = `.gestalt-test/mcp-ac-input-${randomUUID()}.db`;
  dbPaths.push(path);
  const { server, eventStore } = await createMcpServer({
    dbPath: path,
    llm: { apiKey: '', model: 'test-model' },
    client: 'claude-code',
  });
  eventStore.close();
  return (server as unknown as { _registeredTools: Record<string, RegisteredTool> })
    ._registeredTools;
}

describe('AC 입력 칸의 verifyBy와 check', () => {
  it('ges_generate_spec 핸들러 스키마는 레코드 AC를 그대로 둔다', () => {
    const parsed = specInputSchema.parse({ spec: specBody });
    expect(parsed.spec!.acceptanceCriteria).toEqual(['옛 문자열 AC', commandAc, testAc]);
  });

  it('ges_generate_spec 서버 등록 스키마도 레코드 AC를 그대로 둔다', async () => {
    const tools = await registeredTools();
    const schema = tools['ges_generate_spec']!.inputSchema!;
    const parsed = schema.parse({ spec: specBody }) as { spec: typeof specBody };
    expect(parsed.spec.acceptanceCriteria).toEqual(['옛 문자열 AC', commandAc, testAc]);
  });

  it('ges_execute spec은 문자열 AC를 AC-<순번+1>, manual로 바꾸고 레코드의 verifyBy와 check를 남긴다', () => {
    const spec = { ...makeSpec(), acceptanceCriteria: ['옛 문자열 AC', commandAc, testAc] };
    const parsed = executeInputSchema.parse({ action: 'start', spec });
    expect(parsed.spec!.acceptanceCriteria).toEqual([
      { id: 'AC-1', criterion: '옛 문자열 AC', verifyBy: 'manual' },
      { id: 'AC-2', ...commandAc },
      { id: 'AC-3', ...testAc },
    ]);
  });

  it('ges_execute 등록 스키마를 먼저 거친 값을 핸들러가 다시 파싱해도 결과가 같다', async () => {
    const tools = await registeredTools();
    const spec = { ...makeSpec(), acceptanceCriteria: ['옛 문자열 AC', commandAc] };
    const once = tools['ges_execute']!.inputSchema!.parse({ action: 'start', spec });
    const twice = executeInputSchema.parse(once);
    expect(twice.spec!.acceptanceCriteria).toEqual([
      { id: 'AC-1', criterion: '옛 문자열 AC', verifyBy: 'manual' },
      { id: 'AC-2', ...commandAc },
    ]);
  });

  it('specPatch는 id와 verifyBy, check를 지우지 않는다', () => {
    const entries = ['옛 문자열 AC', { id: 'AC-2', ...commandAc }, testAc];
    const parsed = executeInputSchema.parse({
      action: 'evolve_patch',
      sessionId: 's',
      specPatch: { acceptanceCriteria: entries },
    });
    expect(parsed.specPatch!.acceptanceCriteria).toEqual(entries);
  });

  it('lateralResult.specPatch는 id와 verifyBy, check를 지우지 않는다', () => {
    const entries = [{ id: 'AC-1', ...testAc }, commandAc];
    const parsed = executeInputSchema.parse({
      action: 'evolve_lateral_result',
      sessionId: 's',
      lateralResult: {
        persona: 'multistability',
        specPatch: { acceptanceCriteria: entries },
        description: 'd',
      },
    });
    expect(parsed.lateralResult!.specPatch.acceptanceCriteria).toEqual(entries);
  });

  it('잘못된 verifyBy는 받지 않는다', () => {
    const result = executeInputSchema.safeParse({
      action: 'evolve_patch',
      sessionId: 's',
      specPatch: { acceptanceCriteria: [{ criterion: '가', verifyBy: 'robot' }] },
    });
    expect(result.success).toBe(false);
  });

  it('specPatch는 문자열 check도 받는다', () => {
    const entries = [{ criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' }];
    const patch = executeInputSchema.parse({
      action: 'evolve_patch',
      sessionId: 's',
      specPatch: { acceptanceCriteria: entries },
    });
    expect(patch.specPatch!.acceptanceCriteria).toEqual(entries);
  });

  it('ges_execute spec은 규칙에 어긋난 check를 받지 않는다', () => {
    const start = (ac: unknown) =>
      executeInputSchema.safeParse({
        action: 'start',
        spec: { ...makeSpec(), acceptanceCriteria: [ac] },
      }).success;
    expect(start(commandAc)).toBe(true);
    expect(start({ criterion: '가', verifyBy: 'command' })).toBe(false);
    expect(start({ criterion: '가', verifyBy: 'test' })).toBe(false);
  });
});

describe('AC 입력 칸의 humanEye', () => {
  const eyeAc = { criterion: '배너가 안 겹친다', verifyBy: 'manual', humanEye: true };

  it('스펙 생성과 start, 두 패치 칸이 표시를 지우지 않는다', () => {
    expect(
      specInputSchema.parse({ spec: { ...specBody, acceptanceCriteria: [eyeAc] } }).spec!
        .acceptanceCriteria,
    ).toEqual([eyeAc]);
    expect(
      executeInputSchema.parse({
        action: 'start',
        spec: { ...makeSpec(), acceptanceCriteria: [eyeAc] },
      }).spec!.acceptanceCriteria,
    ).toEqual([{ id: 'AC-1', ...eyeAc }]);
    expect(
      executeInputSchema.parse({
        action: 'evolve_patch',
        sessionId: 's',
        specPatch: { acceptanceCriteria: [eyeAc] },
      }).specPatch!.acceptanceCriteria,
    ).toEqual([eyeAc]);
    expect(
      executeInputSchema.parse({
        action: 'evolve_lateral_result',
        sessionId: 's',
        lateralResult: {
          persona: 'multistability',
          specPatch: { acceptanceCriteria: [eyeAc] },
          description: 'd',
        },
      }).lateralResult!.specPatch.acceptanceCriteria,
    ).toEqual([eyeAc]);
  });

  it.each([commandAc, testAc])('start는 $verifyBy AC에 단 표시를 이유를 말하며 거절한다', (ac) => {
    const result = executeInputSchema.safeParse({
      action: 'start',
      spec: { ...makeSpec(), acceptanceCriteria: [{ ...ac, humanEye: true }] },
    });
    expect(result.error!.issues.map((i) => i.message).join()).toContain(
      'humanEye는 manual AC에만 쓴다',
    );
  });
});

describe('AC를 가리키는 acIndex와 acId, sourceACIds 칸', () => {
  const verification = { satisfied: true, evidence: 'ok', gaps: [] };
  const evaluate = (verifications: unknown[]) => ({
    action: 'evaluate',
    sessionId: 's',
    evaluationResult: { verifications, overallScore: 1, goalAlignment: 1, recommendations: [] },
  });

  it('ges_execute 등록 스키마와 핸들러 스키마 둘 다 verifications의 acId를 남긴다', async () => {
    const tools = await registeredTools();
    const refs = [{ acIndex: 0 }, { acId: 'AC-2' }, { acIndex: 2, acId: 'AC-3' }];
    const input = evaluate(refs.map((ref) => ({ ...ref, ...verification })));
    const once = tools['ges_execute']!.inputSchema!.parse(input);
    const twice = executeInputSchema.parse(once);
    expect(twice.evaluationResult!.verifications).toEqual(input.evaluationResult.verifications);
  });

  it('계획 단계의 acId와 sourceACIds도 두 스키마를 거쳐 남는다', async () => {
    const tools = await registeredTools();
    const steps = [
      {
        principle: 'figure_ground',
        classifiedACs: [
          {
            acId: 'AC-1',
            acText: '가',
            classification: 'figure',
            priority: 'high',
            reasoning: 'r',
          },
        ],
      },
      {
        principle: 'closure',
        atomicTasks: [
          {
            taskId: 't',
            title: 't',
            description: 'd',
            sourceACIds: ['AC-1'],
            isImplicit: false,
            estimatedComplexity: 'low',
            dependsOn: [],
          },
        ],
      },
    ];
    for (const stepResult of steps) {
      const once = tools['ges_execute']!.inputSchema!.parse({
        action: 'plan_step',
        sessionId: 's',
        stepResult,
      });
      expect(executeInputSchema.parse(once).stepResult).toMatchObject(stepResult);
    }
  });
});
