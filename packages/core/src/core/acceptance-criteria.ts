import { AC_JUDGE, type AcceptanceCriterion, type AcJudge, type AcVerification } from './types.js';

// AC 레코드를 다루는 순수 함수. core의 lateral 프롬프트와 engine이 같이 써야 해서 core에 둔다.
// Zod 입력 스키마와 패치 머지는 engine의 spec/acceptance-criteria.ts에 있다.

// 15자리까지만 받는다. 더 길면 Number로 바꿀 때 값이 뭉개져 서로 다른 id가 같은 번호가 된다.
export const AC_ID_PATTERN = /^AC-[1-9]\d{0,14}$/;

/** command AC의 run 최대 길이 */
export const AC_RUN_MAX_LENGTH = 500;

const DEFAULT_JUDGE: AcJudge = 'exit-code';

/** 'AC-12' → 12. 꼴이 안 맞으면 null */
export function acIdNumber(id: string): number | null {
  return AC_ID_PATTERN.test(id) ? Number(id.slice(3)) : null;
}

export function acIdOf(n: number): string {
  return `AC-${n}`;
}

/** 스펙 여럿에서 쓴 AC 번호 가운데 가장 큰 값. 없으면 0 */
export function maxAcIdNumber(
  specs: readonly { acceptanceCriteria: readonly AcceptanceCriterion[] }[],
): number {
  let max = 0;
  for (const spec of specs) {
    for (const ac of spec.acceptanceCriteria) {
      const n = acIdNumber(ac.id);
      if (n !== null && n > max) max = n;
    }
  }
  return max;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ESC나 글 방향을 바꾸는 문자가 섞이면 터미널에 보이는 명령과 실제로 실행되는 명령이 달라진다
const HIDDEN_CHARACTER = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;

/** test의 check로 쓸 수 없는 이유. command의 run도 이 규칙을 따른다. 쓸 수 있으면 null */
export function acCheckTextProblem(text: string): string | null {
  if (text.trim() === '') return 'must not be empty';
  if (/[\r\n]/.test(text)) return 'must be a single line';
  if (HIDDEN_CHARACTER.test(text)) return 'must not contain control or invisible characters';
  return null;
}

/** command AC의 run으로 쓸 수 없는 이유. 쓸 수 있으면 null */
export function acRunProblem(run: string): string | null {
  const problem = acCheckTextProblem(run);
  if (problem !== null) return problem;
  // U+00A0이나 U+3000은 공백으로 보이지만 셸은 단어를 나누지 않아 뒤의 #이 주석이 되지 않는다
  if (/(?! )\p{Zs}/u.test(run)) return 'must use only ordinary spaces';
  if (run.length > AC_RUN_MAX_LENGTH) {
    return `must be ${AC_RUN_MAX_LENGTH} characters or fewer (got ${run.length})`;
  }
  return null;
}

function toCommandVerification(check: unknown): AcVerification | null {
  const { run, judge = DEFAULT_JUDGE } = isRecord(check) ? check : { run: check };
  if (typeof run !== 'string' || acRunProblem(run) !== null) return null;
  const knownJudge = AC_JUDGE.find((value) => value === judge);
  if (knownJudge === undefined) return null;
  return { verifyBy: 'command', check: { run, judge: knownJudge } };
}

/**
 * 어떤 값이 와도 저장할 수 있는 검증 방법으로 바꾼다. 던지지 않는다.
 *
 * - command의 문자열 check는 { run, judge: 'exit-code' }가 되고 빠진 judge도 'exit-code'다.
 * - verifyBy를 모르거나 check가 그 방법에 못 쓰는 값이면 manual이다. manual은 check를 버린다.
 *
 * 새 입력에서 test와 command의 check가 틀리면 engine의 스키마가 먼저 거절한다. 그래서 그 둘이 manual로
 * 바뀌는 것은 이미 저장된 스펙을 읽을 때뿐이다. manual이거나 verifyBy가 없는 AC에 달린 check는
 * 스펙 생성과 execute start의 새 입력에서도 여기서 버린다.
 */
export function toAcVerification(verifyBy: unknown, check: unknown): AcVerification {
  if (verifyBy === 'test' && typeof check === 'string' && acCheckTextProblem(check) === null) {
    return { verifyBy, check };
  }
  const command = verifyBy === 'command' ? toCommandVerification(check) : null;
  return command ?? { verifyBy: 'manual' };
}

/** 저장할 humanEye 칸. manual AC의 true만 남기고 나머지는 키째로 버린다. 던지지 않는다 */
export function toHumanEyeField(
  verifyBy: AcVerification['verifyBy'],
  humanEye: unknown,
): { humanEye?: true } {
  return verifyBy === 'manual' && humanEye === true ? { humanEye } : {};
}

function toRecordFields(
  item: unknown,
): ({ criterion: string; humanEye?: true } & AcVerification) | null {
  if (typeof item === 'string') return { criterion: item, verifyBy: 'manual' };
  if (!isRecord(item) || typeof item.criterion !== 'string') return null;
  const verification = toAcVerification(item.verifyBy, item.check);
  return {
    criterion: item.criterion,
    ...verification,
    ...toHumanEyeField(verification.verifyBy, item.humanEye),
  };
}

/**
 * 옛 string[]이나 문자열과 객체가 섞인 배열을 AcceptanceCriterion[]로 바꾼다.
 * 이벤트 원장 재구성에도 쓰여서 던지지 않는다. criterion이 없는 항목은 버린다.
 *
 * - 꼴이 맞는 id를 단 객체는 그 id를 쓴다. 겹치면 뒤의 것은 id가 없는 것으로 본다.
 * - 나머지 i번째 항목은 AC-<i+1>을 받는다. 옛 세션의 순번과 id가 같은 AC를 가리키게 하려는 것이다.
 * - 그 번호를 다른 항목이 이미 썼으면 배열에서 쓴 가장 큰 번호 다음부터 차례로 받는다.
 * - verifyBy와 check는 toAcVerification을, humanEye는 toHumanEyeField를 따른다.
 */
export function normalizeAcceptanceCriteria(raw: unknown): AcceptanceCriterion[] {
  if (!Array.isArray(raw)) return [];
  const items = raw.flatMap((item, index) => {
    const fields = toRecordFields(item);
    if (!fields) return [];
    const ownId = isRecord(item) && typeof item.id === 'string' ? item.id : undefined;
    return [{ fields, ownId, position: index }];
  });

  const used = new Set<number>();
  const ids: (string | undefined)[] = items.map((item) => {
    if (item.ownId === undefined) return undefined;
    const n = acIdNumber(item.ownId);
    if (n === null || used.has(n)) return undefined;
    used.add(n);
    return item.ownId;
  });
  items.forEach((item, i) => {
    if (ids[i] !== undefined) return;
    const n = item.position + 1;
    if (used.has(n)) return;
    used.add(n);
    ids[i] = acIdOf(n);
  });

  let next = Math.max(0, ...used);
  return items.map((item, i) => {
    const id = ids[i] ?? acIdOf(++next);
    return { id, ...item.fields };
  });
}

/** 스펙의 AC만 정규화한 사본. 이미 레코드면 같은 내용이 나온다 */
export function normalizeSpec<T extends { acceptanceCriteria: unknown }>(
  spec: T,
): Omit<T, 'acceptanceCriteria'> & { acceptanceCriteria: AcceptanceCriterion[] } {
  return { ...spec, acceptanceCriteria: normalizeAcceptanceCriteria(spec.acceptanceCriteria) };
}

/** check를 한 줄 글로. 사람이 판정하는 명령에만 judge를 덧붙인다. check가 없으면 null */
export function formatAcCheck(ac: AcVerification): string | null {
  if (ac.verifyBy === 'test') return ac.check;
  if (ac.verifyBy !== 'command') return null;
  return ac.check.judge === 'human' ? `${ac.check.run}, judge: human` : ac.check.run;
}

const LINE_BREAK = /\r\n|[\r\n\u2028\u2029]/g;

const LINE_BREAK_ESCAPES: Record<string, string> = {
  '\r': '\\r',
  '\n': '\\n',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

function escapeLineBreaks(text: string): string {
  return text.replace(/[\r\n\u2028\u2029]/g, (ch) => LINE_BREAK_ESCAPES[ch]!);
}

/**
 * 프롬프트에 싣는 AC 한 줄. 스펙의 AC를 직접 싣는 프롬프트가 이 함수로 AC를 찍는다.
 * 순번과 id를 같이 보여 줘서 acIndex만 아는 옛 스킬과 id를 쓰는 새 스킬이 둘 다 읽을 수 있다.
 *
 * @example formatAcLine({ id: 'AC-1', criterion: '만료 토큰은 401', verifyBy: 'manual' }, 0)
 * // → '[0] AC-1 (manual) 만료 토큰은 401'
 *
 * check의 줄바꿈은 이스케이프하고 criterion의 이어지는 줄은 들여쓴다. 그대로 찍으면 값 안의
 * "[1] AC-2 (manual) …"이 다른 AC 줄로 읽힌다. humanEye AC는 끝에 "[사람 확인]"이 붙는다.
 */
export function formatAcLine(ac: AcceptanceCriterion, index: number): string {
  const check = formatAcCheck(ac);
  const method = check === null ? ac.verifyBy : `${ac.verifyBy}: ${escapeLineBreaks(check)}`;
  const humanEye = ac.humanEye ? ' [사람 확인]' : '';
  return `[${index}] ${ac.id} (${method}) ${ac.criterion.replace(LINE_BREAK, '\n      ')}${humanEye}`;
}
