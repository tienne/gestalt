import type { AtomicTask, DriftScore } from '#core/core/types.js';
import type { SpecChanges } from './spec-patch-applier.js';

/**
 * Drift-based Impact Task Identifier
 *
 * Spec 패치 후 어떤 태스크를 재실행해야 하는지 식별한다.
 * 세 가지 기준으로 impacted task를 선별:
 *
 * 1. Drift-based: 기존 실행 시 drift threshold를 초과한 태스크
 * 2. Delta-based: 패치된 필드(AC, constraint 등)와 직접 연관된 태스크
 * 3. Unmet: 직전 평가에서 충족되지 않은 AC(unmetAcIds)를 맡은 태스크. 패치가 AC를 안 바꿨어도 고른다
 */
export function identifyImpactedTasks(
  atomicTasks: AtomicTask[],
  driftHistory: DriftScore[],
  delta: SpecChanges,
  driftThreshold: number,
  unmetAcIds: readonly string[] = [],
): string[] {
  const impactedSet = new Set<string>();

  // 1. Drift-exceeded tasks: 기존 실행에서 이미 drift가 높았던 태스크
  for (const drift of driftHistory) {
    if (drift.thresholdExceeded || drift.overall > driftThreshold * 0.8) {
      impactedSet.add(drift.taskId);
    }
  }

  // 2. 바뀐 AC와 충족되지 않은 AC를 맡은 태스크 재실행
  for (const task of selectByAcs(atomicTasks, delta, unmetAcIds)) impactedSet.add(task.taskId);

  // 3. Ontology 변경 시 implicit 태스크 (ontology 기반 추론 태스크) 재실행
  if (
    delta.fieldsChanged.includes('ontologySchema.entities') ||
    delta.fieldsChanged.includes('ontologySchema.relations')
  ) {
    for (const task of atomicTasks) {
      if (task.isImplicit) {
        impactedSet.add(task.taskId);
      }
    }
  }

  // impacted task + 그에 의존하는 downstream 태스크도 포함
  const withDependents = expandDependents(impactedSet, atomicTasks);

  return Array.from(withDependents);
}

/** 맡은 태스크가 계획에 없는 AC. evolve로 더한 AC와 closure가 태스크에 안 건 AC가 해당된다 */
export function findUnclaimedAcIds(
  tasks: readonly AtomicTask[],
  acIds: readonly string[],
): string[] {
  const claimed = new Set(tasks.flatMap((t) => t.sourceACIds ?? []));
  return [...new Set(acIds)].filter((id) => !claimed.has(id));
}

/**
 * 더하거나 고친 AC와 충족되지 않은 AC 가운데 맡은 태스크가 없는 것이 있으면 AC에 연결된 태스크를 전부 고른다.
 * 어느 태스크가 구현할지 모르는데 좁히면 그 AC를 고칠 태스크가 하나도 안 돌 수 있다. 지우기만 한 AC는 새로
 * 구현할 것이 없어 넓히지 않는다. acChanges가 없는 옛 delta와 sourceACIds가 없는 옛 태스크도 좁힐 근거가 없어 다 고른다.
 */
function selectByAcs(
  tasks: AtomicTask[],
  delta: SpecChanges,
  unmetAcIds: readonly string[],
): AtomicTask[] {
  const acsPatched = delta.fieldsChanged.includes('acceptanceCriteria');
  if (!acsPatched && unmetAcIds.length === 0) return [];

  const linked = tasks.filter((t) => t.sourceAC.length > 0);
  const { added, modified, removed } = delta.acChanges ?? { added: [], modified: [], removed: [] };
  const toImplement = [...added, ...modified, ...unmetAcIds];
  if ((acsPatched && !delta.acChanges) || findUnclaimedAcIds(tasks, toImplement).length > 0)
    return linked;

  const targets = new Set([...toImplement, ...removed]);
  if (targets.size === 0) return [];
  return tasks.filter((t) =>
    t.sourceACIds ? t.sourceACIds.some((id) => targets.has(id)) : t.sourceAC.length > 0,
  );
}

/**
 * impacted 태스크에 의존하는 downstream 태스크를 재귀적으로 확장한다.
 */
function expandDependents(impacted: Set<string>, tasks: AtomicTask[]): Set<string> {
  const result = new Set(impacted);
  let changed = true;

  while (changed) {
    changed = false;
    for (const task of tasks) {
      if (result.has(task.taskId)) continue;
      // 이 태스크의 dependency 중 하나라도 impacted면 이 태스크도 impacted
      if (task.dependsOn.some((dep) => result.has(dep))) {
        result.add(task.taskId);
        changed = true;
      }
    }
  }

  return result;
}
