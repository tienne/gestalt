import { AC_VERIFY_BY, type AcceptanceCriterion, type AcVerifyBy } from './types.js';

// AC 레코드를 다루는 순수 함수. core의 lateral 프롬프트와 engine이 같이 써야 해서 core에 둔다.
// Zod 입력 스키마와 패치 머지는 engine의 spec/acceptance-criteria.ts에 있다.

// 15자리까지만 받는다. 더 길면 Number로 바꿀 때 값이 뭉개져 서로 다른 id가 같은 번호가 된다.
export const AC_ID_PATTERN = /^AC-[1-9]\d{0,14}$/;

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

function toRecordFields(item: unknown): Omit<AcceptanceCriterion, 'id'> | null {
  if (typeof item === 'string') return { criterion: item, verifyBy: 'manual' };
  if (!isRecord(item) || typeof item.criterion !== 'string') return null;
  const verifyBy = AC_VERIFY_BY.includes(item.verifyBy as AcVerifyBy)
    ? (item.verifyBy as AcVerifyBy)
    : 'manual';
  return {
    criterion: item.criterion,
    verifyBy,
    ...(typeof item.check === 'string' ? { check: item.check } : {}),
  };
}

/**
 * 옛 string[]이나 문자열과 객체가 섞인 배열을 AcceptanceCriterion[]로 바꾼다.
 * 이벤트 원장 재구성에도 쓰여서 던지지 않는다. criterion이 없는 항목은 버린다.
 *
 * - 꼴이 맞는 id를 단 객체는 그 id를 쓴다. 겹치면 뒤의 것은 id가 없는 것으로 본다.
 * - 나머지 i번째 항목은 AC-<i+1>을 받는다. 옛 세션의 순번과 id가 같은 AC를 가리키게 하려는 것이다.
 * - 그 번호를 다른 항목이 이미 썼으면 배열에서 쓴 가장 큰 번호 다음부터 차례로 받는다.
 * - verifyBy가 없거나 모르는 값이면 manual이다.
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
 * "[1] AC-2 (manual) …"이 다른 AC 줄로 읽힌다.
 */
export function formatAcLine(ac: AcceptanceCriterion, index: number): string {
  const method = ac.check ? `${ac.verifyBy}: ${escapeLineBreaks(ac.check)}` : ac.verifyBy;
  return `[${index}] ${ac.id} (${method}) ${ac.criterion.replace(LINE_BREAK, '\n      ')}`;
}
