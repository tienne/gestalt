import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  AC_JUDGE,
  AC_VERIFY_BY,
  type AcChanges,
  type AcCheckInput,
  type AcVerifyBy,
  type AcceptanceCriterion,
  type AcceptanceCriterionInput,
  type Spec,
} from '#core/core/types.js';
import {
  AC_ID_PATTERN,
  acCheckTextProblem,
  acIdOf,
  acRunProblem,
  maxAcIdNumber,
  normalizeAcceptanceCriteria,
  toAcVerification,
  toHumanEyeField,
} from '#core/core/acceptance-criteria.js';

export {
  AC_ID_PATTERN,
  acIdNumber,
  formatAcLine,
  maxAcIdNumber,
  normalizeAcceptanceCriteria,
  normalizeSpec,
} from '#core/core/acceptance-criteria.js';

// ─── 입력 스키마 ────────────────────────────────────────────────

const acceptanceCriterionRecordInputSchema = z.object({
  id: z.string().optional(),
  criterion: z.string(),
  verifyBy: z.enum(AC_VERIFY_BY).optional(),
  check: z
    .union([z.string(), z.object({ run: z.string(), judge: z.enum(AC_JUDGE).optional() })])
    .optional()
    .describe(
      'verifyBy "test": "<test file path> > <test name>". verifyBy "command": { run, judge }. Omit for "manual"',
    ),
  humanEye: z
    .literal(true)
    .optional()
    .describe(
      'Only for "manual" criteria a person must see with their own eyes. Evaluation waits until a person confirms it',
    ),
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

interface CheckProblem {
  path: ('check' | 'run')[];
  message: string;
}

/** 새로 받는 AC의 verifyBy와 check가 어긋난 곳. 고쳐서 저장할 수 있는 것은 여기서 잡지 않는다 */
function findCheckProblem(
  verifyBy: AcVerifyBy | undefined,
  check: AcCheckInput | undefined,
): CheckProblem | null {
  if (verifyBy === 'test') {
    if (typeof check !== 'string' || check.trim() === '') {
      return {
        path: ['check'],
        message:
          'verifyBy "test" requires check as a non-empty string: "<test file> > <test name>"',
      };
    }
    const problem = acCheckTextProblem(check);
    return problem === null ? null : { path: ['check'], message: `check ${problem}` };
  }
  if (verifyBy !== 'command') return null;
  if (check === undefined) {
    return { path: ['check'], message: 'verifyBy "command" requires check: { run, judge }' };
  }
  const isText = typeof check === 'string';
  const problem = acRunProblem(isText ? check : check.run);
  if (problem === null) return null;
  return {
    path: isText ? ['check'] : ['check', 'run'],
    message: `the command in check ${problem}`,
  };
}

const HUMAN_EYE_MANUAL_ONLY =
  'humanEye는 manual AC에만 쓴다. verifyBy를 "manual"로 바꾸거나 humanEye를 빼야 한다';

function hasMisplacedHumanEye(verifyBy: AcVerifyBy | undefined, humanEye: unknown): boolean {
  return humanEye === true && verifyBy !== undefined && verifyBy !== 'manual';
}

function refineHumanEye(items: readonly AcceptanceCriterionInput[], ctx: z.RefinementCtx): void {
  items.forEach((item, i) => {
    if (typeof item === 'string' || !hasMisplacedHumanEye(item.verifyBy, item.humanEye)) return;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [i, 'humanEye'],
      message: HUMAN_EYE_MANUAL_ONLY,
    });
  });
}

function refineChecks(items: readonly AcceptanceCriterionInput[], ctx: z.RefinementCtx): void {
  items.forEach((item, i) => {
    if (typeof item === 'string') return;
    const problem = findCheckProblem(item.verifyBy, item.check);
    if (!problem) return;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [i, ...problem.path],
      message: problem.message,
    });
  });
}

/**
 * 새 스펙을 받는 자리(생성, execute start)의 AC 배열.
 * 문자열과 레코드를 받아 id와 verifyBy, judge를 채운 AcceptanceCriterion[]으로 바꾼다.
 * 이미 정규화된 배열을 다시 넣어도 같은 결과가 나온다.
 */
export const acceptanceCriteriaSchema = z
  .array(acceptanceCriterionInputSchema)
  .min(1, 'acceptanceCriteria cannot be empty')
  .superRefine(refineIds)
  .superRefine(refineChecks)
  .superRefine(refineHumanEye)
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

/** 이미 저장된 스펙의 AC 배열. 거절 규칙이 생기기 전에 저장한 스펙도 읽어야 해서 정규화만 한다 */
export const storedAcceptanceCriteriaSchema = z
  .array(z.unknown())
  .transform((items) => normalizeAcceptanceCriteria(items));

/**
 * 스펙을 저장하면서 서버가 고친 AC를 알리는 문구. 고친 게 없으면 빈 배열이다.
 * 고친 방식마다 한 줄이고 줄 앞에 AC id를 싣는다.
 * saved는 inputs를 acceptanceCriteriaSchema로 바꾼 결과라 두 배열의 순서와 길이가 같아야 한다.
 */
export function describeCriteriaFixes(
  inputs: readonly AcceptanceCriterionInput[],
  saved: readonly AcceptanceCriterion[],
): string[] {
  const noVerifyBy: string[] = [];
  const droppedCheck: string[] = [];
  const textCheck: string[] = [];
  const noJudge: string[] = [];
  saved.forEach((ac, i) => {
    const input = inputs[i]!;
    const { verifyBy, check } =
      typeof input === 'string' ? { verifyBy: undefined, check: undefined } : input;
    if (verifyBy === undefined) noVerifyBy.push(ac.id);
    if (ac.verifyBy === 'manual' && check !== undefined) droppedCheck.push(ac.id);
    if (ac.verifyBy !== 'command') return;
    if (typeof check === 'string') textCheck.push(ac.id);
    else if (check?.judge === undefined) noJudge.push(ac.id);
  });
  const fixes: [string[], string][] = [
    [noVerifyBy, 'verifyBy가 없어 manual로 저장했어요'],
    [droppedCheck, 'manual AC에는 check를 쓰지 않아 지웠어요'],
    [textCheck, '문자열 check를 { run, judge: "exit-code" }로 바꿔 저장했어요'],
    [noJudge, 'check.judge가 없어 "exit-code"로 채웠어요'],
  ];
  return fixes
    .filter(([ids]) => ids.length > 0)
    .map(([ids, message]) => `${ids.join(', ')}: ${message}`);
}

// ─── 패치 머지 ──────────────────────────────────────────────────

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
 * 패치 레코드에서 빠진 칸을 현재 AC로 채운다. 새 AC면 existing이 없다.
 * command를 그대로 두고 judge만 뺀 패치는 현재 judge를 물려받는다. 사람이 보던 명령이 말없이
 * 종료 코드 판정으로 바뀌지 않게 하려는 것이다.
 */
function resolvePatchCheck(
  entry: Exclude<AcceptanceCriterionInput, string>,
  existing: AcceptanceCriterion | undefined,
): { verifyBy: AcVerifyBy; check: AcCheckInput | undefined } {
  const verifyBy = entry.verifyBy ?? existing?.verifyBy ?? 'manual';
  if (!existing || verifyBy !== existing.verifyBy) return { verifyBy, check: entry.check };
  if (entry.check === undefined) return { verifyBy, check: existing.check };
  if (existing.verifyBy !== 'command') return { verifyBy, check: entry.check };
  const { run, judge } =
    typeof entry.check === 'string' ? { run: entry.check, judge: undefined } : entry.check;
  return { verifyBy, check: { run, judge: judge ?? existing.check.judge } };
}

/**
 * 패치 AC 목록에서 머지할 수 없는 항목을 찾는다. 현재 스펙에 없는 id, 패치 안에서 겹치는 id,
 * 생성 때와 같은 규칙에 걸리는 check와 humanEye, verifyBy 없이 check만 실어 manual이 되는 항목, 새로 붙일 번호가
 * 상한을 넘는 항목이다. verifyBy 없는 check를 받아 주면 check가 말없이 버려진다.
 * 돌려주는 오류 목록이 비어 있으면 머지할 수 있다. check 규칙은 현재 값을 물려받은 뒤의 값에 적용한다.
 */
export function findCriteriaPatchErrors(
  current: readonly AcceptanceCriterion[],
  entries: readonly AcceptanceCriterionInput[],
  idFloor = 0,
): string[] {
  const byId = new Map(current.map((ac) => [ac.id, ac]));
  const seen = new Set<string>();
  const errors: string[] = [];
  entries.forEach((entry, i) => {
    if (typeof entry === 'string') return;
    const existing = entry.id === undefined ? undefined : byId.get(entry.id);
    const { verifyBy, check } = resolvePatchCheck(entry, existing);
    const problem = findCheckProblem(verifyBy, check);
    if (entry.verifyBy === undefined && verifyBy === 'manual' && check !== undefined) {
      errors.push(
        `acceptanceCriteria[${i}].check: set verifyBy to "test" or "command" to use this check`,
      );
    } else if (problem) {
      errors.push(`acceptanceCriteria[${i}].${problem.path.join('.')}: ${problem.message}`);
    }
    if (hasMisplacedHumanEye(verifyBy, entry.humanEye)) {
      errors.push(`acceptanceCriteria[${i}].humanEye: ${HUMAN_EYE_MANUAL_ONLY}`);
    }
    if (entry.id === undefined) return;
    if (!existing) {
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
  return (
    a.criterion === b.criterion &&
    a.verifyBy === b.verifyBy &&
    a.humanEye === b.humanEye &&
    isDeepStrictEqual(a.check, b.check)
  );
}

/**
 * evolve 패치의 AC 목록 전체를 현재 AC와 맞춰 패치를 적용한 뒤의 AC 목록을 만든다. 순서는 패치를 따른다.
 *
 * - id가 현재 스펙에 있는 레코드는 그 AC를 고친 것이다. 빠진 verifyBy는 현재 값을, 빠진 check와
 *   judge는 verifyBy가 그대로일 때만 현재 값을 물려받는다. humanEye는 패치 뒤에도 manual이면 남는다.
 * - id가 없는 레코드는 새 AC다. AC-<idFloor+1>부터 번호를 받는다.
 * - 현재 AC의 criterion과 글자까지 같은 문자열은 그 AC를 id와 나머지 칸째로 남긴다(옛 스킬 호환).
 *   같은 문장이 여럿이면 아직 안 쓴 AC를 앞에서부터 하나씩 쓴다.
 * - 같은 문장이 없는 문자열은 새 manual AC다.
 * - 패치에 안 나온 현재 AC는 지운다.
 *
 * id와 check 오류는 findCriteriaPatchErrors로 먼저 거른다. 걸러지지 않은 채 들어오면 던진다.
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
    const { verifyBy, check } = resolvePatchCheck(entry, existing);
    const verification = toAcVerification(verifyBy, check);
    const fields = {
      criterion: entry.criterion,
      ...verification,
      ...toHumanEyeField(verification.verifyBy, entry.humanEye ?? existing?.humanEye),
    };
    if (!existing) {
      const id = acIdOf(++nextNumber);
      added.push(id);
      return { id, ...fields };
    }

    const merged: AcceptanceCriterion = { id: existing.id, ...fields };
    if (!sameCriterion(existing, merged)) modified.push(existing.id);
    return merged;
  });

  const keptIds = new Set(next.map((ac) => ac.id));
  const removed = current.filter((ac) => !keptIds.has(ac.id)).map((ac) => ac.id);
  return { next, changes: { added, removed, modified } };
}
