import type { PlannedStructure, StructuralCommandResult } from '#core/core/types.js';
import type {
  StructureChangeSummary,
  StructureSummaryEntry,
} from '#core/core/structure-summary.js';

export type StructureMismatchKind =
  | 'unplanned-public-api'
  | 'missing-public-api'
  | 'unplanned-module'
  | 'missing-module'
  | 'unplanned-dependency'
  | 'reversed-dependency';

export interface StructureMismatch {
  kind: StructureMismatchKind;
  /** 어긋난 항목 이름. 의존이면 `from -> to` */
  name: string;
  /** 비교 결과에서 찾은 항목의 추출기. 계획에만 있고 안 만들어진 항목이면 없다 */
  extractor?: string;
}

export interface StructureVerdict {
  passed: boolean;
  mismatches: StructureMismatch[];
  /** 대조한 계획 칸. 계획에서 비운 칸은 안 본다 */
  checked: (keyof PlannedStructure)[];
  base: string;
  head: string;
}

/** 구조 검사 결과에 끼워 넣는 줄 이름. 명령 대조(findCommandMismatches)는 이 줄을 넣기 전에 끝난다 */
export const STRUCTURE_VERDICT_COMMAND = 'structure-verdict';

const MODULE_FAMILY = 'dependency-manifest';
const PUBLIC_API_FAMILY = 'public-api';

const MISMATCH_LABEL: Record<StructureMismatchKind, string> = {
  'unplanned-public-api': '계획에 없던 공개 API',
  'missing-public-api': '계획했는데 안 생긴 공개 API',
  'unplanned-module': '계획에 없던 모듈',
  'missing-module': '계획했는데 안 생긴 모듈',
  'unplanned-dependency': '계획에 없던 의존',
  'reversed-dependency': '계획과 반대 방향 의존',
};

function allEntries(summary: StructureChangeSummary): StructureSummaryEntry[] {
  return [...summary.publicApi, ...summary.dependency, ...summary.other];
}

function depKey(from: string, to: string): string {
  return `${from}\0${to}`;
}

/**
 * 진입점 항목. 공개 API를 담는 파일이나 모듈이라 계획은 이걸 안 적고 그 안의 심볼을 적는다.
 * exports 와일드카드를 펴면 새 파일마다 진입점이 생겨서 이걸 대조하면 계획에 없던 공개 API로 걸린다.
 * 그래서 심볼을 거느린 진입점만 대조하지 않는다. 그 심볼이 계획에 없으면 심볼이 따로 걸린다.
 * 거느렸는지는 `진입점#`으로 시작하는 심볼이 있는지로 본다. Rust `crate#a::B`나 C# `E#Ns.Cls`는
 * 바로 위 소유자가 `crate#a`, `E#Ns`라서 소유자로 따지면 진입점이 안 잡힌다.
 * 심볼이 하나도 없는 새 진입점은 그대로 대조해서 빈 진입점이 조용히 통과하지 않게 한다
 */
const ENTRY_KINDS = new Set(['ts-entry', 'api-entry']);

/**
 * 이 항목을 품은 항목 이름. `E#Sym.field`나 `E#Type::method`면 `E#Sym`, `E#Type`이고
 * `E#Sym`이나 `tool#field`면 `E`, `tool`이다. 최상위 항목이면 없다.
 * `(`와 `[` 뒤는 시그니처나 인덱서 매개변수라 멤버 경계를 찾지 않는다. Swift `M#T.foo (func foo(x: Swift.Int))`와
 * C# `E#N.C.this[N.Order]`의 소유자는 `M#T`, `E#N.C`다. C# 변환 연산자 `E#N.C.operator N.Money(int)`는
 * `.operator`에서 끊는다. 점이 이어진 자리는 Swift 점 연산자(`M#T....(_:_:)`)라 첫 점만 경계로 본다
 */
function ownerOf(name: string): string | undefined {
  const mark = name.lastIndexOf('#');
  if (mark < 0) return undefined;
  let end = name.length;
  for (const stop of ['(', '[']) {
    const at = name.indexOf(stop, mark);
    if (at >= 0 && at < end) end = at;
  }
  const operator = /\.operator(?![\w.])/.exec(name.slice(mark, end));
  if (operator) end = mark + operator.index + 1;
  let member = mark;
  for (let i = mark + 2; i < end; i++) {
    if ((name[i] === '.' && name[i - 1] !== '.') || name.startsWith('::', i)) member = i;
  }
  return name.slice(0, member);
}

/**
 * 계획 이름 하나와 항목 이름을 맞춘다. 계획 이름에 `#`이 있으면 전체 id로만 맞추고 없으면 항목의
 * `#` 뒤 심볼 이름과도 맞춘다. 계획은 심볼 이름만 적는 게 기본이라 같은 이름이 여러 진입점에서 나와도 다 맞는다
 */
function matchesPlan(planned: string, name: string): boolean {
  if (planned === name) return true;
  if (planned.includes('#')) return false;
  const mark = name.lastIndexOf('#');
  return mark >= 0 && name.slice(mark + 1) === planned;
}

function checkPublicApi(planned: string[], entries: StructureSummaryEntry[]): StructureMismatch[] {
  // 계획한 심볼이나 진입점에 딸린 필드와 멤버는 계획한 것으로 본다
  const covered = (name: string): boolean => {
    if (planned.some((p) => matchesPlan(p, name))) return true;
    const owner = ownerOf(name);
    return owner !== undefined && covered(owner);
  };
  // 이름을 새로 내놓는 변경만 계획과 맞춘다. 삭제와 수정은 공개 API 깨짐 절이 따로 보여준다
  const built = entries.filter(
    (e) =>
      e.family === PUBLIC_API_FAMILY &&
      e.target === 'item' &&
      (e.change === 'added' || e.change === 'renamed'),
  );
  const entriesWithSymbols = new Set<string>();
  for (const e of built) {
    if (ENTRY_KINDS.has(e.kind)) continue;
    // tsconfig 별칭 진입점은 `#utils`처럼 `#`으로 시작해서 심볼이 `#utils#foo`가 된다. 첫 `#` 앞만 보면
    // 빈 문자열이 들어가니 `#`마다 앞부분을 넣는다
    for (let i = e.name.indexOf('#'); i >= 0; i = e.name.indexOf('#', i + 1)) {
      entriesWithSymbols.add(e.name.slice(0, i));
    }
  }
  const judged = built.filter((e) => !ENTRY_KINDS.has(e.kind) || !entriesWithSymbols.has(e.name));
  const judgedNames = new Set(judged.map((e) => e.name));
  const unplanned = judged.filter((e) => {
    if (covered(e.name)) return false;
    // 품은 항목이 같이 생겼으면 그 항목만 적는다. 필드마다 한 줄씩 늘어놓지 않으려는 것이다
    const owner = ownerOf(e.name);
    return owner === undefined || !judgedNames.has(owner);
  });
  return [
    ...unplanned.map((e) => ({
      kind: 'unplanned-public-api' as const,
      name: e.name,
      extractor: e.extractor,
    })),
    ...planned
      .filter((p) => !built.some((e) => matchesPlan(p, e.name)))
      .map((name) => ({ kind: 'missing-public-api' as const, name })),
  ];
}

function checkModules(planned: string[], entries: StructureSummaryEntry[]): StructureMismatch[] {
  const allowed = new Set(planned);
  const built = entries.filter(
    (e) => e.family === MODULE_FAMILY && e.target === 'item' && e.change === 'added',
  );
  const builtNames = new Set(built.map((e) => e.name));
  return [
    ...built
      .filter((e) => !allowed.has(e.name))
      .map((e) => ({ kind: 'unplanned-module' as const, name: e.name, extractor: e.extractor })),
    ...planned
      .filter((name) => !builtNames.has(name))
      .map((name) => ({ kind: 'missing-module' as const, name })),
  ];
}

function checkDependencies(
  planned: { from: string; to: string }[],
  entries: StructureSummaryEntry[],
): StructureMismatch[] {
  const allowed = new Set(planned.map((d) => depKey(d.from, d.to)));
  const mismatches: StructureMismatch[] = [];
  for (const e of entries) {
    if (e.category !== 'dependency' || e.change !== 'added') continue;
    const from = e.from ?? '';
    const to = e.to ?? '';
    if (allowed.has(depKey(from, to))) continue;
    const kind = allowed.has(depKey(to, from)) ? 'reversed-dependency' : 'unplanned-dependency';
    mismatches.push({ kind, name: `${from} -> ${to}`, extractor: e.extractor });
  }
  return mismatches;
}

/**
 * 계획한 구조와 만든 구조를 대조한다. LLM 판단 없이 이름으로만 맞춘다.
 * 하나라도 어긋나면 불합격이고 어긋난 항목을 이름으로 남긴다
 */
export function judgeStructure(
  planned: PlannedStructure,
  summary: StructureChangeSummary,
): StructureVerdict {
  const entries = allEntries(summary);
  const mismatches: StructureMismatch[] = [];
  const checked: (keyof PlannedStructure)[] = [];
  if (planned.modules) {
    checked.push('modules');
    mismatches.push(...checkModules(planned.modules, entries));
  }
  if (planned.publicApi) {
    checked.push('publicApi');
    mismatches.push(...checkPublicApi(planned.publicApi, entries));
  }
  if (planned.dependencies) {
    checked.push('dependencies');
    mismatches.push(...checkDependencies(planned.dependencies, entries));
  }
  return {
    passed: mismatches.length === 0,
    mismatches,
    checked,
    base: summary.base,
    head: summary.head,
  };
}

export function formatStructureMismatch(m: StructureMismatch): string {
  const where = m.extractor ? ` (${m.extractor})` : '';
  return `${MISMATCH_LABEL[m.kind]}: ${m.name}${where}`;
}

/** 구조 검사 결과 한 줄로 바꾼다. 불합격이면 종료 코드 1이라 구조 단계가 실패로 끊긴다 */
export function structureVerdictCommand(verdict: StructureVerdict): StructuralCommandResult {
  const header = `계획 대비 구조 대조 (${verdict.base} → ${verdict.head}), 대조한 칸: ${verdict.checked.join(', ')}`;
  const body = verdict.passed
    ? ['계획대로 만들어졌다']
    : verdict.mismatches.map((m) => `- ${formatStructureMismatch(m)}`);
  return {
    name: STRUCTURE_VERDICT_COMMAND,
    command: STRUCTURE_VERDICT_COMMAND,
    exitCode: verdict.passed ? 0 : 1,
    output: [header, ...body].join('\n'),
  };
}
