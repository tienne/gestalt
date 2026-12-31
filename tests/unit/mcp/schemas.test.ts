import { describe, expect, it } from 'vitest';
import {
  executeInputSchema,
  executeToolSchema,
  onboardingInputSchema,
  specInputSchema,
} from '../../../src/mcp/schemas.js';

describe('MCP schema exports', () => {
  it('exposes execute continuity actions through the public tool schema', () => {
    for (const action of ['resume', 'audit', 'spawn']) {
      expect(executeInputSchema.shape.action.safeParse(action).success).toBe(true);
      expect(executeToolSchema.action.safeParse(action).success).toBe(true);
    }
  });

  it('accepts a per-call client override on execute input', () => {
    const parsed = executeInputSchema.parse({ action: 'status', client: 'codex' });
    expect(parsed.client).toBe('codex');

    for (const client of ['claude-code', 'codex', 'both', 'grok']) {
      expect(executeInputSchema.shape.client.safeParse(client).success).toBe(true);
    }
    expect(executeInputSchema.shape.client.safeParse('gemini').success).toBe(false);
  });

  it('버전 자리가 표준과 다른 옛 planId도 받는다', () => {
    const planId = '11111111-1111-1111-1111-111111111111';
    const parsed = executeInputSchema.parse({ action: 'prepare_conductor', planId });
    expect(parsed.planId).toBe(planId);
  });

  it('specInputSchema가 버그 수정 표시를 받고 표시가 없는 입력도 그대로 받는다', () => {
    for (const bugfix of [true, false]) {
      expect(specInputSchema.parse({ sessionId: 's', bugfix }).bugfix).toBe(bugfix);
    }
    expect(specInputSchema.parse({ sessionId: 's' })).not.toHaveProperty('bugfix');
    expect(specInputSchema.safeParse({ sessionId: 's', bugfix: '아마도' }).success).toBe(false);
  });

  it.each([
    ['slug', 128, onboardingInputSchema.shape.slug, (v: string) => v],
    ['irPath', 4096, onboardingInputSchema.shape.irPath, (v: string) => v],
    ['repoRoot', 4096, onboardingInputSchema.shape.repoRoot, (v: string) => v],
    [
      'publicApiAdditions.name',
      2000,
      executeInputSchema.shape.publicApiAdditions,
      (v: string) => [{ name: v, reason: '이유' }],
    ],
    [
      'publicApiAdditions.reason',
      500,
      executeInputSchema.shape.publicApiAdditions,
      (v: string) => [{ name: 'a', reason: v }],
    ],
  ])('%s의 이모지를 UTF-16 길이로 세어 %i자까지 받는다', (_name, max, schema, input) => {
    const rocket = '\u{1F680}';
    expect(schema.safeParse(input(rocket.repeat(max / 2))).success).toBe(true);
    expect(
      schema.safeParse(input(rocket.repeat(max / 2 + 1))).error?.issues.map((i) => i.message),
    ).toContainEqual(expect.stringContaining(`String must contain at most ${max} character(s)`));
  });

  it('leaves client undefined when omitted', () => {
    const parsed = executeInputSchema.parse({ action: 'status' });
    expect(parsed.client).toBeUndefined();
  });

  describe('evaluationResult의 evidence 칸', () => {
    const parse = (evidence: unknown) =>
      executeInputSchema.safeParse({
        action: 'evaluate',
        sessionId: 's',
        evaluationResult: {
          verifications: [{ acIndex: 0, satisfied: true, evidence, gaps: [] }],
          overallScore: 1,
          goalAlignment: 1,
          recommendations: [],
        },
      });
    const parsedEvidence = (evidence: unknown) => {
      const parsed = parse(evidence);
      if (!parsed.success) throw parsed.error;
      return parsed.data.evaluationResult!.verifications[0]!.evidence;
    };

    it('문자열과 kind 네 가지 배열을 모두 받는다', () => {
      const items = [
        { kind: 'code', file: 'src/a.ts', line: 3, excerpt: 'export const a' },
        { kind: 'code', file: 'src/a.ts', line: 3 },
        { kind: 'test', file: 'tests/a.test.ts', name: 'a를 돌려준다' },
        { kind: 'test', name: 'a를 돌려준다' },
        { kind: 'command', command: 'pnpm test', exitCode: 0 },
        { kind: 'note', text: '설명' },
      ];
      expect(parsedEvidence('옛 문자열')).toBe('옛 문자열');
      expect(parsedEvidence(items)).toEqual(items);
      expect(parsedEvidence([])).toEqual([]);
    });

    it('모르는 kind와 필수 칸이 빠진 항목은 스키마 오류다', () => {
      expect(parse([{ kind: 'link', url: 'https://example.com' }]).success).toBe(false);
      expect(parse([{ text: 'kind가 없다' }]).success).toBe(false);
      expect(parse([{ kind: 'code', file: 'src/a.ts' }]).success).toBe(false);
    });

    it.each([
      ['줄 번호가 문자열', { kind: 'code', file: 'a.ts', line: '42' }, 'evidence[0].line'],
      ['파일 칸 이름이 다름', { kind: 'code', path: 'a.ts', line: 1 }, 'evidence[0].file'],
      ['모르는 kind', { kind: 'file' }, 'evidence[0].kind'],
    ])('%s이면 틀린 칸을 메시지로 알린다', (_name, item, path) => {
      const parsed = parse([item]);
      expect(parsed.error!.issues[0]!.message).toContain(path);
    });

    it('틀린 항목이 많으면 앞의 세 개와 나머지 개수를 알린다', () => {
      const message = parse(Array(5).fill({ kind: 'file' })).error!.issues[0]!.message;
      expect(message).toContain('evidence[2].kind');
      expect(message).not.toContain('evidence[3]');
      expect(message).toMatch(/; and 2 more$/);
    });

    it('틀린 항목이 세 개면 나머지 개수를 붙이지 않는다', () => {
      const message = parse(Array(3).fill({ kind: 'file' })).error!.issues[0]!.message;
      expect(message).toContain('evidence[2].kind');
      expect(message).not.toContain('more');
    });

    it('호스트가 보낸 check 칸은 떨어진다', () => {
      expect(
        parsedEvidence([{ kind: 'note', text: '설명', check: { status: 'verified' } }]),
      ).toEqual([{ kind: 'note', text: '설명' }]);
    });
  });

  describe('evaluationResult의 grader 칸', () => {
    const parse = (extra: Record<string, unknown>) =>
      executeInputSchema.safeParse({
        action: 'evaluate',
        sessionId: 's',
        evaluationResult: {
          verifications: [],
          overallScore: 1,
          goalAlignment: 1,
          recommendations: [],
          ...extra,
        },
      });

    it.each([
      ['서브에이전트 채점', { mode: 'subagent' }],
      ['이유를 붙인 직접 채점', { mode: 'same_session', reason: '서브에이전트 도구가 없다' }],
    ])('%s 선언을 그대로 받는다', (_name, grader) => {
      expect(parse({ grader }).data!.evaluationResult!.grader).toEqual(grader);
    });

    it('선언이 없는 옛 호출도 받고 값을 지어내지 않는다', () => {
      expect(parse({}).data!.evaluationResult).not.toHaveProperty('grader');
    });

    it.each([
      ['이유가 없으면', { mode: 'same_session' }, 'reason'],
      ['이유가 공백뿐이면', { mode: 'same_session', reason: '  ' }, 'reason'],
      ['모르는 mode면', { mode: 'other' }, 'mode'],
    ])('%s 틀린 칸을 알리는 스키마 오류다', (_name, grader, field) => {
      const parsed = parse({ grader });
      expect(parsed.success).toBe(false);
      expect(parsed.error!.issues[0]!.path).toEqual(['evaluationResult', 'grader', field]);
    });

    it('호스트가 보낸 selfGraded는 떨어진다', () => {
      const parsed = parse({ grader: { mode: 'same_session', reason: '이유' }, selfGraded: false });
      expect(parsed.data!.evaluationResult).not.toHaveProperty('selfGraded');
    });
  });
});
