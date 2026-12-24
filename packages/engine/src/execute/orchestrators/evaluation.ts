import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type {
  ACVerification,
  AcCheckReport,
  AcCheckRun,
  ClassifiedAC,
  AcHumanVerdict,
  ExecuteSession,
  EvaluationInput,
  EvaluationResult,
  HumanEyeCheckState,
  StructuralResult,
} from '#core/core/types.js';
import {
  ExecuteError,
  ExecuteSessionNotFoundError,
  EvaluationError,
  PlanRepositoryError,
  errorMessage,
} from '#core/core/errors.js';
import { type Result, ok, err } from '#core/core/result.js';
import { findAc, missingAcs, resolveAcRef, type AcRef } from '#core/core/ac-refs.js';
import { EventStore } from '#core/events/store.js';
import { ExecuteSessionManager } from '../session.js';
import { normalizeEvidence } from '../evidence.js';
import { MAX_EVIDENCE_ATTEMPTS, checkEvidence } from '../evidence-check.js';
import { EXECUTE_EVALUATION_SYSTEM_PROMPT, buildContextualEvaluationPrompt } from '../prompts.js';
import type { AgentRegistry } from '../../agent/registry.js';
import { mergeSystemPrompt } from '../../agent/prompt-resolver.js';
import type { ExecuteCodeGraph } from '../code-graph-port.js';
import type { RoleAgentRegistry } from '../../agent/role-agent-registry.js';
import {
  BASELINE_EVENT_DIRTY_LIMIT,
  EVOLVE_GOAL_ALIGNMENT_THRESHOLD,
  EVOLVE_SUCCESS_THRESHOLD,
} from '#core/core/constants.js';
import { log } from '#core/core/log.js';
import { GIT_READ_CONFIG, tryGit } from '#core/utils/git.js';
import {
  applyAcCheckReports,
  applyHumanVerdicts,
  awaitingHumanVerdict,
  enforceAcCheckResults,
  findAcCheckMismatches,
  findHumanVerdictMismatches,
  hasFailedAcCheck,
  planAcChecks,
  requestedAcChecks,
} from '../ac-checks.js';
import {
  applyHumanEyeRejection,
  describeHumanEyeAcs,
  humanEyeAcIds,
  stillRejectedAcIds,
  unmetHumanEyeAcIds,
  waitingHumanEye,
} from '../human-eye-checks.js';
import {
  expireStoredCheck,
  headCommit,
  pendingRejections,
  readStoredCheck,
  removeStoredCheck,
  storeApprovedCheck,
  storeRejectedCheck,
  storeWaitingCheck,
} from '../human-eye-sync.js';
import { meetsSuccessCondition } from '../termination-detector.js';
import {
  buildStructuralCommands,
  collectChangedFiles,
  findCommandMismatches,
} from '../structural-commands.js';
import type { ContextualEvaluateContext, PassthroughEvaluateResult } from './types.js';
import {
  formatStructureMismatch,
  insideArtifacts,
  judgeStructure,
  PUBLIC_API_FAMILY,
  structureVerdictCommand,
  type JudgeStructureOptions,
  type StructureVerdict,
} from '../structure-verdict.js';
import { githubRepositoryName } from '../../harness-review/related-repos.js';
import { toRepoRelative } from '../artifact-verifier.js';

/**
 * 계획의 분류를 현재 스펙의 순번과 문장으로 옮긴다. 계획 시점의 순번을 그대로 실으면 AC를 지운 뒤 호스트가
 * 그 순번으로 다른 AC를 검증한다. 지워진 AC의 분류는 뺀다
 */
function currentClassifications(session: ExecuteSession): ClassifiedAC[] {
  return session.executionPlan!.classifiedACs.flatMap((c) => {
    const found = findAc(session.spec, c);
    return found ? [{ ...c, acIndex: found.index, acText: found.ac.criterion }] : [];
  });
}

/**
 * 세션 태스크와 evolve_fix의 fixTasks가 산출물로 보고한 파일 합집합(레포 루트 기준). 구조 판정이 계획에 없던
 * 공개 API를 이 세션이 고친 파일로 좁히는 데 쓴다. PR 여러 개로 낸 세션은 태스크 산출물이 비고 fixTasks에만
 * PR 변경 파일이 실린다. 레포 밖 경로는 뺀다
 */
function sessionArtifactPaths(session: ExecuteSession): Set<string> {
  const baseline = session.workingTreeBaseline;
  const out = new Set<string>();
  if (!baseline) return out;
  const reported = [
    ...session.taskResults.flatMap((r) => r.artifacts),
    ...(session.fixArtifacts ?? []),
  ];
  for (const artifact of reported) {
    const rel = toRepoRelative(baseline, artifact);
    if (rel !== null) out.add(rel);
  }
  return out;
}

/**
 * 구조 검사 명령을 만들 디렉토리를 고른다. 평가를 PR 머지 뒤로 미루면 계획을 세운 체크아웃이
 * 그 사이 지워질 수 있다. 없는 디렉토리로 만들면 package.json을 못 읽어 npm 명령이 나가므로
 * 그때는 호출한 cwd를 쓰되 계획의 대상 레포를 체크아웃한 자리인지 먼저 확인한다.
 * 세션에 대상 레포가 없으면 맞춰 볼 기준이 없어 로그만 남기고 cwd를 쓴다.
 */
function resolveProjectRoot(session: ExecuteSession, cwd?: string): Result<string, ExecuteError> {
  if (session.assignedWorktree) return ok(session.assignedWorktree);
  const recorded = session.codeGraphRepoRoot;
  if (!recorded) return ok(cwd ?? process.cwd());
  if (existsSync(recorded)) return ok(recorded);
  if (!cwd) {
    return err(
      new PlanRepositoryError(
        `계획을 세운 체크아웃 ${recorded}이 없어졌어요`,
        '같은 레포를 체크아웃한 경로를 cwd로 실어 evaluate를 다시 불러 주세요',
      ),
    );
  }
  const target = session.targetRepository?.name;
  // origin이 github.com이 아니면 새 세션도 targetRepository가 비어 있다. 여기서 거절하면 그런 레포는 이어 받을 길이 없다
  if (!target) {
    log(
      `[evaluate] recorded checkout ${recorded} is gone and the session has no GitHub target repository; using cwd ${cwd} without an origin check`,
    );
    return ok(cwd);
  }
  const actual = githubRepositoryName(cwd);
  if (actual !== target) {
    return err(
      new PlanRepositoryError(
        `계획을 세운 체크아웃 ${recorded}이 없어졌고 cwd ${cwd}는 ${target}의 체크아웃이 아니에요 (origin: ${actual ?? '확인 못 함'})`,
        `origin이 ${target}인 체크아웃 경로를 cwd로 실어 다시 불러 주세요`,
      ),
    );
  }
  return ok(cwd);
}

/**
 * AC 검사 명령을 돌릴 자리. 믿는 명령은 레포 루트를 기준으로 읽으므로 루트에서 돌려야 판정한 스크립트가 돈다.
 * git 레포가 아니면 프로젝트 루트를 그대로 쓴다
 */
function acCheckRoot(projectRoot: string): string {
  const top = tryGit(projectRoot, ['rev-parse', '--show-toplevel'], { config: GIT_READ_CONFIG });
  return top?.trim() || projectRoot;
}

/**
 * 레포에서 믿는 명령을 읽을 커밋. 기준 트리를 온전히 못 남긴 세션은 null이다.
 * 메모리에만 남은 기준 트리도 안 쓴다. 쓰면 프로세스가 바뀌기 전과 뒤의 판정이 달라진다
 */
function trustBaseCommit(session: ExecuteSession): string | null {
  const baseline = session.workingTreeBaseline;
  if (session.workingTreeBaselineSkipped || !baseline) return null;
  if (Object.keys(baseline.dirty).length > BASELINE_EVENT_DIRTY_LIMIT) return null;
  return baseline.head;
}

/**
 * 세션의 레포 자리. 계획을 세운 체크아웃이 지워졌으면 호출한 cwd를 쓴다.
 * 대기 목록을 레포로 거를 때 쓰고 명령을 돌릴 자리는 resolveProjectRoot가 정한다
 */
export function sessionRepoRoot(session: ExecuteSession, cwd?: string): string {
  const recorded = session.assignedWorktree ?? session.codeGraphRepoRoot;
  if (recorded && existsSync(recorded)) return recorded;
  return cwd ?? process.cwd();
}

export interface StartEvaluationOptions {
  /** 검사 결과를 보고 판정할 사람이 지금 있는지. 없으면 무인으로 본다 */
  humanPresent?: boolean;
}

export interface ResolveHumanEyeOptions {
  /** 지금 사람이 직접 보고 답했는지. 아니면 humanVerdicts를 쓰지 않는다 */
  humanPresent?: boolean;
  humanVerdicts?: AcHumanVerdict[];
  cwd?: string;
}

/** 평가한 작업 폴더. 대기 목록에 적고 답한 때의 커밋을 읽는다 */
function evaluatedRoot(session: ExecuteSession, cwd?: string): string {
  return sessionRepoRoot(session, cwd ?? session.origin?.worktreePath);
}

/** .git이 있는 폴더까지 올라간다. git 레포가 아니면 받은 폴더를 그대로 쓴다 */
function enclosingRepoRoot(start: string): string {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir;
    if (dirname(dir) === dir) return start;
  }
}

/** 워크트리끼리 같이 쓰는 .git 폴더. 근거를 대조할 때는 명령을 안 돌리려고 git 대신 파일로 읽는다 */
function sharedGitDir(dir: string): string | undefined {
  const root = enclosingRepoRoot(dir);
  const dotGit = join(root, '.git');
  try {
    if (statSync(dotGit).isDirectory()) return realpathSync(dotGit);
    const pointer = readFileSync(dotGit, 'utf8').replace(/^gitdir:\s*/, '');
    const gitDir = resolve(root, pointer.trim());
    const common = join(gitDir, 'commondir');
    if (!existsSync(common)) return realpathSync(gitDir);
    return realpathSync(resolve(gitDir, readFileSync(common, 'utf8').trim()));
  } catch {
    return undefined;
  }
}

function missingEvidenceRoot(dir: string): Result<never, ExecuteError> {
  return err(
    new PlanRepositoryError(
      `근거를 대조할 폴더가 없어요: ${dir}`,
      '같은 레포를 체크아웃한 경로를 cwd로 실어 evaluate를 다시 불러 주세요',
    ),
  );
}

/**
 * 근거의 상대 경로를 풀 레포 루트. 하위 폴더에서 불러도 형제 패키지의 파일을 읽을 수 있게 최상위로 올린다.
 * 계획은 메인 체크아웃에서 세우고 구현은 워크트리에서 할 수 있어 cwd와 실행을 시작한 체크아웃을 계획 체크아웃보다 먼저 본다.
 * 다른 레포의 cwd는 건너뛴다. 엉뚱한 폴더에 대조하면 맞는 근거가 틀린 것으로 내려간다
 */
function resolveEvidenceRoot(session: ExecuteSession, cwd?: string): Result<string, ExecuteError> {
  const { assignedWorktree: worktree, codeGraphRepoRoot: planned } = session;
  if (worktree && existsSync(worktree)) return ok(enclosingRepoRoot(worktree));
  if (planned && !existsSync(planned)) {
    const root = resolveProjectRoot({ ...session, assignedWorktree: undefined }, cwd);
    if (!root.ok) return root;
    if (!existsSync(root.value)) return missingEvidenceRoot(root.value);
    return ok(enclosingRepoRoot(root.value));
  }

  const started = session.workingTreeBaseline?.repoRoot;
  const recorded = planned ?? started;
  const repo = recorded && sharedGitDir(recorded);
  if (planned && !repo) return ok(planned);

  const known = [cwd, started, planned, session.origin?.worktreePath];
  const found = known.find(
    (dir) => dir && existsSync(dir) && (!repo || sharedGitDir(dir) === repo),
  );
  if (found) return ok(enclosingRepoRoot(found));
  const gone = worktree ?? known.find(Boolean);
  return gone ? missingEvidenceRoot(gone) : ok(enclosingRepoRoot(process.cwd()));
}

/** 대기 중인 AC 전부에 답이 하나씩 있는지 본다 */
function findEyeVerdictMismatches(
  acIds: readonly string[],
  verdicts: readonly AcHumanVerdict[],
): string[] {
  const judged = verdicts.map((v) => v.acId);
  return [
    ...judged
      .filter((id) => !acIds.includes(id))
      .map((id) => `${id}: not waiting for a human verdict`),
    ...judged
      .filter((id, i) => acIds.includes(id) && judged.indexOf(id) !== i)
      .map((id) => `${id}: judged more than once`),
    ...acIds.filter((id) => !judged.includes(id)).map((id) => `${id}: missing human verdict`),
  ];
}

export class EvaluationOrchestrator {
  constructor(
    private sessionManager: ExecuteSessionManager,
    _eventStore: EventStore,
    private agentRegistry?: AgentRegistry,
    _roleAgentRegistry?: RoleAgentRegistry,
    private codeGraph?: ExecuteCodeGraph,
    private thresholds: { success: number; goalAlignment: number } = {
      success: EVOLVE_SUCCESS_THRESHOLD,
      goalAlignment: EVOLVE_GOAL_ALIGNMENT_THRESHOLD,
    },
  ) {}

  /**
   * Call 1: Start evaluation → returns structural commands to run.
   */
  startEvaluation(
    sessionId: string,
    cwd?: string,
    opts: StartEvaluationOptions = {},
  ): Result<PassthroughEvaluateResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);

      if (session.status !== 'executing') {
        return err(
          new EvaluationError(
            `Cannot start evaluation: session status is "${session.status}", expected "executing"`,
          ),
        );
      }

      if (!session.executionPlan) {
        return err(new EvaluationError('No execution plan found'));
      }

      this.sessionManager.assertPlanRepository(sessionId, cwd);
      const projectRoot = resolveProjectRoot(session, cwd);
      if (!projectRoot.ok) return projectRoot;
      const commands = buildStructuralCommands(projectRoot.value, this.findAffectedTests(session));
      const checkRoot = acCheckRoot(projectRoot.value);
      const { runs: acCheckRuns, warnings } = planAcChecks(session.spec, {
        sessionId,
        repoRoot: checkRoot,
        baseCommit: trustBaseCommit(session),
        // 컨덕터가 배정한 워크트리에서 도는 워커 앞에는 사람이 없다
        humanPresent: opts.humanPresent === true && !session.assignedWorktree,
      });
      const acChecks = requestedAcChecks(acCheckRuns);
      const downgradedAcs = acCheckRuns.filter((r) => r.effectiveVerifyBy === 'manual');
      this.sessionManager.startStructuralEvaluation(sessionId, commands, acCheckRuns);
      expireStoredCheck(session, warnings);

      return ok({
        session: this.sessionManager.get(sessionId),
        stage: 'structural',
        structuralContext: {
          phase: 'evaluating',
          stage: 'structural',
          commands,
          acChecks,
          ...(acChecks.length > 0 ? { acCheckCwd: checkRoot } : {}),
          ...(downgradedAcs.length > 0 ? { downgradedAcs } : {}),
          ...(warnings.length > 0 ? { warnings } : {}),
          message: [
            'Run these structural checks exactly as given and submit each command string unchanged. Submissions with different commands are rejected. All must pass to proceed to contextual evaluation.',
            ...(acChecks.length > 0
              ? [
                  'Also run every acChecks[].run in acCheckCwd and submit them all as structuralResult.acChecks with the same acId and run. A failing AC check does not stop the evaluation.',
                ]
              : []),
            ...(downgradedAcs.length > 0
              ? [
                  'Do not run the commands in downgradedAcs. Those ACs are verified manually in this evaluation.',
                ]
              : []),
            ...(warnings.length > 0 ? ['Tell the person every item in warnings.'] : []),
          ].join(' '),
        },
      });
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError || e instanceof PlanRepositoryError)
        return err(e);
      return err(new EvaluationError(`Failed to start evaluation: ${errorMessage(e)}`));
    }
  }

  /**
   * 계획한 구조와 실행 시작 뒤 만든 구조를 대조한다. 계획에 구조 칸이 없거나 포트가 비었거나
   * 레포에 맞는 추출기가 없으면 undefined다. 앱은 이 결과를 submitStructuralResult에 넘긴다
   */
  async judgePlannedStructure(
    sessionId: string,
    cwd?: string,
  ): Promise<StructureVerdict | undefined> {
    let session: ExecuteSession;
    try {
      session = this.sessionManager.get(sessionId);
    } catch (e) {
      // 없는 세션은 submitStructuralResult가 같은 오류로 거절한다
      if (e instanceof ExecuteSessionNotFoundError) return undefined;
      throw e;
    }
    // 제출을 받을 단계가 아니면 submitStructuralResult가 거절하므로 비교를 돌리지 않는다
    if (session.evaluateStage !== 'structural') return undefined;
    const planned = session.executionPlan?.plannedStructure;
    const port = this.codeGraph?.structureSummary?.bind(this.codeGraph);
    const base = session.workingTreeBaseline?.head;
    if (!planned || !port || !base) return undefined;
    const projectRoot = resolveProjectRoot(session, cwd);
    if (!projectRoot.ok) return undefined;
    try {
      const summary = await port(projectRoot.value, { base });
      if (!summary) return undefined;
      const artifactPaths = sessionArtifactPaths(session);
      const verdict = judgeStructure(planned, summary, { artifactPaths });
      if (verdict.outsideArtifacts) {
        log(
          `[evaluate] ${verdict.outsideArtifacts} unplanned public API item(s) outside ${artifactPaths.size} session artifact file(s) were not counted`,
        );
      }
      const itemsAt = this.codeGraph?.structureItemsAt?.bind(this.codeGraph);
      // 공개 API가 어긋났을 때만 head를 한 번 더 추출한다. 안 생긴 이름은 head에 이미 있는지 보고 계획에 없던 이름은
      // 계획한 심볼의 시그니처에 쓰인 타입인지 본다. 대개는 계획대로라 안 돈다
      const apiMismatch = verdict.mismatches.some(
        (m) => m.kind === 'missing-public-api' || m.kind === 'unplanned-public-api',
      );
      if (!itemsAt || !apiMismatch) return verdict;
      try {
        // 비교와 같은 시점(작업 트리)이라 ref를 안 넘긴다
        const headPublicApi = await itemsAt(projectRoot.value, { families: [PUBLIC_API_FAMILY] });
        const opts: JudgeStructureOptions = { headPublicApi, artifactPaths };
        const judged = await this.judgeWithArtifactExports(projectRoot.value, opts, (o) =>
          judgeStructure(planned, summary, o),
        );
        if (judged.signatureTypes) {
          log(
            `[evaluate] ${judged.signatureTypes.length} unplanned exported type(s) used in planned signatures were not counted`,
          );
        }
        return judged;
      } catch (e) {
        log(
          `[evaluate] head structure extraction failed, judging missing API from added items only and counting signature types as unplanned: ${errorMessage(e)}`,
        );
        return verdict;
      }
    } catch (e) {
      log(
        `[evaluate] structure comparison failed, skipping planned structure check: ${errorMessage(e)}`,
      );
      return undefined;
    }
  }

  /**
   * 공개 API에 없는 계획 이름이 남았을 때만 산출물 파일의 모듈 export를 읽어 다시 판정한다.
   * 산출물이 없거나 포트가 없거나 읽다 실패하면 안 생긴 것으로 둔다
   */
  private async judgeWithArtifactExports(
    projectRoot: string,
    opts: JudgeStructureOptions,
    judge: (opts: JudgeStructureOptions) => StructureVerdict,
  ): Promise<StructureVerdict> {
    const verdict = judge(opts);
    const exportsAt = this.codeGraph?.moduleExportsAt?.bind(this.codeGraph);
    const artifactPaths = opts.artifactPaths;
    if (!exportsAt || !artifactPaths?.size) return verdict;
    if (!verdict.mismatches.some((m) => m.kind === 'missing-public-api')) return verdict;
    try {
      const artifactExports = await exportsAt(projectRoot, {
        includes: (path) => insideArtifacts(path, artifactPaths),
      });
      const judged = judge({ ...opts, artifactExports });
      if (judged.outsideEntrypoints) {
        log(
          `[evaluate] planned API found outside package entrypoints: ${judged.outsideEntrypoints.map((e) => `${e.name} (${e.path})`).join(', ')}`,
        );
      }
      return judged;
    } catch (e) {
      log(
        `[evaluate] reading artifact module exports failed, keeping missing API as is: ${errorMessage(e)}`,
      );
      return verdict;
    }
  }

  /**
   * Call 2: Submit structural results → returns contextual context or short-circuits.
   * structureVerdict를 주면 구조 검사 한 줄로 붙인다. 불합격이면 구조 단계가 실패로 끊긴다
   */
  submitStructuralResult(
    sessionId: string,
    structuralResult: StructuralResult,
    opts: { structureVerdict?: StructureVerdict; cwd?: string } = {},
  ): Result<PassthroughEvaluateResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);

      if (session.status !== 'executing' || session.evaluateStage !== 'structural') {
        return err(
          new EvaluationError(
            `Cannot submit structural result: expected stage "structural", got "${session.evaluateStage ?? 'none'}"`,
          ),
        );
      }

      if (structuralResult.commands.length === 0) {
        return err(new EvaluationError('No structural commands were submitted'));
      }
      // 요청 명령을 이벤트에 싣기 전에 시작된 세션이다. 여기서 다시 만들면 cwd를 몰라 다른 프로젝트 기준이 될 수 있다
      if (!session.structuralCommands || session.structuralCommands.length === 0) {
        return err(
          new EvaluationError(
            'No requested structural commands for this session; call evaluate (Call 1) again to get them',
          ),
        );
      }
      const mismatches = findCommandMismatches(session.structuralCommands, structuralResult);
      if (mismatches.length > 0) {
        return err(
          new EvaluationError(
            `Submitted commands do not match the requested ones: ${mismatches.join('; ')}`,
          ),
        );
      }

      const acCheckRuns = session.acCheckRuns ?? [];
      const reports: AcCheckReport[] = structuralResult.acChecks ?? [];
      const acMismatches = findAcCheckMismatches(requestedAcChecks(acCheckRuns), reports);
      if (acMismatches.length > 0) {
        return err(
          new EvaluationError(
            `Submitted acChecks do not match the requested ones: ${acMismatches.join('; ')}`,
          ),
        );
      }

      const verdict = opts.structureVerdict;
      const commands = verdict
        ? [...structuralResult.commands, structureVerdictCommand(verdict)]
        : structuralResult.commands;
      // 호스트가 보고한 allPassed보다 종료 코드를 우선한다
      const allPassed = structuralResult.allPassed && commands.every((c) => c.exitCode === 0);
      const verifiedResult: StructuralResult = { commands, allPassed };

      // AC 검사 실패는 단계를 끊지 않는다. 나머지 AC도 평가해야 evolve가 한 번에 고칠 수 있다
      this.sessionManager.completeStructuralStage(
        sessionId,
        verifiedResult,
        applyAcCheckReports(acCheckRuns, reports),
      );

      if (!allPassed) {
        const failedCommands = verifiedResult.commands
          .filter((c) => c.exitCode !== 0)
          .map((c) => `${c.name} (exit ${c.exitCode})`)
          .join(', ');

        const mismatches =
          verdict && !verdict.passed
            ? `. Planned structure mismatches: ${verdict.mismatches.map(formatStructureMismatch).join('; ')}`
            : '';
        this.sessionManager.shortCircuitEvaluation(
          sessionId,
          `Structural checks failed: ${failedCommands}${mismatches}`,
        );

        return ok({
          session: this.sessionManager.get(sessionId),
          stage: 'complete',
          shortCircuited: true,
          evaluationResult: this.sessionManager.get(sessionId).evaluationResult,
        });
      }

      // Structural passed → advance to contextual stage
      this.sessionManager.startContextualEvaluation(sessionId);
      const updatedSession = this.sessionManager.get(sessionId);
      const contextualContext = this.buildContextualEvaluateContext(updatedSession, opts.cwd);

      return ok({
        session: updatedSession,
        stage: 'contextual',
        contextualContext,
      });
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError) return err(e);
      return err(new EvaluationError(`Failed to submit structural result: ${errorMessage(e)}`));
    }
  }

  /**
   * Call 3: Submit contextual evaluation result → completes session.
   * 근거가 틀렸으면 처음 한 번은 저장하지 않고 돌려보낸다. 다음 제출에서도 틀린 AC는 내려서 끝낸다.
   */
  submitEvaluation(
    sessionId: string,
    submitted: EvaluationInput,
    humanVerdicts: AcHumanVerdict[] = [],
    cwd?: string,
  ): Result<PassthroughEvaluateResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);

      if (session.status !== 'executing' || session.evaluateStage !== 'contextual') {
        return err(
          new EvaluationError(
            `Cannot submit evaluation: expected stage "contextual", got "${session.evaluateStage ?? 'none'}"`,
          ),
        );
      }

      // Validate evaluation covers all ACs
      const verifications: (ACVerification & AcRef)[] = [];
      for (const [i, v] of submitted.verifications.entries()) {
        const ref = resolveAcRef(session.spec, v);
        if (!ref.ok) return err(new EvaluationError(`verifications[${i}]: ${ref.error}`));
        verifications.push({ ...v, ...ref.value, evidence: normalizeEvidence(v.evidence) });
      }
      const missing = missingAcs(session.spec, verifications);
      if (missing.length > 0) {
        return err(new EvaluationError(`ACs not verified: ${missing.join(', ')}`));
      }
      const evaluationResult: EvaluationResult = { ...submitted, verifications };

      // Validate score ranges
      if (evaluationResult.overallScore < 0 || evaluationResult.overallScore > 1) {
        return err(
          new EvaluationError(
            `overallScore must be between 0 and 1, got ${evaluationResult.overallScore}`,
          ),
        );
      }
      if (evaluationResult.goalAlignment < 0 || evaluationResult.goalAlignment > 1) {
        return err(
          new EvaluationError(
            `goalAlignment must be between 0 and 1, got ${evaluationResult.goalAlignment}`,
          ),
        );
      }

      const verdictMismatches = findHumanVerdictMismatches(
        session.acCheckRuns ?? [],
        humanVerdicts,
      );
      if (verdictMismatches.length > 0) {
        return err(
          new EvaluationError(
            `humanVerdicts do not match the AC checks waiting for a person: ${verdictMismatches.join('; ')}. Show contextualContext.humanChecks to the person and submit their answers. If nobody can answer, call evaluate (Call 1) again without humanPresent`,
          ),
        );
      }

      const acCheckRuns = applyHumanVerdicts(session.acCheckRuns ?? [], humanVerdicts);
      const evidenceRoot = resolveEvidenceRoot(session, cwd);
      if (!evidenceRoot.ok) return evidenceRoot;
      const repoRoot = evidenceRoot.value;
      const { verifications: checked, failures } = checkEvidence({
        spec: session.spec,
        verifications,
        repoRoot,
        structuralCommands: session.structuralResult?.commands ?? [],
        acCheckRuns,
      });
      const attempt = (session.evidenceRejections ?? 0) + 1;
      if (failures.length > 0 && attempt < MAX_EVIDENCE_ATTEMPTS) {
        this.sessionManager.rejectEvidence(sessionId, { attempt, failures });
        return ok({
          session: this.sessionManager.get(sessionId),
          stage: 'contextual',
          evidenceRejection: { attempt, maxAttempts: MAX_EVIDENCE_ATTEMPTS, failures, repoRoot },
        });
      }

      const enforced = enforceAcCheckResults(
        session.spec,
        { ...evaluationResult, verifications: checked },
        acCheckRuns,
        failures,
      );
      const warnings: string[] = [];
      const eye = this.requestHumanEye(session, enforced, acCheckRuns, cwd, warnings);
      this.sessionManager.completeEvaluation(sessionId, enforced, acCheckRuns, repoRoot);
      if (eye === 'not-needed') removeStoredCheck(session, warnings);

      return ok(this.completedResult(sessionId, warnings));
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError) return err(e);
      return err(new EvaluationError(`Failed to submit evaluation: ${errorMessage(e)}`));
    }
  }

  /**
   * 평가가 사람 확인만 빼고 성공할 때 묻거나 앞 회차의 거절을 잇는다. 평가 완료 이벤트보다 먼저 남겨야
   * 그사이 프로세스가 끊겨도 확인 없이 성공한 세션으로 읽히지 않는다
   */
  private requestHumanEye(
    session: ExecuteSession,
    evaluationResult: EvaluationResult,
    acCheckRuns: AcCheckRun[],
    cwd: string | undefined,
    warnings: string[],
  ): 'missed' | 'asked' | 'still-rejected' | 'not-needed' {
    const { sessionId, spec } = session;
    const passed = meetsSuccessCondition({
      currentScore: evaluationResult.overallScore,
      currentGoalAlignment: evaluationResult.goalAlignment,
      hasFailedAcCheck: hasFailedAcCheck({ acCheckRuns, evaluationResult }),
      successThreshold: this.thresholds.success,
      goalAlignmentThreshold: this.thresholds.goalAlignment,
    });
    if (!passed) return 'missed';

    // 거절한 AC가 미충족인 채로 나머지만 물으면 거절한 기록이 지워지고 점수만으로 성공한다
    const stored = readStoredCheck(session, warnings);
    const rejected = stillRejectedAcIds(spec, evaluationResult, pendingRejections(session, stored));
    if (rejected.length > 0) {
      const now = new Date().toISOString();
      const check = { acIds: rejected, requestedAt: stored?.requestedAt ?? now };
      const answeredAt = stored ? stored.answeredAt : now;
      this.sessionManager.resolveHumanEye(sessionId, {
        ...check,
        status: 'rejected',
        failedAcIds: rejected,
        ...(answeredAt !== undefined ? { answeredAt } : {}),
      });
      if (!stored) {
        const root = evaluatedRoot(session, cwd);
        storeRejectedCheck(session, check, { answeredAt: now }, root, warnings);
      }
      return 'still-rejected';
    }

    const acIds = humanEyeAcIds(spec);
    if (acIds.length === 0) return 'not-needed';
    if (unmetHumanEyeAcIds(spec, evaluationResult).length > 0) return 'missed';
    const request = { acIds, requestedAt: new Date().toISOString() };
    storeWaitingCheck(session, request, evaluatedRoot(session, cwd), warnings);
    this.sessionManager.requestHumanEye(sessionId, request);
    return 'asked';
  }

  isWaitingHumanEye(sessionId: string): boolean {
    try {
      return waitingHumanEye(this.sessionManager.get(sessionId)) !== undefined;
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError) return false;
      throw e;
    }
  }

  /**
   * 사람 확인의 답을 반영한다. 대기 목록에 적힌 답을 먼저 쓰고 없으면 사람이 있는 세션이 보낸 판정을 쓴다.
   * 둘 다 없으면 대기를 그대로 둔다
   */
  resolveHumanEye(
    sessionId: string,
    opts: ResolveHumanEyeOptions = {},
  ): Result<PassthroughEvaluateResult, ExecuteError> {
    try {
      const session = this.sessionManager.get(sessionId);
      const check = waitingHumanEye(session);
      if (!check) return err(new EvaluationError('No human check is waiting for this session'));

      const warnings: string[] = [];
      const root = evaluatedRoot(session, opts.cwd);
      const found = readStoredCheck(session, warnings);
      // 회차가 다르면 지금 결과를 보고 한 답이 아니다
      const stored = found?.requestedAt === check.requestedAt ? found : undefined;
      if (stored?.answer) {
        const at = {
          ...(stored.answeredAt !== undefined ? { answeredAt: stored.answeredAt } : {}),
          ...(stored.confirmedCommit !== undefined
            ? { confirmedCommit: stored.confirmedCommit }
            : {}),
        };
        this.applyHumanEyeAnswer(
          session,
          check,
          stored.answer === 'rejected' ? check.acIds : [],
          at,
        );
        if (stored.answer === 'approved') removeStoredCheck(session, warnings);
        return ok(this.completedResult(sessionId, warnings));
      }

      const verdicts = opts.humanVerdicts ?? [];
      // 컨덕터가 배정한 워크트리에서 도는 워커 앞에는 사람이 없다
      const answeredHere =
        opts.humanPresent === true && !session.assignedWorktree && verdicts.length > 0;
      if (!answeredHere) {
        if (!stored) storeWaitingCheck(session, check, root, warnings);
        return ok(this.completedResult(sessionId, warnings));
      }

      const mismatches = findEyeVerdictMismatches(check.acIds, verdicts);
      if (mismatches.length > 0) {
        return err(
          new EvaluationError(
            `humanVerdicts do not match the ACs waiting for a person: ${mismatches.join('; ')}. Submit one answer for every AC in waitingAcIds`,
          ),
        );
      }
      const failed = verdicts.filter((v) => !v.passed).map((v) => v.acId);
      const failedAcIds = check.acIds.filter((id) => failed.includes(id));
      const commit = headCommit(root);
      const at = {
        answeredAt: new Date().toISOString(),
        ...(commit !== undefined ? { confirmedCommit: commit } : {}),
      };
      this.applyHumanEyeAnswer(session, check, failedAcIds, at);
      if (failedAcIds.length === 0) storeApprovedCheck(session, check, root, warnings, stored);
      else {
        const rejected = { acIds: failedAcIds, requestedAt: check.requestedAt };
        storeRejectedCheck(session, rejected, at, root, warnings, stored);
      }
      return ok(this.completedResult(sessionId, warnings));
    } catch (e) {
      if (e instanceof ExecuteSessionNotFoundError) return err(e);
      return err(new EvaluationError(`Failed to apply the human check: ${errorMessage(e)}`));
    }
  }

  private applyHumanEyeAnswer(
    session: ExecuteSession,
    { acIds, requestedAt }: HumanEyeCheckState,
    failedAcIds: string[],
    at: Pick<HumanEyeCheckState, 'answeredAt' | 'confirmedCommit'>,
  ): void {
    const answered = { acIds, requestedAt, ...at };
    if (failedAcIds.length === 0) {
      this.sessionManager.resolveHumanEye(session.sessionId, { ...answered, status: 'confirmed' });
      return;
    }
    this.sessionManager.resolveHumanEye(session.sessionId, {
      ...answered,
      status: 'rejected',
      failedAcIds,
      evaluationResult: applyHumanEyeRejection(
        session.spec,
        session.evaluationResult!,
        failedAcIds,
      ),
    });
  }

  /** 끝난 평가의 결과. 사람 답이 남았으면 기다리는 AC를 함께 싣는다 */
  private completedResult(sessionId: string, warnings: string[]): PassthroughEvaluateResult {
    const session = this.sessionManager.get(sessionId);
    const waiting = waitingHumanEye(session);
    return {
      session,
      stage: 'complete',
      evaluationResult: session.evaluationResult,
      ...(waiting ? { humanEyeChecks: describeHumanEyeAcs(session.spec, waiting.acIds) } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  /**
   * 변경에 걸린 테스트 파일을 찾는다. 빈 배열이면 호출부가 전체 테스트를 돌린다.
   */
  private findAffectedTests(session: ExecuteSession): string[] {
    const repoRoot = session.codeGraphRepoRoot;
    const graph = this.codeGraph;
    if (!repoRoot || !graph?.dbExists(repoRoot)) return [];
    try {
      // PR 여러 개를 머지한 뒤 기본 브랜치를 받아 와 평가하면 HEAD~1은 마지막 머지 하나뿐이다. 실행 시작 커밋부터 본다
      const since = session.workingTreeBaseline?.head ?? undefined;
      const changedFiles = collectChangedFiles(repoRoot, since);
      if (changedFiles.length === 0) return [];
      // rankedFiles에는 co-change로만 걸린 md, json이 섞여 있어 테스트 러너 인자로 못 쓴다
      const { impactedFiles } = graph.blastRadius(repoRoot, { changedFiles });
      // 삭제된 테스트 파일도 변경으로 잡혀 넘어온다. 없는 파일을 러너에 넘기면 러너가 실패한다
      return impactedFiles.filter(
        (f) =>
          (f.includes('.test.') || f.includes('.spec.') || f.includes('__tests__')) &&
          existsSync(resolve(repoRoot, f)),
      );
    } catch (e) {
      log(`[evaluate] blast-radius failed, running full test suite: ${errorMessage(e)}`);
      return [];
    }
  }

  private buildContextualEvaluateContext(
    session: ExecuteSession,
    cwd?: string,
  ): ContextualEvaluateContext {
    // 폴더를 못 정했으면 제출할 때 cwd를 요구한다. 구조 평가는 이미 저장돼 여기서 실패로 돌려주지 않는다
    const root = resolveEvidenceRoot(session, cwd);
    const evidenceRoot = root.ok ? root.value : undefined;
    const classifiedACs = currentClassifications(session);
    const evaluatePrompt = buildContextualEvaluationPrompt(
      session.spec,
      classifiedACs,
      session.taskResults,
      session.structuralResult!,
      session.acCheckRuns,
      evidenceRoot,
    );
    const criteria = new Map(session.spec.acceptanceCriteria.map((ac) => [ac.id, ac.criterion]));
    const humanChecks = awaitingHumanVerdict(session.acCheckRuns ?? []).map((r) => ({
      acId: r.acId,
      criterion: criteria.get(r.acId) ?? '',
      run: r.run,
      exitCode: r.exitCode ?? null,
      output: r.output ?? '',
    }));

    return {
      systemPrompt: mergeSystemPrompt(
        EXECUTE_EVALUATION_SYSTEM_PROMPT,
        this.agentRegistry,
        'evaluate',
      ),
      evaluatePrompt,
      phase: 'evaluating',
      stage: 'contextual',
      spec: session.spec,
      taskResults: session.taskResults,
      classifiedACs,
      structuralResult: session.structuralResult!,
      ...(evidenceRoot ? { evidenceRoot } : {}),
      ...(humanChecks.length > 0 ? { humanChecks } : {}),
    };
  }
}
