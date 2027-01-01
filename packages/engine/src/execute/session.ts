import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { real } from '#core/utils/parent-worktree.js';
import { resolveSessionOrigin } from '#core/utils/session-origin.js';
import { githubRepositoryName } from '../harness-review/related-repos.js';
import { claimPlanDestination } from './plan-destination.js';
import { randomUUID } from 'node:crypto';
import type {
  AcCheckRun,
  BlockedTaskChoice,
  ExecuteSession,
  PublicApiAddition,
  ExecutionPlan,
  PlanningStepResult,
  Spec,
  TaskExecutionResult,
  EvaluationResult,
  EvidenceFailure,
  StructuralResult,
  DriftScore,
  SpecPatch,
  SpecDelta,
  FixTask,
  EvolutionGeneration,
  TerminationReason,
  RoleMatch,
  RoleConsensus,
  SubTask,
  AuditResult,
  StructuralCommand,
  BaselineCapture,
  BaselineSkipReason,
  WorkingTreeBaseline,
  HumanGate,
  HumanGateResolution,
} from '#core/core/types.js';
import { ExecuteSessionNotFoundError, PlanRepositoryError } from '#core/core/errors.js';
import {
  EventSourcedSessionCache,
  type LoadedSession,
} from '#core/events/event-sourced-session.js';
import {
  BASELINE_EVENT_DIRTY_LIMIT,
  DEFAULT_SESSION_TTL_MS,
  TASK_BREAKER_THRESHOLD,
} from '#core/core/constants.js';
import type { TaskBaselineMode } from '#core/core/config.js';
import { logger } from '#core/core/logger.js';
import type { IEventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import {
  EXECUTE_AGGREGATE_TYPE,
  ExecuteSessionRepository,
  addFixArtifacts,
  applyEvolveTaskResult,
  applyExecutionStarted,
  applyHumanEyeResolved,
  applyPublicApiAdded,
  applyReExecutionStarted,
  applyTaskBlocked,
  applyTaskResult,
  applyTaskUnblocked,
  applyWorktreeBaseline,
  taskResultPayload,
  createInitialExecuteSession,
  buildShortCircuitEvaluation,
  type HumanEyeResolution,
  type TaskUnblock,
} from './repository.js';
import { applyVerificationFailure } from './change-audit.js';
import {
  applyTaskCheckpoint,
  executionStartCheckpoint,
  type TaskCheckpointRecord,
} from './task-checkpoint.js';
import {
  nextTaskBlock,
  waitingTaskBlocks,
  type VerificationFailureRecord,
} from './task-breaker.js';
import { redactSecrets } from '#core/utils/redact-secrets.js';
import { normalizeSpec } from '#core/core/acceptance-criteria.js';

// evolve_fix 프롬프트가 출력 끝 500자를 쓰므로 그보다 넉넉히 끝을 남긴다
const EVENT_OUTPUT_TAIL = 2000;

/**
 * 구조 평가 결과를 이벤트에 싣는 꼴로 바꾼다. 원장은 지워지지 않으므로 빌드 로그 원문을
 * 남기지 않는다. 토큰은 원문 전체에서 가린 뒤 자른다 — 잘린 조각에서는 패턴이 안 걸린다.
 * 메모리의 세션은 원문을 그대로 둔다.
 */
function toEventStructuralResult(
  result: StructuralResult | undefined,
): StructuralResult | undefined {
  if (!result) return undefined;
  return {
    ...result,
    commands: result.commands.map((c) => ({
      ...c,
      command: redactSecrets(c.command),
      output: toEventOutput(c.output),
    })),
  };
}

function toEventOutput(raw: string): string {
  const output = redactSecrets(raw);
  return output.length <= EVENT_OUTPUT_TAIL
    ? output
    : `…(앞 ${output.length - EVENT_OUTPUT_TAIL}자 생략)\n${output.slice(-EVENT_OUTPUT_TAIL)}`;
}

/** run은 그대로 싣는다. 스펙에 이미 원문이 있고 재구성한 세션이 보고된 명령과 대조할 때 쓴다 */
function toEventAcCheckRuns(runs: readonly AcCheckRun[]): AcCheckRun[] {
  return runs.map((r) => (r.output === undefined ? r : { ...r, output: toEventOutput(r.output) }));
}

/** 이벤트에 싣기에 너무 많은 dirty 해시 수. 실을 수 있으면 0이다 */
function oversizedDirtyCount(baseline: WorkingTreeBaseline | undefined): number {
  const count = baseline ? Object.keys(baseline.dirty).length : 0;
  return count > BASELINE_EVENT_DIRTY_LIMIT ? count : 0;
}

/** 재구성한 세션에서 사유만 남은 워크트리에 메모리의 기준을 다시 얹는다 */
function restoreWorktreeBaseline(session: ExecuteSession, baseline: WorkingTreeBaseline): void {
  const { repoRoot } = baseline;
  if (session.worktreeBaselines?.[repoRoot]?.skipped !== 'baseline_truncated') return;
  session.worktreeBaselines = { ...session.worktreeBaselines, [repoRoot]: { baseline } };
}

/** 계획을 처음 준비할 때 대상 레포를 못 정한 이유. root를 어느 인자로도 안 넘겼으면 passedAs를 비운다 */
export function initialRepositoryError(
  root: string | undefined,
  passedAs?: 'codeGraphRepoRoot' | 'cwd',
): PlanRepositoryError {
  if (root === undefined || existsSync(root))
    return new PlanRepositoryError(
      '현재 작업 위치의 대상 레포를 확인할 수 없어요',
      '대상 레포의 origin을 확인한 뒤 Spec으로 계획을 준비해 주세요',
    );
  const folder = JSON.stringify(root);
  return new PlanRepositoryError(
    '현재 작업 위치의 폴더가 없어 대상 레포를 확인할 수 없어요',
    `${passedAs ? `${passedAs}로 넘긴 폴더` : '서버를 실행한 폴더'} ${folder}가 없어요. 대상 레포의 체크아웃 중 실제로 있는 폴더의 경로를 ${passedAs ?? 'codeGraphRepoRoot'}로 넘겨 주세요`,
  );
}

/**
 * 실행 세션의 인메모리 캐시. 기준은 이벤트 스토어이고 캐시 무효화는 EventSourcedSessionCache가 맡는다.
 * 모든 변경 메서드가 get()부터 부르므로 쓰기도 최신 상태 위에서 한다.
 */
export class ExecuteSessionManager {
  private cache: EventSourcedSessionCache<ExecuteSession>;
  // 이벤트에 못 남긴 기준 트리(baseline_truncated). 재구성은 이벤트만 보므로 여기 따로 두고 다시 얹는다.
  // 세션당 실행 시작은 한 번뿐이라 세션 id로 묶어도 다른 시작의 기준 트리와 섞이지 않는다
  private memoryOnlyBaselines = new Map<string, WorkingTreeBaseline>();
  // 뒤에 더한 워크트리의 기준. 바깥 키는 세션 id, 안쪽 키는 워크트리다
  private memoryOnlyWorktrees = new Map<string, Map<string, WorkingTreeBaseline>>();
  // 태스크 기준점도 같은 이유로 따로 둔다. 키는 checkpointId다
  private memoryOnlyCheckpoints = new Map<string, WorkingTreeBaseline>();
  private repo: ExecuteSessionRepository;

  constructor(
    private eventStore: IEventStore,
    private taskBreakerThreshold: number = TASK_BREAKER_THRESHOLD,
    private taskBaseline: TaskBaselineMode = 'per_task',
  ) {
    this.repo = new ExecuteSessionRepository(eventStore, taskBreakerThreshold, taskBaseline);
    this.cache = new EventSourcedSessionCache(eventStore, EXECUTE_AGGREGATE_TYPE, (id) =>
      this.load(id),
    );
  }

  /**
   * EventStore에서 기존 세션을 복원하여 메모리 Map에 로드한다.
   * 서버 시작 시 한 번 호출.
   */
  loadFromStore(): void {
    for (const id of this.repo.list()) this.cache.reload(id);
  }

  private load(sessionId: string): LoadedSession<ExecuteSession> | null {
    const loaded = this.repo.load(sessionId);
    if (!loaded) return null;
    const kept = this.memoryOnlyBaselines.get(sessionId);
    if (kept && loaded.session.workingTreeBaselineSkipped === 'baseline_truncated') {
      loaded.session.workingTreeBaseline = kept;
      loaded.session.workingTreeBaselineSkipped = undefined;
      restoreWorktreeBaseline(loaded.session, kept);
    }
    for (const baseline of this.memoryOnlyWorktrees.get(sessionId)?.values() ?? []) {
      restoreWorktreeBaseline(loaded.session, baseline);
    }
    loaded.session.taskCheckpoints = loaded.session.taskCheckpoints?.map((checkpoint) => {
      const baseline = this.memoryOnlyCheckpoints.get(checkpoint.checkpointId);
      return baseline ? { ...checkpoint, baseline, baselineSkipped: undefined } : checkpoint;
    });
    return loaded;
  }

  private record(sessionId: string, eventType: EventType, payload: Record<string, unknown>): void {
    this.cache.append(sessionId, eventType, payload);
  }

  create(
    inputSpec: Spec,
    opts: { codeGraphRepoRoot?: string; conductorPlan?: boolean; cwd?: string } = {},
  ): ExecuteSession {
    // 캐스팅으로 들어온 옛 문자열 AC도 저장 전에 레코드로 바꾼다. 재구성 결과와 라이브 세션이 같아야 한다
    const spec = normalizeSpec(inputSpec);
    const origin = resolveSessionOrigin(opts.cwd ?? opts.codeGraphRepoRoot);
    const root = opts.codeGraphRepoRoot ? resolve(opts.codeGraphRepoRoot) : undefined;
    const name = root ? githubRepositoryName(root) : undefined;
    const targetRepository = name && root ? { name, root } : undefined;
    if (opts.conductorPlan && !targetRepository)
      throw initialRepositoryError(root, 'codeGraphRepoRoot');
    const session = createInitialExecuteSession({
      sessionId: randomUUID(),
      specId: spec.metadata.specId,
      spec,
      codeGraphRepoRoot: opts.codeGraphRepoRoot,
      targetRepository,
      origin,
      conductorPlan: opts.conductorPlan,
      timestamp: new Date().toISOString(),
      taskBreakerThreshold: this.taskBreakerThreshold,
      taskBaseline: this.taskBaseline,
    });

    this.cache.put(session.sessionId, session);

    this.record(session.sessionId, EventType.EXECUTE_SESSION_STARTED, {
      specId: spec.metadata.specId,
      goal: spec.goal,
      acCount: spec.acceptanceCriteria.length,
      spec,
      codeGraphRepoRoot: opts.codeGraphRepoRoot,
      targetRepository,
      ...origin,
      ...(opts.conductorPlan ? { conductorPlan: true as const } : {}),
      taskBreakerThreshold: this.taskBreakerThreshold,
      taskBaseline: this.taskBaseline,
    });

    logger.info('execute.started', {
      module: 'execute',
      sessionId: session.sessionId,
      specId: spec.metadata.specId,
      acCount: spec.acceptanceCriteria.length,
    });

    return session;
  }

  restorePreparedPlan(
    sessionId: string,
    spec: Spec,
    plan: ExecutionPlan,
    cwd: string,
    repo: string,
  ): ExecuteSession {
    if (this.eventStore.countByAggregate(EXECUTE_AGGREGATE_TYPE, sessionId) === 0) {
      if (githubRepositoryName(cwd) !== repo)
        throw new Error(`배정된 워크트리의 대상 레포 ${repo}를 확인하지 못했어요`);
      this.record(sessionId, EventType.EXECUTE_SESSION_STARTED, {
        specId: spec.metadata.specId,
        goal: spec.goal,
        spec,
        codeGraphRepoRoot: cwd,
        preparedPlan: plan,
        targetRepository: { name: repo, root: cwd },
        ...resolveSessionOrigin(cwd),
        taskBreakerThreshold: this.taskBreakerThreshold,
        taskBaseline: this.taskBaseline,
      });
    }
    const session = this.get(sessionId);
    if (
      session.specId !== plan.specId ||
      session.executionPlan?.planId !== plan.planId ||
      session.codeGraphRepoRoot !== cwd
    )
      this.rejectPlanBoundary(
        session,
        '이미 다른 실행 계획이나 워크트리에 연결된 세션이에요',
        '컨덕터에서 현재 배정된 워크트리와 주문 ID를 확인해 주세요',
      );
    this.assertPlanRepository(sessionId, cwd, repo);
    return session;
  }

  private rejectPlanBoundary(session: ExecuteSession, error: string, nextStep: string): never {
    if (session.planBoundaryError !== error) {
      this.record(session.sessionId, EventType.EXECUTE_REPOSITORY_CHECKED, { error });
      session.planBoundaryError = error;
    }
    throw new PlanRepositoryError(error, nextStep);
  }

  selectConductorPlan(sessionId: string, cwd?: string, expectedRepo?: string): void {
    const session = this.get(sessionId);
    if (
      session.assignedWorktree ||
      (session.status !== 'planning' && session.status !== 'plan_complete')
    )
      throw new Error('구현을 시작하기 전의 원본 실행 세션을 골라 주세요');
    // 주문에는 계획만 실려서 넘기면 더한 이름과 이유가 사라진다
    if (session.publicApiAdditions)
      throw new Error(
        `계획을 확정한 뒤 공개 API(${session.publicApiAdditions.map((a) => a.name).join(', ')})를 더한 세션이라 컨덕터에 못 넘겨요. 이 이름을 plannedStructure.publicApi에 넣어 계획을 새로 세워 주세요`,
      );
    this.assertPlanRepository(sessionId, cwd, expectedRepo, true);
    if (!session.conductorPlan) {
      this.record(sessionId, EventType.EXECUTE_CONDUCTOR_SELECTED, {});
      session.conductorPlan = true;
    }
  }

  assertPlanRepository(
    sessionId: string,
    cwd?: string,
    expectedRepo?: string,
    required = false,
  ): void {
    const session = this.get(sessionId);
    if (!required && !session.conductorPlan && !session.assignedWorktree && !expectedRepo) return;
    const target = session.targetRepository;
    if (!target)
      this.rejectPlanBoundary(
        session,
        '계획의 기준 레포가 기록되지 않았어요',
        '현재 레포의 origin을 확인한 뒤 Spec으로 계획을 다시 준비해 주세요',
      );
    const original = githubRepositoryName(target.root);
    if (!original || original !== target.name) {
      const checkout = JSON.stringify(target.root);
      if (!existsSync(target.root))
        this.rejectPlanBoundary(
          session,
          `기록된 체크아웃 ${checkout} 폴더가 없어 대상 레포 ${target.name}을 확인할 수 없어요`,
          // 워커가 계획을 새로 준비하면 주문과 끊긴 세션이 된다. 멈췄다고 보고하면 끊김 판정을 기다리지 않고 컨덕터가 재개로 넘긴다
          session.assignedWorktree
            ? '배정된 워크트리(위의 기록된 체크아웃)가 없어 이 세션으로는 이어 갈 수 없어요. 계획을 다시 준비하지 말고 컨덕터에 멈췄다고 보고해 주세요. 보고하려면 남아 있는 폴더로 이동한 뒤 지시서의 gestalt conductor worker report 명령에 --status stopped --stop-reason error --summary "배정된 워크트리가 없음"을 붙여 실행하면 돼요. 컨덕터가 주문을 재개하면 새 워커가 자기 워크트리에서 계획을 복원해요'
            : `origin이 ${target.name}인 체크아웃에서 Spec으로 계획을 다시 준비해 주세요. sessionId 없이 prepare_conductor에 spec과 그 체크아웃의 경로(codeGraphRepoRoot)를 넘기면 돼요`,
        );
      const detail = original
        ? `기록된 체크아웃 ${checkout}의 origin이 ${original}로 바뀌었어요`
        : `기록된 체크아웃 ${checkout}에서 대상 레포 ${target.name}을 확인할 수 없어요`;
      const remoteCommand = original
        ? 'git remote set-url origin <확인한 URL>로 수정해 주세요.'
        : 'git remote -v로 확인해 주세요. origin이 없으면 git remote add origin <확인한 URL>로 추가하고 기존 origin의 주소가 틀렸으면 git remote set-url origin <확인한 URL>로 수정해 주세요.';
      this.rejectPlanBoundary(
        session,
        detail,
        `기록된 체크아웃 ${checkout}에서 origin이 ${target.name}을 가리키도록 복구해 주세요. ${remoteCommand} 같은 계획을 다시 요청해 주세요. 해당 체크아웃을 복구할 수 없으면 올바른 체크아웃에서 Spec으로 계획을 다시 준비해 주세요`,
      );
    }
    if (expectedRepo && target.name !== expectedRepo)
      this.rejectPlanBoundary(
        session,
        `기록된 레포 ${target.name}과 대상 레포 ${expectedRepo}가 달라요`,
        `origin이 ${target.name}인 체크아웃에서 다시 시도해 주세요. 다른 레포가 대상이면 해당 레포에서 Spec으로 계획을 준비해 주세요`,
      );
    const location = cwd ?? target.root;
    if (session.assignedWorktree && real(location) !== real(session.assignedWorktree))
      this.rejectPlanBoundary(
        session,
        '이 주문의 작업과 검증은 배정된 워크트리에서 진행해 주세요',
        'plan load가 반환한 cwd로 다시 호출해 주세요',
      );
    const actual = location === target.root ? original : githubRepositoryName(location);
    if (!actual && !existsSync(location))
      this.rejectPlanBoundary(
        session,
        `현재 작업 위치의 폴더가 없어 계획의 대상 레포 ${target.name}을 확인할 수 없어요`,
        `넘긴 폴더 ${JSON.stringify(location)}가 없어요. origin이 ${target.name}이고 실제로 있는 체크아웃의 경로를 cwd로 넘겨 주세요. 다만 없는 경로를 codeGraphRepoRoot로 넘겼다면 cwd 대신 codeGraphRepoRoot 값을 바꿔 주세요`,
      );
    if (!actual)
      this.rejectPlanBoundary(
        session,
        `계획의 대상 레포 ${target.name}을 현재 작업 위치에서 확인할 수 없어요`,
        `작업 위치에서 origin이 ${target.name}을 가리키는지 확인한 뒤 다시 시도해 주세요`,
      );
    if (actual !== target.name)
      this.rejectPlanBoundary(
        session,
        `계획의 대상 레포 ${target.name}이 작업 위치의 레포 ${actual}와 달라요`,
        `origin이 ${target.name}인 체크아웃에서 다시 시도해 주세요. 레포 변경이 의도한 것이면 Spec으로 계획을 다시 준비해 주세요`,
      );
    if (session.planBoundaryError) {
      this.record(session.sessionId, EventType.EXECUTE_REPOSITORY_CHECKED, { error: null });
      delete session.planBoundaryError;
    }
  }

  /**
   * updatedAt(마지막 활동) 기준으로 ttlMs를 초과한 인메모리 세션을 제거한다.
   * SQLite 이벤트 원장은 보존되므로 지운 세션도 get()이 다시 재구성한다.
   * @returns 제거된 세션 수
   */
  cleanup(ttlMs = DEFAULT_SESSION_TTL_MS): number {
    return this.cache.cleanup(ttlMs);
  }

  get(sessionId: string): ExecuteSession {
    const session = this.cache.find(sessionId);
    if (!session) throw new ExecuteSessionNotFoundError(sessionId);
    return session;
  }

  addPlanningStep(sessionId: string, stepResult: PlanningStepResult): void {
    const session = this.get(sessionId);
    // 기록이 실패하면 세션도 그대로여야 다시 냈을 때 원장과 어긋나지 않는다. 아래 둘도 같다
    this.record(sessionId, EventType.EXECUTE_PLANNING_STEP_COMPLETED, {
      principle: stepResult.principle,
      stepNumber: session.planningSteps.length + 1,
      stepResult,
    });

    session.planningSteps.push(stepResult);
    session.currentStep = session.planningSteps.length + 1;
    session.updatedAt = new Date().toISOString();
  }

  /**
   * planningSteps를 앞에서 keepSteps개만 남기고 잘라낸다. DAG가 무효일 때 closure부터 다시 받으려고 쓴다.
   * replay도 같은 길이로 잘라야 하므로 keepSteps를 이벤트에 그대로 싣는다.
   */
  rewindPlanning(sessionId: string, keepSteps: number, detail: Record<string, unknown>): void {
    const session = this.get(sessionId);
    this.record(sessionId, EventType.EXECUTE_PLANNING_REWOUND, { ...detail, keepSteps });

    session.planningSteps.splice(keepSteps);
    session.currentStep = session.planningSteps.length + 1;
    session.updatedAt = new Date().toISOString();
  }

  completePlan(sessionId: string, plan: ExecutionPlan): void {
    const session = this.get(sessionId);
    this.record(sessionId, EventType.EXECUTE_PLAN_COMPLETED, {
      planId: plan.planId,
      taskCount: plan.atomicTasks.length,
      groupCount: plan.taskGroups.length,
      executionPlan: plan,
    });

    session.executionPlan = plan;
    session.status = 'plan_complete';
    session.updatedAt = new Date().toISOString();
  }

  /** 확정한 계획은 그대로 두고 더한 공개 API 이름만 따로 쌓는다. 받아도 되는지는 부르는 쪽이 본다 */
  addPublicApi(sessionId: string, additions: PublicApiAddition[]): void {
    const session = this.get(sessionId);
    applyPublicApiAdded(session, additions);
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EXECUTE_PUBLIC_API_ADDED, {
      planId: session.executionPlan?.planId,
      additions,
    });
  }

  startExecution(sessionId: string, capture?: BaselineCapture): void {
    const session = this.get(sessionId);
    this.assertPlanRepository(sessionId, capture?.repoRoot);
    if (session.executionPlan && !session.assignedWorktree)
      claimPlanDestination(session.executionPlan.planId, { kind: 'local' });
    const baseline = capture?.baseline;
    applyExecutionStarted(session, {
      workingTreeBaseline: baseline,
      workingTreeBaselineSkipped: baseline ? undefined : capture?.skipped,
      baselineRepoRoot: capture?.worktree,
    });
    session.updatedAt = new Date().toISOString();

    // 해시가 너무 많으면 이벤트에는 사유만 남긴다. 이 프로세스가 사는 동안은 메모리의 기준 트리로 대조한다
    const dirtyCount = oversizedDirtyCount(baseline);
    if (baseline && dirtyCount) this.memoryOnlyBaselines.set(sessionId, baseline);
    const eventSkipped: BaselineSkipReason | undefined = dirtyCount
      ? 'baseline_truncated'
      : session.workingTreeBaselineSkipped;

    this.record(sessionId, EventType.EXECUTE_EXECUTION_STARTED, {
      planId: session.executionPlan?.planId,
      taskCount: session.executionPlan?.atomicTasks.length,
      ...(baseline && !dirtyCount ? { workingTreeBaseline: baseline } : {}),
      ...(eventSkipped ? { workingTreeBaselineSkipped: eventSkipped } : {}),
      ...(dirtyCount
        ? { baselineRepoRoot: baseline?.repoRoot, baselineDirtyCount: dirtyCount }
        : {}),
      ...(!baseline && capture?.worktree ? { baselineRepoRoot: capture.worktree } : {}),
    });
    const start = executionStartCheckpoint(this.get(sessionId));
    if (start) this.addTaskCheckpoint(sessionId, start);
  }

  /**
   * 실행 중인 세션에 다른 워크트리의 시작 기준을 더한다. 같은 워크트리가 이미 있으면 처음 것을 두고
   * false를 돌려준다. 다시 잡으면 그사이 고친 파일이 바뀐 게 없는 것으로 보인다
   */
  addWorktreeBaseline(sessionId: string, baseline: WorkingTreeBaseline): boolean {
    const session = this.get(sessionId);
    const { repoRoot } = baseline;
    if (session.worktreeBaselines?.[repoRoot]) return false;
    applyWorktreeBaseline(session, { repoRoot, baseline });
    session.updatedAt = new Date().toISOString();

    const dirtyCount = oversizedDirtyCount(baseline);
    if (!dirtyCount) {
      this.record(sessionId, EventType.EXECUTE_WORKTREE_BASELINE_ADDED, { repoRoot, baseline });
      return true;
    }
    const kept = this.memoryOnlyWorktrees.get(sessionId) ?? new Map<string, WorkingTreeBaseline>();
    this.memoryOnlyWorktrees.set(sessionId, kept.set(repoRoot, baseline));
    this.record(sessionId, EventType.EXECUTE_WORKTREE_BASELINE_ADDED, {
      repoRoot,
      skipped: 'baseline_truncated',
      baselineDirtyCount: dirtyCount,
    });
    return true;
  }

  addTaskCheckpoint(sessionId: string, record: TaskCheckpointRecord): void {
    const session = this.get(sessionId);
    applyTaskCheckpoint(session, record);
    session.updatedAt = new Date().toISOString();

    const { baseline, ...rest } = record.checkpoint;
    const dirtyCount = oversizedDirtyCount(baseline);
    if (baseline && dirtyCount) {
      this.memoryOnlyCheckpoints.set(rest.checkpointId, baseline);
      this.record(sessionId, EventType.EXECUTE_TASK_CHECKPOINT, {
        checkpoint: { ...rest, baselineSkipped: 'baseline_truncated' },
        assignedTaskIds: record.assignedTaskIds,
        baselineDirtyCount: dirtyCount,
      });
      return;
    }
    this.record(sessionId, EventType.EXECUTE_TASK_CHECKPOINT, { ...record });
  }

  addTaskResult(sessionId: string, taskResult: TaskExecutionResult): void {
    const session = this.get(sessionId);
    applyTaskResult(session, taskResult);
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EXECUTE_TASK_COMPLETED, taskResultPayload(taskResult));
    this.blockWhenLimitReached(session, taskResult.taskId);

    logger.info('execute.task_completed', {
      module: 'execute',
      sessionId,
      taskId: taskResult.taskId,
      status: taskResult.status,
    });
  }

  /** 완료 보고를 돌려보낸 기록. 결과로는 안 남기고 연속 실패만 센다 */
  recordVerificationFailure(sessionId: string, record: VerificationFailureRecord): void {
    const session = this.get(sessionId);
    applyVerificationFailure(session, record);
    session.updatedAt = new Date().toISOString();
    this.record(sessionId, EventType.EXECUTE_TASK_VERIFICATION_FAILED, { ...record });
    this.blockWhenLimitReached(session, record.taskId);
  }

  private blockWhenLimitReached(session: ExecuteSession, taskId: string): void {
    const block = nextTaskBlock(session, taskId, new Date().toISOString());
    if (!block) return;
    applyTaskBlocked(session, block);
    this.record(session.sessionId, EventType.EXECUTE_TASK_BLOCKED, { ...block });
    logger.info('execute.task_blocked', {
      module: 'execute',
      sessionId: session.sessionId,
      taskId,
      failures: block.failures,
    });
  }

  /** 사람 답을 기록한다. 이미 풀렸거나 끝난 세션의 막힘이면 아무것도 안 하고 false를 돌려준다 */
  resolveTaskBlock(
    sessionId: string,
    blockId: string,
    choice: BlockedTaskChoice,
    answeredFrom?: string,
  ): boolean {
    const session = this.get(sessionId);
    if (!waitingTaskBlocks(session).some((b) => b.blockId === blockId)) return false;

    const unblock: TaskUnblock = {
      blockId,
      choice,
      resolvedAt: new Date().toISOString(),
      ...(answeredFrom ? { answeredFrom } : {}),
    };
    applyTaskUnblocked(session, unblock);
    session.updatedAt = unblock.resolvedAt;
    this.record(sessionId, EventType.EXECUTE_TASK_UNBLOCKED, { ...unblock });
    logger.info('execute.task_unblocked', { module: 'execute', sessionId, blockId, choice });
    return true;
  }

  startStructuralEvaluation(
    sessionId: string,
    commands: StructuralCommand[],
    acCheckRuns: AcCheckRun[] = [],
  ): void {
    const session = this.get(sessionId);
    session.evaluateStage = 'structural';
    session.structuralCommands = commands;
    session.acCheckRuns = acCheckRuns;
    session.humanEyeCheck = undefined;
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EVALUATE_STRUCTURAL_STARTED, {
      taskResultCount: session.taskResults.length,
      commands,
      acCheckRuns,
    });
  }

  completeStructuralStage(
    sessionId: string,
    structuralResult: StructuralResult,
    acCheckRuns: AcCheckRun[] = [],
  ): void {
    const session = this.get(sessionId);
    session.structuralResult = structuralResult;
    session.acCheckRuns = acCheckRuns;
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EVALUATE_STRUCTURAL_COMPLETED, {
      allPassed: structuralResult.allPassed,
      // 축약 commands는 structuralResult를 모르는 이전 버전이 이 원장을 읽을 때 쓴다
      commands: structuralResult.commands.map((c) => ({ name: c.name, exitCode: c.exitCode })),
      structuralResult: toEventStructuralResult(structuralResult),
      acCheckRuns: toEventAcCheckRuns(acCheckRuns),
    });
  }

  startContextualEvaluation(sessionId: string): void {
    const session = this.get(sessionId);
    session.evaluateStage = 'contextual';
    session.humanEyeCheck = undefined;
    session.evidenceRejections = undefined;
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EVALUATE_CONTEXTUAL_STARTED, {
      structuralPassed: session.structuralResult?.allPassed ?? false,
    });
  }

  shortCircuitEvaluation(sessionId: string, reason: string): void {
    const session = this.get(sessionId);
    session.evaluateStage = 'complete';
    session.status = 'completed';
    session.evolveStage = undefined;
    session.evaluationResult = buildShortCircuitEvaluation(session.spec, reason);
    session.evaluatedGeneration = session.currentGeneration;
    session.unblockedSinceEvaluation = undefined;
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EVALUATE_SHORT_CIRCUITED, {
      reason,
      structuralResult: toEventStructuralResult(session.structuralResult),
      evaluationResult: session.evaluationResult,
    });

    this.record(sessionId, EventType.EXECUTE_SESSION_COMPLETED, {
      overallScore: 0,
      shortCircuited: true,
    });
  }

  /** 틀린 근거가 든 제출을 저장하지 않고 돌려보냈다고 남긴다. 단계는 맥락 평가에 그대로 둔다 */
  rejectEvidence(
    sessionId: string,
    rejection: { attempt: number; failures: EvidenceFailure[] },
  ): void {
    const session = this.get(sessionId);
    session.evidenceRejections = rejection.attempt;
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EXECUTE_EVIDENCE_REJECTED, { ...rejection });
  }

  completeEvaluation(
    sessionId: string,
    evaluationResult: EvaluationResult,
    acCheckRuns: AcCheckRun[] = [],
    evidenceRoot?: string,
  ): void {
    const session = this.get(sessionId);
    session.evaluationResult = evaluationResult;
    session.evaluatedGeneration = session.currentGeneration;
    session.unblockedSinceEvaluation = undefined;
    session.acCheckRuns = acCheckRuns;
    session.evaluateStage = 'complete';
    session.status = 'completed';
    // 재평가가 끝나면 재실행 단계도 끝난다. 성공 응답에는 다음 action이 없어 evolve가 닫아 주지 않는다
    session.evolveStage = undefined;
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EXECUTE_EVALUATION_COMPLETED, {
      overallScore: evaluationResult.overallScore,
      goalAlignment: evaluationResult.goalAlignment,
      satisfiedCount: evaluationResult.verifications.filter((v) => v.satisfied).length,
      totalCount: evaluationResult.verifications.length,
      evaluationResult,
      acCheckRuns: toEventAcCheckRuns(acCheckRuns),
      ...(evidenceRoot ? { evidenceRoot } : {}),
    });

    this.record(sessionId, EventType.EXECUTE_SESSION_COMPLETED, {
      overallScore: evaluationResult.overallScore,
    });

    logger.info('execute.completed', {
      module: 'execute',
      sessionId,
      overallScore: evaluationResult.overallScore,
      goalAlignment: evaluationResult.goalAlignment,
    });
  }

  /** 사람이 눈으로 볼 AC의 답을 기다린다고 남긴다 */
  requestHumanEye(sessionId: string, request: { acIds: string[]; requestedAt: string }): void {
    const session = this.get(sessionId);
    session.humanEyeCheck = { ...request, status: 'waiting' };
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EXECUTE_HUMAN_EYE_REQUESTED, { ...request });
  }

  /** 사람 답을 남긴다. 거절이면 묶인 AC를 미충족으로 바꾼 평가 결과를 함께 받는다 */
  resolveHumanEye(sessionId: string, resolution: HumanEyeResolution): void {
    const session = this.get(sessionId);
    applyHumanEyeResolved(session, resolution);
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EXECUTE_HUMAN_EYE_RESOLVED, { ...resolution });
  }

  addDriftScore(sessionId: string, driftScore: DriftScore): void {
    const session = this.get(sessionId);
    session.driftHistory.push(driftScore);
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EXECUTE_DRIFT_MEASURED, {
      taskId: driftScore.taskId,
      driftScore,
    });
  }

  // ─── Evolution Loop Methods ─────────────────────────────────

  startStructuralFix(sessionId: string): void {
    const session = this.get(sessionId);
    session.evolveStage = 'fix';
    session.status = 'executing';
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EVOLVE_STRUCTURAL_FIX_STARTED, {
      generation: session.currentGeneration,
      structuralResult: toEventStructuralResult(session.structuralResult),
    });
  }

  completeStructuralFix(sessionId: string, fixTasks: FixTask[]): void {
    const session = this.get(sessionId);
    const generation = session.currentGeneration;

    // Reset evaluation state so the session re-enters structural/contextual re-evaluation
    session.evaluateStage = undefined;
    session.structuralResult = undefined;
    session.acCheckRuns = undefined;
    session.evaluationResult = undefined;
    session.humanEyeCheck = undefined;
    session.unblockedSinceEvaluation = undefined;
    session.status = 'executing';
    addFixArtifacts(session, fixTasks);
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EVOLVE_STRUCTURAL_FIX_COMPLETED, {
      generation,
      fixCount: fixTasks.length,
      fixTasks,
      // replay 시 정확히 복원하기 위해 리셋된 상태값을 명시적으로 기록 (undefined는 JSON에서 유실되므로 null 사용)
      resetState: {
        evaluateStage: null,
        structuralResult: null,
        evaluationResult: null,
        status: 'executing' as const,
      },
    });
  }

  patchSpec(sessionId: string, patch: SpecPatch, newSpec: Spec, delta: SpecDelta): void {
    const session = this.get(sessionId);
    session.currentGeneration++;
    session.spec = newSpec;
    session.evolveStage = 'patch';
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EVOLVE_SPEC_PATCHED, {
      generation: session.currentGeneration,
      patch,
      spec: newSpec,
      delta,
    });
  }

  startReExecution(sessionId: string, taskIds: string[]): void {
    const session = this.get(sessionId);
    session.evolveStage = 're_executing';
    session.status = 'executing';
    applyReExecutionStarted(session, taskIds);
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EVOLVE_RE_EXECUTION_STARTED, {
      generation: session.currentGeneration,
      taskIds,
    });
  }

  addEvolveTaskResult(sessionId: string, taskResult: TaskExecutionResult): void {
    const session = this.get(sessionId);
    applyEvolveTaskResult(session, taskResult);
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EVOLVE_TASK_COMPLETED, {
      generation: session.currentGeneration,
      ...taskResultPayload(taskResult),
    });
    this.blockWhenLimitReached(session, taskResult.taskId);
  }

  recordEvolutionGeneration(sessionId: string, generation: EvolutionGeneration): void {
    const session = this.get(sessionId);
    session.evolutionHistory.push(generation);
    session.updatedAt = new Date().toISOString();
  }

  // ─── Role Agent Methods ────────────────────────────────────

  setRoleMatches(sessionId: string, taskId: string, matches: RoleMatch[]): void {
    const session = this.get(sessionId);
    if (!session.roleMatches) session.roleMatches = [];
    session.roleMatches = matches;
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.ROLE_MATCH_COMPLETED, {
      taskId,
      matchCount: matches.length,
      agents: matches.map((m) => m.agentName),
      matches,
    });
  }

  setRoleConsensus(sessionId: string, taskId: string, consensus: RoleConsensus): void {
    const session = this.get(sessionId);
    session.roleConsensus = consensus;
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.ROLE_CONSENSUS_COMPLETED, {
      taskId,
      participatingAgents: consensus.perspectives.map((p) => p.agentName),
      conflictCount: consensus.conflictResolutions.length,
      consensus,
    });
  }

  clearRoleState(sessionId: string): void {
    const session = this.get(sessionId);
    session.roleMatches = undefined;
    session.roleConsensus = undefined;
    session.updatedAt = new Date().toISOString();
    this.record(sessionId, EventType.ROLE_STATE_CLEARED, {});
  }

  // ─── Sub-task Methods ───────────────────────────────────────

  addSubTasks(sessionId: string, subTasks: SubTask[]): void {
    const session = this.get(sessionId);
    session.subTasks.push(...subTasks);
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EXECUTE_TASK_COMPLETED, {
      type: 'sub_tasks_spawned',
      parentTaskId: subTasks[0]?.parentTaskId,
      count: subTasks.length,
      taskIds: subTasks.map((t) => t.taskId),
      subTasks,
    });
  }

  setAuditResult(sessionId: string, auditResult: AuditResult): void {
    const session = this.get(sessionId);
    session.auditResult = auditResult;
    session.updatedAt = new Date().toISOString();
    this.record(sessionId, EventType.EXECUTE_AUDIT_COMPLETED, { auditResult });
  }

  // ─── Lateral Thinking Methods ───────────────────────────────

  startLateral(sessionId: string, persona: string, pattern: string): void {
    const session = this.get(sessionId);
    session.evolveStage = 'lateral';
    session.status = 'executing';
    session.lateralCurrentPersona = persona;
    session.lateralCurrentPattern = pattern;
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EVOLVE_LATERAL_STARTED, {
      generation: session.currentGeneration,
      persona,
      pattern,
      attemptNumber: session.lateralAttempts + 1,
    });
  }

  completeLateral(sessionId: string, persona: string, description: string): void {
    const session = this.get(sessionId);
    session.lateralTriedPersonas.push(persona);
    session.lateralAttempts++;
    session.lateralCurrentPersona = undefined;
    session.lateralCurrentPattern = undefined;
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EVOLVE_LATERAL_COMPLETED, {
      generation: session.currentGeneration,
      persona,
      description,
      attemptNumber: session.lateralAttempts,
    });
  }

  // ─── Human Gate Methods ─────────────────────────────────────

  openHumanGate(
    sessionId: string,
    gate: HumanGate,
    detail: { triedPersonas: string[]; bestScore: number },
  ): void {
    const session = this.get(sessionId);
    const open = session.humanGates.find((g) => g.status === 'open');
    if (open) throw new Error(`Human gate already open: ${open.gateId}`);
    session.humanGates.push(gate);
    session.status = 'awaiting_human';
    session.evolveStage = undefined;
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EVOLVE_HUMAN_ESCALATION, {
      ...detail,
      gate,
    });
  }

  resolveHumanGate(
    sessionId: string,
    gateId: string,
    resolution: HumanGateResolution,
    resumes: boolean,
  ): void {
    const session = this.get(sessionId);
    const gate = session.humanGates.find((g) => g.gateId === gateId);
    if (!gate) throw new Error(`Gate not found: ${gateId}`);
    gate.status = 'resolved';
    gate.resolution = resolution;
    if (resumes) session.status = 'executing';
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EVOLVE_HUMAN_GATE_RESOLVED, {
      gateId,
      resolution,
      resumes,
    });
  }

  terminate(sessionId: string, reason: TerminationReason): void {
    const session = this.get(sessionId);
    session.terminationReason = reason;
    session.status = reason === 'success' ? 'completed' : 'failed';
    session.evolveStage = undefined;
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EVOLVE_TERMINATED, {
      reason,
      generation: session.currentGeneration,
      scoreHistory: session.evolutionHistory.map((g) => g.evaluationScore),
      evolutionHistory: session.evolutionHistory,
    });
  }

  fail(sessionId: string, reason: string): void {
    const session = this.get(sessionId);
    session.status = 'failed';
    session.updatedAt = new Date().toISOString();

    this.record(sessionId, EventType.EXECUTE_SESSION_FAILED, {
      reason,
    });

    logger.warn('execute.failed', {
      module: 'execute',
      sessionId,
      reason,
    });
  }

  listPersisted(): ExecuteSession[] {
    return this.repo.list().map((id) => this.get(id));
  }

  list(): ExecuteSession[] {
    return Array.from(this.cache.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}
