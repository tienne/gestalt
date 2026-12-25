import { existsSync } from 'node:fs';
import type { ExecuteSession } from '#core/core/types.js';
import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import { outcomeFilePath } from '#core/memory/outcome/path.js';
import { buildExecutionRecord } from '#core/memory/outcome/snapshot.js';
import { upsertExecutionRecord } from '#core/memory/outcome/store.js';
import type { ExecutionRecord } from '#core/memory/outcome/types.js';
import { resolveSessionOrigin } from '#core/utils/session-origin.js';
import { toRepoRelative } from '#engine/execute/artifact-verifier.js';

/**
 * 이 세션의 기록을 남길 레포 폴더. 못 잡으면 undefined다.
 * 서버 프로세스의 cwd는 다른 레포일 수 있어서 여기서 대신 쓰지 않는다
 */
export function sessionRecordFolder(session: ExecuteSession, cwd?: string): string | undefined {
  // 지워진 워크트리를 그대로 돌려주면 메모리를 쓰면서 그 자리에 폴더가 다시 생긴다
  return [session.assignedWorktree, cwd, session.origin?.worktreePath].find(
    (dir) => dir !== undefined && existsSync(dir),
  );
}

/** 실행 세션의 지금 상태를 기록 파일에 적는다. 실패하면 로그만 남긴다 */
export function recordExecutionOutcome(session: ExecuteSession, cwd?: string): void {
  try {
    const folder = sessionRecordFolder(session, cwd);
    const path = folder && outcomeFilePath(folder);
    if (!path) {
      log(`[outcome] no git repository for ${session.sessionId}; execution record skipped`);
      return;
    }
    upsertExecutionRecord(path, snapshotSession(session, folder));
  } catch (e) {
    log(`[outcome] execution record failed for ${session.sessionId}: ${errorMessage(e)}`);
  }
}

function snapshotSession(session: ExecuteSession, folder: string): ExecutionRecord {
  const { spec, workingTreeBaseline: baseline } = session;
  const where = resolveSessionOrigin(baseline?.repoRoot ?? folder);
  const worktreePath = baseline?.repoRoot ?? where.worktreePath ?? folder;
  const pathBase = baseline ?? {
    repoRoot: worktreePath,
    cwd: folder,
    head: null,
    dirty: {},
    capturedAt: session.createdAt,
  };
  const artifacts = [
    ...session.taskResults.flatMap((t) => t.artifacts),
    ...(session.fixArtifacts ?? []),
  ];
  return buildExecutionRecord({
    executeSessionId: session.sessionId,
    specId: session.specId,
    goal: spec.goal,
    resolutionScore: spec.metadata.resolutionScore,
    startedAt: pathBase.capturedAt,
    evolveGenerations: session.currentGeneration,
    previousScores: session.evolutionHistory.map((g) => g.evaluationScore),
    evaluation: session.evaluationResult,
    terminationReason: session.terminationReason,
    taskStatuses: session.taskResults.map((t) => t.status),
    worktreePath,
    branch: where.worktreePath ? where.branch : startBranch(session, worktreePath),
    baselineHead: pathBase.head,
    files: artifacts.flatMap((a) => toRepoRelative(pathBase, a) ?? []),
  });
}

/** 워크트리를 지운 뒤에 평가하면 git에서 브랜치를 못 읽는다. 시작할 때 적어 둔 값을 쓴다 */
function startBranch({ origin }: ExecuteSession, worktreePath: string): string | undefined {
  return origin?.worktreePath === worktreePath ? origin.branch : undefined;
}
