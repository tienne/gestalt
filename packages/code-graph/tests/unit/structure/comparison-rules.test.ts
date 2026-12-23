import { describe, expect, it } from 'vitest';
import { compileComparisonRules } from '#code-graph/structure/comparison-rules.js';
import { diffStructure, isEmptyDiff } from '#code-graph/structure/diff.js';
import {
  parseRulesFile,
  StructureRuleError,
  type StructureRulesFile,
} from '#code-graph/structure/rules-file.js';
import { normalizeDocument } from '#code-graph/structure/serialize.js';
import { relationId, stableId } from '#code-graph/structure/stable-id.js';
import type {
  ExtractedStructure,
  StructureItem,
  StructureRelation,
} from '#code-graph/structure/types.js';

function exp(entry: string, name: string, signature: string): StructureItem {
  return {
    id: stableId('ts-export', entry, name),
    kind: 'ts-export',
    name,
    attributes: { kind: 'function', signature },
  };
}

function uses(from: StructureItem, to: StructureItem): StructureRelation {
  return {
    id: relationId('uses', from.id, to.id),
    kind: 'uses',
    from: from.id,
    to: to.id,
    attributes: {},
  };
}

function doc(raw: Partial<ExtractedStructure>) {
  return normalizeDocument('ts-public-api', {
    items: raw.items ?? [],
    relations: raw.relations ?? [],
  });
}

function rules(yaml: string) {
  return compileComparisonRules(parseRulesFile(yaml, 'rules.yaml'));
}

const RENAME_SAME_SIGNATURE = `
renames:
  - name: same-signature
    kind: ts-export
    when: before.attributes == after.attributes
`;

describe('이름 바뀜 규칙', () => {
  it('규칙이 없으면 이름만 바뀐 항목이 삭제와 추가 둘로 나온다', () => {
    const before = doc({ items: [exp('lib', 'formatDate', '(d: Date) => string')] });
    const after = doc({ items: [exp('lib', 'formatDay', '(d: Date) => string')] });

    const diff = diffStructure(before, after);

    expect(diff.added).toHaveLength(1);
    expect(diff.removed).toHaveLength(1);
    expect(diff.renamed).toEqual([]);
  });

  it('규칙에 맞으면 삭제와 추가 대신 renamed 하나로 낸다', () => {
    const before = doc({ items: [exp('lib', 'formatDate', '(d: Date) => string')] });
    const after = doc({ items: [exp('lib', 'formatDay', '(d: Date) => string')] });

    const diff = diffStructure(before, after, rules(RENAME_SAME_SIGNATURE));

    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
    expect(diff.renamed).toHaveLength(1);
    expect(diff.renamed[0]).toMatchObject({
      id: 'ts-export:lib#formatDay',
      rule: 'same-signature',
      changedFields: ['name'],
    });
    expect(diff.renamed[0]!.before.id).toBe('ts-export:lib#formatDate');
    expect(isEmptyDiff(diff)).toBe(false);
  });

  it('규칙에 안 맞는 쌍은 그대로 삭제와 추가다', () => {
    const before = doc({ items: [exp('lib', 'formatDate', '(d: Date) => string')] });
    const after = doc({ items: [exp('lib', 'formatDay', '(d: Date, tz: string) => string')] });

    const diff = diffStructure(before, after, rules(RENAME_SAME_SIGNATURE));

    expect(diff.renamed).toEqual([]);
    expect(diff.added).toHaveLength(1);
    expect(diff.removed).toHaveLength(1);
  });

  it('이름 바뀐 항목을 가리키던 관계는 새 ID로 옮겨 적어 관계 변경이 생기지 않는다', () => {
    const caller = exp('lib', 'main', '() => void');
    const oldFn = exp('lib', 'formatDate', '(d: Date) => string');
    const newFn = exp('lib', 'formatDay', '(d: Date) => string');
    const before = doc({ items: [caller, oldFn], relations: [uses(caller, oldFn)] });
    const after = doc({ items: [caller, newFn], relations: [uses(caller, newFn)] });

    const diff = diffStructure(before, after, rules(RENAME_SAME_SIGNATURE));

    expect(diff.renamed).toHaveLength(1);
    expect(diff.relations.added).toEqual([]);
    expect(diff.relations.removed).toEqual([]);
  });

  it('kind나 extractor가 다른 규칙은 걸리지 않는다', () => {
    const before = doc({ items: [exp('lib', 'a', 'x')] });
    const after = doc({ items: [exp('lib', 'b', 'x')] });
    const yaml = `
renames:
  - name: other-kind
    kind: gha-job
    when: "true"
  - name: other-extractor
    extractor: github-actions
    when: "true"
`;

    expect(diffStructure(before, after, rules(yaml)).renamed).toEqual([]);
  });
});

const RISKS = `
risks:
  - name: public-api-removed
    level: high
    extractor: ts-public-api
    when: change.type == "removed" && change.kind == "ts-export"
  - name: signature-changed
    level: medium
    when: change.type == "modified" && "attributes.signature" in change.changedFields
  - name: anything-added
    level: low
    when: change.type == "added"
`;

describe('위험 변경 규칙', () => {
  it('걸린 변경을 등급 높은 순으로 달고 diff에 가장 높은 등급을 단다', () => {
    const before = doc({
      items: [exp('lib', 'gone', 'x'), exp('lib', 'keep', '(a: number) => void')],
    });
    const after = doc({
      items: [exp('lib', 'keep', '(a: string) => void'), exp('lib', 'fresh', 'y')],
    });

    const diff = diffStructure(before, after, rules(RISKS));

    expect(diff.riskLevel).toBe('high');
    expect(diff.risks.map((r) => [r.level, r.rule, r.id])).toEqual([
      ['high', 'public-api-removed', 'ts-export:lib#gone'],
      ['medium', 'signature-changed', 'ts-export:lib#keep'],
      ['low', 'anything-added', 'ts-export:lib#fresh'],
    ]);
  });

  it('규칙이 없거나 안 걸리면 none이다', () => {
    const before = doc({ items: [exp('lib', 'keep', 'x')] });
    const after = doc({ items: [exp('lib', 'keep', 'x')] });

    expect(diffStructure(before, after).riskLevel).toBe('none');
    expect(diffStructure(before, after, rules(RISKS)).risks).toEqual([]);
  });

  it('이름 바뀜은 renamed 종류로 위험 규칙에 들어간다', () => {
    const before = doc({ items: [exp('lib', 'formatDate', 'x')] });
    const after = doc({ items: [exp('lib', 'formatDay', 'x')] });
    const yaml = `${RENAME_SAME_SIGNATURE}
risks:
  - name: renamed-export
    level: medium
    when: change.type == "renamed" && change.before.name != change.after.name
`;

    const diff = diffStructure(before, after, rules(yaml));

    expect(diff.risks).toEqual([
      {
        rule: 'renamed-export',
        level: 'medium',
        type: 'renamed',
        target: 'item',
        id: 'ts-export:lib#formatDay',
        kind: 'ts-export',
        name: 'formatDay',
      },
    ]);
  });
});

describe('내장 기본 위험 규칙', () => {
  const item = (kind: string, ...keys: string[]): StructureItem => ({
    id: stableId(kind, ...keys),
    kind,
    name: keys.join('.'),
    attributes: {},
  });
  const edge = (kind: string, from: StructureItem, to: StructureItem): StructureRelation => ({
    id: relationId(kind, from.id, to.id),
    kind,
    from: from.id,
    to: to.id,
    attributes: {},
  });
  const of = (extractor: string, raw: Partial<ExtractedStructure>) =>
    normalizeDocument(extractor, { items: raw.items ?? [], relations: raw.relations ?? [] });
  const FAMILIES = {
    'ts-public-api': 'public-api',
    'prisma-schema': 'db-schema',
    'rails-routes': 'routes',
    'workspace-deps': 'dependency-manifest',
  };
  const defaults = compileComparisonRules(undefined, FAMILIES);

  it('파일이 없으면 공개 API 삭제와 시그니처 변경, DB 칸 삭제, 라우트 삭제, 의존 방향 역전을 잡는다', () => {
    const api = diffStructure(
      of('ts-public-api', { items: [exp('lib', 'gone', 'x'), exp('lib', 'keep', 'x')] }),
      of('ts-public-api', { items: [exp('lib', 'keep', 'y'), exp('lib', 'fresh', 'z')] }),
      defaults,
    );
    expect(api.risks.map((r) => `${r.level} ${r.rule} ${r.id}`)).toEqual([
      'high public-api-removed ts-export:lib#gone',
      'medium public-api-signature-changed ts-export:lib#keep',
    ]);
    expect(api.risks.every((r) => (r.reason ?? '').length > 0)).toBe(true);

    const users = item('db-table', 'users');
    const email = item('db-column', 'users', 'email');
    const db = diffStructure(
      of('prisma-schema', { items: [users, email] }),
      of('prisma-schema', { items: [users] }),
      defaults,
    );
    expect(db.risks.map((r) => r.rule)).toEqual(['db-column-removed']);

    const route = item('route', 'GET /users');
    const unresolved = item('unresolved', 'config/routes.rb');
    const routes = diffStructure(
      of('rails-routes', { items: [route, unresolved] }),
      of('rails-routes', {}),
      defaults,
    );
    expect(routes.risks.map((r) => `${r.rule} ${r.id}`)).toEqual([`route-removed ${route.id}`]);

    const core = item('package', 'core');
    const app = item('package', 'app');
    const deps = diffStructure(
      of('workspace-deps', { items: [core, app], relations: [edge('depends-on', app, core)] }),
      of('workspace-deps', { items: [core, app], relations: [edge('depends-on', core, app)] }),
      defaults,
    );
    expect(deps.riskLevel).toBe('medium');
    expect(deps.risks.map((r) => `${r.rule} ${r.type} ${r.target}`)).toEqual([
      'dependency-reversed added relation',
    ]);
  });

  it('묶음을 모르는 추출기에는 걸리지 않는다', () => {
    const diff = diffStructure(
      of('ts-public-api', { items: [exp('lib', 'gone', 'x')] }),
      of('ts-public-api', {}),
      compileComparisonRules(undefined),
    );
    expect(diff.risks).toEqual([]);
  });

  it('risks 절이 없는 규칙 파일은 기본 규칙을 그대로 쓴다', () => {
    const compiled = compileComparisonRules(
      parseRulesFile(RENAME_SAME_SIGNATURE, 'rules.yaml'),
      FAMILIES,
    );
    expect(compiled.risks.map((r) => r.name)).toEqual([
      'public-api-removed',
      'public-api-signature-changed',
      'db-column-removed',
      'route-removed',
      'dependency-reversed',
    ]);
  });

  it('규칙 파일의 reason을 위험 결과에 싣는다', () => {
    const own = compileComparisonRules(
      parseRulesFile(
        'risks:\n  - name: gone\n    level: high\n    reason: 쓰던 쪽이 깨져요\n    when: change.type == "removed"\n',
        'rules.yaml',
      ),
      FAMILIES,
    );
    const diff = diffStructure(
      of('ts-public-api', { items: [exp('lib', 'gone', 'x')] }),
      of('ts-public-api', {}),
      own,
    );
    expect(diff.risks.map((r) => `${r.rule} ${r.reason}`)).toEqual(['gone 쓰던 쪽이 깨져요']);
  });

  it('risks 절이 있으면 기본 규칙을 통째로 바꾸고 빈 목록이면 위험 규칙이 없다', () => {
    const own = compileComparisonRules(
      parseRulesFile(
        'risks:\n  - name: mine\n    level: low\n    when: change.type == "added"\n',
        'rules.yaml',
      ),
      FAMILIES,
    );
    expect(own.risks.map((r) => r.name)).toEqual(['mine']);
    expect(own.risks[0]!.reason).toBeUndefined();
    const removed = diffStructure(
      of('ts-public-api', { items: [exp('lib', 'gone', 'x')] }),
      of('ts-public-api', {}),
      own,
    );
    expect(removed.risks).toEqual([]);

    const off = compileComparisonRules(parseRulesFile('risks: []\n', 'rules.yaml'), FAMILIES);
    expect(off.risks).toEqual([]);
  });
});

describe('규칙 오류', () => {
  function errorOf(fn: () => unknown): StructureRuleError {
    try {
      fn();
    } catch (err) {
      if (err instanceof StructureRuleError) return err;
      throw err;
    }
    throw new Error('던지지 않았습니다');
  }

  it('식 문법이 틀리면 어느 규칙인지 알린다', () => {
    const err = errorOf(() =>
      rules(`
renames:
  - name: broken-syntax
    when: before.name ==
`),
    );

    expect(err.rule).toBe('broken-syntax');
    expect(err.message).toContain('broken-syntax');
  });

  it('모르는 변수를 쓰면 어느 규칙인지 알린다', () => {
    const err = errorOf(() =>
      rules(`
risks:
  - name: unknown-var
    level: high
    when: item.kind == "x"
`),
    );

    expect(err.rule).toBe('unknown-var');
    expect(err.message).toMatch(/item/);
  });

  it('참거짓이 아닌 식은 컴파일 때 막는다', () => {
    const err = errorOf(() =>
      rules(`
risks:
  - name: not-bool
    level: low
    when: "1 + 2"
`),
    );

    expect(err.rule).toBe('not-bool');
  });

  it('평가 중에 실패하면 규칙과 변경 ID를 같이 알린다', () => {
    const compiled = rules(`
risks:
  - name: missing-key
    level: low
    when: change.after.attributes.nope == "x"
`);
    const before = doc({ items: [] });
    const after = doc({ items: [exp('lib', 'fresh', 'y')] });

    const err = errorOf(() => diffStructure(before, after, compiled));

    expect(err.rule).toBe('missing-key');
    expect(err.message).toContain('ts-export:lib#fresh');
  });

  it('칸 검사 오류도 규칙 이름이나 위치를 담는다', () => {
    expect(
      errorOf(() =>
        parseRulesFile('risks:\n  - name: bad-level\n    level: urgent\n    when: "true"\n'),
      ).rule,
    ).toBe('bad-level');
    expect(errorOf(() => parseRulesFile('renames:\n  - when: "true"\n')).rule).toBe('renames[0]');
    expect(errorOf(() => parseRulesFile('nope: []\n')).message).toContain('nope');
    expect(
      errorOf(() =>
        parseRulesFile(
          'renames:\n  - name: dup\n    when: "true"\n  - name: dup\n    when: "false"\n',
        ),
      ).rule,
    ).toBe('dup');
  });

  it('빈 파일은 규칙 없음이다', () => {
    const file: StructureRulesFile = parseRulesFile('', 'rules.yaml');
    expect(file).toEqual({
      source: 'rules.yaml',
      renames: [],
      risks: [],
      risksDeclared: false,
      forbidden: [],
      sensitivePaths: [],
    });
  });
});
