import type {
  StructureChangeSummary,
  StructureSummaryCategory,
  StructureSummaryEntry,
  StructureSummaryViolation,
} from '#core/core/structure-summary.js';
import {
  compareRiskLevel,
  listChanges,
  maxRiskLevel,
  type ChangeView,
  type DiffRiskLevel,
} from './comparison-rules.js';
import type { StructureDiff } from './diff.js';
import type { Extractor, ExtractorFamily } from './extractor.js';
import type { ExtractionReport } from './report.js';
import { compareCodeUnits } from './serialize.js';
import type { StructureRuleViolation } from './structure-rules.js';
import type { StructureDocument } from './types.js';

export interface StructureSummaryInput {
  base: string;
  head: string;
  diffs: StructureDiff[];
  /** 추출기 ID별 묶음. 모르는 추출기는 나머지로 간다 */
  families: Readonly<Record<string, ExtractorFamily>>;
  /** 두 시점의 추출 리포트. 건너뛴 추출기, 경고와 오류를 합쳐 싣는다 */
  reports: ExtractionReport[];
  /** 이번 변경으로 새로 생긴 위반. newViolations 결과를 넘긴다 */
  violations?: StructureRuleViolation[];
  /** 두 시점의 구조 문서. 관계 양 끝을 ID 대신 항목 이름으로 적는 데 쓴다 */
  documents?: StructureDocument[];
}

const DEPENDENCY_FAMILIES: ReadonlySet<ExtractorFamily> = new Set([
  'dependency-manifest',
  'di-graph',
]);

/** 같은 위험 등급 안에서 삭제, 이름 바뀜, 수정, 추가 순으로 놓는다. 깨지는 쪽이 위다 */
const CHANGE_ORDER: Record<ChangeView['type'], number> = {
  removed: 0,
  renamed: 1,
  modified: 2,
  added: 3,
};

export function familiesOf(extractors: readonly Extractor[]): Record<string, ExtractorFamily> {
  return Object.fromEntries(extractors.map((ex) => [ex.id, ex.family]));
}

/**
 * 바뀌어도 쓰던 쪽이 안 깨지는 칸. description은 설명 글이다. fields는 MCP 도구의 입력 칸
 * 이름 목록인데 칸 하나하나가 따로 항목으로 잡혀서 칸을 지우면 그 항목 삭제가 깨짐으로 뜬다.
 * optional은 여기 없다. 선택 필드를 필수로 바꾸면 안 넘기던 쪽이 깨지고 필수를 선택으로 바꿔도
 * 그 값을 읽던 쪽이 깨질 수 있어서 둘 다 깨짐으로 본다
 */
const NON_BREAKING_FIELDS: ReadonlySet<string> = new Set([
  'attributes.description',
  'attributes.fields',
]);

/** 새로 생긴 항목이 필수 칸인지. ts-field와 mcp-input-field처럼 optional 속성을 단 항목만 본다 */
function addsRequiredField(change: ChangeView): boolean {
  const attributes = change.after['attributes'];
  return (
    typeof attributes === 'object' &&
    attributes !== null &&
    !Array.isArray(attributes) &&
    attributes['optional'] === false
  );
}

/**
 * 이번 비교에서 새로 생긴 부모(MCP 도구, 인터페이스) 아래에 같이 생긴 칸의 ID. 부모가 새것이면
 * 그 칸을 안 넘기던 쪽이 아직 없어서 필수 칸이어도 깨짐이 아니다
 */
function fieldsOfAddedParents(diff: StructureDiff): Set<string> {
  const added = new Set(diff.added.map((item) => item.id));
  return new Set(
    diff.relations.added
      .filter((r) => r.kind === 'has-field' && added.has(r.from))
      .map((r) => r.to),
  );
}

/**
 * 쓰던 쪽이 깨지는 변경인지. 새로 생긴 건 안 깨지는데 있던 부모에 필수 필드가 새로 생기면 그 값을
 * 안 넘기던 쪽이 깨진다. 지운 건 다 깨진다. 필드 하나를 지우면 그 필드 항목 삭제로 나온다
 */
function breaksCallers(change: ChangeView, newParentFields: ReadonlySet<string>): boolean {
  if (change.type === 'added') {
    return change.target === 'item' && addsRequiredField(change) && !newParentFields.has(change.id);
  }
  if (change.type !== 'modified' || change.changedFields.length === 0) return true;
  return change.changedFields.some((f) => !NON_BREAKING_FIELDS.has(f));
}

/**
 * 변경 하나가 어느 절에 들어가는지 고른다. 공개 API 묶음에서 있던 걸 지우거나 바꾸거나 필수
 * 필드를 더하면 쓰던 쪽이 깨질 수 있어 공개 API 깨짐으로 본다. 그 밖에 새로 생긴 것(선택 필드 포함)과
 * 설명만 바뀐 건 안 깨지므로 나머지다.
 * 의존 묶음은 관계(누가 누구에 기대는지)가 바뀔 때만 의존 방향 변화로 본다
 */
function categorize(
  change: ChangeView,
  family: ExtractorFamily | undefined,
  newParentFields: ReadonlySet<string>,
): StructureSummaryCategory {
  if (family === 'public-api' && breaksCallers(change, newParentFields)) return 'public-api';
  if (family !== undefined && DEPENDENCY_FAMILIES.has(family) && change.target === 'relation') {
    return 'dependency';
  }
  return 'other';
}

function riskKey(type: string, target: string, id: string): string {
  return `${type}\0${target}\0${id}`;
}

function toEntry(
  change: ChangeView,
  category: StructureSummaryCategory,
  risk: { level: DiffRiskLevel; rules: string[] } | undefined,
  nameOf: (id: string) => string,
  family: ExtractorFamily | undefined,
): StructureSummaryEntry {
  const previousName =
    change.type === 'renamed' && typeof change.before.name === 'string'
      ? change.before.name
      : undefined;
  const entry: StructureSummaryEntry = {
    category,
    extractor: change.extractor,
    change: change.type,
    target: change.target,
    id: change.id,
    kind: change.kind,
    name: change.name,
    changedFields: change.changedFields,
    riskRules: risk?.rules ?? [],
  };
  if (family !== undefined) entry.family = family;
  const path = change.after['path'] ?? change.before['path'];
  if (change.target === 'item' && typeof path === 'string') entry.path = path;
  if (change.target === 'relation') {
    entry.from = nameOf(change.from);
    entry.to = nameOf(change.to);
    entry.name = `${entry.from} -> ${entry.to}`;
  }
  if (previousName !== undefined) entry.previousName = previousName;
  if (risk && risk.level !== 'none') entry.risk = risk.level;
  return entry;
}

function compareEntries(a: StructureSummaryEntry, b: StructureSummaryEntry): number {
  return (
    compareRiskLevel(a.risk ?? 'none', b.risk ?? 'none') ||
    CHANGE_ORDER[a.change] - CHANGE_ORDER[b.change] ||
    compareCodeUnits(a.extractor, b.extractor) ||
    compareCodeUnits(a.id, b.id)
  );
}

function toSummaryViolation(v: StructureRuleViolation): StructureSummaryViolation {
  const out: StructureSummaryViolation = {
    rule: v.rule,
    extractor: v.extractor,
    path: v.path.map((p) => p.name),
    direct: v.direct,
  };
  if (v.message !== undefined) out.message = v.message;
  return out;
}

function uniqueBy<T>(list: T[], key: (x: T) => string): T[] {
  const seen = new Map<string, T>();
  for (const x of list) if (!seen.has(key(x))) seen.set(key(x), x);
  return [...seen.values()];
}

/**
 * 비교 결과를 구조 변경 요약으로 묶는다. 추출기 종류와 상관없이 listChanges로 펼친 변경을
 * 묶음(family)만 보고 나눈다. 위험 규칙에 걸린 변경은 절 안에서 위로 올린다
 */
export function buildStructureChangeSummary(input: StructureSummaryInput): StructureChangeSummary {
  const sections: Record<StructureSummaryCategory, StructureSummaryEntry[]> = {
    'public-api': [],
    dependency: [],
    other: [],
  };
  const names = new Map<string, string>();
  for (const doc of input.documents ?? []) {
    for (const item of doc.items) names.set(`${doc.extractor}\0${item.id}`, item.name);
  }
  for (const diff of input.diffs) {
    for (const item of [...diff.added, ...diff.removed]) {
      names.set(`${diff.extractor}\0${item.id}`, item.name);
    }
    const nameOf = (id: string) => names.get(`${diff.extractor}\0${id}`) ?? id;
    const risks = new Map<string, { level: DiffRiskLevel; rules: string[] }>();
    for (const r of diff.risks) {
      const key = riskKey(r.type, r.target, r.id);
      const prev = risks.get(key) ?? { level: 'none' as DiffRiskLevel, rules: [] };
      risks.set(key, {
        level: maxRiskLevel([prev.level, r.level]),
        rules: [...prev.rules, r.rule],
      });
    }
    const family = input.families[diff.extractor];
    const newParentFields = fieldsOfAddedParents(diff);
    for (const change of listChanges(diff)) {
      const category = categorize(change, family, newParentFields);
      const risk = risks.get(riskKey(change.type, change.target, change.id));
      sections[category].push(toEntry(change, category, risk, nameOf, family));
    }
  }
  for (const list of Object.values(sections)) list.sort(compareEntries);

  const violations = (input.violations ?? []).map(toSummaryViolation);
  const riskLevel = maxRiskLevel(input.diffs.map((d) => d.riskLevel));
  const total = sections['public-api'].length + sections.dependency.length + sections.other.length;
  const extractors = [
    ...new Set([
      ...input.diffs.map((d) => d.extractor),
      ...input.reports.flatMap((r) => r.ran.map((x) => x.id)),
    ]),
  ].sort(compareCodeUnits);

  return {
    status: total > 0 || violations.length > 0 ? 'changed' : 'unchanged',
    base: input.base,
    head: input.head,
    riskLevel,
    publicApi: sections['public-api'],
    dependency: sections.dependency,
    other: sections.other,
    violations,
    extractors,
    skipped: uniqueBy(
      input.reports.flatMap((r) => r.skipped),
      (s) => `${s.id}\0${s.reason}`,
    ),
    warnings: uniqueBy(
      input.reports.flatMap((r) => r.warnings),
      (w) => `${w.id}\0${w.message}`,
    ),
    errors: uniqueBy(
      input.reports.flatMap((r) => r.errors),
      (e) => `${e.id}\0${e.message}`,
    ),
  };
}
