import { resolve } from 'node:path';
import type { AtomicTask } from '#core/core/types.js';
import type { ExecuteCodeGraph } from './code-graph-port.js';
import { criticalPathOf } from './dag-validator.js';

/** 태스크가 이보다 적으면 한 줄로 이어지는 계획도 자연스러울 수 있어 일렬 경고를 안 낸다 */
export const LINEAR_PLAN_MIN_TASKS = 8;
/** 크리티컬 패스가 전체 태스크에서 이 비율을 넘으면 일렬 계획으로 본다 */
export const LINEAR_PLAN_RATIO = 0.8;

export type DependencyWarning =
  | {
      kind: 'linear_plan';
      message: string;
      criticalPath: string[];
      totalTasks: number;
    }
  | {
      kind: 'unsupported_dependency';
      message: string;
      taskId: string;
      dependsOn: string;
    };

export interface DependencyCheckOptions {
  codeGraph?: ExecuteCodeGraph;
  /** 코드 그래프를 찾을 레포 루트. 없거나 그래프 DB가 없으면 그래프 확인만 건너뛴다 */
  repoRoot?: string;
}

/**
 * 계획을 막지는 않고 경고만 돌려준다. 근거 필드가 없는 옛 계획도 그대로 통과해야 해서다.
 */
export function checkDependencies(
  tasks: AtomicTask[],
  opts: DependencyCheckOptions = {},
): DependencyWarning[] {
  return [...linearPlanWarnings(tasks), ...unsupportedDependencyWarnings(tasks, opts)];
}

function linearPlanWarnings(tasks: AtomicTask[]): DependencyWarning[] {
  if (tasks.length < LINEAR_PLAN_MIN_TASKS) return [];
  const criticalPath = criticalPathOf(tasks);
  // 순환은 continuity 단계에서 되감기로 따로 다룬다
  if (!criticalPath || criticalPath.length / tasks.length <= LINEAR_PLAN_RATIO) return [];
  return [
    {
      kind: 'linear_plan',
      message:
        `태스크 ${tasks.length}개 중 ${criticalPath.length}개가 크리티컬 패스 한 줄에 걸려 있어요. ` +
        '머지 순서나 리뷰 순서, 브랜치를 쌓는 순서를 dependsOn에 적지 않았는지 보고 앞 태스크가 만든 것을 실제로 쓰는 의존만 남겨 주세요.',
      criticalPath,
      totalTasks: tasks.length,
    },
  ];
}

/**
 * 양쪽 태스크가 files를 밝힌 의존만 본다. files가 없는 쪽이 있으면 판단할 재료가 없어 건너뛴다.
 */
function unsupportedDependencyWarnings(
  tasks: AtomicTask[],
  opts: DependencyCheckOptions,
): DependencyWarning[] {
  const byId = new Map(tasks.map((t) => [t.taskId, t]));
  const reachesByGraph = graphReach(opts);
  const warnings: DependencyWarning[] = [];

  for (const task of tasks) {
    if (!task.files) continue;
    for (const depId of new Set(task.dependsOn)) {
      const dep = byId.get(depId);
      if (!dep?.files || depId === task.taskId) continue;
      if (isSupported(task, task.files, dep, dep.files, reachesByGraph)) continue;
      warnings.push({
        kind: 'unsupported_dependency',
        message:
          `${task.taskId}의 의존 ${depId}에는 겹치는 파일도, 앞 태스크가 만든 것을 쓴다는 근거도 없어요. ` +
          '앞 태스크의 산출물을 안 쓰면 dependsOn에서 빼 주세요. ' +
          (dep.files.length === 0
            ? '쓴다면 앞 태스크가 파일을 안 바꾸니 dependencyEvidence.reason에 무엇을 넘겨받는지 적어 주세요.'
            : '쓴다면 dependencyEvidence.uses에 그 파일 경로를 적어 주세요.'),
        taskId: task.taskId,
        dependsOn: depId,
      });
    }
  }

  return warnings;
}

type GraphReach = (fromFiles: string[], toFiles: string[]) => boolean;

function isSupported(
  task: AtomicTask,
  taskFiles: string[],
  dep: AtomicTask,
  depFiles: string[],
  reachesByGraph: GraphReach | undefined,
): boolean {
  const depFileSet = new Set(depFiles.map(normalizePath));
  const ownFiles = taskFiles.map(normalizePath);
  if (ownFiles.some((f) => depFileSet.has(f))) return true;

  const evidence = task.dependencyEvidence?.find((e) => e.taskId === dep.taskId);
  const usedFiles = (evidence?.uses ?? []).map((u) => normalizePath(u.split('#')[0]!));
  if (usedFiles.some((f) => depFileSet.has(f))) return true;

  // 조사나 판단처럼 파일을 안 바꾸는 태스크의 산출물은 파일로 확인할 길이 없어 적힌 근거를 믿는다
  if (depFiles.length === 0) return Boolean(evidence?.reason.trim());

  return reachesByGraph?.(depFiles, [...ownFiles, ...usedFiles]) ?? false;
}

/**
 * 앞 태스크 파일을 바꿨을 때 영향받는 파일에 이 태스크 파일이 들어가는지 코드 그래프로 본다.
 * 그래프가 없거나 조회가 실패하면 연결을 못 찾은 것으로 친다.
 */
function graphReach({ codeGraph, repoRoot }: DependencyCheckOptions): GraphReach | undefined {
  if (!codeGraph || !repoRoot) return undefined;
  try {
    if (!codeGraph.dbExists(repoRoot)) return undefined;
  } catch {
    return undefined;
  }

  const impactedCache = new Map<string, Set<string> | null>();
  return (fromFiles, toFiles) => {
    // 빈 목록을 넘기면 blastRadius가 git 변경 파일로 대신 채운다
    if (fromFiles.length === 0 || toFiles.length === 0) return false;
    const key = fromFiles.join('\0');
    let impacted = impactedCache.get(key);
    if (impacted === undefined) {
      try {
        const { impactedFiles } = codeGraph.blastRadius(repoRoot, { changedFiles: fromFiles });
        impacted = new Set(impactedFiles.map((f) => resolve(repoRoot, f)));
      } catch {
        impacted = null;
      }
      impactedCache.set(key, impacted);
    }
    const found = impacted;
    return found !== null && toFiles.some((f) => found.has(resolve(repoRoot, f)));
  };
}

function normalizePath(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}
