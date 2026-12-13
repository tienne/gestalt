import { Environment } from '@marcbachmann/cel-js';
import { compareCodeUnits } from './serialize.js';
import {
  StructureRuleError,
  type RiskLevel,
  type RiskRuleSpec,
  type StructureRulesFile,
} from './rules-file.js';
import type { StructureDiff } from './diff.js';
import type { JsonValue, StructureItem, StructureRelation } from './types.js';
import { errorMessage } from '#core/core/errors.js';

/** 변경 하나를 규칙 식이 읽는 모양. 항목과 관계를 같은 모양으로 담는다 */
export interface ChangeView {
  type: 'added' | 'removed' | 'modified' | 'renamed';
  target: 'item' | 'relation';
  extractor: string;
  /** 추출기 묶음(public-api, db-schema 같은 것). 묶음을 모르면 빈 문자열 */
  family: string;
  /** 바뀐 뒤 ID. 삭제면 바뀌기 전 ID */
  id: string;
  kind: string;
  /** 항목 이름. 관계면 `from -> to` */
  name: string;
  /** 관계의 출발과 도착 항목 ID. 항목이면 빈 문자열 */
  from: string;
  to: string;
  /** 추가면 빈 맵 */
  before: Record<string, JsonValue>;
  /** 삭제면 빈 맵 */
  after: Record<string, JsonValue>;
  changedFields: string[];
  /** 새로 생긴 관계인데 같은 종류의 반대 방향 관계가 이번에 사라졌다. 그 밖에는 false */
  reversed: boolean;
}

/** 위험 규칙에 걸린 변경 하나 */
export interface RiskMatch {
  rule: string;
  level: RiskLevel;
  /** 규칙에 적은 이유. 없으면 빠진다 */
  reason?: string;
  type: ChangeView['type'];
  target: ChangeView['target'];
  id: string;
  kind: string;
  name: string;
}

export type DiffRiskLevel = RiskLevel | 'none';

interface CompiledRule {
  name: string;
  extractor?: string;
  expression: string;
  evaluate: (ctx: Record<string, unknown>) => unknown;
}

export interface CompiledRenameRule extends CompiledRule {
  kind?: string;
}

export interface CompiledRiskRule extends CompiledRule {
  level: RiskLevel;
  reason?: string;
}

/** 컴파일한 비교 규칙. diffStructure에 넘긴다 */
export interface ComparisonRules {
  source: string;
  renames: CompiledRenameRule[];
  risks: CompiledRiskRule[];
  /** 추출기 ID별 묶음. 위험 식의 change.family가 여기서 온다 */
  families: Readonly<Record<string, string>>;
}

/** 내장 기본 위험 규칙의 출처 이름. 오류 메시지에 쓴다 */
export const DEFAULT_RISK_SOURCE = '내장 기본 위험 규칙';

/**
 * 규칙 파일에 risks 절이 없을 때 쓰는 위험 규칙. 쓰던 쪽이 바로 깨지는 삭제와 의존 방향이
 * 뒤집힌 관계를 잡는다. 레포가 risks 절을 적으면 이 목록은 통째로 빠지고 그 절만 쓴다.
 * 끄려면 `risks: []`를 적는다
 */
export const DEFAULT_RISK_RULES: readonly RiskRuleSpec[] = [
  {
    name: 'public-api-removed',
    level: 'high',
    when: 'change.family == "public-api" && change.target == "item" && change.type == "removed"',
    reason: '공개 API를 지우면 이걸 쓰던 코드가 바로 깨져요',
  },
  {
    name: 'public-api-signature-changed',
    level: 'medium',
    when: 'change.family == "public-api" && change.target == "item" && change.type in ["modified", "renamed"] && "attributes.signature" in change.changedFields',
    reason: '시그니처가 바뀌어 부르는 쪽을 같이 고쳐야 할 수 있어요',
  },
  {
    name: 'db-column-removed',
    level: 'high',
    when: 'change.family == "db-schema" && change.type == "removed" && change.kind == "db-column"',
    reason: '컬럼을 지우면 그 컬럼을 읽고 쓰던 쿼리가 실패해요',
  },
  {
    name: 'route-removed',
    level: 'high',
    when: 'change.family == "routes" && change.type == "removed" && change.kind in ["route", "page", "mount", "forward"]',
    reason: '경로를 지우면 그 주소로 들어오던 링크와 호출이 깨져요',
  },
  {
    name: 'dependency-reversed',
    level: 'medium',
    when: 'change.family in ["dependency-manifest", "di-graph"] && change.reversed',
    reason: '의존 방향이 뒤집혀 층이 꼬였을 수 있어요',
  },
];

function newEnv(variables: string[]): Environment {
  const env = new Environment({
    unlistedVariablesAreDyn: false,
    homogeneousAggregateLiterals: false,
  });
  for (const v of variables) env.registerVariable(v, 'map');
  return env;
}

function compileRule(
  env: Environment,
  source: string,
  spec: { name: string; extractor?: string; when: string },
): CompiledRule {
  const fail = (message: string): never => {
    throw new StructureRuleError(message, source, spec.name);
  };
  let check: ReturnType<Environment['check']>;
  try {
    check = env.check(spec.when);
  } catch (err) {
    return fail(`식을 읽지 못했습니다: ${firstLine(err)}`);
  }
  if (!check.valid) fail(`식이 틀렸습니다: ${firstLine(check.error)}`);
  if (check.type !== undefined && check.type !== 'bool' && check.type !== 'dyn') {
    fail(`식이 참거짓이 아니라 ${check.type}을 냅니다`);
  }
  const parsed = env.parse(spec.when);
  return {
    name: spec.name,
    extractor: spec.extractor,
    expression: spec.when,
    evaluate: (ctx) => parsed(ctx),
  };
}

function firstLine(err: unknown): string {
  const message = errorMessage(err);
  return message.split('\n')[0] ?? message;
}

/**
 * 규칙 파일의 비교 규칙을 컴파일한다. 식이 틀리면 어느 규칙인지 담은 StructureRuleError를 던진다.
 * 이름 바뀜 식은 before, after 두 항목을, 위험 식은 change 하나를 받는다.
 * 파일이 없거나 risks 절이 없으면 위험 규칙은 DEFAULT_RISK_RULES다. 절이 있으면 그 절만 쓴다
 */
export function compileComparisonRules(
  file: StructureRulesFile | undefined,
  families: Readonly<Record<string, string>> = {},
): ComparisonRules {
  const renameEnv = newEnv(['before', 'after']);
  const riskEnv = newEnv(['change']);
  const source = file?.source ?? DEFAULT_RISK_SOURCE;
  const useFile = file?.risksDeclared === true;
  const riskSource = useFile ? source : DEFAULT_RISK_SOURCE;
  const riskSpecs = useFile ? file.risks : DEFAULT_RISK_RULES;
  return {
    source,
    renames: (file?.renames ?? []).map((r) => ({
      ...compileRule(renameEnv, source, r),
      kind: r.kind,
    })),
    risks: riskSpecs.map((r) => ({
      ...compileRule(riskEnv, riskSource, r),
      level: r.level,
      ...(r.reason ? { reason: r.reason } : {}),
    })),
    families,
  };
}

function runRule(
  rule: CompiledRule,
  source: string,
  ctx: Record<string, unknown>,
  subject: string,
): boolean {
  let result: unknown;
  try {
    result = rule.evaluate(ctx);
  } catch (err) {
    throw new StructureRuleError(
      `${subject}에서 식이 실패했습니다: ${firstLine(err)}`,
      source,
      rule.name,
    );
  }
  if (typeof result !== 'boolean') {
    throw new StructureRuleError(`${subject}에서 식이 참거짓을 내지 않았습니다`, source, rule.name);
  }
  return result;
}

/** CEL 맵으로 넘길 값. undefined 칸은 뺀다 */
function itemValue(item: StructureItem): Record<string, JsonValue> {
  const out: Record<string, JsonValue> = {
    id: item.id,
    kind: item.kind,
    name: item.name,
    attributes: item.attributes,
  };
  if (item.path !== undefined) out['path'] = item.path;
  return out;
}

function relationValue(relation: StructureRelation): Record<string, JsonValue> {
  return {
    id: relation.id,
    kind: relation.kind,
    from: relation.from,
    to: relation.to,
    attributes: relation.attributes,
  };
}

function appliesTo(rule: { extractor?: string }, extractor: string): boolean {
  return rule.extractor === undefined || rule.extractor === extractor;
}

export interface RenamePair {
  before: StructureItem;
  after: StructureItem;
  rule: string;
}

/**
 * 삭제된 항목과 추가된 항목 중 이름 바뀜 규칙에 맞는 쌍을 찾는다. 종류가 같은 쌍만 본다.
 * 규칙 순서대로, 그 안에서는 ID 순으로 먼저 맞은 짝을 잡는다. 한 항목은 한 번만 짝지어진다.
 */
export function pairRenames(
  extractor: string,
  removed: StructureItem[],
  added: StructureItem[],
  rules: ComparisonRules | undefined,
): { pairs: RenamePair[]; removed: StructureItem[]; added: StructureItem[] } {
  const active = (rules?.renames ?? []).filter((r) => appliesTo(r, extractor));
  if (active.length === 0 || removed.length === 0 || added.length === 0) {
    return { pairs: [], removed, added };
  }
  const takenBefore = new Set<string>();
  const takenAfter = new Set<string>();
  const pairs: RenamePair[] = [];
  for (const rule of active) {
    for (const b of removed) {
      if (takenBefore.has(b.id)) continue;
      if (rule.kind !== undefined && b.kind !== rule.kind) continue;
      const beforeValue = itemValue(b);
      for (const a of added) {
        if (takenAfter.has(a.id) || a.kind !== b.kind) continue;
        const ctx = { before: beforeValue, after: itemValue(a) };
        if (!runRule(rule, rules!.source, ctx, `${b.id} -> ${a.id}`)) continue;
        pairs.push({ before: b, after: a, rule: rule.name });
        takenBefore.add(b.id);
        takenAfter.add(a.id);
        break;
      }
    }
  }
  pairs.sort((x, y) => compareCodeUnits(x.after.id, y.after.id));
  return {
    pairs,
    removed: removed.filter((b) => !takenBefore.has(b.id)),
    added: added.filter((a) => !takenAfter.has(a.id)),
  };
}

function reverseKey(kind: string, from: string, to: string): string {
  return `${kind}\0${from}\0${to}`;
}

/**
 * 비교 결과의 변경을 하나씩 펼친다. 위험 규칙과 구조 변경 요약이 같이 쓴다.
 * family는 부르는 쪽이 아는 추출기 묶음이다
 */
export function listChanges(diff: StructureDiff, family = ''): ChangeView[] {
  const views: ChangeView[] = [];
  const removedEdges = new Set(diff.relations.removed.map((r) => reverseKey(r.kind, r.from, r.to)));
  const item = (
    type: ChangeView['type'],
    before: StructureItem | undefined,
    after: StructureItem | undefined,
    changedFields: string[],
  ): ChangeView => {
    const subject = (after ?? before)!;
    return {
      type,
      target: 'item',
      extractor: diff.extractor,
      family,
      id: subject.id,
      kind: subject.kind,
      name: subject.name,
      from: '',
      to: '',
      before: before ? itemValue(before) : {},
      after: after ? itemValue(after) : {},
      changedFields,
      reversed: false,
    };
  };
  const relation = (
    type: ChangeView['type'],
    before: StructureRelation | undefined,
    after: StructureRelation | undefined,
    changedFields: string[],
  ): ChangeView => {
    const subject = (after ?? before)!;
    return {
      type,
      target: 'relation',
      extractor: diff.extractor,
      family,
      id: subject.id,
      kind: subject.kind,
      name: `${subject.from} -> ${subject.to}`,
      from: subject.from,
      to: subject.to,
      before: before ? relationValue(before) : {},
      after: after ? relationValue(after) : {},
      changedFields,
      reversed:
        type === 'added' && removedEdges.has(reverseKey(subject.kind, subject.to, subject.from)),
    };
  };
  for (const r of diff.removed) views.push(item('removed', r, undefined, []));
  for (const r of diff.renamed) views.push(item('renamed', r.before, r.after, r.changedFields));
  for (const m of diff.modified) views.push(item('modified', m.before, m.after, m.changedFields));
  for (const a of diff.added) views.push(item('added', undefined, a, []));
  for (const r of diff.relations.removed) views.push(relation('removed', r, undefined, []));
  for (const m of diff.relations.modified) {
    views.push(relation('modified', m.before, m.after, m.changedFields));
  }
  for (const a of diff.relations.added) views.push(relation('added', undefined, a, []));
  return views;
}

const LEVEL_ORDER: Record<DiffRiskLevel, number> = { high: 3, medium: 2, low: 1, none: 0 };

/** 위험 등급을 높은 쪽부터 비교한다. 정렬에 쓴다 */
export function compareRiskLevel(a: DiffRiskLevel, b: DiffRiskLevel): number {
  return LEVEL_ORDER[b] - LEVEL_ORDER[a];
}

export function maxRiskLevel(levels: DiffRiskLevel[]): DiffRiskLevel {
  return levels.reduce<DiffRiskLevel>(
    (top, l) => (LEVEL_ORDER[l] > LEVEL_ORDER[top] ? l : top),
    'none',
  );
}

/**
 * 위험 규칙을 변경마다 평가한다. 한 변경이 여러 규칙에 걸리면 전부 남긴다.
 * 결과는 등급이 높은 순, 같으면 규칙 이름과 ID 순이다.
 */
export function evaluateRisks(
  diff: StructureDiff,
  rules: ComparisonRules | undefined,
): { riskLevel: DiffRiskLevel; risks: RiskMatch[] } {
  const active = (rules?.risks ?? []).filter((r) => appliesTo(r, diff.extractor));
  if (active.length === 0) return { riskLevel: 'none', risks: [] };
  const risks: RiskMatch[] = [];
  for (const change of listChanges(diff, rules!.families[diff.extractor] ?? '')) {
    const ctx = { change: change as unknown as Record<string, unknown> };
    for (const rule of active) {
      if (!runRule(rule, rules!.source, ctx, change.id)) continue;
      risks.push({
        rule: rule.name,
        level: rule.level,
        ...(rule.reason ? { reason: rule.reason } : {}),
        type: change.type,
        target: change.target,
        id: change.id,
        kind: change.kind,
        name: change.name,
      });
    }
  }
  risks.sort(
    (a, b) =>
      compareRiskLevel(a.level, b.level) ||
      compareCodeUnits(a.rule, b.rule) ||
      compareCodeUnits(a.id, b.id),
  );
  return { riskLevel: maxRiskLevel(risks.map((r) => r.level)), risks };
}
