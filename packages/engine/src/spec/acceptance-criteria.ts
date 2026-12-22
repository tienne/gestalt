import { z } from 'zod';
import {
  AC_VERIFY_BY,
  type AcChanges,
  type AcceptanceCriterion,
  type AcceptanceCriterionInput,
  type Spec,
} from '#core/core/types.js';
import {
  AC_ID_PATTERN,
  acIdOf,
  maxAcIdNumber,
  normalizeAcceptanceCriteria,
} from '#core/core/acceptance-criteria.js';

export {
  AC_ID_PATTERN,
  acIdNumber,
  formatAcLine,
  maxAcIdNumber,
  normalizeAcceptanceCriteria,
  normalizeSpec,
} from '#core/core/acceptance-criteria.js';

const acceptanceCriterionRecordInputSchema = z.object({
  id: z.string().optional(),
  criterion: z.string(),
  verifyBy: z.enum(AC_VERIFY_BY).optional(),
  check: z.string().optional(),
});

/**
 * AC 한 칸의 입력. 옛 문자열과 레코드를 둘 다 받는다. 정규화는 하지 않는다.
 * 패치 입력처럼 현재 스펙이 있어야 id를 붙일 수 있는 자리가 이 스키마를 쓴다.
 */
export const acceptanceCriterionInputSchema: z.ZodType<AcceptanceCriterionInput> = z.union([
  z.string(),
  acceptanceCriterionRecordInputSchema,
]);

function refineIds(items: readonly AcceptanceCriterionInput[], ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  items.forEach((item, i) => {
    if (typeof item === 'string' || item.id === undefined) return;
    if (!AC_ID_PATTERN.test(item.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [i, 'id'],
        message: `AC id "${item.id}" must look like AC-1. Omit id to let the server assign one`,
      });
    } else if (seen.has(item.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [i, 'id'],
        message: `AC id "${item.id}" is duplicated`,
      });
    }
    seen.add(item.id);
  });
}

/**
 * 스펙 전체를 받는 자리(생성, execute start, 저장된 스펙 읽기)의 AC 배열.
 * 문자열과 레코드를 받아 id와 verifyBy를 채운 AcceptanceCriterion[]으로 바꾼다.
 * 이미 정규화된 배열을 다시 넣어도 같은 결과가 나온다.
 */
export const acceptanceCriteriaSchema = z
  .array(acceptanceCriterionInputSchema)
  .superRefine(refineIds)
  .transform((items, ctx) => {
    const criteria = normalizeAcceptanceCriteria(items);
    criteria.forEach((ac, i) => {
      if (AC_ID_PATTERN.test(ac.id)) return;
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [i, 'id'],
        message: `AC id "${ac.id}" is out of range`,
      });
    });
    return criteria;
  });

/**
 * 새 AC 번호는 이 값보다 커야 한다. 현재 스펙과 진화 이력의 모든 스펙에서 쓴 가장 큰 번호다.
 * 지운 id를 다시 쓰지 않으려고 이력까지 본다.
 */
export function computeAcIdFloor(session: {
  spec: Spec;
  evolutionHistory: readonly { spec: Spec }[];
}): number {
  return maxAcIdNumber([session.spec, ...session.evolutionHistory.map((g) => g.spec)]);
}

/**
 * 패치 AC 목록에서 머지할 수 없는 항목을 찾는다. 현재 스펙에 없는 id, 패치 안에서 겹치는 id,
 * 새로 붙일 번호가 상한을 넘는 항목이다. 오류 문구에 그 id를 싣는다. 비어 있으면 머지할 수 있다.
 */
export function findCriteriaPatchErrors(
  current: readonly AcceptanceCriterion[],
  entries: readonly AcceptanceCriterionInput[],
  idFloor = 0,
): string[] {
  const currentIds = new Set(current.map((ac) => ac.id));
  const seen = new Set<string>();
  const errors: string[] = [];
  entries.forEach((entry, i) => {
    if (typeof entry === 'string' || entry.id === undefined) return;
    if (!currentIds.has(entry.id)) {
      errors.push(
        `acceptanceCriteria[${i}].id "${entry.id}" is not in the current spec. Omit id for a new criterion`,
      );
    } else if (seen.has(entry.id)) {
      errors.push(`acceptanceCriteria[${i}].id "${entry.id}" is duplicated`);
    }
    seen.add(entry.id);
  });
  if (errors.length > 0) return errors;

  buildMerge(current, entries, idFloor).next.forEach((ac, i) => {
    if (!AC_ID_PATTERN.test(ac.id)) {
      errors.push(`acceptanceCriteria[${i}] would get id "${ac.id}", which is out of range`);
    }
  });
  return errors;
}

function sameCriterion(a: AcceptanceCriterion, b: AcceptanceCriterion): boolean {
  return a.criterion === b.criterion && a.verifyBy === b.verifyBy && a.check === b.check;
}

/**
 * evolve 패치의 AC 목록 전체를 현재 AC와 맞춰 패치를 적용한 뒤의 AC 목록을 만든다. 순서는 패치를 따른다.
 *
 * - id가 현재 스펙에 있는 레코드는 그 AC를 고친 것이다. 빠진 verifyBy는 현재 값을, 빠진 check는
 *   verifyBy가 그대로일 때만 현재 값을 물려받는다.
 * - id가 없는 레코드는 새 AC다. AC-<idFloor+1>부터 번호를 받는다.
 * - 현재 AC의 criterion과 글자까지 같은 문자열은 그 AC를 id, verifyBy, check째로 남긴다(옛 스킬 호환).
 *   같은 문장이 여럿이면 아직 안 쓴 AC를 앞에서부터 하나씩 쓴다.
 * - 같은 문장이 없는 문자열은 새 manual AC다.
 * - 패치에 안 나온 현재 AC는 지운다.
 *
 * id 오류는 findCriteriaPatchErrors로 먼저 거른다. 걸러지지 않은 채 들어오면 던진다.
 * idFloor가 현재 스펙의 번호보다 작아도 현재 스펙의 가장 큰 번호 위에서 번호를 붙인다.
 */
export function mergeCriteriaPatch(
  current: readonly AcceptanceCriterion[],
  entries: readonly AcceptanceCriterionInput[],
  idFloor: number,
): { next: AcceptanceCriterion[]; changes: AcChanges } {
  const errors = findCriteriaPatchErrors(current, entries, idFloor);
  if (errors.length > 0) throw new Error(errors.join('; '));
  return buildMerge(current, entries, idFloor);
}

function buildMerge(
  current: readonly AcceptanceCriterion[],
  entries: readonly AcceptanceCriterionInput[],
  idFloor: number,
): { next: AcceptanceCriterion[]; changes: AcChanges } {
  const byId = new Map(current.map((ac) => [ac.id, ac]));
  const claimed = new Set<string>();
  for (const entry of entries) {
    if (typeof entry !== 'string' && entry.id !== undefined) claimed.add(entry.id);
  }

  let nextNumber = Math.max(idFloor, maxAcIdNumber([{ acceptanceCriteria: current }]));
  const added: string[] = [];
  const modified: string[] = [];

  const next = entries.map((entry): AcceptanceCriterion => {
    if (typeof entry === 'string') {
      const kept = current.find((ac) => ac.criterion === entry && !claimed.has(ac.id));
      if (kept) {
        claimed.add(kept.id);
        return { ...kept };
      }
      const id = acIdOf(++nextNumber);
      added.push(id);
      return { id, criterion: entry, verifyBy: 'manual' };
    }

    const existing = entry.id !== undefined ? byId.get(entry.id) : undefined;
    if (!existing) {
      const id = acIdOf(++nextNumber);
      added.push(id);
      return {
        id,
        criterion: entry.criterion,
        verifyBy: entry.verifyBy ?? 'manual',
        ...(entry.check !== undefined ? { check: entry.check } : {}),
      };
    }

    const verifyBy = entry.verifyBy ?? existing.verifyBy;
    const check = entry.check ?? (verifyBy === existing.verifyBy ? existing.check : undefined);
    const merged: AcceptanceCriterion = {
      id: existing.id,
      criterion: entry.criterion,
      verifyBy,
      ...(check !== undefined ? { check } : {}),
    };
    if (!sameCriterion(existing, merged)) modified.push(existing.id);
    return merged;
  });

  const keptIds = new Set(next.map((ac) => ac.id));
  const removed = current.filter((ac) => !keptIds.has(ac.id)).map((ac) => ac.id);
  return { next, changes: { added, removed, modified } };
}
