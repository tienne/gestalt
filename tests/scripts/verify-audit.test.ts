import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  blockingAdvisories,
  findAuditProblems,
  findBypassProblems,
  main,
  parseAuditOutput,
  readSources,
} from '../../scripts/verify-audit.js';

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
    expect(findAuditProblems(found, {})).toEqual(['예외 목록은 배열이어야 한다']);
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

describe('findBypassProblems', () => {
  it('pnpm auditConfig가 있으면 적힌 자리를 알린다', () => {
    const config = { auditConfig: { ignoreGhsas: ['GHSA-a'] } };
    expect(findBypassProblems({ pnpm: { overrides: {} } }, { packages: [] })).toEqual([]);
    expect(findBypassProblems({}, null)).toEqual([]);

    const problems = findBypassProblems({ pnpm: config }, config);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('package.json');
    expect(problems[1]).toContain('pnpm-workspace.yaml');
  });
});

describe('parseAuditOutput', () => {
  it('취약점이 있어도 stdout이 JSON이면 읽는다', () => {
    expect(parseAuditOutput('{"advisories":{}}', 'warn')).toEqual({ advisories: {} });
  });

  it('stdout이 JSON이 아니면 stderr를 붙여 던진다', () => {
    expect(() => parseAuditOutput('', 'ERR_PNPM_AUDIT')).toThrow('ERR_PNPM_AUDIT');
    expect(() => parseAuditOutput('not json', '')).toThrow('not json');
  });
});

describe('readSources', () => {
  it('두 설정 파일과 예외 목록을 읽어 우회 검사까지 넘긴다', () => {
    const root = mkdtempSync(join(tmpdir(), 'verify-audit-'));
    try {
      mkdirSync(join(root, 'scripts'));
      writeFileSync(join(root, 'scripts/audit-allowlist.json'), JSON.stringify([allow('G', 'p')]));
      writeFileSync(join(root, 'package.json'), '{"pnpm":{"auditConfig":{}}}');
      writeFileSync(join(root, 'pnpm-workspace.yaml'), 'auditConfig: {}\n');

      const audit = vi.fn(() => report());
      const sources = readSources(root, audit);
      expect(audit).toHaveBeenCalledWith(root);
      expect(sources.report).toEqual(report());
      expect(sources.allowlist).toEqual([allow('G', 'p')]);
      expect(findBypassProblems(sources.manifest, sources.workspace)).toHaveLength(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('main', () => {
  afterEach(() => vi.restoreAllMocks());

  function run(load: Parameters<typeof main>[0]) {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    return { code: main(load), stderr: err.mock.calls.join('') };
  }
  const sources = { report: report(), allowlist: [], manifest: {}, workspace: {} };

  it('문제가 없으면 0으로 끝난다', () => {
    expect(run(() => sources)).toEqual({ code: 0, stderr: '' });
  });

  it('예외 목록 밖 권고가 있으면 1로 끝난다', () => {
    const found = run(() => ({ ...sources, report: report(advisory('GHSA-a', 'left')) }));
    expect(found.code).toBe(1);
    expect(found.stderr).toContain('left: high GHSA-a');
  });

  it('auditConfig가 있으면 권고가 없어도 1로 끝난다', () => {
    const found = run(() => ({ ...sources, workspace: { auditConfig: {} } }));
    expect(found.code).toBe(1);
    expect(found.stderr).toContain('auditConfig');
  });

  it('조회가 던지면 이유를 적고 1로 끝난다', () => {
    const found = run(() => {
      throw new Error('ETIMEDOUT');
    });
    expect(found.code).toBe(1);
    expect(found.stderr).toContain('끝내지 못했다: ETIMEDOUT');
  });
});
