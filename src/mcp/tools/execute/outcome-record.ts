import { existsSync } from 'node:fs';
import type { ExecuteSession, SessionOrigin } from '#core/core/types.js';
import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import { excludeOutcomeFile, outcomeFilePath } from '#core/memory/outcome/path.js';
import { buildExecutionRecord } from '#core/memory/outcome/snapshot.js';
import { readOutcomeFile, upsertExecutionRecord } from '#core/memory/outcome/store.js';
import type { ExecutionRecord } from '#core/memory/outcome/types.js';
import type { GitDeadline } from '#core/utils/git.js';
import { hasOrigin, resolveSessionOrigin } from '#core/utils/session-origin.js';
import { toRepoRelative } from '#engine/execute/artifact-verifier.js';

/**
 * 이 세션의 기록을 남길 레포 폴더. 배정받은 워크트리, 이번 호출의 cwd, 실행을 시작한 레포,
 * 세션을 만든 폴더 순서로 고르고 못 잡으면 undefined다.
 * 서버 프로세스의 cwd는 다른 레포일 수 있어서 여기서 대신 쓰지 않는다
 */
export function sessionRecordFolder(
  session: ExecuteSession,
  cwd?: string,
  limit: GitDeadline = {},
): string | undefined {
  // 지워진 워크트리를 그대로 돌려주면 메모리를 쓰면서 그 자리에 폴더가 다시 생긴다
  return [
    session.assignedWorktree,
    cwd,
    trustedBaselineFolder(session, limit),
    session.origin?.worktreePath,
  ].find((dir) => dir !== undefined && existsSync(dir));
}

/**
 * 실행을 시작한 레포. 레포를 모르는 세션은 기준점을 서버 프로세스의 cwd에서 잡았을 수 있어서
 * 그 레포에 이 세션의 기록이 있을 때만 믿고 기록에 적힌 워크트리를 돌려준다.
 * 기록은 호출하는 쪽이 폴더를 줬을 때만 남는다
 */
function trustedBaselineFolder(session: ExecuteSession, limit: GitDeadline): string | undefined {
  const folder = session.workingTreeBaseline?.repoRoot;
  if (!folder || knowsRepo(session)) return folder;
  const path = outcomeFilePath(folder, limit);
  const recorded = path ? previousRecord(session, path)?.worktreePath : undefined;
  return recorded && !existsSync(recorded) ? folder : recorded;
}

function previousRecord(session: ExecuteSession, path: string): ExecutionRecord | undefined {
  return readOutcomeFile(path).executions[session.sessionId];
}

function knowsRepo(session: ExecuteSession): boolean {
  return Boolean(session.origin?.worktreePath ?? session.codeGraphRepoRoot);
}

export interface RecordedAt {
  /** 기록 파일 경로 */
  path: string;
  /** 기록 파일과 같은 레포의 폴더 */
  repoRoot: string;
}

/**
 * 실행 세션의 지금 상태를 기록 파일에 적는다. 실패하면 로그만 남기고 undefined를 돌려준다.
 * `deadline`을 주면 git과 잠금을 그 시각까지만 기다린다. 브랜치를 못 읽었어도 나머지는 적는다
 */
export function recordExecutionOutcome(
  session: ExecuteSession,
  cwd?: string,
  limit: GitDeadline = {},
): RecordedAt | undefined {
  try {
    const folder = sessionRecordFolder(session, cwd, limit);
    if (!folder) {
      log(`[outcome] no existing folder for ${session.sessionId}; execution record skipped`);
      return undefined;
    }
    const path = outcomeFilePath(folder, limit);
    if (!path) {
      log(
        `[outcome] git found no repository at ${folder} for ${session.sessionId}; execution record skipped`,
      );
      return undefined;
    }
    hideFromGit(path, limit);
    const { record, keep } = snapshotSession(session, folder, path, limit);
    upsertExecutionRecord(path, record, { keep, ...limit });
    return { path, repoRoot: folder };
  } catch (e) {
    log(`[outcome] execution record failed for ${session.sessionId}: ${errorMessage(e)}`);
    return undefined;
  }
}

function hideFromGit(path: string, limit: GitDeadline): void {
  try {
    excludeOutcomeFile(path, limit);
  } catch (e) {
    log(`[outcome] could not add ${path} to .git/info/exclude: ${errorMessage(e)}`);
  }
}

/** 마감에 걸려 못 읽었으면 undefined다. 레포가 아니거나 git이 실패하면 빈 객체다 */
function originWithin(folder: string, { deadline }: GitDeadline): SessionOrigin | undefined {
  if (deadline === undefined) return resolveSessionOrigin(folder);
  const origin = resolveSessionOrigin(folder, { deadline });
  if (hasOrigin(origin) || Date.now() < deadline) return origin;
  log(`[outcome] ran out of time reading the branch at ${folder}; it may be missing or outdated`);
  return undefined;
}

interface SessionSnapshot {
  record: ExecutionRecord;
  /** 지금은 못 읽어서 앞서 적은 값을 남길 칸 */
  keep: ('branch' | 'worktreePath')[];
}

function snapshotSession(
  session: ExecuteSession,
  folder: string,
  path: string,
  limit: GitDeadline,
): SessionSnapshot {
  const { spec } = session;
  const baseline = isForeignBaseline(session, folder, path, limit)
    ? undefined
    : session.workingTreeBaseline;
  const where = originWithin(baseline?.repoRoot ?? folder, limit);
  const previous = previousRecord(session, path);
  const wasUnread = previous !== undefined && previous.branch === undefined;
  // 브랜치를 못 읽은 기록에는 워크트리 최상위 대신 그때의 folder가 적혀 있을 수 있다
  const recordedRoot =
    !baseline && wasUnread ? originWithin(previous.worktreePath, limit)?.worktreePath : undefined;
  const worktreePath =
    baseline?.repoRoot ?? recordedRoot ?? previous?.worktreePath ?? where?.worktreePath ?? folder;
  const pathBase = baseline ?? {
    repoRoot: worktreePath,
    cwd: where?.worktreePath === worktreePath ? folder : worktreePath,
    head: null,
    dirty: {},
    capturedAt: session.createdAt,
  };
  const artifacts = [
    ...session.taskResults.flatMap((t) => t.artifacts),
    ...(session.fixArtifacts ?? []),
  ];
  const record = buildExecutionRecord({
    executeSessionId: session.sessionId,
    specId: session.specId,
    goal: spec.goal,
    resolutionScore: spec.metadata.resolutionScore,
    startedAt: session.workingTreeBaseline?.capturedAt ?? session.createdAt,
    evolveGenerations: session.currentGeneration,
    previousScores: session.evolutionHistory.filter(wasScored).map((g) => g.evaluationScore),
    evaluation: hasUnscoredZero(session) ? undefined : session.evaluationResult,
    terminationReason: session.terminationReason,
    taskStatuses: session.taskResults.map((t) => t.status),
    worktreePath,
    branch: where?.branch,
    baselineHead: pathBase.head,
    files: artifacts.flatMap((a) => toRepoRelative(pathBase, a) ?? []),
  });
  // 못 읽은 브랜치를 null로 적으면 detached HEAD로 읽힌다. 앞서 못 적은 칸을 다른 워크트리의 브랜치로 채우지도 않는다
  if (!where || (wasUnread && where.worktreePath !== worktreePath)) delete record.branch;
  // 기준점이 없으면 folder는 호출마다 달라질 수 있어 앞서 적은 워크트리와 브랜치를 남긴다.
  // 최상위를 다시 읽었으면 워크트리 경로는 그 값으로 바로잡는다.
  // 워크트리를 지운 뒤에는 git에서 브랜치를 못 읽는다
  if (!baseline) return { record, keep: recordedRoot ? ['branch'] : ['branch', 'worktreePath'] };
  return { record, keep: where?.worktreePath ? [] : ['branch'] };
}

/**
 * 레포를 모르는 세션의 기준점이 실행한 워크트리가 아닌 곳에서 잡혔는지 본다.
 * 같은 레포의 다른 워크트리면 기록 파일이 같아서 워크트리 경로로 비교한다.
 * 앞서 적은 기록이 있으면 그 워크트리가 기준이다. 평가는 본체에서 부를 수도 있다.
 * 마감에 걸려 못 읽으면 이번 호출의 폴더에서 막 잡은 기준점이라 믿는다
 */
function isForeignBaseline(
  session: ExecuteSession,
  folder: string,
  path: string,
  limit: GitDeadline,
): boolean {
  if (!session.workingTreeBaseline || knowsRepo(session)) return false;
  const { repoRoot } = session.workingTreeBaseline;
  const recorded = previousRecord(session, path)?.worktreePath;
  if (recorded) return recorded !== repoRoot;
  const here = originWithin(folder, limit);
  return here !== undefined && here.worktreePath !== repoRoot;
}

/**
 * 구조 검사에서 막히면 채점 없이 0점짜리 평가가 세션에 남는다.
 * evolve_fix에 fixTasks를 내면 평가가 지워지지만 스펙 패치로 다시 실행하거나 fixTasks 없이
 * 바로 다시 평가하면 구조 검사를 통과해도 새로 채점하기 전까지 그 0점이 남는다
 */
function hasUnscoredZero(session: ExecuteSession): boolean {
  if (session.structuralResult?.allPassed === false) return true;
  const left = session.evaluationResult;
  return (
    session.evaluateStage !== 'complete' && left?.overallScore === 0 && left.goalAlignment === 0
  );
}

/** 평가 없이 evolve로 넘어간 세대는 두 점수가 다 0으로 남는다 */
function wasScored(generation: ExecuteSession['evolutionHistory'][number]): boolean {
  return generation.evaluationScore > 0 || generation.goalAlignment > 0;
}
