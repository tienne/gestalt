import type { AcceptanceCriterion, AtomicTask, ClassifiedAC, ExecutionPlan } from './types.js';
import { acIdOf } from './acceptance-criteria.js';
import { type Result, err, ok } from './result.js';

// 호스트는 AC를 순번(acIndex)이나 id(acId)로 가리킨다. 순번은 evolve 패치로 AC가 지워지면 다른 AC로 밀리므로
// 제출을 받는 시점의 스펙으로 둘을 맞춰 같이 저장하고 그 뒤로는 id로 찾는다.

interface SpecWithAcs {
  acceptanceCriteria: readonly AcceptanceCriterion[];
}

export interface AcRefInput {
  acIndex?: number;
  acId?: string;
}

export interface AcRef {
  acIndex: number;
  acId: string;
}

export interface TaskAcRefsInput {
  sourceAC?: number[];
  sourceACIds?: string[];
}

function indexRange(spec: SpecWithAcs): string {
  const count = spec.acceptanceCriteria.length;
  return count === 0 ? 'the spec has no ACs' : `0-${count - 1}`;
}

function unknownId(spec: SpecWithAcs, acId: string): string {
  const ids = spec.acceptanceCriteria.map((ac) => ac.id).join(', ');
  return `acId "${acId}" is not in the current spec (${ids || 'no ACs'})`;
}

/**
 * 순번과 id 가운데 온 것으로 현재 스펙의 AC 하나를 찾아 둘 다 돌려준다.
 * 둘 다 왔는데 같은 AC가 아니면 두 값을 담은 오류를 돌려준다.
 *
 * @example resolveAcRef(spec, { acIndex: 1 }) // AC-2를 지운 스펙이면 ok({ acIndex: 1, acId: 'AC-3' })
 */
export function resolveAcRef(spec: SpecWithAcs, ref: AcRefInput): Result<AcRef, string> {
  const { acIndex, acId } = ref;
  if (acIndex === undefined && acId === undefined) return err('acIndex or acId is required');

  const atIndex = acIndex === undefined ? undefined : spec.acceptanceCriteria[acIndex];
  if (acId === undefined) {
    if (acIndex === undefined || !atIndex)
      return err(`AC index ${acIndex} is out of range (${indexRange(spec)})`);
    return ok({ acIndex, acId: atIndex.id });
  }

  const position = spec.acceptanceCriteria.findIndex((ac) => ac.id === acId);
  if (acIndex !== undefined && acIndex !== position) {
    const pointed = atIndex ? `points to ${atIndex.id}` : `is out of range (${indexRange(spec)})`;
    return err(`acIndex ${acIndex} ${pointed}, but acId is "${acId}"`);
  }
  if (position < 0) return err(unknownId(spec, acId));
  return ok({ acIndex: position, acId });
}

/** 순번이 가리키는 AC id. 스펙에 없는 순번은 뺀다 */
export function acIdsAt(spec: SpecWithAcs, indices: readonly number[]): string[] {
  return indices.flatMap((i) => spec.acceptanceCriteria[i]?.id ?? []);
}

/**
 * 태스크가 맡은 AC를 순번과 id 양쪽으로 채운다. 둘 다 오면 같은 AC 묶음이어야 한다.
 * allowUnknownIndex면 스펙에 없는 순번을 오류로 안 보고 id 쪽에서만 뺀다. id는 늘 현재 스펙에 있어야 한다.
 */
export function resolveTaskAcRefs(
  spec: SpecWithAcs,
  refs: TaskAcRefsInput,
  opts: { allowUnknownIndex?: boolean } = {},
): Result<Required<TaskAcRefsInput>, string> {
  const { sourceAC, sourceACIds } = refs;
  if (sourceAC === undefined && sourceACIds === undefined)
    return err('sourceAC or sourceACIds is required');

  const known = new Set(spec.acceptanceCriteria.map((ac) => ac.id));
  const unknown = sourceACIds?.find((id) => !known.has(id));
  if (unknown !== undefined) return err(unknownId(spec, unknown));

  if (sourceAC === undefined) {
    const ids = sourceACIds ?? [];
    return ok({
      sourceAC: ids.map((id) => spec.acceptanceCriteria.findIndex((ac) => ac.id === id)),
      sourceACIds: ids,
    });
  }

  const outOfRange = sourceAC.find((i) => !spec.acceptanceCriteria[i]);
  if (outOfRange !== undefined && !opts.allowUnknownIndex)
    return err(`references invalid AC index ${outOfRange} (${indexRange(spec)})`);

  const idsAt = acIdsAt(spec, sourceAC);
  if (sourceACIds && !sameMembers(idsAt, sourceACIds))
    return err(
      `sourceAC [${sourceAC.join(', ')}] points to [${idsAt.join(', ')}], but sourceACIds is [${sourceACIds.join(', ')}]`,
    );
  return ok({ sourceAC, sourceACIds: idsAt });
}

function sameMembers(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((id) => right.has(id));
}

/** refs에 안 나온 현재 스펙의 AC를 'AC-3 (index 2)' 꼴로. 다 있으면 빈 배열 */
export function missingAcs(spec: SpecWithAcs, refs: readonly AcRef[]): string[] {
  const seen = new Set(refs.map((r) => r.acId));
  return spec.acceptanceCriteria.flatMap((ac, i) =>
    seen.has(ac.id) ? [] : [`${ac.id} (index ${i})`],
  );
}

/**
 * 저장된 기록이 가리키는 AC를 현재 스펙에서 찾는다. acId가 있으면 id로만 찾는다.
 * 그 id가 없으면 지워진 AC이고 순번으로 찾으면 당겨진 다른 AC가 나온다. acId가 없는 옛 기록만 순번으로 찾는다.
 */
export function findAc(
  spec: SpecWithAcs,
  ref: { acIndex: number; acId?: string },
): { ac: AcceptanceCriterion; index: number } | undefined {
  const index =
    ref.acId === undefined
      ? ref.acIndex
      : spec.acceptanceCriteria.findIndex((ac) => ac.id === ref.acId);
  const ac = spec.acceptanceCriteria[index];
  return ac && { ac, index };
}

/**
 * 저장된 기록의 acId를 그 기록을 남긴 시점의 스펙으로 채운다. 던지지 않는다.
 * 순번이 스펙에 없으면 원래 값을 둔다.
 */
export function withAcId<T extends { acIndex: number; acId?: string }>(
  spec: SpecWithAcs,
  record: T,
): T {
  const acId = spec.acceptanceCriteria[record.acIndex]?.id;
  return acId === undefined ? record : { ...record, acId };
}

/** acId를 저장하기 전의 계획도 담을 수 있는 꼴 */
export type StoredPlanAcRefs = {
  classifiedACs: (Omit<ClassifiedAC, 'acId'> & { acId?: string })[];
  atomicTasks: ExecutionPlan['atomicTasks'];
};

/**
 * 스펙 없이 계획만 읽을 때 빠진 acId와 sourceACIds를 임시 값으로 채운다. i번째 AC를 AC-<i+1>로 보는데
 * 번호가 빈 스펙이면 틀린 id가 된다. 스펙을 아는 자리에서는 restorePlanAcIds로 다시 맞춘다.
 */
export function fillPlanAcIds<T extends StoredPlanAcRefs>(
  plan: T,
): Omit<T, 'classifiedACs'> & { classifiedACs: ClassifiedAC[] } {
  const classifiedACs = plan.classifiedACs.map((c) => ({
    ...c,
    acId: c.acId ?? acIdOf(c.acIndex + 1),
  }));
  const idByIndex = new Map(classifiedACs.map((c) => [c.acIndex, c.acId]));
  return {
    ...plan,
    classifiedACs,
    atomicTasks: plan.atomicTasks.map((t) => ({
      ...t,
      sourceACIds: t.sourceACIds ?? t.sourceAC.flatMap((i) => idByIndex.get(i) ?? []),
    })),
  };
}

/** 태스크의 sourceACIds를 계획을 세운 시점의 스펙에서 순번으로 찾아 채운다 */
export function restoreTaskAcIds(spec: SpecWithAcs, tasks: readonly AtomicTask[]): AtomicTask[] {
  return tasks.map((t) => ({ ...t, sourceACIds: acIdsAt(spec, t.sourceAC) }));
}

/**
 * 계획의 acId와 sourceACIds를 계획을 세운 시점의 스펙으로 맞춘다. 순번을 기준으로 삼으므로
 * fillPlanAcIds가 짐작한 id도 바로잡힌다. evolve로 AC가 지워진 뒤의 스펙을 넘기면 안 된다.
 */
export function restorePlanAcIds<T extends Pick<ExecutionPlan, 'classifiedACs' | 'atomicTasks'>>(
  spec: SpecWithAcs,
  plan: T,
): T {
  return {
    ...plan,
    classifiedACs: plan.classifiedACs.map((c) => withAcId(spec, c)),
    atomicTasks: restoreTaskAcIds(spec, plan.atomicTasks),
  };
}
