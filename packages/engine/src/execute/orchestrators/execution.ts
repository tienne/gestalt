import type {
  ExecuteSession,
  AtomicTask,
  TaskExecutionResult,
  DriftScore,
  RoleMatch,
  RolePerspective,
  RoleConsensus,
  RoleGuidance,
  BaselineCapture,
} from '#core/core/types.js';
import {
  ExecuteError,
  ExecuteSessionNotFoundError,
  PlanRepositoryError,
  TaskExecutionError,
  errorMessage,
} from '#core/core/errors.js';
import { type Result, ok, err } from '#core/core/result.js';
import { EXECUTION_PRINCIPLE_STRATEGY } from '#core/core/constants.js';
import { GestaltPrinciple } from '#core/core/types.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { ExecuteSessionManager } from '../session.js';
import { EXECUTE_AGGREGATE_TYPE } from '../repository.js';
import { EXECUTE_EXECUTION_SYSTEM_PROMPT, buildTaskExecutionPrompt } from '../prompts.js';
import { measureCodeDrift } from '../code-drift.js';
import { findPlanTask, taskIdsWithStatus } from '../parallel-groups.js';
import {
  findOpenTaskBlock,
  isTaskBreakerOn,
  refusedSubmission,
  sessionNextTask,
} from '../task-breaker.js';
import {
  captureWorkingTreeBaseline,
  sharesRepository,
  worktreeRootOf,
} from '../artifact-verifier.js';
import { acceptedResult, verificationFailureRecord, verifyCompletion } from '../change-audit.js';
import { recordWithCheckpoint } from '../task-checkpoint.js';
import { log } from '#core/core/log.js';
import type { AgentRegistry } from '../../agent/registry.js';
import { mergeSystemPrompt } from '../../agent/prompt-resolver.js';
import type { ExecuteCodeGraph } from '../code-graph-port.js';
import type { RoleAgentRegistry } from '../../agent/role-agent-registry.js';
import { RoleMatchEngine } from '../../agent/role-match-engine.js';
import { RolePromptGenerator } from '../../agent/role-prompt-generator.js';
import { RoleConsensusEngine } from '../../agent/role-consensus-engine.js';
import type {
  TaskExecutionContext,
  PassthroughRoleMatchResult,
  PassthroughRoleConsensusResult,
  PassthroughExecutionStartResult,
  PassthroughTaskSubmitResult,
  UnmatchedWorktree,
} from './types.js';

// ─── Helpers ─────────────────────────────────────────────────────

/** 넘긴 cwd로 견줄 워크트리를 못 정한 이유. root는 cwd의 git 최상위이고 null이면 못 구한 것이다 */
function unmatchedWorktree(
  session: ExecuteSession,
  root: string | null,
): UnmatchedWorktree | undefined {
  if (!session.worktreeBaselines) {
    // 기준을 기록하지 않던 때의 세션과 git 밖에서 시작한 세션. 앞의 것은 cwd를 줘도 대조하지 않는다
    return root && session.workingTreeBaselineSkipped ? 'not_started' : undefined;
  }
  // git 밖에서 시작했으면 뒤에 워크트리를 더했어도 git 작업 트리가 아닌 cwd의 보고는 대조 없이 받는다
  if (!root) return startedOutsideGit(session) ? undefined : 'not_worktree';
  return session.worktreeBaselines[root] ? undefined : 'not_started';
}

function startedOutsideGit(session: ExecuteSession): boolean {
  return session.workingTreeBaselineSkipped === 'no_baseline';
}

/** 실행 중에 더하려는 워크트리가 이 세션의 레포가 아니면 그 이유. git 밖에서 시작했으면 견줄 레포가 없다 */
async function foreignWorktreeError(
  session: ExecuteSession,
  root: string,
): Promise<string | undefined> {
  const started = Object.keys(session.worktreeBaselines ?? {});
  if (started.length === 0 || startedOutsideGit(session)) return undefined;
  const same = await Promise.all(started.map((dir) => sharesRepository(dir, root)));
  return same.some(Boolean)
    ? undefined
    : `it is not a worktree of the repository this session started in (${started[0]!})`;
}

function extractKeywords(text: string): string[] {
  const stopWords = new Set([
    'the',
    'a',
    'an',
    'and',
    'or',
    'but',
    'in',
    'on',
    'at',
    'to',
    'for',
    'of',
    'with',
    'by',
    '—',
    '+',
  ]);
  return text
    .replace(/[^\w\s가-힣]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w.toLowerCase()))
    .slice(0, 5);
}

export class ExecutionOrchestrator {
  constructor(
    private sessionManager: ExecuteSessionManager,
    private eventStore: EventStore,
    private agentRegistry?: AgentRegistry,
    private roleAgentRegistry?: RoleAgentRegistry,
    private codeGraph?: ExecuteCodeGraph,
  ) {}

  /**
   * 이미 실행 중인 세션이면 capture의 워크트리 기준만 더한다.
   * @param capture captureBaseline이 잡은 기준 트리. 없으면 완료 보고를 대조하지 않는다
   */
  startExecution(
    sessionId: string,
    capture?: BaselineCapture,
  ): Result<PassthroughExecutionStartResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);

      if (session.status === 'executing' && capture) return this.joinWorktree(sessionId, capture);

      if (session.status !== 'plan_complete') {
        return err(
          new TaskExecutionError(
            `Cannot start execution: session status is "${session.status}", expected "plan_complete"`,
          ),
        );
      }

      if (!session.executionPlan) {
        return err(new TaskExecutionError('No execution plan found'));
      }

      // 순환이 있는 계획은 착수 가능한 태스크가 하나도 없어 '전부 완료'로 읽힌다.
      // 플래닝 검증 없이 저장된 무효 계획이 그 상태로 평가까지 넘어가지 않게 여기서 막는다.
      const { dagValidation } = session.executionPlan;
      if (!dagValidation.isValid) {
        const issues = [
          ...(dagValidation.cycleDetails ?? []),
          ...(dagValidation.conflictDetails ?? []),
        ].join('; ');
        return err(
          new TaskExecutionError(
            `Cannot start execution: the execution plan has an invalid dependency DAG (${issues || 'no details'}). Start a new execute session with a corrected plan.`,
          ),
        );
      }

      this.sessionManager.startExecution(sessionId, capture);

      const taskContext = this.buildNextTaskContext(this.sessionManager.get(sessionId));

      return ok({
        session: this.sessionManager.get(sessionId),
        taskContext,
        allTasksCompleted: taskContext === null,
      });
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError || e instanceof PlanRepositoryError)
        return err(e);
      return err(new TaskExecutionError(`Failed to start execution: ${errorMessage(e)}`));
    }
  }

  private joinWorktree(
    sessionId: string,
    { repoRoot, baseline, worktree, error }: BaselineCapture,
  ): Result<PassthroughExecutionStartResult, ExecuteError> {
    this.sessionManager.assertPlanRepository(sessionId, repoRoot);
    if (!baseline) {
      // 이유만 등록하면 git이 한 번 늦은 것만으로 그 워크트리를 끝까지 대조하지 않게 된다
      const retry = worktree
        ? '. Call execute_start again; if it keeps failing, report it to the user.'
        : '';
      return err(
        new TaskExecutionError(
          error
            ? `Cannot add a worktree baseline at ${repoRoot}: ${error}${retry}`
            : `Cannot add a worktree baseline: ${repoRoot} is not a git work tree`,
        ),
      );
    }
    const added = this.sessionManager.addWorktreeBaseline(sessionId, baseline);
    const session = this.sessionManager.get(sessionId);
    const taskContext = this.buildNextTaskContext(session);
    return ok({
      session,
      taskContext,
      allTasksCompleted: taskContext === null,
      joinedWorktree: { repoRoot: baseline.repoRoot, added },
    });
  }

  /**
   * @param cwd 결과를 만든 워크트리의 폴더. 없으면 처음 기준으로 대조하고 있으면 그 워크트리의 기준으로만 대조한다.
   * 등록되지 않은 워크트리이거나 git 작업 트리로 확인되지 않으면 completed를 기록하지 않는다. 다만 이유만 등록된
   * 워크트리와 git 밖에서 시작한 세션의 git 밖 폴더, 기준을 기록하지 않던 때의 세션은 대조 없이 기록한다
   */
  async submitTaskResult(
    sessionId: string,
    taskResult: TaskExecutionResult,
    cwd?: string,
  ): Promise<Result<PassthroughTaskSubmitResult, ExecuteError>> {
    try {
      const root = cwd ? await worktreeRootOf(cwd) : undefined;
      const worktree = root ?? undefined;
      const session = this.sessionManager.get(sessionId);

      if (session.status !== 'executing') {
        return err(
          new TaskExecutionError(
            `Cannot submit task result: session status is "${session.status}", expected "executing"`,
          ),
        );
      }

      if (!session.executionPlan) {
        return err(new TaskExecutionError('No execution plan found'));
      }

      const found = findPlanTask(session.executionPlan, taskResult.taskId);
      if (!found.ok) return found;
      const task = found.value;

      const unmatched = root === undefined ? undefined : unmatchedWorktree(session, root);
      if (unmatched && taskResult.status === 'completed') {
        const blocked = refusedSubmission(session, taskResult.taskId);
        if (blocked) return err(new TaskExecutionError(blocked));
        return ok({
          session,
          taskContext: null,
          allTasksCompleted: false,
          unmatchedWorktree: unmatched,
        });
      }

      const verification = await verifyCompletion(session, taskResult, worktree);
      // git을 기다리는 사이에 막히거나 사람이 답했을 수 있어 대조 뒤의 세션으로 본다
      const refused = refusedSubmission(this.sessionManager.get(sessionId), taskResult.taskId);
      if (refused) return err(new TaskExecutionError(refused));

      if (verification && !verification.verified) {
        this.sessionManager.recordVerificationFailure(
          sessionId,
          verificationFailureRecord(taskResult.taskId, verification),
        );
        const failedSession = this.sessionManager.get(sessionId);
        // 막히지 않았으면 같은 태스크를 다시 내야 해서 다음 태스크를 안 준다
        const blocked = findOpenTaskBlock(failedSession, taskResult.taskId) !== undefined;
        const taskContext = blocked ? this.buildNextTaskContext(failedSession) : null;
        return ok({
          session: failedSession,
          taskContext,
          allTasksCompleted: blocked && taskContext === null,
          verification,
        });
      }

      const accepted = acceptedResult(session, taskResult, verification, worktree);
      await recordWithCheckpoint(
        this.sessionManager,
        sessionId,
        taskResult.taskId,
        () => this.sessionManager.addTaskResult(sessionId, accepted),
        worktree,
      );

      // Clear role state from previous role_match/role_consensus cycle
      this.sessionManager.clearRoleState(sessionId);

      let driftScore: DriftScore | undefined;
      if (verification) {
        driftScore = {
          taskId: taskResult.taskId,
          code: measureCodeDrift(verification, task.files),
        };
        this.sessionManager.addDriftScore(sessionId, driftScore);
      }

      const updatedSession = this.sessionManager.get(sessionId);
      const taskContext = this.buildNextTaskContext(updatedSession);
      const allTasksCompleted = taskContext === null;

      return ok({
        session: updatedSession,
        taskContext,
        allTasksCompleted,
        driftScore,
        verification,
      });
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError) return err(e);
      return err(new TaskExecutionError(`Failed to submit task result: ${errorMessage(e)}`));
    }
  }

  // ─── Role Agent System ──────────────────────────────────────

  /**
   * role_match: 2-call passthrough pattern.
   * - Call 1 (no matchResult): Returns matchContext for current task
   * - Call 2 (with matchResult): Stores matches, returns perspectivePrompts
   */
  roleMatch(
    sessionId: string,
    matchResult?: RoleMatch[],
  ): Result<PassthroughRoleMatchResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);

      if (session.status !== 'executing') {
        return err(
          new TaskExecutionError(
            `Cannot perform role match: session status is "${session.status}", expected "executing"`,
          ),
        );
      }

      const currentTask = this.getCurrentTask(session);
      if (!currentTask) {
        return err(new TaskExecutionError('No pending task found for role matching'));
      }

      // Call 1: Return match context
      if (!matchResult) {
        if (!this.roleAgentRegistry) {
          return err(new ExecuteError('RoleAgentRegistry not configured'));
        }

        this.eventStore.append(EXECUTE_AGGREGATE_TYPE, sessionId, EventType.ROLE_MATCH_STARTED, {
          taskId: currentTask.taskId,
        });

        const engine = new RoleMatchEngine();
        const matchContext = engine.generateMatchContext(
          currentTask.taskId,
          currentTask.title,
          currentTask.description,
          this.roleAgentRegistry.getAll(),
        );

        return ok({ session, matchContext });
      }

      // Call 2: Submit match results, return perspective prompts
      this.sessionManager.setRoleMatches(sessionId, currentTask.taskId, matchResult);

      if (matchResult.length === 0) {
        return ok({
          session: this.sessionManager.get(sessionId),
          perspectivePrompts: [],
        });
      }

      if (!this.roleAgentRegistry) {
        return err(new ExecuteError('RoleAgentRegistry not configured'));
      }

      const matchedAgents = matchResult
        .map((m) => this.roleAgentRegistry!.getByName(m.agentName))
        .filter((a): a is NonNullable<typeof a> => a !== undefined);

      const generator = new RolePromptGenerator();
      const perspectivePrompts = generator.generatePerspectivePrompts(
        currentTask.title,
        currentTask.description,
        matchedAgents,
      );

      return ok({
        session: this.sessionManager.get(sessionId),
        perspectivePrompts,
      });
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError) return err(e);
      return err(new ExecuteError(`Failed role match: ${errorMessage(e)}`));
    }
  }

  /**
   * role_consensus: 2-call passthrough pattern.
   * - Call 1 (perspectives, no consensus): Returns synthesisContext
   * - Call 2 (consensus): Stores consensus, returns roleGuidance
   */
  roleConsensus(
    sessionId: string,
    perspectives?: RolePerspective[],
    consensus?: RoleConsensus,
  ): Result<PassthroughRoleConsensusResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);

      if (session.status !== 'executing') {
        return err(
          new TaskExecutionError(
            `Cannot perform role consensus: session status is "${session.status}", expected "executing"`,
          ),
        );
      }

      const currentTask = this.getCurrentTask(session);
      if (!currentTask) {
        return err(new TaskExecutionError('No pending task found for role consensus'));
      }

      // Call 1: Submit perspectives, return synthesis context
      if (perspectives && !consensus) {
        this.eventStore.append(
          EXECUTE_AGGREGATE_TYPE,
          sessionId,
          EventType.ROLE_CONSENSUS_STARTED,
          {
            taskId: currentTask.taskId,
            perspectiveCount: perspectives.length,
          },
        );

        const engine = new RoleConsensusEngine();
        const synthesisContext = engine.generateSynthesisContext(
          currentTask.title,
          currentTask.description,
          perspectives,
        );

        return ok({ session, synthesisContext });
      }

      // Call 2: Submit consensus, store in session
      if (consensus) {
        this.sessionManager.setRoleConsensus(sessionId, currentTask.taskId, consensus);

        const roleGuidance: RoleGuidance = {
          agents: consensus.perspectives,
          consensus: consensus.consensus,
          conflictResolutions: consensus.conflictResolutions,
        };

        return ok({
          session: this.sessionManager.get(sessionId),
          roleGuidance,
        });
      }

      return err(new ExecuteError('Either perspectives or consensus must be provided'));
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError) return err(e);
      return err(new ExecuteError(`Failed role consensus: ${errorMessage(e)}`));
    }
  }

  // ─── Semantic Hydration ───────────────────────────────────────────

  /**
   * suggestedFiles를 searchByHybrid(키워드+의미론)로 업그레이드.
   * buildNextTaskContext()는 동기 유지, 호출측에서 필요 시 이 메서드로 보강한다.
   */
  async hydrateSuggestedFiles(
    context: TaskExecutionContext,
    repoRoot: string,
  ): Promise<TaskExecutionContext> {
    const graph = this.codeGraph;
    if (!graph?.dbExists(repoRoot)) return context;
    try {
      const query = extractKeywords(
        context.currentTask.title + ' ' + context.currentTask.description,
      ).join(' ');
      const files = await graph.searchByHybrid(repoRoot, query, 10);
      return { ...context, suggestedFiles: files };
    } catch {
      // semantic 실패 시 기존 keyword-based suggestedFiles 유지
      return context;
    }
  }

  // ─── Execution context builders ────────────────────────────────

  private getCurrentTask(session: ExecuteSession): AtomicTask | null {
    // 차단을 껐으면 실패한 태스크도 끝난 것으로 쳐서 넘어가고 그 뒤 태스크도 막지 않는다
    return sessionNextTask(session, ['completed', 'skipped', 'failed']);
  }

  /**
   * startExecution에 넘길 기준 트리를 잡는다. git을 기다리는 동안 다른 도구 호출을 막지 않으려고
   * startExecution과 따로 둔다.
   * 실행 중인 세션이면 다른 워크트리의 기준을 더하는 호출이라 부른 쪽이 준 cwd가 배정된 워크트리보다 먼저다.
   * 그 워크트리가 세션의 레포인지는 여기서 보고 배정과 어긋나는지는 startExecution이 본다.
   * 그 밖의 기준 디렉토리는 배정된 워크트리, cwd, 세션의 codeGraphRepoRoot, 서버 프로세스 cwd 순으로 정한다.
   * 서버는 호스트 프로젝트 디렉토리에서 뜨므로 마지막 자리도 대개 호스트 레포다.
   */
  async captureBaseline(sessionId: string, cwd?: string): Promise<BaselineCapture> {
    let repoRoot = cwd ?? process.cwd();
    try {
      const session = this.sessionManager.get(sessionId);
      const joining = session.status === 'executing' ? cwd : undefined;
      repoRoot =
        joining ?? session.assignedWorktree ?? cwd ?? session.codeGraphRepoRoot ?? process.cwd();
      const baseline = await captureWorkingTreeBaseline(repoRoot);
      const foreign =
        joining && baseline && (await foreignWorktreeError(session, baseline.repoRoot));
      if (foreign) return { repoRoot, skipped: 'baseline_failed', error: foreign };
      if (baseline) return { repoRoot, baseline };
      log(`execute: ${repoRoot} is not a git work tree — completion claims will not be verified`);
      return { repoRoot, skipped: 'no_baseline' };
    } catch (e) {
      log(`execute: failed to capture working tree baseline for ${sessionId}:`, e);
      const worktree = await worktreeRootOf(repoRoot);
      return {
        repoRoot,
        ...(worktree ? { worktree } : {}),
        skipped: 'baseline_failed',
        error: errorMessage(e),
      };
    }
  }

  private buildNextTaskContext(session: ExecuteSession): TaskExecutionContext | null {
    const nextTask = this.getCurrentTask(session);
    if (!nextTask) return null;

    const plan = session.executionPlan!;
    const completedIds = taskIdsWithStatus(session.taskResults, ['completed', 'skipped']);
    const failedIds = isTaskBreakerOn(session)
      ? new Set<string>()
      : taskIdsWithStatus(session.taskResults, ['failed']);

    // Find similar completed tasks (Similarity principle)
    const similarTasks = this.findSimilarTasks(nextTask, plan.atomicTasks, completedIds);

    const completedResults = session.taskResults.filter((r) => r.status === 'completed');

    const pendingTasks = plan.atomicTasks.filter(
      (t) =>
        !completedIds.has(t.taskId) && !failedIds.has(t.taskId) && t.taskId !== nextTask!.taskId,
    );

    // suggestedFiles 계산 (code-graph searchByKeywords 기반 — 동기 fallback)
    // Semantic/hybrid upgrade는 호출측에서 hydrateSuggestedFiles()로 수행한다
    // (src/mcp/tools/execute/execution.ts). 이 메서드가 동기라 여기선 키워드까지만 한다.
    let suggestedFiles: string[] | undefined;
    const graph = this.codeGraph;
    if (session.codeGraphRepoRoot && graph?.dbExists(session.codeGraphRepoRoot)) {
      try {
        const keywords = extractKeywords(nextTask.title + ' ' + nextTask.description);
        const files = graph.searchByKeywords(session.codeGraphRepoRoot, keywords);
        suggestedFiles = files.slice(0, 10);
      } catch {
        // graceful fallback — suggestedFiles remains undefined
      }
    }

    const taskPrompt = buildTaskExecutionPrompt(
      nextTask,
      session.spec,
      completedResults,
      similarTasks,
      suggestedFiles,
    );

    // Include roleGuidance if available from a previous role_match/role_consensus cycle
    const roleGuidance = session.roleConsensus
      ? {
          agents: session.roleConsensus.perspectives,
          consensus: session.roleConsensus.consensus,
          conflictResolutions: session.roleConsensus.conflictResolutions,
        }
      : undefined;

    return {
      systemPrompt: mergeSystemPrompt(
        EXECUTE_EXECUTION_SYSTEM_PROMPT,
        this.agentRegistry,
        'execute',
      ),
      taskPrompt,
      phase: 'executing',
      currentTask: nextTask,
      similarityStrategy: EXECUTION_PRINCIPLE_STRATEGY[GestaltPrinciple.SIMILARITY]!,
      pendingTasks,
      completedTaskIds: Array.from(completedIds),
      roleGuidance,
      suggestedFiles,
    };
  }

  private findSimilarTasks(
    target: AtomicTask,
    allTasks: AtomicTask[],
    completedIds: Set<string>,
  ): AtomicTask[] {
    return allTasks.filter((t) => {
      if (!completedIds.has(t.taskId)) return false;
      if (t.taskId === target.taskId) return false;

      // Same complexity or overlapping sourceAC = similar
      const sharedAC = t.sourceAC.some((ac) => target.sourceAC.includes(ac));
      const sameComplexity = t.estimatedComplexity === target.estimatedComplexity;
      return sharedAC || sameComplexity;
    });
  }
}
