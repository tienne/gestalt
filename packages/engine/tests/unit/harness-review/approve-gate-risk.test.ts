import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  BLOCKING_ISSUES,
  decideApproveGate,
  readRounds,
  recordRound,
  resolvePostedEvent,
  ROUNDS_FILE,
  type ApproveGateInput,
} from '#engine/harness-review/approve-gate.js';
import type { RiskAssessmentLevel, RiskReason } from '#core/core/risk-assessment.js';

const clean = {
  lookupBlocked: false,
  noGitHubRemote: false,
  relatedPrUnconfirmed: false,
  referenceCheckSkipped: false,
};

const reason = (rule: string, level: RiskReason['level'], why?: string): RiskReason => ({
  rule,
  level,
  source: 'sensitive-path',
  ...(why ? { reason: why } : {}),
  targets: ['src/pay/charge.ts'],
  count: 1,
});

const high = {
  level: 'high',
  reasons: [reason('payments', 'high', '결제 흐름'), reason('docs', 'low')],
} as const satisfies ApproveGateInput['risk'];

const unknown = {
  level: 'unknown',
  reasons: [],
  unknownCause: 'head 커밋을 못 읽었다',
} as const satisfies ApproveGateInput['risk'];

function gate(over: Partial<ApproveGateInput>) {
  return decideApproveGate({ history: [], current: clean, scope: 'none', ...over });
}

const dirs: string[] = [];
function roundsDir(rounds?: unknown): string {
  const dir = resolve('.gestalt-test', `approve-gate-risk-${randomUUID()}`);
  dirs.push(dir);
  mkdirSync(dir, { recursive: true });
  if (rounds !== undefined) writeFileSync(join(dir, ROUNDS_FILE), JSON.stringify(rounds));
  return dir;
}

afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('approve-gate의 위험 등급', () => {
  it('high인데 명시가 없으면 막고 APPROVE를 COMMENT로 내린다', () => {
    const result = gate({ risk: high });
    expect(result).toMatchObject({ decision: 'block', riskLevel: 'high' });
    expect(result.reason).toContain('high');
    expect(result.reason).toContain('payments(결제 흐름)');
    // 막은 까닭이 아닌 낮은 등급 규칙은 섞지 않는다
    expect(result.reason).not.toContain('docs');
    expect(resolvePostedEvent('APPROVE', result)).toBe('COMMENT');
    expect(resolvePostedEvent('REQUEST_CHANGES', result)).toBe('REQUEST_CHANGES');
  });

  it('unknown도 같은 규칙으로 막고 못 구한 원인을 적는다', () => {
    const result = gate({ risk: unknown });
    expect(result).toMatchObject({ decision: 'block', riskLevel: 'unknown' });
    expect(result.reason).toContain('head 커밋을 못 읽었다');
    expect(resolvePostedEvent('APPROVE', result)).toBe('COMMENT');
  });

  it.each(['precondition', 'thisRound'] as const)('%s로 명시했으면 허용한다', (scope) => {
    for (const risk of [high, unknown]) {
      const result = gate({ risk, scope });
      expect(result.decision).toBe('allow');
      expect(resolvePostedEvent('APPROVE', result)).toBe('APPROVE');
    }
  });

  it('자동 판정 동의만으로는 안 풀린다', () => {
    for (const risk of [high, unknown]) {
      const result = gate({ risk, autoConsent: true });
      expect(result.decision).toBe('block');
      expect(result.reason).toContain('자동 동의는 명시로 치지 않는다');
    }
  });

  it.each(['medium', 'low', 'none'] as const)('%s는 명시가 없어도 안 막는다', (level) => {
    const reasons = level === 'none' ? [] : [reason('docs', level)];
    expect(gate({ risk: { level, reasons } })).toMatchObject({
      decision: 'allow',
      riskLevel: level,
    });
  });

  it('이번 라운드에 새로 생긴 이슈는 등급이나 명시와 상관없이 막는다', () => {
    const levels: RiskAssessmentLevel[] = ['high', 'medium', 'low', 'none', 'unknown'];
    for (const issue of BLOCKING_ISSUES) {
      for (const level of levels) {
        const result = gate({
          current: { ...clean, [issue]: true },
          scope: 'thisRound',
          risk: { level, reasons: [] },
        });
        expect(result.decision, `${issue} ${level}`).toBe('block');
        expect(result.blockingIssuesThisRound).toEqual([issue]);
      }
    }
  });
});

describe('라운드 기록의 등급 칸', () => {
  it('등급 칸이 없던 옛 기록을 읽는다', () => {
    const old = [{ roundNumber: 1, ...clean, postedEvent: 'COMMENT' }];
    expect(readRounds(roundsDir(old))).toEqual(old);
  });

  it('등급을 적고 다시 읽는다', () => {
    const dir = roundsDir();
    recordRound(dir, { roundNumber: 1, ...clean, riskLevel: 'unknown' });
    expect(readRounds(dir)[0]!.riskLevel).toBe('unknown');
  });

  it.each(['critical', '', null, 3])('허용 밖 값(%j)이면 던진다', (riskLevel) => {
    const dir = roundsDir([{ roundNumber: 1, ...clean, riskLevel }]);
    expect(() => readRounds(dir)).toThrow('라운드 기록 형식이 틀렸다');
  });
});
