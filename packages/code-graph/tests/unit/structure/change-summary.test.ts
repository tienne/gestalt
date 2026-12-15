import { afterEach, describe, expect, it } from 'vitest';
import {
  formatStructureSummaryMarkdown,
  structureSummaryTitleLine,
  structureSummaryHeadline,
} from '#core/core/structure-summary.js';
import { buildStructureChangeSummary } from '#code-graph/structure/change-summary.js';
import { tsPublicApiExtractor } from '#code-graph/structure/extractors/ts-public-api.js';
import { RULES_ERROR_ID, summarizeStructureChanges } from '#code-graph/structure/summarize.js';
import { compileComparisonRules } from '#code-graph/structure/comparison-rules.js';
import { diffStructure } from '#code-graph/structure/diff.js';
import { emptyReport, type ExtractionReport } from '#code-graph/structure/report.js';
import { parseRulesFile } from '#code-graph/structure/rules-file.js';
import { normalizeDocument } from '#code-graph/structure/serialize.js';
import { relationId, stableId } from '#code-graph/structure/stable-id.js';
import type { StructureRuleViolation } from '#code-graph/structure/structure-rules.js';
import type { StructureItem, StructureRelation } from '#code-graph/structure/types.js';
import {
  cleanupTempRepos,
  commitAll,
  initGitRepo,
  makeTempRepo,
  writeFiles,
} from '../../helpers/structure-repo.js';

function exp(name: string, signature: string): StructureItem {
  return {
    id: stableId('ts-export', 'lib', name),
    kind: 'ts-export',
    name,
    attributes: { kind: 'function', signature },
  };
}

function pkg(name: string): StructureItem {
  return { id: stableId('package', name), kind: 'package', name, attributes: {} };
}

function dep(from: StructureItem, to: StructureItem): StructureRelation {
  return {
    id: relationId('depends-on', from.id, to.id),
    kind: 'depends-on',
    from: from.id,
    to: to.id,
    attributes: {},
  };
}

function doc(extractor: string, items: StructureItem[], relations: StructureRelation[] = []) {
  return normalizeDocument(extractor, { items, relations });
}

const FAMILIES = {
  'ts-public-api': 'public-api',
  'workspace-deps': 'dependency-manifest',
  'plugin-assets': 'generic',
} as const;

const RULES = compileComparisonRules(
  parseRulesFile(
    `
renames:
  - name: same-signature
    kind: ts-export
    when: before.attributes == after.attributes
risks:
  - name: export-signature-changed
    level: high
    extractor: ts-public-api
    when: change.type == "modified" && "attributes.signature" in change.changedFields
  - name: new-package-dependency
    level: medium
    extractor: workspace-deps
    when: change.type == "added" && change.target == "relation"
`,
    'rules.yaml',
  ),
);

function reports(...extra: Partial<ExtractionReport>[]): ExtractionReport[] {
  return extra.map((e, i) => ({ ...emptyReport(i === 0 ? 'base' : 'head'), ...e }));
}

describe('buildStructureChangeSummary', () => {
  const core = pkg('@x/core');
  const util = pkg('@x/util');
  const app = pkg('@x/app');

  const api = diffStructure(
    doc('ts-public-api', [
      exp('formatDate', '(d: Date) => string'),
      exp('parse', '(s: string) => number'),
      exp('legacy', '() => void'),
    ]),
    doc('ts-public-api', [
      exp('formatDay', '(d: Date) => string'),
      exp('parse', '(s: string, radix: number) => number'),
      exp('fresh', '() => Promise<void>'),
    ]),
    RULES,
  );
  const deps = diffStructure(
    doc('workspace-deps', [core, util, app], [dep(app, util)]),
    doc('workspace-deps', [core, util, app, pkg('@x/new')], [dep(app, core), dep(core, util)]),
    RULES,
  );
  const assets = diffStructure(
    doc('plugin-assets', [pkg('skill-a')]),
    doc('plugin-assets', [pkg('skill-a'), pkg('skill-b')]),
    RULES,
  );

  it('공개 API 깨짐, 의존 방향 변화, 나머지로 나누고 위험에 걸린 변경을 위로 올린다', () => {
    const summary = buildStructureChangeSummary({
      base: 'abc1234',
      head: 'worktree',
      diffs: [api, deps, assets],
      families: FAMILIES,
      reports: reports({}, {}),
      documents: [doc('workspace-deps', [core, util, app])],
    });

    expect(summary.status).toBe('changed');
    expect(summary.riskLevel).toBe('high');
    expect(summary.publicApi.map((e) => [e.change, e.name, e.risk ?? null])).toEqual([
      ['modified', 'parse', 'high'],
      ['removed', 'legacy', null],
      ['renamed', 'formatDay', null],
    ]);
    expect(summary.publicApi[0]!.riskRules).toEqual(['export-signature-changed']);
    expect(summary.publicApi[2]!.previousName).toBe('formatDate');

    expect(summary.dependency.map((e) => [e.change, e.name, e.risk ?? null])).toEqual([
      ['added', '@x/app -> @x/core', 'medium'],
      ['added', '@x/core -> @x/util', 'medium'],
      ['removed', '@x/app -> @x/util', null],
    ]);
    expect(summary.dependency[0]).toMatchObject({ from: '@x/app', to: '@x/core' });

    // 새 공개 API, 새 패키지 항목, 일반 묶음 변경은 나머지다
    expect(summary.other.map((e) => [e.extractor, e.change, e.name])).toEqual([
      ['plugin-assets', 'added', 'skill-b'],
      ['ts-public-api', 'added', 'fresh'],
      ['workspace-deps', 'added', '@x/new'],
    ]);
  });

  it('바뀐 게 없으면 변경 없음이고 건너뛴 추출기와 경고는 리포트 칸을 그대로 싣는다', () => {
    const same = diffStructure(
      doc('ts-public-api', [exp('a', '() => void')]),
      doc('ts-public-api', [exp('a', '() => void')]),
    );
    const summary = buildStructureChangeSummary({
      base: 'abc1234',
      head: 'def5678',
      diffs: [same],
      families: FAMILIES,
      reports: reports(
        {
          skipped: [{ id: 'go-api', reason: 'untrusted' }],
          warnings: [{ id: 'go-api', message: 'go 1.21 미만' }],
        },
        {
          skipped: [
            { id: 'go-api', reason: 'untrusted' },
            { id: 'prisma', reason: 'toolchain-missing', detail: 'prisma 없음' },
          ],
          errors: [{ id: 'routes', message: '파싱 실패' }],
        },
      ),
    });

    expect(summary.status).toBe('unchanged');
    expect(summary.riskLevel).toBe('none');
    expect(summary.skipped).toEqual([
      { id: 'go-api', reason: 'untrusted' },
      { id: 'prisma', reason: 'toolchain-missing', detail: 'prisma 없음' },
    ]);
    expect(summary.warnings).toEqual([{ id: 'go-api', message: 'go 1.21 미만' }]);
    expect(summary.errors).toEqual([{ id: 'routes', message: '파싱 실패' }]);

    const md = formatStructureSummaryMarkdown(summary);
    expect(md).toContain('변경 없음 (abc1234 → def5678)');
    expect(md).toContain(
      '건너뛴 추출기: go-api(untrusted), prisma(toolchain-missing: prisma 없음)',
    );
    expect(md).toContain('오류 routes: 파싱 실패');
  });

  it('항목에는 추출기가 남긴 파일 경로를 싣고 삭제면 지우기 전 경로, 관계와 경로 없는 항목은 비운다', () => {
    const at = (item: StructureItem, path: string): StructureItem => ({ ...item, path });
    const summary = buildStructureChangeSummary({
      base: 'a',
      head: 'b',
      diffs: [
        diffStructure(
          doc('ts-public-api', [
            at(exp('legacy', '() => void'), 'src/old.ts'),
            at(exp('parse', '(s: string) => number'), 'src/parse.ts'),
          ]),
          doc('ts-public-api', [
            at(exp('parse', '(s: string, radix: number) => number'), 'src/parse.ts'),
            at(exp('fresh', '() => void'), 'src/fresh.ts'),
            exp('nowhere', '() => void'),
          ]),
        ),
        diffStructure(
          doc('workspace-deps', [at(core, 'packages/core/package.json'), app]),
          doc('workspace-deps', [at(core, 'packages/core/package.json'), app], [dep(app, core)]),
        ),
      ],
      families: FAMILIES,
      reports: reports({}, {}),
    });
    const paths = Object.fromEntries(
      [...summary.publicApi, ...summary.dependency, ...summary.other].map((e) => [
        e.target === 'relation' ? 'relation' : e.name,
        e.path ?? null,
      ]),
    );
    expect(paths).toEqual({
      legacy: 'src/old.ts',
      parse: 'src/parse.ts',
      fresh: 'src/fresh.ts',
      nowhere: null,
      relation: null,
    });
  });

  it('제목 줄은 40자 SHA를 앞 10자로 줄이고 브랜치 이름은 그대로 둔다', () => {
    const summary = buildStructureChangeSummary({
      base: '188ff794ed897deeb1cab57c0492c066baf91d24',
      head: 'feature/x',
      diffs: [],
      families: FAMILIES,
      reports: reports({}, {}),
    });
    expect(structureSummaryTitleLine(summary)).toBe('변경 없음 (188ff794ed → feature/x)');
  });

  it('MCP 도구의 설명이나 입력 칸 목록만 바뀌면 깨짐이 아니라 나머지로 둔다', () => {
    const tool = (description: string, fields: string[], extra: Record<string, string> = {}) =>
      doc('mcp-tools', [
        {
          id: stableId('mcp-tool', 'ges_x'),
          kind: 'mcp-tool',
          name: 'ges_x',
          attributes: { description, fields, ...extra },
        },
      ]);
    const families = { 'mcp-tools': 'public-api' } as const;
    const docOnly = buildStructureChangeSummary({
      base: 'a',
      head: 'b',
      diffs: [diffStructure(tool('예전 설명', ['action']), tool('새 설명', ['action', 'reader']))],
      families,
      reports: reports({}, {}),
    });
    expect(docOnly.publicApi).toEqual([]);
    expect(docOnly.other.map((e) => e.name)).toEqual(['ges_x']);

    const mixed = buildStructureChangeSummary({
      base: 'a',
      head: 'b',
      diffs: [
        diffStructure(tool('설명', ['action']), tool('설명 바뀜', ['action'], { mode: 'x' })),
      ],
      families,
      reports: reports({}, {}),
    });
    expect(mixed.publicApi.map((e) => e.name)).toEqual(['ges_x']);
  });

  it('선택 필드 추가는 나머지, 필수 필드 추가와 삭제, 선택에서 필수로 바뀐 건 공개 API 깨짐이다', () => {
    const field = (name: string, optional: boolean): StructureItem => ({
      id: stableId('ts-field', 'lib', 'Options', name),
      kind: 'ts-field',
      name: `lib#Options.${name}`,
      attributes: {
        kind: 'property',
        optional,
        readonly: false,
        signature: `${name}${optional ? '?' : ''}: string`,
      },
    });
    const families = { 'ts-public-api': 'public-api' } as const;
    const summarize = (before: StructureItem[], after: StructureItem[]) =>
      buildStructureChangeSummary({
        base: 'a',
        head: 'b',
        diffs: [diffStructure(doc('ts-public-api', before), doc('ts-public-api', after))],
        families,
        reports: reports({}, {}),
      });

    const optionalAdded = summarize([field('a', false)], [field('a', false), field('b', true)]);
    expect(optionalAdded.publicApi).toEqual([]);
    expect(optionalAdded.other.map((e) => e.name)).toEqual(['lib#Options.b']);

    const requiredAdded = summarize([field('a', false)], [field('a', false), field('b', false)]);
    expect(requiredAdded.publicApi.map((e) => `${e.change} ${e.name}`)).toEqual([
      'added lib#Options.b',
    ]);

    const removed = summarize([field('a', false), field('b', true)], [field('a', false)]);
    expect(removed.publicApi.map((e) => `${e.change} ${e.name}`)).toEqual([
      'removed lib#Options.b',
    ]);

    const tightened = summarize([field('a', true)], [field('a', false)]);
    expect(tightened.publicApi.map((e) => `${e.change} ${e.name}`)).toEqual([
      'modified lib#Options.a',
    ]);
  });

  it('이번 비교에서 새로 생긴 도구나 인터페이스 아래의 필수 칸 추가는 깨짐이 아니다', () => {
    const parentItem = (kind: string, name: string): StructureItem => ({
      id: stableId(kind, name),
      kind,
      name,
      attributes: {},
    });
    const requiredField = (kind: string, parent: string, field: string): StructureItem => ({
      id: stableId(kind, parent, field),
      kind,
      name: `${parent}#${field}`,
      attributes: { type: 'string', optional: false },
    });
    const hasField = (from: StructureItem, to: StructureItem): StructureRelation => ({
      id: relationId('has-field', from.id, to.id),
      kind: 'has-field',
      from: from.id,
      to: to.id,
      attributes: {},
    });
    const summarize = (
      extractor: string,
      before: StructureItem[],
      beforeRelations: StructureRelation[],
      after: StructureItem[],
      afterRelations: StructureRelation[],
    ) =>
      buildStructureChangeSummary({
        base: 'a',
        head: 'b',
        diffs: [
          diffStructure(
            doc(extractor, before, beforeRelations),
            doc(extractor, after, afterRelations),
          ),
        ],
        families: { [extractor]: 'public-api' },
        reports: reports({}, {}),
      });

    const oldTool = parentItem('mcp-tool', 'ges_old');
    const oldField = requiredField('mcp-input-field', 'ges_old', 'action');
    const newTool = parentItem('mcp-tool', 'ges_new');
    const newField = requiredField('mcp-input-field', 'ges_new', 'action');
    const grownField = requiredField('mcp-input-field', 'ges_old', 'mode');
    const tools = summarize(
      'mcp-tools',
      [oldTool, oldField],
      [hasField(oldTool, oldField)],
      [oldTool, oldField, grownField, newTool, newField],
      [hasField(oldTool, oldField), hasField(oldTool, grownField), hasField(newTool, newField)],
    );
    expect(tools.publicApi.map((e) => `${e.change} ${e.name}`)).toEqual(['added ges_old#mode']);
    expect(tools.other.map((e) => `${e.change} ${e.name}`)).toContain('added ges_new#action');

    const newInterface = parentItem('ts-export', 'lib#NewOptions');
    const newIfaceField = requiredField('ts-field', 'lib#NewOptions', 'a');
    const iface = summarize(
      'ts-public-api',
      [],
      [],
      [newInterface, newIfaceField],
      [hasField(newInterface, newIfaceField)],
    );
    expect(iface.publicApi).toEqual([]);
    expect(iface.other.map((e) => `${e.change} ${e.name}`)).toContain('added lib#NewOptions#a');
  });

  it('구조 변경이 없어도 새 규칙 위반이 있으면 바뀐 것으로 본다', () => {
    const violation: StructureRuleViolation = {
      rule: 'core-stays-leaf',
      extractor: 'workspace-deps',
      message: 'core는 아무것도 기대면 안 된다',
      from: { id: core.id, name: '@x/core' },
      to: { id: app.id, name: '@x/app' },
      direct: false,
      path: [
        { id: core.id, name: '@x/core' },
        { id: util.id, name: '@x/util' },
        { id: app.id, name: '@x/app' },
      ],
      relations: ['depends-on', 'depends-on'],
    };
    const summary = buildStructureChangeSummary({
      base: 'a',
      head: 'b',
      diffs: [],
      families: FAMILIES,
      reports: [],
      violations: [violation],
    });

    expect(summary.status).toBe('changed');
    expect(structureSummaryHeadline(summary)).toBe(
      '공개 API 깨짐 0, 의존 방향 변화 0, 나머지 0, 규칙 위반 1',
    );
    expect(formatStructureSummaryMarkdown(summary)).toContain(
      'core-stays-leaf (workspace-deps): @x/core -> @x/util -> @x/app (간접) — core는 아무것도 기대면 안 된다',
    );
  });

  it('마크다운은 공개 API 깨짐, 의존 방향 변화, 나머지 순이고 넘치는 줄은 개수로 줄인다', () => {
    const summary = buildStructureChangeSummary({
      base: 'abc1234',
      head: 'worktree',
      diffs: [api, deps, assets],
      families: FAMILIES,
      reports: [],
    });
    const md = formatStructureSummaryMarkdown(summary, { limit: 2 });

    expect(md.startsWith('## 구조 변경 요약\n')).toBe(true);
    expect(md).toContain('위험 high, 공개 API 깨짐 3, 의존 방향 변화 3, 나머지 3');
    const order = ['### 공개 API 깨짐', '### 의존 방향 변화', '### 나머지'].map((h) =>
      md.indexOf(h),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(md).toContain(
      '- [high] 수정 `parse` (ts-public-api, ts-export) 바뀐 칸 attributes.signature 규칙 export-signature-changed',
    );
    expect(md).toContain('- 외 1개');
    expect(formatStructureSummaryMarkdown(summary)).toContain(
      '- 이름 바뀜 `formatDate` → `formatDay` (ts-public-api, ts-export)',
    );
  });
});

describe('summarizeStructureChanges의 기본 위험 규칙', () => {
  afterEach(cleanupTempRepos);

  async function removeExport(rules?: string) {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'solo', main: './dist/index.js' }),
      'src/index.ts': 'export function keep(): void {}\nexport function gone(): void {}\n',
    });
    initGitRepo(root);
    const base = commitAll(root, 'base');
    writeFiles(root, { 'src/index.ts': 'export function keep(): void {}\n' });
    if (rules !== undefined) writeFiles(root, { '.gestalt-structure/rules.yaml': rules });
    const summary = await summarizeStructureChanges(root, {
      base,
      extractors: [tsPublicApiExtractor],
    });
    return summary!;
  }

  it('규칙 파일이 없어도 공개 API 삭제를 high로 잡는다', async () => {
    const summary = await removeExport();
    expect(summary.riskLevel).toBe('high');
    expect(summary.publicApi.find((e) => e.id === 'ts-export:solo#gone')).toMatchObject({
      target: 'item',
      risk: 'high',
      riskRules: ['public-api-removed'],
    });
  });

  it('규칙 파일이 깨지면 기본 위험 규칙만 걸고 오류를 싣는다', async () => {
    const summary = await removeExport('risks:\n  - name: bad\n    level: high\n    when: nope(\n');
    expect(summary.errors.map((e) => e.id)).toContain(RULES_ERROR_ID);
    expect(summary.publicApi.find((e) => e.id === 'ts-export:solo#gone')?.riskRules).toEqual([
      'public-api-removed',
    ]);
  });
});
