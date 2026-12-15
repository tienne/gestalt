/**
 * 구조 변경 요약의 모양과 마크다운 렌더.
 *
 * 요약은 code-graph가 만들고 리뷰 리포트(engine)와 local-pr 리포트가 맨 위에 그린다.
 * engine과 local-pr은 code-graph를 import하지 못하므로 셋이 같이 아는 core에 모양을 둔다.
 */

export type StructureSummaryCategory = 'public-api' | 'dependency' | 'other';
export type StructureSummaryRiskLevel = 'high' | 'medium' | 'low';
export type StructureSummaryChange = 'added' | 'removed' | 'modified' | 'renamed';

export interface StructureSummaryEntry {
  category: StructureSummaryCategory;
  extractor: string;
  /** 추출기 묶음(public-api, dependency-manifest 등). 모르는 추출기면 없다 */
  family?: string;
  change: StructureSummaryChange;
  target: 'item' | 'relation';
  id: string;
  kind: string;
  /** 항목 이름. 관계면 `출발 -> 도착` 이름 */
  name: string;
  /**
   * 항목이 있는 파일(레포 루트 기준, `/` 구분). 삭제면 지우기 전 자리다.
   * 추출기가 위치를 안 남긴 항목과 관계면 없다
   */
  path?: string;
  /** 관계의 출발과 도착 항목 이름. 문서에서 못 찾으면 ID다. 항목이면 없다 */
  from?: string;
  to?: string;
  /** 이름 바뀜이면 바뀌기 전 이름 */
  previousName?: string;
  changedFields: string[];
  /** 위험 규칙에 걸렸으면 그중 가장 높은 등급 */
  risk?: StructureSummaryRiskLevel;
  riskRules: string[];
}

export interface StructureSummaryViolation {
  rule: string;
  extractor: string;
  /** from에서 to까지 거친 항목 이름 */
  path: string[];
  direct: boolean;
  message?: string;
}

export interface StructureChangeSummary {
  status: 'changed' | 'unchanged';
  /** 비교한 두 시점. 커밋 sha나 `worktree` */
  base: string;
  head: string;
  riskLevel: StructureSummaryRiskLevel | 'none';
  /** 공개 API 깨짐. 공개 API 묶음 추출기의 삭제, 이름 바뀜, 수정 */
  publicApi: StructureSummaryEntry[];
  /** 의존 방향 변화. 의존 묶음 추출기의 관계 추가와 삭제 */
  dependency: StructureSummaryEntry[];
  other: StructureSummaryEntry[];
  /** 이번 변경으로 새로 생긴 의존 금지 규칙 위반 */
  violations: StructureSummaryViolation[];
  /** 비교에 쓴 추출기 */
  extractors: string[];
  /** 신뢰가 없거나 툴체인이 없어 건너뛴 추출기. 추출 리포트 칸을 그대로 싣는다 */
  skipped: { id: string; reason: string; detail?: string }[];
  warnings: { id: string; message: string }[];
  errors: { id: string; message: string }[];
}

const CHANGE_LABEL: Record<StructureSummaryChange, string> = {
  removed: '삭제',
  renamed: '이름 바뀜',
  modified: '수정',
  added: '추가',
};

/** 절마다 싣는 줄 수. 넘치면 개수만 적는다 */
export const STRUCTURE_SUMMARY_SECTION_LIMIT = 20;

export function structureSummaryChangeCount(summary: StructureChangeSummary): number {
  return summary.publicApi.length + summary.dependency.length + summary.other.length;
}

/** 요약 맨 위 한 줄. `위험 high, 공개 API 깨짐 2, 의존 방향 변화 1, 나머지 3, 규칙 위반 1` 꼴이다 */
export function structureSummaryHeadline(summary: StructureChangeSummary): string {
  if (summary.status === 'unchanged') return '구조 변경 없음';
  const parts = [
    ...(summary.riskLevel === 'none' ? [] : [`위험 ${summary.riskLevel}`]),
    `공개 API 깨짐 ${summary.publicApi.length}`,
    `의존 방향 변화 ${summary.dependency.length}`,
    `나머지 ${summary.other.length}`,
    ...(summary.violations.length > 0 ? [`규칙 위반 ${summary.violations.length}`] : []),
  ];
  return parts.join(', ');
}

export function formatStructureEntry(entry: StructureSummaryEntry): string {
  const risk = entry.risk ? `[${entry.risk}] ` : '';
  const name =
    entry.change === 'renamed' && entry.previousName && entry.previousName !== entry.name
      ? `\`${entry.previousName}\` → \`${entry.name}\``
      : `\`${entry.name}\``;
  const fields =
    entry.change === 'modified' && entry.changedFields.length > 0
      ? ` 바뀐 칸 ${entry.changedFields.join(', ')}`
      : '';
  const rules = entry.riskRules.length > 0 ? ` 규칙 ${entry.riskRules.join(', ')}` : '';
  return `${risk}${CHANGE_LABEL[entry.change]} ${name} (${entry.extractor}, ${entry.kind})${fields}${rules}`;
}

export function formatStructureViolation(v: StructureSummaryViolation): string {
  const how = v.direct ? '직접' : '간접';
  const message = v.message ? ` — ${v.message}` : '';
  return `${v.rule} (${v.extractor}): ${v.path.join(' -> ')} (${how})${message}`;
}

export interface StructureSummarySection {
  title: string;
  /** limit까지 자른 줄. 넘친 수는 hidden에 있다 */
  lines: string[];
  hidden: number;
}

/**
 * 리포트에 그릴 절. 공개 API 깨짐, 의존 방향 변화, 규칙 위반, 나머지 순이고 빈 절은 뺀다.
 * 마크다운 리포트와 로컬 PR 웹 화면이 같은 순서와 같은 줄을 쓰려고 둔다
 */
export function structureSummarySections(
  summary: StructureChangeSummary,
  limit = STRUCTURE_SUMMARY_SECTION_LIMIT,
): StructureSummarySection[] {
  if (summary.status !== 'changed') return [];
  const all: Array<[string, string[]]> = [
    ['공개 API 깨짐', summary.publicApi.map(formatStructureEntry)],
    ['의존 방향 변화', summary.dependency.map(formatStructureEntry)],
    ['규칙 위반', summary.violations.map(formatStructureViolation)],
    ['나머지', summary.other.map(formatStructureEntry)],
  ];
  return all
    .filter(([, lines]) => lines.length > 0)
    .map(([title, lines]) => ({
      title,
      lines: lines.slice(0, limit),
      hidden: Math.max(0, lines.length - limit),
    }));
}

/** 요약 머리 줄. 변경이 없으면 그 사실을, 있으면 위험 등급과 절별 수를 base와 head와 함께 적는다 */
const FULL_SHA = /^[0-9a-f]{40}$/;
const SHORT_SHA_LENGTH = 10;

/** 40자 SHA는 git log처럼 앞부분만 보인다. 브랜치 이름이나 worktree는 그대로 둔다 */
export function shortStructureRef(ref: string): string {
  return FULL_SHA.test(ref) ? ref.slice(0, SHORT_SHA_LENGTH) : ref;
}

export function structureSummaryTitleLine(summary: StructureChangeSummary): string {
  const range = `(${shortStructureRef(summary.base)} → ${shortStructureRef(summary.head)})`;
  return summary.status === 'unchanged'
    ? `변경 없음 ${range}`
    : `${structureSummaryHeadline(summary)} ${range}`;
}

/** 건너뛴 추출기, 경고와 오류 줄. 변경이 없어도 적는다. 안 본 구조가 있다는 사실이라서다 */
export function structureSummaryNotes(summary: StructureChangeSummary): string[] {
  const notes: string[] = [];
  if (summary.skipped.length > 0) {
    notes.push(
      `건너뛴 추출기: ${summary.skipped
        .map((s) => `${s.id}(${s.reason}${s.detail ? `: ${s.detail}` : ''})`)
        .join(', ')}`,
    );
  }
  for (const w of summary.warnings) notes.push(`경고 ${w.id}: ${w.message}`);
  for (const e of summary.errors) notes.push(`오류 ${e.id}: ${e.message}`);
  return notes;
}

export interface StructureProjectionLink {
  extractor: string;
  /** PNG로 그리는 CLI 줄 */
  render: string;
  /** Blick 화면에 여는 MCP 호출 줄 */
  open: string;
}

/**
 * 바뀐 추출기마다 그림을 그리는 명령 줄과 Blick에 여는 호출 줄. 리뷰어가 요약을 읽다 바로 그림으로
 * 넘어가게 맨 위에 붙인다. head가 작업 트리면 두 줄 모두 head를 빼서 작업 트리를 그리게 둔다
 */
export function structureProjectionLinks(
  summary: StructureChangeSummary,
): StructureProjectionLink[] {
  if (summary.status === 'unchanged') return [];
  const changed = new Set(
    [...summary.publicApi, ...summary.dependency, ...summary.other, ...summary.violations].map(
      (e) => e.extractor,
    ),
  );
  const base = shortStructureRef(summary.base);
  const head = summary.head === 'worktree' ? undefined : shortStructureRef(summary.head);
  return summary.extractors
    .filter((id) => changed.has(id))
    .map((extractor) => ({
      extractor,
      render: `gestalt structure render ${extractor} --base ${base}${head ? ` --head ${head}` : ''}`,
      open: `ges_blick ${JSON.stringify({ action: 'open_projection', extractor, base, ...(head ? { head } : {}) })}`,
    }));
}

/**
 * 리포트 맨 위에 붙이는 마크다운 절. 공개 API 깨짐, 의존 방향 변화, 규칙 위반, 나머지 순이다.
 * 절 안에서는 위험 규칙에 걸린 변경이 위에 온다(요약을 만들 때 이미 그 순서다).
 */
export function formatStructureSummaryMarkdown(
  summary: StructureChangeSummary,
  opts: { heading?: string; limit?: number } = {},
): string {
  const heading = opts.heading ?? '## 구조 변경 요약';
  const limit = opts.limit ?? STRUCTURE_SUMMARY_SECTION_LIMIT;
  const lines = [heading, '', structureSummaryTitleLine(summary), ''];
  const links = structureProjectionLinks(summary);
  if (links.length > 0) {
    lines.push('그림으로 보기', '');
    for (const l of links) lines.push(`- \`${l.render}\``, `  - \`${l.open}\``);
    lines.push('');
  }
  for (const sec of structureSummarySections(summary, limit)) {
    lines.push(`### ${sec.title}`, '', ...sec.lines.map((l) => `- ${l}`));
    if (sec.hidden > 0) lines.push(`- 외 ${sec.hidden}개`);
    lines.push('');
  }
  const notes = structureSummaryNotes(summary);
  if (notes.length > 0) lines.push(...notes.map((n) => `> ${n}`), '');
  return lines.join('\n').trimEnd() + '\n';
}
