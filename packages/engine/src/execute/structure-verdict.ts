import type {
  PlannedStructure,
  PublicApiAddition,
  StructuralCommandResult,
} from '#core/core/types.js';
import type {
  StructureChangeSummary,
  StructureSummaryEntry,
} from '#core/core/structure-summary.js';
import type { ModuleExportRef, StructureItemRef } from './code-graph-port.js';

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

export interface JudgedPublicApiAddition extends PublicApiAddition {
  /**
   * 이 이름과 맞은 공개 API 항목의 전체 이름. 빈 배열이면 맞는 항목이 없다. 코드에 없는 이름이거나 안의 심볼까지는
   * 덮지 않는 진입점, 네임스페이스, 모듈 앞부분이다. 작업 트리의 공개 API를 못 읽어서 모르면 이 칸이 없다
   */
  matches?: string[];
}

export interface StructureVerdict {
  passed: boolean;
  mismatches: StructureMismatch[];
  /** 대조한 계획 칸. 계획에서 비운 칸은 안 본다 */
  checked: (keyof PlannedStructure)[];
  base: string;
  head: string;
  /**
   * 세션 산출물 파일 밖이라 계획에 없던 공개 API로 안 센 항목 수. 산출물로 좁히지 않았으면 없다
   */
  outsideArtifacts?: number;
  /**
   * 계획에 없던 공개 API로 안 센 export 타입 이름.
   * 계획한 심볼이나 더한 이름에 직접 맞은 항목의 시그니처에 나오는 타입이다. 하나도 없으면 없다
   */
  signatureTypes?: string[];
  /**
   * 공개 API에는 없지만 세션 산출물 파일이 내보내고 있어서 안 생긴 것으로 안 센 계획 이름과 그 파일.
   * 같은 이름을 여러 산출물이 내보내면 파일마다 하나씩 싣는다. 하나도 없으면 없다
   */
  outsideEntrypoints?: ModuleExportRef[];
  /** 계획을 확정한 뒤 plan_amend로 더한 이름. 합격이어도 싣는다. 더한 적이 없으면 없다 */
  publicApiAdditions?: JudgedPublicApiAddition[];
}

/** 구조 검사 결과에 끼워 넣는 줄 이름. 명령 대조(findCommandMismatches)는 이 줄을 넣기 전에 끝난다 */
export const STRUCTURE_VERDICT_COMMAND = 'structure-verdict';

const MODULE_FAMILY = 'dependency-manifest';
export const PUBLIC_API_FAMILY = 'public-api';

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
 * `.operator`에서 끊는다. `<...>` 안의 점도 경계로 안 본다. C# 추출기는 제네릭 메서드의 반환 타입까지 이름에 담아
 * `E#N.C<T>.List<System.String> Find<A>(string)`을 내는데 이것도 소유자가 `E#N.C<T>`다.
 * 점이 든 Swift 연산자는 늘 점으로 시작해서 점 두 개가 이어지면 그 첫 점에서 멈춘다.
 * `M#T....(_:_:)`와 `M#T..+.(_:_:)`의 소유자는 둘 다 `M#T`다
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
  let depth = 0;
  // `#` 바로 뒤 글자는 심볼 이름의 첫 글자라 경계로 안 본다. 최상위 Swift 점 연산자 `M#...(_:_:)`의 첫 점이 그 자리다
  for (let i = mark + 2; i < end; i++) {
    const ch = name[i];
    if (ch === '<') depth++;
    else if (ch === '>' && depth > 0) depth--;
    else if (depth > 0) continue;
    else if (ch === '.' && name[i - 1] !== '.') {
      member = i;
      if (name[i + 1] === '.') break;
    } else if (name.startsWith('::', i)) member = i;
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

const TS_SYMBOL = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*$/u;

/**
 * 심볼 이름이 TS 식별자가 아닌 TS 내보내기. `export { x as "Planned#y" }`처럼 문자열로 내보내면 이름에 `#`이나 `.`이
 * 그대로 실려서 계획한 다른 심볼이나 그 필드처럼 읽힌다. 이런 항목은 계획에 전체 이름을 적었을 때만 맞춘다
 */
function opaqueExport(e: Pick<StructureSummaryEntry, 'kind' | 'name'>): boolean {
  if (e.kind !== 'ts-export') return false;
  const parts = (e.name.startsWith('#') ? e.name.slice(1) : e.name).split('#');
  return parts.length !== 2 || !TS_SYMBOL.test(parts[1]!);
}

// 태스크가 디렉토리를 산출물로 보고하기도 해서 그 아래 파일도 산출물로 본다
export function insideArtifacts(path: string, artifactPaths: ReadonlySet<string>): boolean {
  if (artifactPaths.has(path)) return true;
  for (const a of artifactPaths) if (path.startsWith(`${a}/`)) return true;
  return false;
}

interface PublicApiCheck {
  mismatches: StructureMismatch[];
  /** 산출물 밖이라 뺀 계획에 없던 공개 API 수. 좁히지 않았으면 undefined */
  outsideArtifacts?: number;
  /** 뺀 export 타입 이름. 계획한 심볼이나 더한 이름에 직접 맞은 항목의 시그니처에 쓰인 것이다 */
  signatureTypes: string[];
  /** 진입점 밖 산출물 파일에서 찾은 계획 이름 */
  outsideEntrypoints: ModuleExportRef[];
  additions: JudgedPublicApiAddition[];
}

/** 시그니처에 이름이 나오면 계획한 것으로 보는 선언 종류. 함수와 값은 시그니처에 나와도 센다 */
const SIGNATURE_TYPE_DECLARATIONS = new Set(['interface', 'type']);
/** 시그니처를 읽는 항목 종류. 심볼과 그 필드다 */
const SIGNATURE_SOURCE_KINDS = new Set(['ts-export', 'ts-field']);
const QUOTED = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
const IDENTIFIER = /[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*/gu;

/**
 * 계획한 이름과 더한 이름에 맞은 항목의 시그니처에 나오는 식별자. 계획한 이름은 거기 딸린 필드까지 읽고
 * 더한 이름은 직접 맞은 항목만 읽는다. 문자열 리터럴 타입 안의 글자는 이름으로 안 본다
 */
function plannedSignatureWords(
  headItems: readonly StructureItemRef[],
  covered: (name: string) => boolean,
): Set<string> {
  const words = new Set<string>();
  for (const item of headItems) {
    if (item.signature === undefined || !SIGNATURE_SOURCE_KINDS.has(item.kind)) continue;
    if (!covered(item.name)) continue;
    for (const word of item.signature.replace(QUOTED, ' ').match(IDENTIFIER) ?? []) words.add(word);
  }
  return words;
}

/**
 * 계획하지도 더하지도 않은 export 타입 가운데 `plannedSignatureWords`가 읽는 시그니처에 이름이 나오는 것을 고른다.
 * 계획은 공개 함수만 적고 그 옵션이나 반환 타입은 빠뜨리기 쉬워서다. interface와 type alias만 보고 함수나 값 export는
 * 그대로 센다. 그 시그니처에 직접 나와야 하고 그렇게 고른 타입의 필드에서 다시 쓰는 타입까지 따라가지는 않는다
 */
function signatureOnlyTypes(
  unplanned: readonly StructureSummaryEntry[],
  headItems: readonly StructureItemRef[] | undefined,
  covered: (name: string) => boolean,
): Set<StructureSummaryEntry> {
  const out = new Set<StructureSummaryEntry>();
  if (!headItems) return out;
  const declarations = new Map<string, string>();
  for (const item of headItems) {
    if (item.kind === 'ts-export' && item.declaration !== undefined) {
      declarations.set(`${item.extractor}\0${item.name}`, item.declaration);
    }
  }
  const candidates = unplanned.filter((e) => {
    if (e.kind !== 'ts-export' || opaqueExport(e)) return false;
    const declaration = declarations.get(`${e.extractor}\0${e.name}`);
    return declaration !== undefined && SIGNATURE_TYPE_DECLARATIONS.has(declaration);
  });
  if (candidates.length === 0) return out;
  const words = plannedSignatureWords(headItems, covered);
  for (const e of candidates) {
    if (words.has(e.name.slice(e.name.lastIndexOf('#') + 1))) out.add(e);
  }
  return out;
}

/**
 * 공개 API에서 못 찾은 계획 이름을 산출물 파일의 모듈 export에서 찾는다. 식별자 하나로 적은 이름만 본다.
 * `진입점#이름`은 그 진입점에서 내보내라는 계획이고 `Options.cwd` 같은 필드는 모듈 export가 아니다
 */
function findOutsideEntrypoints(
  missing: readonly string[],
  artifactExports: readonly ModuleExportRef[] | undefined,
): ModuleExportRef[] {
  if (!artifactExports) return [];
  return [...new Set(missing)]
    .filter((name) => TS_SYMBOL.test(name))
    .flatMap((name) => artifactExports.filter((e) => e.name === name));
}

type PublicApiItem = Pick<StructureSummaryEntry, 'kind' | 'name'>;

function matchesItem(planned: string, item: PublicApiItem): boolean {
  return opaqueExport(item) ? planned === item.name : matchesPlan(planned, item.name);
}

/** 심볼을 거느린 진입점 이름 */
function entryNamesWithSymbols(items: readonly PublicApiItem[]): Set<string> {
  const out = new Set<string>();
  for (const e of items) {
    if (ENTRY_KINDS.has(e.kind)) continue;
    // tsconfig 별칭 진입점은 `#utils`처럼 `#`으로 시작해서 심볼이 `#utils#foo`가 된다. 첫 `#` 앞만 보면
    // 빈 문자열이 들어가니 `#`마다 앞부분을 넣는다
    for (let i = e.name.indexOf('#'); i >= 0; i = e.name.indexOf('#', i + 1)) {
      out.add(e.name.slice(0, i));
    }
  }
  return out;
}

function checkPublicApi(
  planned: string[],
  entries: StructureSummaryEntry[],
  opts: JudgeStructureOptions,
): PublicApiCheck {
  const { headPublicApi: headItems, artifactPaths, artifactExports } = opts;
  const additions = opts.publicApiAdditions ?? [];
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
  const entriesWithSymbols = entryNamesWithSymbols(built);
  const judged = built.filter((e) => !ENTRY_KINDS.has(e.kind) || !entriesWithSymbols.has(e.name));
  const judgedNames = new Set(judged.map((e) => e.name));
  // 안 생겼는지는 head에 있는지로 본다. base 뒤에 추가됐는지를 물으면 세션 PR이 머지된 뒤 돌린
  // evaluate처럼 base와 head가 같을 때 계획한 이름이 다 있어도 안 생긴 것으로 걸린다
  const present: readonly PublicApiItem[] = headItems ? [...built, ...headItems] : built;
  // 더한 이름은 이름이 맞는 항목만 덮는다. `#` 없이 적으면 여러 진입점의 같은 심볼에 다 맞는다. 계획 이름처럼
  // 품은 항목까지 따라가면 진입점이나 네임스페이스 이름 하나로 그 안의 심볼이 다 통과한다
  const headEntries = additions.length > 0 ? entryNamesWithSymbols(present) : new Set<string>();
  const addable = present.filter((e) => !ENTRY_KINDS.has(e.kind) || !headEntries.has(e.name));
  const judgedAdditions = additions.map((a): JudgedPublicApiAddition => {
    const matches = [...new Set(addable.filter((e) => matchesItem(a.name, e)).map((e) => e.name))];
    return matches.length > 0 || headItems ? { ...a, matches } : { ...a };
  });
  const addedNames = new Set(judgedAdditions.flatMap((a) => a.matches ?? []));
  const allUnplanned = judged.filter((e) => {
    if (addedNames.has(e.name)) return false;
    if (opaqueExport(e)) return !planned.includes(e.name);
    if (covered(e.name)) return false;
    // 품은 항목이 같이 생겼으면 그 항목만 적는다. 필드마다 한 줄씩 늘어놓지 않으려는 것이다
    const owner = ownerOf(e.name);
    return owner === undefined || !judgedNames.has(owner);
  });
  // base 뒤에 머지된 다른 세션의 export도 추가분에 섞인다. 이 세션이 고친 파일 밖 항목은 그 세션 몫이라 안 센다.
  // 위치를 모르는 항목은 누구 것인지 못 가려서 그대로 센다
  const narrow = artifactPaths !== undefined && artifactPaths.size > 0;
  const inArtifacts = narrow
    ? allUnplanned.filter((e) => e.path === undefined || insideArtifacts(e.path, artifactPaths))
    : allUnplanned;
  const signatureTypes = signatureOnlyTypes(
    inArtifacts,
    headItems,
    (name) => covered(name) || addedNames.has(name),
  );
  const unplanned = inArtifacts.filter((e) => !signatureTypes.has(e));
  const missing = planned.filter((p) => !present.some((e) => matchesItem(p, e)));
  const outsideEntrypoints = findOutsideEntrypoints(missing, artifactExports);
  const foundOutside = new Set(outsideEntrypoints.map((e) => e.name));
  const mismatches = [
    ...unplanned.map((e) => ({
      kind: 'unplanned-public-api' as const,
      name: e.name,
      extractor: e.extractor,
    })),
    ...missing
      .filter((name) => !foundOutside.has(name))
      .map((name) => ({ kind: 'missing-public-api' as const, name })),
  ];
  const check: PublicApiCheck = {
    mismatches,
    signatureTypes: [...signatureTypes].map((e) => e.name),
    outsideEntrypoints,
    additions: judgedAdditions,
  };
  if (narrow) check.outsideArtifacts = allUnplanned.length - inArtifacts.length;
  return check;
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

export interface JudgeStructureOptions {
  /**
   * head 시점의 공개 API 묶음 항목 전부. 주면 계획한 공개 API가 안 생겼는지를 이 목록으로 본다.
   * 안 주면 base 이후 추가되거나 이름이 바뀐 항목으로만 본다.
   * 계획한 심볼이나 더한 이름에 직접 맞은 항목의 시그니처에 쓰인 export 타입은 계획에 없던 것으로 안 센다.
   * 그 시그니처도 이 목록에서 읽는다
   */
  headPublicApi?: readonly StructureItemRef[];
  /**
   * 세션 태스크 산출물 파일(레포 루트 기준, `/` 구분). 주면 계획에 없던 공개 API를 이 파일 안 항목으로 좁힌다.
   * 비었거나 안 주면 좁히지 않는다. 위치(path)가 없는 항목은 좁히지 않고 센다.
   * 안 생긴 공개 API 판정에는 안 쓴다
   */
  artifactPaths?: ReadonlySet<string>;
  /**
   * 세션 산출물 파일의 모듈 export. 산출물 밖 파일의 것은 부르는 쪽이 빼고 넘긴다. 주면 공개 API에 없는 계획 이름도
   * 여기 있을 때 생긴 것으로 보고 outsideEntrypoints에 남긴다
   */
  artifactExports?: readonly ModuleExportRef[];
  /**
   * 계획을 확정한 뒤 더한 공개 API 이름. 계획에 publicApi가 있을 때만 합쳐서 대조한다. 이름이 맞는 항목만 덮고
   * 그 항목이 품은 것까지는 안 덮는다. 맞는 항목이 없어도 불합격으로 안 친다. 더한 이름은 뺄 수 없어서 오타 하나로 세션이 막힌다
   */
  publicApiAdditions?: readonly PublicApiAddition[];
}

/**
 * 계획한 구조와 만든 구조를 대조한다. LLM 판단 없이 이름으로만 맞춘다.
 * 하나라도 어긋나면 불합격이고 어긋난 항목을 이름으로 남긴다
 */
export function judgeStructure(
  planned: PlannedStructure,
  summary: StructureChangeSummary,
  opts: JudgeStructureOptions = {},
): StructureVerdict {
  const entries = allEntries(summary);
  const mismatches: StructureMismatch[] = [];
  const checked: (keyof PlannedStructure)[] = [];
  let outsideArtifacts: number | undefined;
  let signatureTypes: string[] = [];
  let outsideEntrypoints: ModuleExportRef[] = [];
  let additions: JudgedPublicApiAddition[] = [];
  if (planned.modules) {
    checked.push('modules');
    mismatches.push(...checkModules(planned.modules, entries));
  }
  if (planned.publicApi) {
    checked.push('publicApi');
    const api = checkPublicApi(planned.publicApi, entries, opts);
    mismatches.push(...api.mismatches);
    outsideArtifacts = api.outsideArtifacts;
    signatureTypes = api.signatureTypes;
    outsideEntrypoints = api.outsideEntrypoints;
    additions = api.additions;
  }
  if (planned.dependencies) {
    checked.push('dependencies');
    mismatches.push(...checkDependencies(planned.dependencies, entries));
  }
  const verdict: StructureVerdict = {
    passed: mismatches.length === 0,
    mismatches,
    checked,
    base: summary.base,
    head: summary.head,
  };
  if (outsideArtifacts !== undefined) verdict.outsideArtifacts = outsideArtifacts;
  if (signatureTypes.length > 0) verdict.signatureTypes = signatureTypes;
  if (outsideEntrypoints.length > 0) verdict.outsideEntrypoints = outsideEntrypoints;
  if (additions.length > 0) verdict.publicApiAdditions = additions;
  return verdict;
}

export function formatStructureMismatch(m: StructureMismatch): string {
  const where = m.extractor ? ` (${m.extractor})` : '';
  return `${MISMATCH_LABEL[m.kind]}: ${m.name}${where}`;
}

function describeAdditions(additions: readonly JudgedPublicApiAddition[]): string[] {
  if (additions.length === 0) return [];
  const names = (list: readonly JudgedPublicApiAddition[]) => list.map((a) => a.name).join(', ');
  const absent = additions.filter((a) => a.matches?.length === 0);
  const unknown = additions.filter((a) => a.matches === undefined);
  return [
    '나중에 더한 공개 API:',
    ...additions.map((a) => {
      const matched = a.matches?.length
        ? `, 맞은 항목 ${a.matches.length}개: ${a.matches.join(', ')}`
        : '';
      return `- ${a.name} (이유: ${a.reason.replace(/\s+/g, ' ')})${matched}`;
    }),
    ...(absent.length > 0 ? [`더했지만 맞는 공개 API 항목이 없는 이름: ${names(absent)}`] : []),
    ...(unknown.length > 0
      ? [`공개 API를 못 읽어서 코드에 있는지 확인하지 못한 이름: ${names(unknown)}`]
      : []),
  ];
}

/** 구조 검사 결과 한 줄로 바꾼다. 불합격이면 종료 코드 1이라 구조 단계가 실패로 끊긴다 */
export function structureVerdictCommand(verdict: StructureVerdict): StructuralCommandResult {
  const outside = verdict.outsideArtifacts
    ? `, 세션 산출물 밖이라 뺀 공개 API ${verdict.outsideArtifacts}개`
    : '';
  const signatureTypes = verdict.signatureTypes ?? [];
  const signature =
    signatureTypes.length > 0
      ? `, 계획한 심볼 시그니처에 쓰여 뺀 타입 ${signatureTypes.length}개`
      : '';
  const outsideEntrypoints = verdict.outsideEntrypoints ?? [];
  const entrypoints =
    outsideEntrypoints.length > 0
      ? `, 진입점 밖에 생긴 계획 이름 ${new Set(outsideEntrypoints.map((e) => e.name)).size}개`
      : '';
  const additions = verdict.publicApiAdditions ?? [];
  const amended = additions.length > 0 ? `, 나중에 더한 공개 API ${additions.length}개` : '';
  const header = `계획 대비 구조 대조 (${verdict.base} → ${verdict.head}), 대조한 칸: ${verdict.checked.join(', ')}${outside}${signature}${entrypoints}${amended}`;
  const body = verdict.passed
    ? ['계획대로 만들어졌다']
    : verdict.mismatches.map((m) => `- ${formatStructureMismatch(m)}`);
  if (signatureTypes.length > 0) body.push(`시그니처에 쓰여 뺀 타입: ${signatureTypes.join(', ')}`);
  if (outsideEntrypoints.length > 0) {
    const found = outsideEntrypoints.map((e) => `${e.name} (${e.path})`);
    body.push(`진입점 밖에 생긴 계획 이름: ${found.join(', ')}`);
  }
  body.push(...describeAdditions(additions));
  return {
    name: STRUCTURE_VERDICT_COMMAND,
    command: STRUCTURE_VERDICT_COMMAND,
    exitCode: verdict.passed ? 0 : 1,
    output: [header, ...body].join('\n'),
  };
}
