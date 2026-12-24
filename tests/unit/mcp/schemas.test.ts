import { describe, expect, it } from 'vitest';
import { executeInputSchema, executeToolSchema } from '../../../src/mcp/schemas.js';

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
});
