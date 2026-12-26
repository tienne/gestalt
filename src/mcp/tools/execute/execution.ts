import type {
  PassthroughExecuteEngine,
  PassthroughTaskSubmitResult,
} from '#engine/execute/passthrough-engine.js';
import type { ExecuteInput } from '../../schemas.js';
import type {
  ArtifactCheckStatus,
  ArtifactVerification,
  ExecuteSession,
  NextActionGuide,
  ProgressInfo,
  ReasonGap,
} from '#core/core/types.js';
import { gestaltNotify } from '#core/utils/notifier.js';
import { resolveSessionOrigin } from '#core/utils/session-origin.js';
import { log } from '#core/core/log.js';
import { COMPRESSION_HINT_TASK_COUNT, REASON_REQUIRED_REPLY_LIMIT } from '#core/core/constants.js';
import { clipChangeCheck } from '#engine/execute/change-audit.js';
import { writeActiveSession } from '#engine/execute/rule-writer.js';
import type { IHostAdapter } from '../../host-adapter.js';
import {
  formatPlanError,
  applyTaskContextFilters,
  slimRetrospectiveContext,
  parallelHint,
  commitTrailerField,
  sessionRuleContent,
} from './utils.js';
import { formatError } from '../tool-failure.js';
import { blockedTaskNote, findSession, taskAttemptFields } from './blocked-tasks.js';
import { autoCollectOutcomes } from './outcome-auto-collect.js';
import { recordExecutionOutcome } from './outcome-record.js';

/**
 * cwd 없이 시작한 실행의 기준 폴더. 안 넘기면 엔진이 서버 프로세스의 cwd를 쓰는데
 * 서버는 다른 레포에 떠 있을 수 있다
 */
function sessionStartFolder(engine: PassthroughExecuteEngine, sessionId: string) {
  const session = findSession(engine, sessionId);
  if (session?.codeGraphRepoRoot) return session.codeGraphRepoRoot;
  const recorded = session?.origin?.worktreePath;
  // 서버가 그 워크트리의 하위 폴더에 떠 있으면 상대 경로로 낸 산출물을 그 폴더 기준으로 읽어야 한다
  if (recorded && resolveSessionOrigin().worktreePath === recorded) return process.cwd();
  return recorded;
}

export async function handleExecuteStart(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  adapter: IHostAdapter,
): Promise<string> {
  const verbose = input.verbose !== false;

  if (!input.sessionId) return formatError('sessionId is required for execute_start action');

  if (input.conductor) return formatError('Submit the finalized plan using the conductor handoff');
  const capture = await engine.captureBaseline(
    input.sessionId,
    input.cwd ?? sessionStartFolder(engine, input.sessionId),
  );
  const result = engine.startExecution(input.sessionId, capture);
  if (!result.ok) return formatPlanError(result.error, input.sessionId);

  // 대조를 안 하는 세션이면 호스트가 첫 응답에서 알 수 있게 한다
  const artifactCheck = {
    repoRoot: capture.repoRoot,
    baseline: capture.baseline ? 'captured' : capture.skipped,
    ...(capture.error ? { error: capture.error } : {}),
  };

  const { session, allTasksCompleted } = result.value;
  let { taskContext } = result.value;
  // 평가를 안 받고 머지되는 실행도 남도록 시작할 때 먼저 적는다
  await autoCollectOutcomes(session, recordExecutionOutcome(session, input.cwd));

  if (allTasksCompleted) {
    const execStartDoneGuide: NextActionGuide = {
      nextAction: 'evaluate',
      nextActionParams: { sessionId: session.sessionId },
      hint: '모든 태스크 완료. evaluate를 호출하세요.',
    };
    return JSON.stringify(
      {
        status: 'all_tasks_completed',
        sessionId: session.sessionId,
        ...commitTrailerField(session),
        message: 'All tasks already completed. Call evaluate to verify acceptance criteria.',
        ...execStartDoneGuide,
      },
      null,
      2,
    );
  }

  // Hybrid search로 suggestedFiles 업그레이드 (codeGraphRepoRoot 있을 때)
  if (taskContext && session.codeGraphRepoRoot) {
    taskContext = await engine.hydrateSuggestedFiles(taskContext, session.codeGraphRepoRoot);
  }

  if (input.cwd) {
    try {
      const currentTask = taskContext
        ? { taskId: taskContext.currentTask.taskId, title: taskContext.currentTask.title }
        : null;
      const content = sessionRuleContent(session, currentTask);
      await adapter.writeActiveContext(content);
      writeActiveSession(input.cwd, session.sessionId, session.specId);
    } catch (e) {
      // 규칙 파일을 못 써도 실행은 이어간다
      log('execute_start: failed to write active context:', e);
    }
  }

  const execStartGuide: NextActionGuide = {
    nextAction: 'execute_task',
    nextActionParams: { sessionId: session.sessionId },
    hint: `첫 번째 태스크: ${taskContext?.currentTask.title ?? ''}. taskContext.taskPrompt를 사용해 구현하세요.`,
  };
  return JSON.stringify(
    {
      status: 'executing',
      sessionId: session.sessionId,
      taskContext: taskContext
        ? applyTaskContextFilters(taskContext as unknown as Record<string, unknown>, verbose)
        : taskContext,
      artifactCheck,
      ...commitTrailerField(session),
      message: `Execution started. Use taskContext.taskPrompt to implement the task, then submit with execute_task.`,
      ...execStartGuide,
    },
    null,
    2,
  );
}

export async function handleExecuteTask(
  engine: PassthroughExecuteEngine,
  input: ExecuteInput,
  adapter: IHostAdapter,
): Promise<string> {
  const verbose = input.verbose !== false;

  if (!input.sessionId) return formatError('sessionId is required for execute_task action');
  if (!input.taskResult) return formatError('taskResult is required for execute_task action');

  const result = await engine.submitTaskResult(input.sessionId, input.taskResult);
  if (!result.ok) return formatPlanError(result.error, input.sessionId);

  const { session, allTasksCompleted, driftScore, verification } = result.value;
  let { taskContext } = result.value;

  if (verification && !verification.verified) {
    return formatVerificationFailure(result.value, input.taskResult.taskId, verification, {
      nextAction: 'execute_task',
      nextFields: taskContext
        ? {
            nextTaskIds: session.nextTaskIds,
            taskContext: applyTaskContextFilters(
              taskContext as unknown as Record<string, unknown>,
              verbose,
            ),
          }
        : {},
    });
  }
  const blockedNote = blockedTaskNote(session);
  const attempts = taskAttemptFields(session, input.taskResult.taskId);

  if (allTasksCompleted) {
    gestaltNotify({
      event: 'tasks_completed',
      message: blockedNote
        ? '더 돌릴 태스크가 없습니다. 막힌 태스크가 남았습니다 — evaluate를 호출하세요'
        : `모든 태스크 완료 (${session.taskResults.length}개) — evaluate를 호출하세요`,
    });
    const execTaskDoneGuide: NextActionGuide = {
      nextAction: 'evaluate',
      nextActionParams: { sessionId: session.sessionId },
      hint: blockedNote
        ? `더 돌릴 태스크가 없습니다. evaluate를 호출하세요.${blockedNote}`
        : '모든 태스크 완료. evaluate를 호출하세요.',
    };
    return JSON.stringify(
      {
        status: 'all_tasks_completed',
        sessionId: session.sessionId,
        completedTasks: session.taskResults.length,
        progress: taskProgress(session),
        ...submittedResultFields(result.value),
        ...attempts,
        message: blockedNote
          ? 'No task can run right now because of blocked tasks. Call evaluate to verify the rest; acceptance criteria of blocked tasks stay unsatisfied.'
          : 'All tasks completed. Call evaluate to verify acceptance criteria.',
        ...execTaskDoneGuide,
      },
      null,
      2,
    );
  }

  // Hybrid search로 suggestedFiles 업그레이드
  if (taskContext && session.codeGraphRepoRoot) {
    taskContext = await engine.hydrateSuggestedFiles(taskContext, session.codeGraphRepoRoot);
  }

  if (input.cwd && taskContext) {
    try {
      const content = sessionRuleContent(session, {
        taskId: taskContext.currentTask.taskId,
        title: taskContext.currentTask.title,
      });
      await adapter.writeActiveContext(content);
    } catch (e) {
      // 규칙 파일을 못 써도 실행은 이어간다
      log('execute_task: failed to update active context:', e);
    }
  }

  const compressionAvailable = session.taskResults.length > COMPRESSION_HINT_TASK_COUNT;

  const execTaskNextId = taskContext?.currentTask.taskId ?? '';
  const execTaskGuide: NextActionGuide = {
    nextAction: 'execute_task',
    nextActionParams: { sessionId: session.sessionId },
    hint: `다음 태스크: ${execTaskNextId}. 계속 실행하세요.${blockedNote}`,
  };
  return JSON.stringify(
    {
      status: 'executing',
      sessionId: session.sessionId,
      completedTasks: session.taskResults.length,
      progress: taskProgress(session),
      // 착수 가능 후보 집합. taskContext.currentTask는 엔진이 고른 "다음 하나"로 의미가 다르다
      nextTaskIds: session.nextTaskIds,
      taskContext: taskContext
        ? applyTaskContextFilters(taskContext as unknown as Record<string, unknown>, verbose)
        : taskContext,
      ...(compressionAvailable ? { compressionAvailable: true } : {}),
      ...submittedResultFields(result.value),
      ...attempts,
      message: `Task "${input.taskResult.taskId}" recorded.${driftScore?.thresholdExceeded ? ' WARNING: Drift threshold exceeded! Review retrospectiveContext.' : ''}${compressionAvailable ? ' TIP: Context is getting long — consider calling compress to summarize completed work.' : ''} Use taskContext.taskPrompt to implement the next task.${parallelHint(session.nextTaskIds)}`,
      ...execTaskGuide,
    },
    null,
    2,
  );
}

function taskProgress(session: ExecuteSession): ProgressInfo {
  const total = session.executionPlan?.atomicTasks.length ?? 0;
  const completed = session.taskResults.length;
  return { completed, total, percent: total > 0 ? Math.round((completed / total) * 100) : 0 };
}

/** 받은 결과의 대조 상태. 실행과 재실행 응답이 같이 쓴다 */
export function artifactCheckFields(verification: ArtifactVerification | undefined) {
  if (!verification) return {};
  const { baselineScope, changeCheck } = verification;
  const shared = changeCheck?.attribution === 'shared' ? clipChangeCheck(changeCheck) : undefined;
  return {
    artifactCheck: verification.skipped ?? 'verified',
    ...(baselineScope ? { baselineScope } : {}),
    ...(shared
      ? {
          attribution: shared.attribution,
          sharedFiles: shared.sharedFiles,
          sharedFileCount: shared.counts.shared,
        }
      : {}),
  };
}

function submittedResultFields({
  verification,
  driftScore,
  retrospectiveContext,
}: Pick<PassthroughTaskSubmitResult, 'verification' | 'driftScore' | 'retrospectiveContext'>) {
  return {
    ...artifactCheckFields(verification),
    ...(driftScore ? { driftScore } : {}),
    ...(retrospectiveContext
      ? {
          retrospectiveContext: slimRetrospectiveContext(
            retrospectiveContext as unknown as Record<string, unknown>,
          ),
        }
      : {}),
  };
}

const VERIFICATION_STATUS_HINT: Record<ArtifactCheckStatus, string> = {
  changed: '',
  missing: '파일이 없고 기준점을 잡을 때도 없었습니다',
  unchanged:
    '기준점 뒤로 내용이 그대로입니다. 앞 태스크가 바꾼 파일은 이 태스크의 변경으로 치지 않습니다',
  outside_repo: '작업 트리 밖 경로라 확인할 수 없습니다',
  ignored: 'gitignore에 걸린 경로라 확인할 수 없습니다. 소스 파일을 적어주세요',
  directory: '디렉토리입니다. 바꾼 파일을 하나씩 적어주세요',
  invalid_path: '경로에 개행이나 NUL 문자가 있어 확인할 수 없습니다',
  not_regular_file: 'FIFO나 소켓처럼 일반 파일이 아니라 확인할 수 없습니다',
};

interface FailureReply {
  /** 다시 낼 때 부를 action */
  nextAction: 'execute_task' | 'evolve_re_execute';
  /** 막혀서 다음 태스크로 넘어갈 때 싣는 맥락 */
  nextFields: Record<string, unknown>;
}

function reasonFields(gaps: readonly ReasonGap[]): Record<string, unknown> {
  if (gaps.length === 0) return {};
  return {
    reasonRequired: gaps.slice(0, REASON_REQUIRED_REPLY_LIMIT),
    reasonRequiredCount: gaps.length,
    ...(gaps.length > REASON_REQUIRED_REPLY_LIMIT ? { reasonRequiredTruncated: true } : {}),
  };
}

function failureMessage(verification: ArtifactVerification): string {
  if (verification.error) {
    return `서버가 git으로 작업 트리를 확인하지 못했습니다 (${verification.error}). 보고 내용 문제가 아니라 서버 쪽 실패입니다. 태스크의 연속 실패로 세지 않았습니다. 잠시 뒤 같은 결과를 다시 제출하고, 계속 실패하면 사람에게 이 오류를 알리세요.`;
  }
  const messages: string[] = [];
  if (verification.missingArtifacts) {
    messages.push(
      'completed로 보고했지만 artifacts가 비어 있습니다. 바꾼 파일을 artifacts에 적거나, 파일을 바꾸지 않는 태스크(조사, 판단)라면 noCodeChange: true로 다시 제출하세요.',
    );
  } else if (verification.files.some((f) => f.status !== 'changed')) {
    messages.push(
      '보고한 artifacts 중 기준점 뒤로 바뀌지 않은 파일이 있습니다. 실제로 수정했는지 확인하고, 수정을 마쳤거나 목록을 바로잡은 뒤 다시 제출하세요. 끝내지 못했다면 status를 failed로 제출하세요.',
    );
  }
  if (verification.reasonGaps) {
    messages.push(
      'reasonRequired의 파일은 바뀌었는데 보고에 빠졌거나(unreported) 계획의 files에 없습니다(unplanned). 이 태스크에 필요한 변경이면 path를 그대로 artifacts에 넣고 fileReasons에 파일마다 바꾼 이유를 한 줄씩 적어 다시 제출하세요. 내가 바꿨는데 필요 없는 변경이면 되돌리고 제출하세요. 다른 태스크나 사람이 바꾼 파일은 되돌리지 말고 똑같이 path를 artifacts에 넣은 뒤 이유에 내가 바꾸지 않았다고 적으세요. 누가 바꿨는지 모르면 되돌리기 전에 확인하세요.',
    );
  }
  return messages.join(' ');
}

/** 완료 보고를 돌려보내는 응답. 실행과 재실행이 같이 쓴다 */
export function formatVerificationFailure(
  {
    session,
    allTasksCompleted,
  }: Pick<PassthroughTaskSubmitResult, 'session' | 'allTasksCompleted'>,
  taskId: string,
  verification: ArtifactVerification,
  { nextAction, nextFields }: FailureReply,
): string {
  const { sessionId } = session;
  const attempts = taskAttemptFields(session, taskId);
  const problems = verification.files
    .filter((f) => f.status !== 'changed')
    .map((f) => ({ ...f, hint: VERIFICATION_STATUS_HINT[f.status] }));

  const blocked = attempts.taskAttempts?.blocked === true;
  const next = allTasksCompleted ? 'evaluate를 호출하세요.' : '다음 태스크를 계속 실행하세요.';
  const guide: NextActionGuide = {
    nextAction: allTasksCompleted ? 'evaluate' : nextAction,
    nextActionParams: { sessionId },
    hint: blocked
      ? `${next}${blockedTaskNote(session)}`
      : `태스크 ${taskId} 결과를 기록하지 않았습니다. 작업 트리를 확인하고 다시 제출하세요.`,
  };
  return JSON.stringify(
    {
      status: 'verification_failed',
      sessionId,
      taskId,
      recorded: false,
      ...(verification.error ? { serverError: true } : {}),
      ...(verification.baselineScope ? { baselineScope: verification.baselineScope } : {}),
      ...(problems.length > 0 ? { problems } : {}),
      ...reasonFields(verification.reasonGaps ?? []),
      ...attempts,
      ...nextFields,
      message: blocked
        ? `완료 보고가 작업 트리와 맞지 않는 일이 이어져 태스크 ${taskId}이(가) 막혔습니다. 다시 제출하지 마세요.`
        : failureMessage(verification),
      ...guide,
    },
    null,
    2,
  );
}
