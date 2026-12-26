import { describe, expect, it } from 'vitest';
import type {
  StructureChangeSummary,
  StructureSummaryEntry,
} from '#core/core/structure-summary.js';
import type { StructureItemRef } from '#engine/execute/code-graph-port.js';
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

/** rust, go, swift, dotnet 추출기가 내는 꼴. 이름은 `진입점#심볼`인데 심볼에 모듈이나 네임스페이스가 붙는다 */
function apiItemAdded(
  extractor: string,
  kind: 'api-entry' | 'api-symbol',
  name: string,
): StructureSummaryEntry {
  return { ...tsItemAdded('ts-export', name), extractor, id: `${kind}:${name}`, kind };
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

      expect(verdict.mismatches).toEqual([]);
      expect(verdict.passed).toBe(true);
    });

    it('같은 심볼 이름을 여러 진입점이 내도 새로 생긴 쪽 하나만 있으면 맞는다', () => {
      const verdict = judgeStructure(
        { publicApi: ['round2'] },
        summary([
          tsItemAdded('ts-export', '@gestalt/design-system/src/visual/round.ts#round2'),
          {
            ...tsItemAdded('ts-export', '@gestalt/design-system/src/visual/index.ts#round2'),
            change: 'modified',
          },
        ]),
      );

      expect(verdict.mismatches).toEqual([]);
    });

    it('수정된 항목만으로는 계획한 이름이 생긴 것으로 안 본다', () => {
      const verdict = judgeStructure(
        { publicApi: ['round2'] },
        summary([
          {
            ...tsItemAdded('ts-export', '@gestalt/design-system/src/visual/index.ts#round2'),
            change: 'modified',
          },
        ]),
      );

      expect(verdict.mismatches).toEqual([{ kind: 'missing-public-api', name: 'round2' }]);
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

    it('# 없는 계획 이름이 mcp 필드 이름과 같으면 그 필드는 맞고 도구는 따로 걸린다', () => {
      const verdict = judgeStructure(
        { publicApi: ['action'] },
        summary([
          mcpItemAdded('mcp-tool', 'ges_report'),
          mcpItemAdded('mcp-input-field', 'ges_report#action'),
        ]),
      );

      expect(verdict.mismatches).toEqual([
        { kind: 'unplanned-public-api', name: 'ges_report', extractor: 'mcp-tools' },
      ]);
    });

    it('심볼이 하나도 없는 새 진입점은 대조한다', () => {
      const ts = judgeStructure({ publicApi: [] }, summary([tsItemAdded('ts-entry', GH)]));
      expect(ts.mismatches).toEqual([
        { kind: 'unplanned-public-api', name: GH, extractor: 'ts-public-api' },
      ]);

      const api = judgeStructure(
        { publicApi: [] },
        summary([apiItemAdded('go-public-api', 'api-entry', 'example.com/pkg')]),
      );
      expect(api.mismatches).toEqual([
        { kind: 'unplanned-public-api', name: 'example.com/pkg', extractor: 'go-public-api' },
      ]);
    });

    it('하위 패키지의 심볼은 상위 진입점이 거느린 것으로 안 본다', () => {
      const verdict = judgeStructure(
        { publicApi: ['New'] },
        summary([
          apiItemAdded('go-public-api', 'api-entry', 'example.com/acme'),
          apiItemAdded('go-public-api', 'api-entry', 'example.com/acme/store'),
          apiItemAdded('go-public-api', 'api-symbol', 'example.com/acme/store#New'),
        ]),
      );

      expect(verdict.mismatches).toEqual([
        { kind: 'unplanned-public-api', name: 'example.com/acme', extractor: 'go-public-api' },
      ]);
    });

    it('네임스페이스가 붙은 C# 심볼의 멤버는 심볼 한 줄로 모으고 진입점은 안 본다', () => {
      const items = [
        apiItemAdded('dotnet-public-api', 'api-entry', 'E'),
        apiItemAdded('dotnet-public-api', 'api-symbol', 'E#Ns.Cls'),
        apiItemAdded('dotnet-public-api', 'api-symbol', 'E#Ns.Cls.M(int)'),
      ];

      expect(judgeStructure({ publicApi: ['Ns.Cls'] }, summary(items)).mismatches).toEqual([]);
      expect(judgeStructure({ publicApi: [] }, summary(items)).mismatches).toEqual([
        { kind: 'unplanned-public-api', name: 'E#Ns.Cls', extractor: 'dotnet-public-api' },
      ]);
    });

    it('Swift 오버로드 시그니처 안의 점은 멤버 경계로 안 본다', () => {
      const items = [
        apiItemAdded('swift-public-api', 'api-entry', 'AcmeKit'),
        apiItemAdded('swift-public-api', 'api-symbol', 'AcmeKit#Client'),
        apiItemAdded(
          'swift-public-api',
          'api-symbol',
          'AcmeKit#Client.fetch(_:) (func fetch(_ id: Swift.Int))',
        ),
        apiItemAdded(
          'swift-public-api',
          'api-symbol',
          'AcmeKit#Client.fetch(_:) (func fetch(_ slug: Swift.String))',
        ),
      ];

      expect(judgeStructure({ publicApi: ['Client'] }, summary(items)).mismatches).toEqual([]);
      expect(judgeStructure({ publicApi: [] }, summary(items)).mismatches).toEqual([
        { kind: 'unplanned-public-api', name: 'AcmeKit#Client', extractor: 'swift-public-api' },
      ]);
    });

    it('C# 인덱서와 변환 연산자는 타입 이름 안의 점을 멤버 경계로 안 본다', () => {
      const items = [
        apiItemAdded('dotnet-public-api', 'api-entry', 'E'),
        apiItemAdded('dotnet-public-api', 'api-symbol', 'E#N.C'),
        apiItemAdded('dotnet-public-api', 'api-symbol', 'E#N.C.this[N.Order]'),
        apiItemAdded('dotnet-public-api', 'api-symbol', 'E#N.C.this[int, string]'),
        apiItemAdded('dotnet-public-api', 'api-symbol', 'E#N.C.operator N.Money(int)'),
        apiItemAdded('dotnet-public-api', 'api-symbol', 'E#N.operatorKit'),
        apiItemAdded('dotnet-public-api', 'api-symbol', 'E#N.operatorKit.Run(int)'),
        apiItemAdded('dotnet-public-api', 'api-symbol', 'E#N.operator'),
        apiItemAdded('dotnet-public-api', 'api-symbol', 'E#N.operator.Run(int)'),
      ];

      expect(
        judgeStructure({ publicApi: ['N.C', 'N.operatorKit', 'N.operator'] }, summary(items))
          .mismatches,
      ).toEqual([]);
      expect(judgeStructure({ publicApi: [] }, summary(items)).mismatches).toEqual([
        { kind: 'unplanned-public-api', name: 'E#N.C', extractor: 'dotnet-public-api' },
        { kind: 'unplanned-public-api', name: 'E#N.operatorKit', extractor: 'dotnet-public-api' },
        { kind: 'unplanned-public-api', name: 'E#N.operator', extractor: 'dotnet-public-api' },
      ]);
    });

    it('Swift 점 연산자는 점 두 개가 이어지면 첫 점에서 멈춘다', () => {
      const items = [
        apiItemAdded('swift-public-api', 'api-entry', 'M'),
        apiItemAdded('swift-public-api', 'api-symbol', 'M#T'),
        apiItemAdded('swift-public-api', 'api-symbol', 'M#T....(_:_:)'),
        apiItemAdded('swift-public-api', 'api-symbol', 'M#T...<(_:_:)'),
        apiItemAdded('swift-public-api', 'api-symbol', 'M#T..+.(_:_:)'),
        apiItemAdded('swift-public-api', 'api-symbol', 'M#T...(_:_:)'),
        apiItemAdded('swift-public-api', 'api-symbol', 'M#T..<(_:_:)'),
        apiItemAdded('swift-public-api', 'api-symbol', 'M#...(_:_:)'),
      ];

      expect(judgeStructure({ publicApi: [] }, summary(items)).mismatches).toEqual([
        { kind: 'unplanned-public-api', name: 'M#T', extractor: 'swift-public-api' },
        { kind: 'unplanned-public-api', name: 'M#...(_:_:)', extractor: 'swift-public-api' },
      ]);
    });

    it('제네릭 타입 인자 안의 쉼표와 공백은 소유자를 바꾸지 않는다', () => {
      const items = [
        apiItemAdded('dotnet-public-api', 'api-entry', 'E'),
        apiItemAdded('dotnet-public-api', 'api-symbol', 'E#Ns.Cls<T,U>'),
        apiItemAdded('dotnet-public-api', 'api-symbol', 'E#Ns.Cls<T,U>.Method(int)'),
        apiItemAdded('dotnet-public-api', 'api-symbol', 'E#Ns.Cls<T,U>.Find<A, B>(string)'),
        apiItemAdded(
          'dotnet-public-api',
          'api-symbol',
          'E#Ns.Cls<T,U>.List<System.String> Find<A>(string)',
        ),
        apiItemAdded(
          'dotnet-public-api',
          'api-symbol',
          'E#Ns.Cls<T,U>.operator <(Cls<T, U>, Cls<T, U>)',
        ),
      ];

      expect(judgeStructure({ publicApi: [] }, summary(items)).mismatches).toEqual([
        { kind: 'unplanned-public-api', name: 'E#Ns.Cls<T,U>', extractor: 'dotnet-public-api' },
      ]);
    });

    it('#으로 시작하는 tsconfig 별칭 진입점도 심볼을 거느린 것으로 본다', () => {
      const items = [tsItemAdded('ts-entry', '#utils'), tsItemAdded('ts-export', '#utils#foo')];

      expect(judgeStructure({ publicApi: ['foo'] }, summary(items)).mismatches).toEqual([]);
      expect(judgeStructure({ publicApi: [] }, summary(items)).mismatches).toEqual([
        { kind: 'unplanned-public-api', name: '#utils#foo', extractor: 'ts-public-api' },
      ]);
    });

    it('경로 앞부분만 적은 계획은 그 아래 심볼을 덮지만 계획 줄은 안 생긴 것으로 본다', () => {
      const verdict = judgeStructure(
        { publicApi: ['Ns'] },
        summary([
          apiItemAdded('dotnet-public-api', 'api-entry', 'E'),
          apiItemAdded('dotnet-public-api', 'api-symbol', 'E#Ns.Cls'),
        ]),
      );

      expect(verdict.mismatches).toEqual([{ kind: 'missing-public-api', name: 'Ns' }]);
    });

    it('문자열로 내보내 이름에 #이나 .이 든 TS 내보내기는 전체 이름을 적어야 맞는다', () => {
      const items = [
        tsItemAdded('ts-entry', 'lib'),
        tsItemAdded('ts-export', 'lib#Planned'),
        tsItemAdded('ts-export', 'lib#Planned.x'),
        tsItemAdded('ts-export', 'lib#Planned#y'),
      ];

      expect(judgeStructure({ publicApi: ['Planned', 'y'] }, summary(items)).mismatches).toEqual([
        { kind: 'unplanned-public-api', name: 'lib#Planned.x', extractor: 'ts-public-api' },
        { kind: 'unplanned-public-api', name: 'lib#Planned#y', extractor: 'ts-public-api' },
        { kind: 'missing-public-api', name: 'y' },
      ]);
      expect(
        judgeStructure({ publicApi: ['Planned', 'lib#Planned.x', 'lib#Planned#y'] }, summary(items))
          .mismatches,
      ).toEqual([]);
    });

    it('알려진 한계: 문자열 필드 키는 따로 한 줄로 걸리고 #으로 시작하는 키는 계획 심볼을 채운다', () => {
      const items = [
        tsItemAdded('ts-entry', 'lib'),
        tsItemAdded('ts-export', 'lib#O'),
        tsItemAdded('ts-field', 'lib#O.application/vnd.api'),
        tsItemAdded('ts-field', 'lib#O.#id'),
      ];

      expect(judgeStructure({ publicApi: [] }, summary(items)).mismatches).toEqual([
        { kind: 'unplanned-public-api', name: 'lib#O', extractor: 'ts-public-api' },
        {
          kind: 'unplanned-public-api',
          name: 'lib#O.application/vnd.api',
          extractor: 'ts-public-api',
        },
        { kind: 'unplanned-public-api', name: 'lib#O.#id', extractor: 'ts-public-api' },
      ]);
      expect(judgeStructure({ publicApi: ['O'] }, summary(items)).mismatches).toEqual([]);
      expect(judgeStructure({ publicApi: ['O', 'id'] }, summary(items)).mismatches).toEqual([]);
    });

    it('계획에 진입점 이름을 적으면 그 안의 심볼이 다 덮인다', () => {
      const verdict = judgeStructure(
        { publicApi: [GH] },
        summary([
          tsItemAdded('ts-entry', GH),
          tsItemAdded('ts-export', `${GH}#runGh`),
          tsItemAdded('ts-export', `${GH}#RunGhOptions`),
        ]),
      );

      expect(verdict.mismatches).toEqual([]);
    });

    it('이름이 바뀐 항목도 새 이름으로 계획과 맞춘다', () => {
      const renamed: StructureSummaryEntry = {
        ...tsItemAdded('ts-export', `${GH}#runGh`),
        change: 'renamed',
        previousName: `${GH}#runGhOld`,
      };

      expect(judgeStructure({ publicApi: ['runGh'] }, summary([renamed])).mismatches).toEqual([]);
      expect(judgeStructure({ publicApi: [] }, summary([renamed])).mismatches).toEqual([
        { kind: 'unplanned-public-api', name: `${GH}#runGh`, extractor: 'ts-public-api' },
      ]);
    });

    it.each([
      {
        title: '`::` 멤버는 소유 심볼을 따른다',
        entries: [
          tsItemAdded('ts-export', 'E#Client'),
          tsItemAdded('ts-field', 'E#Client::connect'),
        ],
        planned: ['Client'],
        expected: [],
        unplannedOnly: ['E#Client'],
      },
      {
        title: '중첩 필드는 거슬러 올라가 소유 심볼을 따른다',
        entries: [
          tsItemAdded('ts-export', 'E#Opts'),
          tsItemAdded('ts-field', 'E#Opts.a'),
          tsItemAdded('ts-field', 'E#Opts.a.b'),
        ],
        planned: ['Opts'],
        expected: [],
        unplannedOnly: ['E#Opts'],
      },
    ])('$title', ({ entries, planned, expected, unplannedOnly }) => {
      expect(judgeStructure({ publicApi: planned }, summary(entries)).mismatches).toEqual(expected);
      expect(
        judgeStructure({ publicApi: [] }, summary(entries)).mismatches.map((m) => m.name),
      ).toEqual(unplannedOnly);
    });

    it('계획한 심볼에 필드만 생기고 심볼 항목이 없으면 계획한 심볼이 안 생긴 것으로 본다', () => {
      const fieldOnly = judgeStructure(
        { publicApi: ['Client'] },
        summary([tsItemAdded('ts-field', 'E#Client::connect')]),
      );
      expect(fieldOnly.mismatches).toEqual([{ kind: 'missing-public-api', name: 'Client' }]);

      const withSymbol = judgeStructure(
        { publicApi: ['Client'] },
        summary([
          tsItemAdded('ts-export', 'E#Client'),
          tsItemAdded('ts-field', 'E#Client::connect'),
        ]),
      );
      expect(withSymbol.mismatches).toEqual([]);
    });

    it.each([
      {
        title: 'Go는 심볼 이름만 적어도 맞는다',
        extractor: 'go-public-api',
        name: 'example.com/pkg#Run',
        planned: 'Run',
        expected: [],
      },
      {
        title: 'Rust는 모듈 경로까지 적어야 맞는다',
        extractor: 'rust-public-api',
        name: 'crate#a::B',
        planned: 'B',
        expected: [
          { kind: 'unplanned-public-api', name: 'crate#a::B', extractor: 'rust-public-api' },
          { kind: 'missing-public-api', name: 'B' },
        ],
      },
      {
        title: 'Rust는 모듈 경로를 적으면 맞는다',
        extractor: 'rust-public-api',
        name: 'crate#a::B',
        planned: 'a::B',
        expected: [],
      },
      {
        title: 'C#은 네임스페이스까지 적어야 맞는다',
        extractor: 'dotnet-public-api',
        name: 'E#Ns.Cls',
        planned: 'Cls',
        expected: [
          { kind: 'unplanned-public-api', name: 'E#Ns.Cls', extractor: 'dotnet-public-api' },
          { kind: 'missing-public-api', name: 'Cls' },
        ],
      },
      {
        title: 'C#은 네임스페이스를 적으면 맞는다',
        extractor: 'dotnet-public-api',
        name: 'E#Ns.Cls',
        planned: 'Ns.Cls',
        expected: [],
      },
    ])('$title (진입점도 같이 생긴 경우)', ({ extractor, name, planned, expected }) => {
      const entry = name.slice(0, name.indexOf('#'));
      const verdict = judgeStructure(
        { publicApi: [planned] },
        summary([
          apiItemAdded(extractor, 'api-entry', entry),
          apiItemAdded(extractor, 'api-symbol', name),
        ]),
      );
      expect(verdict.mismatches).toEqual(expected);
    });
  });

  describe('계획한 공개 API를 head에서 찾기', () => {
    const LLM = '@gestalt/core/src/llm/llm-json.ts';
    const at = (kind: string, name: string): StructureItemRef => ({
      extractor: 'ts-public-api',
      kind,
      name,
    });

    it('base와 head가 같아도 계획한 이름이 head에 있으면 안 생긴 것으로 안 본다', () => {
      const verdict = judgeStructure(
        { publicApi: ['readLlmJson', `${LLM}#LlmJson`] },
        summary([]),
        {
          headPublicApi: [
            at('ts-entry', LLM),
            at('ts-export', `${LLM}#readLlmJson`),
            at('ts-export', `${LLM}#LlmJson`),
          ],
        },
      );

      expect(verdict.mismatches).toEqual([]);
      expect(verdict.passed).toBe(true);
    });

    it('head에도 없는 이름은 안 생긴 것으로 본다', () => {
      const verdict = judgeStructure({ publicApi: ['readLlmJson', 'cspHash'] }, summary([]), {
        headPublicApi: [at('ts-export', `${LLM}#readLlmJson`)],
      });

      expect(verdict.mismatches).toEqual([{ kind: 'missing-public-api', name: 'cspHash' }]);
    });

    it('head에만 있고 계획에 없는 이름은 계획에 없던 공개 API로 안 걸린다', () => {
      const verdict = judgeStructure({ publicApi: ['readLlmJson'] }, summary([]), {
        headPublicApi: [at('ts-export', `${LLM}#readLlmJson`), at('ts-export', `${LLM}#other`)],
      });

      expect(verdict.mismatches).toEqual([]);
    });

    it('추가된 항목은 head 목록과 같이 보고 계획에 없던 추가 항목은 그대로 걸린다', () => {
      const verdict = judgeStructure(
        { publicApi: ['readLlmJson', 'round2'] },
        summary([
          tsItemAdded('ts-export', `${LLM}#readLlmJson`),
          tsItemAdded('ts-export', `${LLM}#extra`),
        ]),
        { headPublicApi: [at('ts-export', '@gestalt/design-system/src/visual/round.ts#round2')] },
      );

      expect(verdict.mismatches).toEqual([
        { kind: 'unplanned-public-api', name: `${LLM}#extra`, extractor: 'ts-public-api' },
      ]);
    });

    it('수정만 된 항목도 head에 있으면 생긴 것으로 본다', () => {
      const verdict = judgeStructure(
        { publicApi: ['round2'] },
        summary([
          {
            ...tsItemAdded('ts-export', '@gestalt/design-system/src/visual/index.ts#round2'),
            change: 'modified',
          },
        ]),
        { headPublicApi: [at('ts-export', '@gestalt/design-system/src/visual/index.ts#round2')] },
      );

      expect(verdict.mismatches).toEqual([]);
    });

    it('head 항목에도 필드만 있는 심볼과 문자열 내보내기 규칙을 그대로 건다', () => {
      const verdict = judgeStructure({ publicApi: ['Client', 'y'] }, summary([]), {
        headPublicApi: [at('ts-field', 'E#Client.connect'), at('ts-export', 'lib#Planned#y')],
      });

      expect(verdict.mismatches).toEqual([
        { kind: 'missing-public-api', name: 'Client' },
        { kind: 'missing-public-api', name: 'y' },
      ]);
    });
  });

  describe('계획에 없던 공개 API를 세션 산출물로 좁히기', () => {
    const LLM_FILE = 'packages/core/src/llm/llm-json.ts';
    const CSP_FILE = 'packages/design-system/src/visual/csp.ts';
    const located = (name: string, path: string): StructureSummaryEntry => ({
      ...tsItemAdded('ts-export', name),
      path,
    });
    const added = summary([
      located('@gestalt/core/src/llm/llm-json.ts#readLlmJson', LLM_FILE),
      located('@gestalt/core/src/llm/llm-json.ts#LlmJson', LLM_FILE),
      located('@gestalt/design-system/src/visual/csp.ts#cspHash', CSP_FILE),
      located('@gestalt/design-system/src/visual/csp.ts#CspDirectives', CSP_FILE),
    ]);
    const unplannedNames = (verdict: ReturnType<typeof judgeStructure>) =>
      verdict.mismatches.filter((m) => m.kind === 'unplanned-public-api').map((m) => m.name);

    it('산출물 파일 안 항목만 계획에 없던 공개 API로 잡고 밖 항목은 빼며 뺀 수를 남긴다', () => {
      const verdict = judgeStructure({ publicApi: ['readLlmJson'] }, added, {
        artifactPaths: new Set([LLM_FILE]),
      });

      expect(unplannedNames(verdict)).toEqual(['@gestalt/core/src/llm/llm-json.ts#LlmJson']);
      expect(verdict.outsideArtifacts).toBe(2);
      expect(structureVerdictCommand(verdict).output.split('\n')[0]).toContain(
        '세션 산출물 밖이라 뺀 공개 API 2개',
      );
    });

    it('산출물이 없으면 좁히지 않고 예전처럼 추가분을 다 센다', () => {
      const before = judgeStructure({ publicApi: ['readLlmJson'] }, added);
      const empty = judgeStructure({ publicApi: ['readLlmJson'] }, added, {
        artifactPaths: new Set(),
      });

      expect(unplannedNames(empty)).toEqual(unplannedNames(before));
      expect(unplannedNames(empty)).toHaveLength(3);
      expect(empty.outsideArtifacts).toBeUndefined();
      expect(structureVerdictCommand(empty).output).not.toContain('산출물 밖');
    });

    it('디렉토리 산출물은 그 아래 파일까지 덮고 이름만 같은 이웃 디렉토리는 안 덮는다', () => {
      const verdict = judgeStructure(
        { publicApi: ['readLlmJson'] },
        summary([
          ...added.other,
          located('@gestalt/core/src/llm-extra/x.ts#Extra', 'packages/core/src/llm-extra/x.ts'),
        ]),
        { artifactPaths: new Set(['packages/core/src/llm']) },
      );

      expect(unplannedNames(verdict)).toEqual(['@gestalt/core/src/llm/llm-json.ts#LlmJson']);
      expect(verdict.outsideArtifacts).toBe(3);
    });

    it('위치(path)가 없는 항목은 산출물로 못 가려서 그대로 센다', () => {
      const verdict = judgeStructure(
        { publicApi: ['readLlmJson'] },
        summary([
          located('@gestalt/core/src/llm/llm-json.ts#readLlmJson', LLM_FILE),
          tsItemAdded('ts-export', 'lib#nowhere'),
          mcpItemAdded('mcp-tool', 'ges_new'),
        ]),
        { artifactPaths: new Set([CSP_FILE]) },
      );

      expect(unplannedNames(verdict)).toEqual(['lib#nowhere', 'ges_new']);
      expect(verdict.outsideArtifacts).toBe(0);
    });

    it('안 생긴 공개 API 판정은 산출물로 좁히지 않는다', () => {
      const verdict = judgeStructure({ publicApi: ['cspHash', 'readLlmJson', 'gone'] }, added, {
        artifactPaths: new Set([LLM_FILE]),
      });

      expect(verdict.mismatches.filter((m) => m.kind === 'missing-public-api')).toEqual([
        { kind: 'missing-public-api', name: 'gone' },
      ]);
    });
  });

  describe('계획한 심볼 시그니처에 쓰인 export 타입', () => {
    const GIT = '@gestalt/core/src/utils/git-remote.ts';
    const head = (
      kind: string,
      name: string,
      declaration?: string,
      signature?: string,
    ): StructureItemRef => ({
      extractor: 'ts-public-api',
      kind,
      name,
      ...(declaration ? { declaration } : {}),
      ...(signature ? { signature } : {}),
    });
    const headPublicApi = [
      head('ts-entry', GIT),
      head(
        'ts-export',
        `${GIT}#githubRepoOf`,
        'function',
        'function githubRepoOf(url: string, options?: GithubRepoOfOptions): GithubRepoRef | null',
      ),
      head('ts-export', `${GIT}#GithubRepoOfOptions`, 'interface', 'interface GithubRepoOfOptions'),
      head(
        'ts-field',
        `${GIT}#GithubRepoOfOptions.sshHost`,
        'property',
        'sshHost?: SshHostResolver',
      ),
      head('ts-export', `${GIT}#GithubRepoRef`, 'interface', 'interface GithubRepoRef'),
      head(
        'ts-export',
        `${GIT}#SshHostResolver`,
        'type',
        'type SshHostResolver = (alias: string) => string | null',
      ),
      head('ts-export', `${GIT}#Unused`, 'interface', 'interface Unused'),
      head('ts-export', `${GIT}#helper`, 'function', 'function helper(): GithubRepoRef'),
      head('ts-export', `${GIT}#Mode`, 'type', "type Mode = 'Unused' | 'other'"),
    ];
    const added = summary([
      tsItemAdded('ts-export', `${GIT}#githubRepoOf`),
      tsItemAdded('ts-export', `${GIT}#GithubRepoOfOptions`),
      tsItemAdded('ts-field', `${GIT}#GithubRepoOfOptions.sshHost`),
      tsItemAdded('ts-export', `${GIT}#GithubRepoRef`),
      tsItemAdded('ts-export', `${GIT}#SshHostResolver`),
      tsItemAdded('ts-export', `${GIT}#Unused`),
      tsItemAdded('ts-export', `${GIT}#helper`),
    ]);
    const unplannedNames = (verdict: ReturnType<typeof judgeStructure>) =>
      verdict.mismatches.filter((m) => m.kind === 'unplanned-public-api').map((m) => m.name);

    it('계획 함수의 매개변수와 반환 타입은 빼고 뺀 이름을 판정과 머리 줄에 남긴다', () => {
      const verdict = judgeStructure({ publicApi: ['githubRepoOf'] }, added, { headPublicApi });

      expect(unplannedNames(verdict)).not.toContain(`${GIT}#GithubRepoOfOptions`);
      expect(unplannedNames(verdict)).not.toContain(`${GIT}#GithubRepoRef`);
      expect(verdict.signatureTypes).toEqual([
        `${GIT}#GithubRepoOfOptions`,
        `${GIT}#GithubRepoRef`,
      ]);
      const output = structureVerdictCommand(verdict).output;
      expect(output.split('\n')[0]).toContain('계획한 심볼 시그니처에 쓰여 뺀 타입 2개');
      expect(output).toContain(`시그니처에 쓰여 뺀 타입: ${GIT}#GithubRepoOfOptions`);
    });

    it('아무 계획 심볼에도 안 쓰인 export 타입은 그대로 센다', () => {
      const verdict = judgeStructure({ publicApi: ['githubRepoOf'] }, added, { headPublicApi });

      expect(unplannedNames(verdict)).toContain(`${GIT}#Unused`);
    });

    it('시그니처에 이름이 나와도 함수 export는 그대로 센다', () => {
      const verdict = judgeStructure(
        { publicApi: ['githubRepoOf', 'GithubRepoRef'] },
        summary([...added.publicApi, ...added.other]),
        {
          headPublicApi: [
            ...headPublicApi,
            head('ts-field', `${GIT}#GithubRepoRef.parse`, 'property', 'parse: typeof helper'),
          ],
        },
      );

      expect(unplannedNames(verdict)).toContain(`${GIT}#helper`);
    });

    it('계획한 타입의 필드 타입에 나온 export 타입도 뺀다', () => {
      const verdict = judgeStructure({ publicApi: ['GithubRepoOfOptions'] }, added, {
        headPublicApi,
      });

      expect(verdict.signatureTypes).toEqual([`${GIT}#SshHostResolver`]);
      expect(unplannedNames(verdict)).toContain(`${GIT}#githubRepoOf`);
    });

    it('빠진 타입의 필드에만 나오는 타입까지 따라가 빼지는 않는다', () => {
      const verdict = judgeStructure({ publicApi: ['githubRepoOf'] }, added, { headPublicApi });

      expect(unplannedNames(verdict)).toContain(`${GIT}#SshHostResolver`);
    });

    it('문자열 리터럴 타입 안의 글자는 이름으로 안 본다', () => {
      const verdict = judgeStructure({ publicApi: ['githubRepoOf', 'Mode'] }, added, {
        headPublicApi,
      });

      expect(unplannedNames(verdict)).toContain(`${GIT}#Unused`);
    });

    it('head 항목이 없으면 시그니처를 몰라서 예전처럼 센다', () => {
      const verdict = judgeStructure({ publicApi: ['githubRepoOf'] }, added);

      expect(unplannedNames(verdict)).toContain(`${GIT}#GithubRepoRef`);
      expect(verdict.signatureTypes).toBeUndefined();
      expect(structureVerdictCommand(verdict).output).not.toContain('시그니처에 쓰여');
    });
  });

  describe('진입점 밖 산출물 파일에 생긴 계획 이름', () => {
    const FILE = 'src/mcp/tools/tool-failure.ts';
    const artifactExports = [
      { name: 'fail', path: FILE },
      { name: 'flatFail', path: FILE },
      { name: 'extra', path: FILE },
    ];

    it('산출물 파일이 내보내면 안 생긴 것으로 안 세고 이름과 파일을 판정과 출력에 남긴다', () => {
      const verdict = judgeStructure({ publicApi: ['flatFail', 'fail'] }, summary([]), {
        artifactExports,
      });

      expect(verdict.passed).toBe(true);
      expect(verdict.mismatches).toEqual([]);
      expect(verdict.outsideEntrypoints).toEqual([
        { name: 'flatFail', path: FILE },
        { name: 'fail', path: FILE },
      ]);
      const { output, exitCode } = structureVerdictCommand(verdict);
      expect(exitCode).toBe(0);
      expect(output.split('\n')[0]).toContain('진입점 밖에 생긴 계획 이름 2개');
      expect(output).toContain(`진입점 밖에 생긴 계획 이름: flatFail (${FILE}), fail (${FILE})`);
    });

    it('산출물 export에 없는 이름은 안 생긴 것으로 남고 찾은 이름은 합격 여부를 안 바꾼다', () => {
      const verdict = judgeStructure({ publicApi: ['fail', 'gone'] }, summary([]), {
        artifactExports,
      });

      expect(verdict.passed).toBe(false);
      expect(verdict.mismatches).toEqual([{ kind: 'missing-public-api', name: 'gone' }]);
      expect(verdict.outsideEntrypoints).toEqual([{ name: 'fail', path: FILE }]);
    });

    it('진입점까지 적은 이름과 필드까지 적은 이름에는 안 건다', () => {
      const verdict = judgeStructure({ publicApi: ['lib#fail', 'Options.cwd'] }, summary([]), {
        artifactExports: [
          ...artifactExports,
          { name: 'lib#fail', path: FILE },
          { name: 'Options.cwd', path: FILE },
        ],
      });

      expect(verdict.mismatches).toEqual([
        { kind: 'missing-public-api', name: 'lib#fail' },
        { kind: 'missing-public-api', name: 'Options.cwd' },
      ]);
      expect(verdict.outsideEntrypoints).toBeUndefined();
    });

    it('공개 API로 이미 잡히는 이름은 새 칸에 안 넣는다', () => {
      const verdict = judgeStructure(
        { publicApi: ['fail', 'flatFail'] },
        summary([exportAdded('fail'), tsItemAdded('ts-export', 'lib#fail')]),
        {
          headPublicApi: [{ extractor: 'ts-public-api', kind: 'ts-export', name: 'lib#flatFail' }],
          artifactExports,
        },
      );

      expect(verdict.mismatches.filter((m) => m.kind === 'missing-public-api')).toEqual([]);
      expect(verdict.outsideEntrypoints).toBeUndefined();
      expect(structureVerdictCommand(verdict).output).not.toContain('진입점 밖에');
    });

    it('같은 이름을 여러 산출물이 내보내면 파일마다 남기고 개수는 이름으로 센다', () => {
      const verdict = judgeStructure({ publicApi: ['fail', 'fail'] }, summary([]), {
        artifactExports: [...artifactExports, { name: 'fail', path: 'src/mcp/tools/index.ts' }],
      });

      expect(verdict.outsideEntrypoints).toEqual([
        { name: 'fail', path: FILE },
        { name: 'fail', path: 'src/mcp/tools/index.ts' },
      ]);
      expect(structureVerdictCommand(verdict).output.split('\n')[0]).toContain(
        '진입점 밖에 생긴 계획 이름 1개',
      );
    });
  });
});

describe('계획 확정 뒤에 더한 공개 API', () => {
  const added = (name: string) => ({ name, reason: '밖에서 불러야 한다', addedAt: '2026-01-01' });
  const head = (names: string[]): StructureItemRef[] =>
    names.map((name) => ({ extractor: 'ts-public-api', kind: 'ts-export', name }));

  it('원래 이름과 합쳐 대조하고 통과해도 이유와 맞은 이름을 싣는다', () => {
    const verdict = judgeStructure(
      { publicApi: ['greet'] },
      summary([
        tsItemAdded('ts-entry', 'lib'),
        tsItemAdded('ts-export', 'lib#greet'),
        tsItemAdded('ts-export', 'lib#wave'),
        tsItemAdded('ts-field', 'lib#wave.x'),
      ]),
      { publicApiAdditions: [added('wave')] },
    );

    expect(verdict.passed).toBe(true);
    expect(verdict.publicApiAdditions).toEqual([{ ...added('wave'), matches: ['lib#wave'] }]);
    const { output, exitCode } = structureVerdictCommand(verdict);
    expect(exitCode).toBe(0);
    expect(output).toContain('나중에 더한 공개 API 1개');
    expect(output).toContain('wave (이유: 밖에서 불러야 한다)');
  });

  it('코드에 없는 이름을 더하면 떨어뜨리지 않고 없다고 드러낸다', () => {
    const verdict = judgeStructure(
      { publicApi: ['greet'] },
      summary([tsItemAdded('ts-export', 'lib#greet')]),
      { headPublicApi: head(['lib#greet']), publicApiAdditions: [added('wvae')] },
    );

    expect(verdict.mismatches).toEqual([]);
    expect(verdict.publicApiAdditions).toEqual([{ ...added('wvae'), matches: [] }]);
    expect(structureVerdictCommand(verdict).output).toContain(
      '더했지만 맞는 공개 API 항목이 없는 이름: wvae',
    );
  });

  it('작업 트리를 못 읽었으면 없다고 단정하지 않는다', () => {
    const verdict = judgeStructure({ publicApi: [] }, summary([]), {
      publicApiAdditions: [added('wave')],
    });

    expect(verdict.publicApiAdditions).toEqual([added('wave')]);
    expect(structureVerdictCommand(verdict).output).toContain('있는지 확인하지 못한 이름: wave');
  });

  it('실행 시작 전부터 있던 이름도 작업 트리에 있으면 맞은 것으로 본다', () => {
    const verdict = judgeStructure({ publicApi: [] }, summary([]), {
      headPublicApi: head(['lib#wave']),
      publicApiAdditions: [added('wave')],
    });

    expect(verdict.publicApiAdditions?.[0]?.matches).toEqual(['lib#wave']);
  });

  it('진입점 이름을 더해도 그 안의 심볼은 덮이지 않는다', () => {
    const verdict = judgeStructure(
      { publicApi: [] },
      summary([
        tsItemAdded('ts-entry', 'lib'),
        tsItemAdded('ts-export', 'lib#a'),
        tsItemAdded('ts-export', 'lib#b'),
      ]),
      { publicApiAdditions: [added('lib')], headPublicApi: head(['lib#a', 'lib#b']) },
    );

    expect(verdict.mismatches.map((m) => m.name)).toEqual(['lib#a', 'lib#b']);
    expect(verdict.publicApiAdditions?.[0]?.matches).toEqual([]);
  });

  it('네임스페이스나 모듈 앞부분을 더해도 아래 심볼은 덮이지 않는다', () => {
    const items = [
      apiItemAdded('dotnet-public-api', 'api-entry', 'E'),
      apiItemAdded('dotnet-public-api', 'api-symbol', 'E#Ns.Cls'),
      apiItemAdded('rust-public-api', 'api-symbol', 'crate#a::B'),
    ];
    const verdict = judgeStructure({ publicApi: [] }, summary(items), {
      publicApiAdditions: [added('Ns'), added('E#Ns'), added('crate#a')],
    });

    expect(verdict.mismatches.map((m) => m.name)).toEqual(['E#Ns.Cls', 'crate#a::B']);
  });

  it('원래 있던 타입 이름을 더해도 새 필드는 필드 이름으로 더해야 맞는다', () => {
    const items = [tsItemAdded('ts-field', 'lib#Options.loud')];
    const judge = (name: string) =>
      judgeStructure({ publicApi: [] }, summary(items), { publicApiAdditions: [added(name)] });

    expect(judge('Options').mismatches.map((m) => m.name)).toEqual(['lib#Options.loud']);
    expect(judge('lib#Options.loud').mismatches).toEqual([]);
  });

  it('더한 함수의 시그니처에 쓰인 타입은 계획한 함수와 똑같이 빼고 이름을 싣는다', () => {
    const headPublicApi: StructureItemRef[] = [
      {
        extractor: 'ts-public-api',
        kind: 'ts-export',
        name: 'lib#wave',
        declaration: 'function',
        signature: '(opts: WaveOptions): void',
      },
      {
        extractor: 'ts-public-api',
        kind: 'ts-export',
        name: 'lib#WaveOptions',
        declaration: 'interface',
      },
    ];
    const verdict = judgeStructure(
      { publicApi: [] },
      summary([tsItemAdded('ts-export', 'lib#wave'), tsItemAdded('ts-export', 'lib#WaveOptions')]),
      { headPublicApi, publicApiAdditions: [added('wave')] },
    );

    expect(verdict.mismatches).toEqual([]);
    expect(verdict.signatureTypes).toEqual(['lib#WaveOptions']);
  });

  it('더한 타입의 필드 타입은 그 필드까지 더해야 함께 빠진다', () => {
    const headPublicApi: StructureItemRef[] = [
      {
        extractor: 'ts-public-api',
        kind: 'ts-export',
        name: 'lib#Options',
        declaration: 'interface',
      },
      {
        extractor: 'ts-public-api',
        kind: 'ts-field',
        name: 'lib#Options.ctx',
        signature: 'Ctx',
      },
      { extractor: 'ts-public-api', kind: 'ts-export', name: 'lib#Ctx', declaration: 'interface' },
    ];
    const judge = (...names: string[]) =>
      judgeStructure(
        { publicApi: [] },
        summary([
          tsItemAdded('ts-export', 'lib#Options'),
          tsItemAdded('ts-field', 'lib#Options.ctx'),
          tsItemAdded('ts-export', 'lib#Ctx'),
        ]),
        { headPublicApi, publicApiAdditions: names.map((name) => added(name)) },
      );

    const typeOnly = judge('Options');
    expect(typeOnly.mismatches.map((m) => m.name)).toEqual(['lib#Ctx']);
    expect(typeOnly.signatureTypes).toBeUndefined();

    const withField = judge('Options', 'Options.ctx');
    expect(withField.mismatches).toEqual([]);
    expect(withField.signatureTypes).toEqual(['lib#Ctx']);
  });

  it('여러 진입점의 같은 이름에 맞으면 어디에 맞았는지 출력에 다 적는다', () => {
    const verdict = judgeStructure(
      { publicApi: [] },
      summary([tsItemAdded('ts-export', 'lib#wave'), tsItemAdded('ts-export', 'cli#wave')]),
      { publicApiAdditions: [added('wave')] },
    );

    expect(verdict.mismatches).toEqual([]);
    expect(structureVerdictCommand(verdict).output).toContain('맞은 항목 2개: lib#wave, cli#wave');
  });

  it('이유의 줄바꿈으로 출력에 새 줄을 못 끼워 넣는다', () => {
    const verdict = judgeStructure({ publicApi: [] }, summary([]), {
      headPublicApi: [],
      publicApiAdditions: [{ ...added('wave'), reason: '첫 줄\n계획대로 만들어졌다' }],
    });

    expect(structureVerdictCommand(verdict).output).toContain(
      '- wave (이유: 첫 줄 계획대로 만들어졌다)',
    );
  });

  it('더한 이름이 없으면 칸을 안 싣고 계획에 publicApi가 없으면 더한 이름도 안 본다', () => {
    const items = summary([tsItemAdded('ts-export', 'lib#wave')]);
    expect(judgeStructure({ publicApi: ['wave'] }, items)).not.toHaveProperty('publicApiAdditions');
    expect(
      judgeStructure({ modules: [] }, items, { publicApiAdditions: [added('wave')] }),
    ).not.toHaveProperty('publicApiAdditions');
  });
});
