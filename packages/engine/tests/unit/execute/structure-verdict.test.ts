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

/** ts-public-api가 내는 꼴. 이름은 `진입점#심볼`, 필드는 `진입점#심볼.필드`다 */
function tsItemAdded(
  kind: 'ts-entry' | 'ts-export' | 'ts-field',
  name: string,
): StructureSummaryEntry {
  return {
    category: 'other',
    extractor: 'ts-public-api',
    family: 'public-api',
    change: 'added',
    target: 'item',
    id: `${kind}:${name}`,
    kind,
    name,
    changedFields: [],
    riskRules: [],
  };
}

function mcpItemAdded(kind: 'mcp-tool' | 'mcp-input-field', name: string): StructureSummaryEntry {
  return { ...tsItemAdded('ts-export', name), extractor: 'mcp-tools', id: `${kind}:${name}`, kind };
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

  describe('공개 API 이름 대조', () => {
    const LLM = '@gestalt/core/src/llm/llm-json.ts';
    const GH = '@gestalt/core/src/utils/gh.ts';

    it('계획에 심볼 이름만 적었으면 진입점#심볼 항목과 맞고 새 진입점은 따로 안 본다', () => {
      const verdict = judgeStructure(
        { publicApi: ['readLlmJson', 'readLlmJsonObject'] },
        summary([
          tsItemAdded('ts-entry', LLM),
          tsItemAdded('ts-export', `${LLM}#readLlmJson`),
          tsItemAdded('ts-export', `${LLM}#readLlmJsonObject`),
        ]),
      );

      expect(verdict.mismatches).toEqual([]);
      expect(verdict.passed).toBe(true);
    });

    it('계획에 전체 id를 적었으면 전체 id로만 맞춘다', () => {
      const verdict = judgeStructure(
        { publicApi: [`${GH}#runGh`, `${LLM}#readLlmJson`] },
        summary([
          tsItemAdded('ts-export', `${GH}#runGh`),
          tsItemAdded('ts-export', `@gestalt/engine/src/gh.ts#runGh`),
        ]),
      );

      expect(verdict.mismatches).toEqual([
        {
          kind: 'unplanned-public-api',
          name: '@gestalt/engine/src/gh.ts#runGh',
          extractor: 'ts-public-api',
        },
        { kind: 'missing-public-api', name: `${LLM}#readLlmJson` },
      ]);
    });

    it('같은 심볼 이름이 여러 진입점에서 나오면 계획한 이름 하나로 다 맞는다', () => {
      const verdict = judgeStructure(
        { publicApi: ['round2'] },
        summary([
          tsItemAdded('ts-export', '@gestalt/design-system/src/visual/round.ts#round2'),
          tsItemAdded('ts-export', '@gestalt/design-system/src/visual/index.ts#round2'),
        ]),
      );

      expect(verdict.passed).toBe(true);
    });

    it('계획에 없는 새 export는 전체 id로 걸리고 그 필드는 따로 안 적는다', () => {
      const verdict = judgeStructure(
        { publicApi: ['runGh'] },
        summary([
          tsItemAdded('ts-entry', GH),
          tsItemAdded('ts-export', `${GH}#runGh`),
          tsItemAdded('ts-export', `${GH}#RunGhOptions`),
          tsItemAdded('ts-field', `${GH}#RunGhOptions.cwd`),
          tsItemAdded('ts-field', `${GH}#RunGhOptions.env`),
        ]),
      );

      expect(verdict.mismatches).toEqual([
        { kind: 'unplanned-public-api', name: `${GH}#RunGhOptions`, extractor: 'ts-public-api' },
      ]);
    });

    it('계획한 심볼의 필드는 계획한 것으로 보고 이미 있던 타입에 붙은 필드는 따로 맞춘다', () => {
      const planned = judgeStructure(
        { publicApi: ['RunGhOptions'] },
        summary([
          tsItemAdded('ts-export', `${GH}#RunGhOptions`),
          tsItemAdded('ts-field', `${GH}#RunGhOptions.cwd`),
        ]),
      );
      expect(planned.passed).toBe(true);

      const existing = judgeStructure(
        { publicApi: [] },
        summary([tsItemAdded('ts-field', `${GH}#RunGhOptions.maxBuffer`)]),
      );
      expect(existing.mismatches).toEqual([
        {
          kind: 'unplanned-public-api',
          name: `${GH}#RunGhOptions.maxBuffer`,
          extractor: 'ts-public-api',
        },
      ]);
    });

    it('계획 이름은 # 뒤 심볼 이름 전체와 맞아야 한다', () => {
      const verdict = judgeStructure(
        { publicApi: ['cwd', 'readLlm'] },
        summary([
          tsItemAdded('ts-export', `${GH}#RunGhOptions`),
          tsItemAdded('ts-field', `${GH}#RunGhOptions.cwd`),
          tsItemAdded('ts-export', `${LLM}#readLlmJson`),
        ]),
      );

      expect(verdict.mismatches.map((m) => `${m.kind} ${m.name}`)).toEqual([
        `unplanned-public-api ${GH}#RunGhOptions`,
        `unplanned-public-api ${LLM}#readLlmJson`,
        'missing-public-api cwd',
        'missing-public-api readLlm',
      ]);
    });

    it('#이 없는 이름을 내는 추출기는 이름 그대로 맞추고 딸린 필드는 도구를 따른다', () => {
      const planned = judgeStructure(
        { publicApi: ['ges_report'] },
        summary([
          mcpItemAdded('mcp-tool', 'ges_report'),
          mcpItemAdded('mcp-input-field', 'ges_report#action'),
        ]),
      );
      expect(planned.passed).toBe(true);

      const unplanned = judgeStructure(
        { publicApi: [] },
        summary([
          mcpItemAdded('mcp-tool', 'ges_report'),
          mcpItemAdded('mcp-input-field', 'ges_report#action'),
        ]),
      );
      expect(unplanned.mismatches).toEqual([
        { kind: 'unplanned-public-api', name: 'ges_report', extractor: 'mcp-tools' },
      ]);
    });
  });
});
