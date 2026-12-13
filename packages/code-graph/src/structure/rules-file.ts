import { parse as parseYaml } from 'yaml';
import type { RepoSource } from './repo-source.js';
import { errorMessage } from '#core/core/errors.js';

/**
 * 레포에 두는 구조 규칙 파일. 비교 규칙(이름 바뀜, 위험 변경)과 의존 금지 규칙을 한 파일에 적는다.
 * 스냅샷과 같은 디렉토리에 둔다. 둘 다 커밋 대상이라서다.
 */
export const DEFAULT_RULES_PATH = '.gestalt-structure/rules.yaml';

export const RISK_LEVELS = ['high', 'medium', 'low'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

/** 이름만 바뀐 같은 항목으로 볼 조건. when은 before, after 두 항목을 받는 CEL 식이다 */
export interface RenameRuleSpec {
  name: string;
  extractor?: string;
  kind?: string;
  when: string;
}

/** 위험 변경 조건. when은 change 하나를 받는 CEL 식이다 */
export interface RiskRuleSpec {
  name: string;
  level: RiskLevel;
  extractor?: string;
  when: string;
  /** 왜 위험한지 한 줄. 구조 그림과 diff 출력에 규칙 이름 대신 보인다 */
  reason?: string;
}

/** from에 맞는 항목이 to에 맞는 항목에 관계로 닿으면 안 된다 */
export interface ForbiddenRuleSpec {
  name: string;
  extractor?: string;
  /** 따라갈 관계 종류. 비우면 모든 관계 */
  relation?: string;
  /** 항목 이름이나 ID에 맞추는 글롭 */
  from: string;
  to: string;
  /** false면 직접 관계만 본다. 기본 true */
  transitive?: boolean;
  /** 위반을 설명하는 한 줄 */
  message?: string;
}

export interface StructureRulesFile {
  /** 읽은 파일 경로. 오류 메시지에 쓴다 */
  source: string;
  renames: RenameRuleSpec[];
  risks: RiskRuleSpec[];
  /**
   * 파일에 risks 절이 있었는지. 있으면 내장 기본 위험 규칙을 통째로 이 절로 바꾼다.
   * 빈 목록(`risks: []`)도 절이 있는 것이라 기본 규칙이 꺼진다
   */
  risksDeclared: boolean;
  forbidden: ForbiddenRuleSpec[];
}

/** 규칙 파일이나 규칙 식이 틀렸다. rule에 어느 규칙인지 담는다 */
export class StructureRuleError extends Error {
  constructor(
    message: string,
    readonly source: string,
    readonly rule?: string,
  ) {
    super(rule ? `${source}의 규칙 ${rule}: ${message}` : `${source}: ${message}`);
    this.name = 'StructureRuleError';
  }
}

export function emptyRulesFile(source = DEFAULT_RULES_PATH): StructureRulesFile {
  return { source, renames: [], risks: [], risksDeclared: false, forbidden: [] };
}

type Raw = Record<string, unknown>;

const SECTIONS = ['renames', 'risks', 'forbidden'] as const;

function isRecord(v: unknown): v is Raw {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function ruleLabel(entry: unknown, section: string, index: number): string {
  return isRecord(entry) && typeof entry['name'] === 'string' && entry['name'] !== ''
    ? entry['name']
    : `${section}[${index}]`;
}

function readString(
  entry: Raw,
  key: string,
  ctx: { source: string; rule: string },
  required: boolean,
): string | undefined {
  const v = entry[key];
  if (v === undefined || v === null) {
    if (required) throw new StructureRuleError(`${key} 칸이 없습니다`, ctx.source, ctx.rule);
    return undefined;
  }
  if (typeof v !== 'string' || v.trim() === '') {
    throw new StructureRuleError(`${key}는 비지 않은 문자열이어야 합니다`, ctx.source, ctx.rule);
  }
  return v;
}

function assertKnownKeys(entry: Raw, allowed: string[], ctx: { source: string; rule: string }) {
  const unknown = Object.keys(entry).filter((k) => !allowed.includes(k));
  if (unknown.length > 0) {
    throw new StructureRuleError(`모르는 칸 ${unknown.join(', ')}`, ctx.source, ctx.rule);
  }
}

function sectionEntries(doc: Raw, section: string, source: string): Raw[] {
  const list = doc[section];
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw new StructureRuleError(`${section}는 목록이어야 합니다`, source);
  return list.map((entry, i) => {
    if (!isRecord(entry)) {
      throw new StructureRuleError('규칙은 맵이어야 합니다', source, `${section}[${i}]`);
    }
    return entry;
  });
}

function assertUniqueNames(rules: { name: string }[], section: string, source: string): void {
  const seen = new Set<string>();
  for (const r of rules) {
    if (seen.has(r.name)) {
      throw new StructureRuleError(`${section}에 같은 이름이 둘 있습니다`, source, r.name);
    }
    seen.add(r.name);
  }
}

/**
 * 규칙 파일 본문을 읽어 칸을 검사한다. CEL 식 자체는 여기서 보지 않는다.
 * 식 검사는 comparison-rules의 compile이 한다.
 */
export function parseRulesFile(text: string, source = DEFAULT_RULES_PATH): StructureRulesFile {
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch (err) {
    throw new StructureRuleError(`YAML을 읽지 못했습니다: ${errorMessage(err)}`, source);
  }
  if (doc === null || doc === undefined) return emptyRulesFile(source);
  if (!isRecord(doc)) throw new StructureRuleError('최상위는 맵이어야 합니다', source);
  const unknownSections = Object.keys(doc).filter(
    (k) => !(SECTIONS as readonly string[]).includes(k) && k !== 'version',
  );
  if (unknownSections.length > 0) {
    throw new StructureRuleError(`모르는 절 ${unknownSections.join(', ')}`, source);
  }
  if (doc['version'] !== undefined && doc['version'] !== 1) {
    throw new StructureRuleError('version은 1만 받습니다', source);
  }

  const renames = sectionEntries(doc, 'renames', source).map((entry, i): RenameRuleSpec => {
    const ctx = { source, rule: ruleLabel(entry, 'renames', i) };
    assertKnownKeys(entry, ['name', 'extractor', 'kind', 'when'], ctx);
    return {
      name: readString(entry, 'name', ctx, true)!,
      extractor: readString(entry, 'extractor', ctx, false),
      kind: readString(entry, 'kind', ctx, false),
      when: readString(entry, 'when', ctx, true)!,
    };
  });

  const risks = sectionEntries(doc, 'risks', source).map((entry, i): RiskRuleSpec => {
    const ctx = { source, rule: ruleLabel(entry, 'risks', i) };
    assertKnownKeys(entry, ['name', 'level', 'extractor', 'when', 'reason'], ctx);
    const level = readString(entry, 'level', ctx, true)!;
    if (!(RISK_LEVELS as readonly string[]).includes(level)) {
      throw new StructureRuleError(
        `level은 ${RISK_LEVELS.join(', ')} 중 하나여야 합니다`,
        source,
        ctx.rule,
      );
    }
    return {
      name: readString(entry, 'name', ctx, true)!,
      level: level as RiskLevel,
      extractor: readString(entry, 'extractor', ctx, false),
      when: readString(entry, 'when', ctx, true)!,
      reason: readString(entry, 'reason', ctx, false),
    };
  });

  const forbidden = sectionEntries(doc, 'forbidden', source).map((entry, i): ForbiddenRuleSpec => {
    const ctx = { source, rule: ruleLabel(entry, 'forbidden', i) };
    assertKnownKeys(
      entry,
      ['name', 'extractor', 'relation', 'from', 'to', 'transitive', 'message'],
      ctx,
    );
    const transitive = entry['transitive'];
    if (transitive !== undefined && typeof transitive !== 'boolean') {
      throw new StructureRuleError('transitive는 true나 false여야 합니다', source, ctx.rule);
    }
    return {
      name: readString(entry, 'name', ctx, true)!,
      extractor: readString(entry, 'extractor', ctx, false),
      relation: readString(entry, 'relation', ctx, false),
      from: readString(entry, 'from', ctx, true)!,
      to: readString(entry, 'to', ctx, true)!,
      transitive: transitive ?? true,
      message: readString(entry, 'message', ctx, false),
    };
  });

  assertUniqueNames(renames, 'renames', source);
  assertUniqueNames(risks, 'risks', source);
  assertUniqueNames(forbidden, 'forbidden', source);
  return {
    source,
    renames,
    risks,
    risksDeclared: doc['risks'] !== undefined && doc['risks'] !== null,
    forbidden,
  };
}

/** 시점 하나에서 규칙 파일을 읽는다. 파일이 없으면 undefined다 */
export function loadRulesFile(
  source: RepoSource,
  path = DEFAULT_RULES_PATH,
): StructureRulesFile | undefined {
  const text = source.readFile(path);
  if (text === undefined) return undefined;
  return parseRulesFile(text, path);
}
