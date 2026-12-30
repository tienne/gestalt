import { existsSync } from 'node:fs';
import type {
  ArtifactVerification,
  AtomicTask,
  ChangeCheck,
  ExecuteSession,
  FileReason,
  ReasonGap,
  TaskExecutionResult,
  WorkingTreeBaseline,
} from '#core/core/types.js';
import {
  CHANGED_FILE_LIST_LIMIT,
  REASON_GAP_EVENT_LIMIT,
  VERIFICATION_EVENT_FILE_LIMIT,
} from '#core/core/constants.js';
import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import {
  linkPathsOf,
  listChangedFiles,
  matchesPathEntry,
  readChangeCheckIgnore,
  toArtifactPath,
  toRepoRelative,
  verifyArtifacts,
} from './artifact-verifier.js';
import {
  clipReason,
  countTaskFailure,
  failureOfVerification,
  type VerificationFailureRecord,
} from './task-breaker.js';
import {
  siblingTaskIds,
  startBaselineOf,
  taskBaselineOf,
  usesTaskBaseline,
} from './task-checkpoint.js';

/** 적어 낸 경로가 가리키는 레포 기준 경로들. 심볼릭 링크면 링크 자신과 가리키는 파일이 둘 다 든다 */
function coveredPaths(baseline: WorkingTreeBaseline, paths: readonly string[]): Set<string> {
  return new Set(
    paths
      .flatMap((p) => [toRepoRelative(baseline, p), ...linkPathsOf(baseline, p)])
      .filter((p) => p !== null),
  );
}

/** 계획의 files는 레포 루트 기준이지만 하위 폴더에서 돌린 계획은 그 폴더 기준으로 적기도 한다 */
function isPlannedFile(baseline: WorkingTreeBaseline, files: readonly string[], path: string) {
  const fromCwd = toArtifactPath(baseline, path);
  return files.some((entry) => matchesPathEntry(path, entry) || matchesPathEntry(fromCwd, entry));
}

function planTask(session: ExecuteSession, taskId: string): AtomicTask | undefined {
  return session.executionPlan?.atomicTasks.find((t) => t.taskId === taskId);
}

/** 형제 태스크가 바꿨을 수 있는 파일인지 가르는 함수. files가 없는 형제가 있으면 무엇을 바꿀지 몰라 전부 그렇다고 본다 */
function sharedFileTest(
  session: ExecuteSession,
  baseline: WorkingTreeBaseline,
  siblings: readonly string[],
): (path: string) => boolean {
  const planned = siblings.map((id) => planTask(session, id)?.files);
  if (planned.some((files) => files === undefined)) return () => true;
  const files = planned.flatMap((list) => list ?? []);
  const reported = coveredPaths(
    baseline,
    session.taskResults.filter((r) => siblings.includes(r.taskId)).flatMap((r) => r.artifacts),
  );
  return (path) => reported.has(path) || isPlannedFile(baseline, files, path);
}

export interface ChangeAudit {
  changeCheck: ChangeCheck;
  reasonGaps: ReasonGap[];
}

/**
 * 기준점 뒤로 바뀐 파일을 보고와 계획에 견준다. git을 못 부르면 던진다.
 * worktree가 있으면 그 워크트리의 기준만 쓴다. 없으면 처음 기준이다.
 * 경로 목록은 자르지 않으니 저장하거나 응답에 실을 때는 clipChangeCheck를 거친다
 */
export async function auditChangedFiles(
  session: ExecuteSession,
  taskResult: TaskExecutionResult,
  worktree?: string,
): Promise<ChangeAudit | null> {
  const { taskId } = taskResult;
  const found = taskBaselineOf(session, taskId, worktree);
  if (!found || !usesTaskBaseline(session)) return null;
  const { baseline, scope } = found;

  // 태스크 기준점의 커밋에서 읽으면 앞 태스크가 목록을 고쳐 커밋해 대조를 피할 수 있다
  const startCommit = startBaselineOf(session, worktree).baseline?.head ?? null;
  const ignore = await readChangeCheckIgnore(baseline.repoRoot, startCommit);
  const changed = await listChangedFiles(baseline, ignore);

  const reported = coveredPaths(baseline, taskResult.artifacts);
  const isShared = sharedFileTest(session, baseline, siblingTaskIds(session, taskId, scope));
  const shared = changed.filter((p) => !reported.has(p) && isShared(p));
  const sharedSet = new Set(shared);
  const mine = changed.filter((p) => !sharedSet.has(p));

  const pending = coveredPaths(baseline, session.reasonPendingFiles?.[taskId] ?? []);
  const unreported = mine.filter((p) => !reported.has(p) || pending.has(p));
  const plannedFiles = planTask(session, taskId)?.files;
  const unplanned = plannedFiles
    ? mine.filter((p) => !isPlannedFile(baseline, plannedFiles, p))
    : [];

  const unreportedSet = new Set(unreported);
  const unplannedSet = new Set(unplanned);
  const explained = coveredPaths(
    baseline,
    (taskResult.fileReasons ?? []).filter((r) => r.reason.trim()).map((r) => r.path),
  );
  const reasonGaps = mine
    .filter((p) => unreportedSet.has(p) || unplannedSet.has(p))
    .filter((p) => !reported.has(p) || !explained.has(p))
    .map(
      (p): ReasonGap => ({
        path: toArtifactPath(baseline, p),
        cause: unreportedSet.has(p) ? 'unreported' : 'unplanned',
        reported: reported.has(p),
      }),
    );

  return {
    changeCheck: {
      baselineScope: scope,
      attribution: shared.length > 0 ? 'shared' : 'exclusive',
      counts: {
        changed: changed.length,
        unreported: unreported.length,
        unplanned: unplanned.length,
        shared: shared.length,
      },
      changedFiles: changed,
      unreportedFiles: unreported,
      unplannedFiles: unplanned,
      sharedFiles: shared,
    },
    reasonGaps,
  };
}

/** 저장하고 응답에 실을 모양. 목록만 자르고 개수는 counts에 그대로 둔다 */
export function clipChangeCheck(check: ChangeCheck): ChangeCheck {
  const clip = (list: string[]) => list.slice(0, CHANGED_FILE_LIST_LIMIT);
  const lists = [
    check.changedFiles,
    check.unreportedFiles,
    check.unplannedFiles,
    check.sharedFiles,
  ];
  return {
    ...check,
    changedFiles: clip(check.changedFiles),
    unreportedFiles: clip(check.unreportedFiles),
    unplannedFiles: clip(check.unplannedFiles),
    sharedFiles: clip(check.sharedFiles),
    ...(lists.some((l) => l.length > CHANGED_FILE_LIST_LIMIT) ? { truncated: true as const } : {}),
  };
}

async function checkArtifacts(
  baseline: WorkingTreeBaseline,
  taskResult: TaskExecutionResult,
): Promise<ArtifactVerification> {
  if (taskResult.artifacts.length > 0) return verifyArtifacts(baseline, taskResult.artifacts);
  return taskResult.noCodeChange
    ? { verified: true, skipped: 'no_code_change', files: [] }
    : { verified: false, missingArtifacts: true, files: [] };
}

/**
 * completed 보고를 실제 작업 트리와 대조한다. 실행과 재실행이 같이 쓴다.
 * 기준 트리가 없으면 확인할 방법이 없어 통과시키되 skipped에 이유를 담아 응답에서 드러나게 한다
 */
export async function verifyCompletion(
  session: ExecuteSession,
  taskResult: TaskExecutionResult,
  worktree?: string,
): Promise<ArtifactVerification | undefined> {
  if (taskResult.status !== 'completed') return undefined;

  const found = taskBaselineOf(session, taskResult.taskId, worktree);
  if (!found) {
    return {
      verified: true,
      skipped: startBaselineOf(session, worktree).skipped ?? 'no_baseline',
      files: [],
    };
  }

  const baselineScope = found.scope;
  try {
    const checked = await checkArtifacts(found.baseline, taskResult);
    const audit = await auditChangedFiles(session, taskResult, worktree);
    if (!audit) return { ...checked, baselineScope };
    const { changeCheck, reasonGaps } = audit;
    return {
      ...checked,
      baselineScope,
      changeCheck,
      ...(reasonGaps.length > 0 ? { verified: false, reasonGaps } : {}),
    };
  } catch (e) {
    log(`execute: artifact verification failed for ${taskResult.taskId}:`, e);
    return { verified: false, error: errorMessage(e), files: [], baselineScope };
  }
}

/**
 * 재실행은 계획을 세운 작업 폴더를 지운 뒤 다른 체크아웃에서 이어 받기도 한다.
 * 견줄 폴더가 없으면 다시 내도 계속 실패해서 대조를 건너뛰고 응답에 드러낸다
 */
export async function verifyReExecution(
  session: ExecuteSession,
  taskResult: TaskExecutionResult,
): Promise<ArtifactVerification | undefined> {
  const root = session.workingTreeBaseline?.repoRoot;
  if (taskResult.status === 'completed' && root && !existsSync(root)) {
    return { verified: true, skipped: 'worktree_missing', files: [] };
  }
  return verifyCompletion(session, taskResult);
}

/** 대조 실패 이벤트는 재제출마다 쌓이므로 통과 못 한 파일만 상한까지 남긴다 */
export function verificationFailureRecord(
  taskId: string,
  verification: ArtifactVerification,
): VerificationFailureRecord {
  const failed = verification.files.filter((f) => f.status !== 'changed');
  const gaps = verification.reasonGaps ?? [];
  return {
    taskId,
    failed: failed.slice(0, VERIFICATION_EVENT_FILE_LIMIT),
    failedCount: failed.length,
    totalCount: verification.files.length,
    ...(failed.length > VERIFICATION_EVENT_FILE_LIMIT ? { truncated: true } : {}),
    ...(verification.missingArtifacts ? { missingArtifacts: true } : {}),
    ...(verification.error ? { error: verification.error } : {}),
    ...(verification.baselineScope ? { baselineScope: verification.baselineScope } : {}),
    // 다음 제출에서 이유를 다시 물을 근거라 다른 목록보다 길게 남긴다
    ...(gaps.length > 0
      ? {
          reasonGaps: gaps.slice(0, REASON_GAP_EVENT_LIMIT),
          reasonGapCount: gaps.length,
        }
      : {}),
  };
}

/** 이유가 필요했던 파일의 이유만 파일마다 하나씩 남긴다. check는 목록을 자르기 전 값이어야 한다 */
function neededReasons(
  baseline: WorkingTreeBaseline,
  check: ChangeCheck,
  reasons: readonly FileReason[],
): FileReason[] {
  const needed = new Set([...check.unreportedFiles, ...check.unplannedFiles]);
  const kept = new Map<string, string>();
  for (const { path, reason } of reasons) {
    const text = clipReason(reason);
    if (!text) continue;
    for (const p of coveredPaths(baseline, [path])) if (needed.has(p)) kept.set(p, text);
  }
  return [...kept].map(([p, reason]) => ({ path: toArtifactPath(baseline, p), reason }));
}

/** 기록할 결과. 대조 결과를 붙이고 이유는 대조에 걸린 파일 것만 비밀 값을 가려 남긴다 */
export function acceptedResult(
  session: ExecuteSession,
  taskResult: TaskExecutionResult,
  verification: ArtifactVerification | undefined,
  worktree?: string,
): TaskExecutionResult {
  const { fileReasons, changeCheck: _ignored, ...rest } = taskResult;
  const check = verification?.changeCheck;
  const baseline = taskBaselineOf(session, taskResult.taskId, worktree)?.baseline;
  if (!check || !baseline) return rest;
  const reasons = neededReasons(baseline, check, fileReasons ?? []);
  return {
    ...rest,
    ...(reasons.length > 0 ? { fileReasons: reasons } : {}),
    changeCheck: clipChangeCheck(check),
  };
}

/** 돌려보낸 기록을 세션에 반영한다. 라이브와 replay가 같이 쓴다 */
export function applyVerificationFailure(
  session: ExecuteSession,
  record: VerificationFailureRecord,
): void {
  countTaskFailure(session, record.taskId, failureOfVerification(record));
  const unreported = (record.reasonGaps ?? [])
    .filter((g) => g.cause === 'unreported')
    .map((g) => g.path);
  if (unreported.length === 0) return;
  const before = session.reasonPendingFiles?.[record.taskId] ?? [];
  session.reasonPendingFiles = {
    ...session.reasonPendingFiles,
    [record.taskId]: [...new Set([...before, ...unreported])],
  };
}

export function clearReasonPending(session: ExecuteSession, taskIds: readonly string[]): void {
  if (!session.reasonPendingFiles) return;
  const kept = Object.entries(session.reasonPendingFiles).filter(([id]) => !taskIds.includes(id));
  session.reasonPendingFiles = kept.length > 0 ? Object.fromEntries(kept) : undefined;
}
