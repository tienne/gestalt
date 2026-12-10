import { compareCodeUnits } from './serialize.js';
import type { ForbiddenRuleSpec } from './rules-file.js';
import type { StructureDocument, StructureItem } from './types.js';

/**
 * 의존 금지 규칙 검사. "A는 B에 의존하면 안 된다"를 import가 아닌 구조 종류의 관계에 건다.
 * 워크스페이스 패키지 의존, CI 잡 needs처럼 추출기가 낸 관계라면 종류와 상관없이 같은 방식으로 본다.
 *
 * 소스 파일 사이의 import 경계는 eslint-rules/module-boundaries.js가 맡는다. 여기에 다시 적지 않는다.
 */

export interface ViolationStep {
  id: string;
  name: string;
}

export interface StructureRuleViolation {
  rule: string;
  extractor: string;
  message?: string;
  from: ViolationStep;
  to: ViolationStep;
  /** 관계 하나로 바로 닿으면 true, 다른 항목을 거쳐 닿으면 false */
  direct: boolean;
  /** from에서 to까지 거친 항목. 양 끝을 포함한다. 가장 짧은 길 하나만 싣는다 */
  path: ViolationStep[];
  /** path의 이웃한 두 항목 사이 관계 종류. path보다 하나 짧다 */
  relations: string[];
}

const patternCache = new Map<string, RegExp>();

/** 항목 이름에 맞추는 글롭. `*`는 슬래시까지 아무거나, `?`는 한 글자다 */
function namePattern(glob: string): RegExp {
  const cached = patternCache.get(glob);
  if (cached) return cached;
  let source = '';
  for (const ch of glob) {
    if (ch === '*') source += '.*';
    else if (ch === '?') source += '.';
    else source += ch.replace(/[.+^$()|[\]\\{}]/g, '\\$&');
  }
  const re = new RegExp(`^${source}$`);
  patternCache.set(glob, re);
  return re;
}

function matches(item: StructureItem, glob: string): boolean {
  const re = namePattern(glob);
  return re.test(item.name) || re.test(item.id);
}

function step(item: StructureItem): ViolationStep {
  return { id: item.id, name: item.name };
}

interface Edge {
  to: string;
  kind: string;
}

function adjacency(doc: StructureDocument, relation: string | undefined): Map<string, Edge[]> {
  const out = new Map<string, Edge[]>();
  const relations = [...doc.relations].sort((a, b) => compareCodeUnits(a.id, b.id));
  for (const r of relations) {
    if (relation !== undefined && r.kind !== relation) continue;
    const list = out.get(r.from) ?? [];
    list.push({ to: r.to, kind: r.kind });
    out.set(r.from, list);
  }
  return out;
}

interface Reached {
  /** 가장 짧은 길에서 바로 앞 항목과 그 관계 종류 */
  prev: string | undefined;
  kind: string | undefined;
}

/** from 하나에서 너비 우선으로 닿는 항목을 모은다. 같은 깊이면 관계 ID 순으로 먼저 닿은 길을 쓴다 */
function reach(
  start: string,
  edges: Map<string, Edge[]>,
  transitive: boolean,
): Map<string, Reached> {
  const seen = new Map<string, Reached>([[start, { prev: undefined, kind: undefined }]]);
  let frontier = [start];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const e of edges.get(id) ?? []) {
        if (seen.has(e.to)) continue;
        seen.set(e.to, { prev: id, kind: e.kind });
        next.push(e.to);
      }
    }
    if (!transitive) break;
    frontier = next;
  }
  seen.delete(start);
  return seen;
}

function walkBack(
  target: string,
  reached: Map<string, Reached>,
  byId: Map<string, StructureItem>,
): { path: ViolationStep[]; relations: string[] } {
  const ids: string[] = [];
  const kinds: string[] = [];
  let cur: string | undefined = target;
  while (cur !== undefined) {
    ids.push(cur);
    const r = reached.get(cur);
    if (!r) break;
    if (r.kind !== undefined) kinds.push(r.kind);
    cur = r.prev;
  }
  ids.reverse();
  kinds.reverse();
  return {
    path: ids.map((id) => {
      const item = byId.get(id);
      return item ? step(item) : { id, name: id };
    }),
    relations: kinds,
  };
}

function checkRule(doc: StructureDocument, rule: ForbiddenRuleSpec): StructureRuleViolation[] {
  const byId = new Map(doc.items.map((i) => [i.id, i]));
  const sources = doc.items.filter((i) => matches(i, rule.from));
  if (sources.length === 0) return [];
  const targets = new Set(doc.items.filter((i) => matches(i, rule.to)).map((i) => i.id));
  if (targets.size === 0) return [];
  const edges = adjacency(doc, rule.relation);
  const transitive = rule.transitive ?? true;
  const violations: StructureRuleViolation[] = [];
  for (const source of sources) {
    const reached = reach(source.id, edges, transitive);
    const hits = [...reached.keys()].filter((id) => targets.has(id)).sort(compareCodeUnits);
    for (const hit of hits) {
      const { path, relations } = walkBack(hit, reached, byId);
      violations.push({
        rule: rule.name,
        extractor: doc.extractor,
        ...(rule.message ? { message: rule.message } : {}),
        from: step(source),
        to: path[path.length - 1]!,
        direct: relations.length === 1,
        path,
        relations,
      });
    }
  }
  return violations;
}

/**
 * 문서들에 의존 금지 규칙을 건다. 규칙에 extractor가 있으면 그 추출기 문서에만 건다.
 * 결과는 규칙 이름, 추출기, from ID, to ID 순이다.
 */
export function checkStructureRules(
  documents: StructureDocument[],
  rules: ForbiddenRuleSpec[],
): StructureRuleViolation[] {
  const violations: StructureRuleViolation[] = [];
  for (const rule of rules) {
    for (const doc of documents) {
      if (rule.extractor !== undefined && rule.extractor !== doc.extractor) continue;
      violations.push(...checkRule(doc, rule));
    }
  }
  return violations.sort(
    (a, b) =>
      compareCodeUnits(a.rule, b.rule) ||
      compareCodeUnits(a.extractor, b.extractor) ||
      compareCodeUnits(a.from.id, b.from.id) ||
      compareCodeUnits(a.to.id, b.to.id),
  );
}

/** 위반 하나를 가리키는 열쇠. 두 시점 사이에 새로 생긴 위반을 가를 때 쓴다 */
export function violationKey(v: StructureRuleViolation): string {
  return `${v.rule}\0${v.extractor}\0${v.from.id}\0${v.to.id}`;
}

/** head에만 있는 위반. base에서 이미 있던 위반은 이번 변경이 만든 게 아니다 */
export function newViolations(
  base: StructureRuleViolation[],
  head: StructureRuleViolation[],
): StructureRuleViolation[] {
  const before = new Set(base.map(violationKey));
  return head.filter((v) => !before.has(violationKey(v)));
}

/** 위반 한 줄. `규칙: A -> B -> C (간접)` 꼴이다 */
export function formatViolation(v: StructureRuleViolation): string {
  const chain = v.path.map((p) => p.name).join(' -> ');
  const how = v.direct ? '직접' : '간접';
  const message = v.message ? ` — ${v.message}` : '';
  return `${v.rule} [${v.extractor}]: ${chain} (${how})${message}`;
}
