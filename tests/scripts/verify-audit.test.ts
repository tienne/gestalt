import { describe, expect, it } from 'vitest';
import { blockingAdvisories, findAuditProblems } from '../../scripts/verify-audit.js';

const NO_PATCH = '<0.0.0';

function advisory(id: string, name: string, severity = 'high', patched = NO_PATCH) {
  return {
    github_advisory_id: id,
    module_name: name,
    severity,
    title: `${name} 취약점`,
    patched_versions: patched,
  };
}

function report(...items: ReturnType<typeof advisory>[]) {
  return { advisories: Object.fromEntries(items.map((item, i) => [String(1000 + i), item])) };
}

const allow = (id: string, name: string, reason = '패치가 아직 없다') => ({
  id,
  package: name,
  reason,
});

it('예외 목록에 없는 high 이상 취약점과 쓸모없어진 예외를 실패로 돌려준다', () => {
  const found = report(
    advisory('GHSA-a', 'left'),
    advisory('GHSA-b', 'right', 'critical'),
    advisory('GHSA-c', 'mild', 'moderate'),
  );

  const unlisted = findAuditProblems(found, []);
  expect(unlisted).toHaveLength(2);
  expect(unlisted[0]).toContain('left: high GHSA-a');
  expect(unlisted[1]).toContain('right: critical GHSA-b');

  const both = [allow('GHSA-a', 'left'), allow('GHSA-b', 'right')];
  expect(findAuditProblems(found, both)).toEqual([]);

  const stale = findAuditProblems(found, [...both, allow('GHSA-gone', 'old')]);
  expect(stale).toHaveLength(1);
  expect(stale[0]).toContain('GHSA-gone old');
  expect(stale[0]).toContain('더는 보고되지 않는다');

  const noReason = findAuditProblems(found, [allow('GHSA-a', 'left', '  '), both[1]]);
  expect(noReason).toHaveLength(1);
  expect(noReason[0]).toContain('reason');
});

describe('findAuditProblems', () => {
  it('취약점과 예외가 둘 다 없으면 통과한다', () => {
    expect(findAuditProblems(report(), [])).toEqual([]);
  });

  it('권고 id가 같아도 패키지가 다르면 예외로 치지 않는다', () => {
    const problems = findAuditProblems(report(advisory('GHSA-a', 'left')), [
      allow('GHSA-a', 'other'),
    ]);
    expect(problems).toHaveLength(2);
  });

  it('심각도가 moderate로 내려간 예외는 지우라고 한다', () => {
    const problems = findAuditProblems(report(advisory('GHSA-a', 'left', 'moderate')), [
      allow('GHSA-a', 'left'),
    ]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('더는 보고되지 않는다');
  });

  it('패치가 있는 권고는 예외로 받지 않는다', () => {
    const problems = findAuditProblems(report(advisory('GHSA-a', 'left', 'high', '>=2.0.0')), [
      allow('GHSA-a', 'left'),
    ]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('>=2.0.0');
  });

  it('모양이 틀린 목록과 중복 항목을 알린다', () => {
    const found = report(advisory('GHSA-a', 'left'));
    expect(findAuditProblems(found, {})).toEqual(['예외 목록은 배열이다']);
    expect(findAuditProblems(report(), [{ id: 'GHSA-a' }])).toHaveLength(1);
    const twice = findAuditProblems(found, [allow('GHSA-a', 'left'), allow('GHSA-a', 'left')]);
    expect(twice).toHaveLength(1);
    expect(twice[0]).toContain('두 번');
  });
});

describe('blockingAdvisories', () => {
  it('레지스트리 조회가 실패한 결과를 0건으로 읽지 않고 던진다', () => {
    const failed = { error: { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' } };
    expect(() => blockingAdvisories(failed)).toThrow('connect ECONNREFUSED');
    expect(() => blockingAdvisories({})).toThrow('advisories가 없다');
  });

  it('심각도를 못 읽은 권고가 있으면 던진다', () => {
    expect(() => blockingAdvisories(report(advisory('GHSA-a', 'left', 'severe')))).toThrow('1000');
  });

  it('GHSA id가 없으면 레지스트리 번호를 id로 쓴다', () => {
    const { github_advisory_id: _omit, ...rest } = advisory('GHSA-a', 'left');
    expect(blockingAdvisories({ advisories: { 42: rest } })[0]!.id).toBe('42');
  });
});
