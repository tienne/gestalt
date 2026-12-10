import { describe, expect, it } from 'vitest';
import type {
  StructureChangeSummary,
  StructureSummaryEntry,
} from '#core/core/structure-summary.js';
import {
  judgeStructure,
  structureVerdictCommand,
  STRUCTURE_VERDICT_COMMAND,
} from '#engine/execute/structure-verdict.js';

function exportAdded(name: string): StructureSummaryEntry {
  return {
    category: 'other',
    extractor: 'ts-public-api',
    family: 'public-api',
    change: 'added',
    target: 'item',
    id: `ts-export:lib#${name}`,
    kind: 'ts-export',
    name,
    changedFields: [],
    riskRules: [],
  };
}

function packageAdded(name: string): StructureSummaryEntry {
  return {
    category: 'other',
    extractor: 'workspace-deps',
    family: 'dependency-manifest',
    change: 'added',
    target: 'item',
    id: `package:${name}`,
    kind: 'package',
    name,
    changedFields: [],
    riskRules: [],
  };
}

function dependencyAdded(from: string, to: string): StructureSummaryEntry {
  return {
    category: 'dependency',
    extractor: 'workspace-deps',
    family: 'dependency-manifest',
    change: 'added',
    target: 'relation',
    id: `depends-on(package:${from} -> package:${to})`,
    kind: 'depends-on',
    name: `${from} -> ${to}`,
    from,
    to,
    changedFields: [],
    riskRules: [],
  };
}

function summary(entries: StructureSummaryEntry[]): StructureChangeSummary {
  return {
    status: entries.length > 0 ? 'changed' : 'unchanged',
    base: 'abc1234',
    head: 'worktree',
    riskLevel: 'none',
    publicApi: entries.filter((e) => e.category === 'public-api'),
    dependency: entries.filter((e) => e.category === 'dependency'),
    other: entries.filter((e) => e.category === 'other'),
    violations: [],
    extractors: ['ts-public-api', 'workspace-deps'],
    skipped: [],
    warnings: [],
    errors: [],
  };
}

describe('judgeStructure', () => {
  it('계획대로 만들면 합격이다', () => {
    const verdict = judgeStructure(
      {
        modules: ['@x/report'],
        publicApi: ['renderReport'],
        dependencies: [{ from: '@x/report', to: '@x/core' }],
      },
      summary([
        packageAdded('@x/report'),
        exportAdded('renderReport'),
        dependencyAdded('@x/report', '@x/core'),
      ]),
    );

    expect(verdict.passed).toBe(true);
    expect(verdict.mismatches).toEqual([]);
    expect(verdict.checked).toEqual(['modules', 'publicApi', 'dependencies']);
    expect(structureVerdictCommand(verdict)).toMatchObject({
      name: STRUCTURE_VERDICT_COMMAND,
      exitCode: 0,
    });
  });

  it('스펙에 없던 공개 API가 생기면 불합격이고 그 이름을 적는다', () => {
    const verdict = judgeStructure(
      { publicApi: ['renderReport'] },
      summary([exportAdded('renderReport'), exportAdded('debugDump')]),
    );

    expect(verdict.passed).toBe(false);
    expect(verdict.mismatches).toEqual([
      { kind: 'unplanned-public-api', name: 'debugDump', extractor: 'ts-public-api' },
    ]);
    const line = structureVerdictCommand(verdict);
    expect(line.exitCode).toBe(1);
    expect(line.output).toContain('- 계획에 없던 공개 API: debugDump (ts-public-api)');
  });

  it('계획과 반대 방향으로 의존하면 불합격이다', () => {
    const verdict = judgeStructure(
      { dependencies: [{ from: '@x/report', to: '@x/core' }] },
      summary([dependencyAdded('@x/core', '@x/report')]),
    );

    expect(verdict.passed).toBe(false);
    expect(verdict.mismatches).toEqual([
      { kind: 'reversed-dependency', name: '@x/core -> @x/report', extractor: 'workspace-deps' },
    ]);
    expect(structureVerdictCommand(verdict).output).toContain(
      '- 계획과 반대 방향 의존: @x/core -> @x/report (workspace-deps)',
    );
  });

  it('계획했는데 안 만든 모듈과 공개 API, 계획에 없던 의존도 이름으로 남긴다', () => {
    const verdict = judgeStructure(
      { modules: ['@x/report'], publicApi: ['renderReport'], dependencies: [] },
      summary([dependencyAdded('@x/app', '@x/core')]),
    );

    expect(verdict.mismatches).toEqual([
      { kind: 'missing-module', name: '@x/report' },
      { kind: 'missing-public-api', name: 'renderReport' },
      { kind: 'unplanned-dependency', name: '@x/app -> @x/core', extractor: 'workspace-deps' },
    ]);
  });

  it('계획에서 비운 칸은 대조하지 않는다', () => {
    const verdict = judgeStructure(
      {},
      summary([exportAdded('anything'), dependencyAdded('@x/core', '@x/app')]),
    );

    expect(verdict.passed).toBe(true);
    expect(verdict.checked).toEqual([]);
  });
});
