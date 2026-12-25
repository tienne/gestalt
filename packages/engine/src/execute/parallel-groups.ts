import type { AtomicTask, TaskExecutionResult } from '#core/core/types.js';
import { TaskExecutionError } from '#core/core/errors.js';
import { type Result, ok, err } from '#core/core/result.js';

/**
 * 태스크별 유효 의존성 맵을 만든다.
 * 존재하지 않는 taskId와 자기참조를 제거하므로, 이 맵을 쓰는 계산은
 * 순환의 한 형태인 자기참조로 인해 진행이 막히지 않는다.
 */
export function buildDepMap(tasks: AtomicTask[]): Map<string, Set<string>> {
  const taskIds = new Set(tasks.map((t) => t.taskId));
  const depMap = new Map<string, Set<string>>();

  for (const task of tasks) {
    const validDeps = new Set(task.dependsOn.filter((d) => taskIds.has(d) && d !== task.taskId));
    depMap.set(task.taskId, validDeps);
  }

  return depMap;
}

/** 연속 실패 차단이 켜져 있을 때 착수를 미룰 태스크. 이 값을 안 넘기면 차단이 꺼진 것으로 본다 */
export interface TaskHold {
  /** 마지막 결과가 failed인 태스크. 자신은 다시 할 태스크로 남고 의존 태스크만 기다린다 */
  failed: ReadonlySet<string>;
  /** 사람 답을 기다리는 태스크. 자신과 의존 태스크가 모두 빠진다 */
  blocked: ReadonlySet<string>;
}

/** sources에 직접, 간접으로 의존하는 태스크. sources에 든 태스크는 뺀다 */
export function dependentTaskIds(
  tasks: AtomicTask[],
  sources: ReadonlySet<string>,
): ReadonlySet<string> {
  const dependents = new Set<string>();
  if (sources.size === 0) return dependents;

  const depMap = buildDepMap(tasks);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [id, deps] of depMap) {
      if (sources.has(id) || dependents.has(id)) continue;
      if ([...deps].some((dep) => sources.has(dep) || dependents.has(dep))) {
        dependents.add(id);
        grew = true;
      }
    }
  }
  return dependents;
}

function heldTaskIds(tasks: AtomicTask[], hold: TaskHold | undefined): ReadonlySet<string> {
  if (!hold) return new Set();
  const waiting = dependentTaskIds(tasks, new Set([...hold.failed, ...hold.blocked]));
  return new Set([...hold.blocked, ...waiting]);
}

/**
 * 현재 완료 상태에서 즉시 착수 가능한 태스크 집합.
 * topologicalOrder 순서를 보존해 결정적으로 반환한다.
 *
 * 순환·자기참조가 있으면 dag-validator가 topologicalOrder를 []로 주므로 자연히 []를 반환한다.
 * 그래서 순회 기준은 반드시 topologicalOrder여야 한다 — tasks를 돌면 이 방어가 무력해진다.
 *
 * doneTaskIds에 failed를 넣지 않는다. 실패한 태스크는 같은 taskId로 다시 낼 수 있어 착수 가능한
 * 것으로 남아야 하고, 끝난 것으로 보면 깨진 상태 위에서 의존 태스크를 권하게 된다.
 * 무엇을 끝난 것으로 볼지는 task-breaker.ts의 sessionReadyTaskIds와 sessionNextTask가 정한다.
 *
 * hold가 없으면 `computeReadyTaskIds(...)[0] ?? null`은 topologicalOrder의 첫 미완료 항목과 같다.
 * 그 항목의 의존성은 모두 앞에 오므로 이미 끝나 있다.
 */
export function computeReadyTaskIds(
  tasks: AtomicTask[],
  topologicalOrder: string[],
  doneTaskIds: string[],
  hold?: TaskHold,
): string[] {
  if (tasks.length === 0) return [];

  const depMap = buildDepMap(tasks);
  const done = new Set(doneTaskIds);
  const held = heldTaskIds(tasks, hold);

  return topologicalOrder.filter((id) => {
    if (done.has(id) || held.has(id)) return false;
    return [...(depMap.get(id) ?? [])].every((dep) => done.has(dep));
  });
}

/**
 * 오케스트레이터가 다음에 돌릴 태스크 하나를 topologicalOrder 순서로 고른다.
 * done과 hold의 뜻은 computeReadyTaskIds와 같다.
 *
 * 계획이 어긋났을 때만 두 함수가 다르다. 이쪽은 dependsOn을 거르지 않고 그대로 보고
 * atomicTasks에 없는 id는 건너뛴다.
 */
export function findNextReadyTask(
  plan: { atomicTasks: AtomicTask[]; dagValidation: { topologicalOrder: string[] } },
  done: ReadonlySet<string>,
  candidates?: readonly string[],
  hold?: TaskHold,
): AtomicTask | null {
  const held = heldTaskIds(plan.atomicTasks, hold);
  for (const taskId of plan.dagValidation.topologicalOrder) {
    if (candidates && !candidates.includes(taskId)) continue;
    if (done.has(taskId) || held.has(taskId)) continue;

    const task = plan.atomicTasks.find((t) => t.taskId === taskId);
    if (!task) continue;

    if (task.dependsOn.every((dep) => done.has(dep))) return task;
  }
  return null;
}

/** 제출된 결과의 taskId가 계획에 있는지 확인한다 */
export function findPlanTask(
  plan: { atomicTasks: AtomicTask[] },
  taskId: string,
): Result<AtomicTask, TaskExecutionError> {
  const task = plan.atomicTasks.find((t) => t.taskId === taskId);
  return task
    ? ok(task)
    : err(new TaskExecutionError(`Task "${taskId}" not found in execution plan`));
}

/** 결과 중 status가 statuses에 든 태스크 id 집합 */
export function taskIdsWithStatus(
  results: readonly TaskExecutionResult[],
  statuses: readonly TaskExecutionResult['status'][],
): Set<string> {
  return new Set(results.filter((r) => statuses.includes(r.status)).map((r) => r.taskId));
}

/**
 * DAG 위상 정렬 기반으로 병렬 실행 가능한 태스크 그룹을 계산한다.
 * 같은 묶음에 있는 태스크는 의존성이 없어 동시에 실행 가능하다.
 *
 * @returns string[][] — 각 배열이 동시 실행 가능한 태스크 ID 목록
 */
export function computeParallelGroups(tasks: AtomicTask[], topologicalOrder: string[]): string[][] {
  if (tasks.length === 0) return [];

  const depMap = buildDepMap(tasks);

  // Assign each task a layer number = max(layer of deps) + 1
  const layer = new Map<string, number>();
  for (const id of topologicalOrder) {
    const deps = depMap.get(id) ?? new Set();
    if (deps.size === 0) {
      layer.set(id, 0);
    } else {
      const maxDepLayer = Math.max(...[...deps].map((d) => layer.get(d) ?? 0));
      layer.set(id, maxDepLayer + 1);
    }
  }

  // Group by layer
  const groups: Map<number, string[]> = new Map();
  for (const [id, l] of layer.entries()) {
    if (!groups.has(l)) groups.set(l, []);
    groups.get(l)!.push(id);
  }

  // Sort layers and return as array of arrays
  const sortedLayers = [...groups.entries()].sort(([a], [b]) => a - b);
  return sortedLayers.map(([, ids]) => ids);
}
