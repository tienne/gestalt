import type { ExecuteSession } from '#core/core/types.js';
import { PlanRepositoryError, errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import { getConsistencyHint } from '#core/gestalt/surface-labels.js';
import { formatSpecTrailer } from '#core/memory/outcome/spec-trailer.js';
import {
  deleteActiveSession,
  formatRuleContent,
  readActiveSession,
} from '#engine/execute/rule-writer.js';
import { resolveSessionId, type SessionRef } from '../../session-selector.js';
import type { ExecuteInput } from '../../schemas.js';
import type { IHostAdapter } from '../../host-adapter.js';
import { formatError } from '../tool-failure.js';

// ─── Response Slim Helpers ─────────────────────────────────────────────────
// systemPrompt is static per session (same agent persona every call).
// Stripping it from responses saves ~500 tokens × N calls in context history.
// pendingTasks description/sourceAC are not needed at execution time.

function slimTaskContext(ctx: Record<string, unknown>): Record<string, unknown> {
  const { pendingTasks, similarityStrategy, ...rest } = ctx as {
    pendingTasks?: Array<Record<string, unknown>>;
    similarityStrategy?: unknown;
    [key: string]: unknown;
  };
  return {
    ...rest,
    // Similarity 원리를 노출하던 similarityStrategy → 중립적 consistencyHint로 치환
    ...(similarityStrategy !== undefined ? { consistencyHint: getConsistencyHint() } : {}),
    ...(Array.isArray(pendingTasks)
      ? {
          pendingTasks: pendingTasks.map(({ taskId, title, dependsOn }) => ({
            taskId,
            title,
            dependsOn,
          })),
        }
      : {}),
  };
}

export function slimRetrospectiveContext(ctx: Record<string, unknown>): Record<string, unknown> {
  const { systemPrompt: _sp, ...rest } = ctx as {
    systemPrompt?: unknown;
    [key: string]: unknown;
  };
  return rest;
}

// ─── Verbose=false Helpers ──────────────────────────────────────────────────
// When verbose=false, strip large prompt fields to reduce response token usage.
// Callers that omit verbose (default=true) receive identical responses as before.

const PROMPT_KEYS = ['systemPrompt', 'planningPrompt', 'taskPrompt'] as const;

export function stripContextPrompts(
  ctx: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null | undefined {
  if (!ctx || typeof ctx !== 'object') return ctx;
  const result: Record<string, unknown> = { ...ctx };
  for (const key of PROMPT_KEYS) {
    delete result[key];
  }
  return result;
}

export function applyTaskContextFilters(
  ctx: Record<string, unknown>,
  verbose: boolean,
): Record<string, unknown> {
  const slimmed = slimTaskContext(ctx);
  return verbose ? slimmed : (stripContextPrompts(slimmed) as Record<string, unknown>);
}

export function formatPlanError(error: unknown, sessionId?: string): string {
  if (error instanceof PlanRepositoryError)
    return formatError(error.message, {
      compact: true,
      extra: { sessionId, nextStep: error.nextStep },
    });
  return formatError(errorMessage(error));
}

/**
 * sessionId에 담긴 `active`/`latest` 셀렉터를 UUID로 바꾼 입력을 돌려준다.
 * 엔진은 셀렉터를 모르므로 핸들러 진입 전에 여기서 해석한다.
 */
export function resolveExecuteSessionInput(
  engine: { listSessions(): SessionRef[] },
  input: ExecuteInput,
): { ok: true; input: ExecuteInput } | { ok: false; error: string } {
  if (!input.sessionId) return { ok: true, input };

  const resolved = resolveSessionId(input.sessionId, 'execute', {
    listExecuteSessions: () => engine.listSessions(),
    cwd: input.cwd ?? process.cwd(),
  });
  if (!resolved.ok) return { ok: false, error: resolved.error };

  return { ok: true, input: { ...input, sessionId: resolved.sessionId } };
}

/**
 * 세션이 끝날 때 cwd의 활성 세션 기록과 호스트 규칙 파일을 지운다.
 * 평가를 PR 머지 뒤로 미루면 그 사이 같은 자리에서 다른 실행이 시작될 수 있다. 기록이 다른 세션을
 * 가리키면 그 세션 것이라 남겨 둔다. 기록이 없거나 이 세션을 가리키면 지운다.
 */
export function releaseActiveSession(adapter: IHostAdapter, cwd: string, sessionId: string): void {
  const active = readActiveSession(cwd);
  if (active && active.sessionId !== sessionId) {
    log(`[execute] kept active session ${active.sessionId} at ${cwd}; ${sessionId} finished`);
    return;
  }
  void adapter.clearActiveContext();
  deleteActiveSession(cwd);
}

/** 규칙 파일이 지워진 뒤에 커밋해도 스펙 줄을 붙일 수 있게 응답에 싣는다 */
export function commitTrailerField({ specId }: Pick<ExecuteSession, 'specId'>): {
  commitTrailer?: string;
} {
  const commitTrailer = formatSpecTrailer(specId);
  return commitTrailer ? { commitTrailer } : {};
}

/** 세션 스펙과 지금 할 태스크로 활성 규칙 파일 내용을 만든다 */
export function sessionRuleContent(
  { spec, specId }: Pick<ExecuteSession, 'spec' | 'specId'>,
  currentTask: Parameters<typeof formatRuleContent>[1],
): string {
  return formatRuleContent({ goal: spec.goal, constraints: spec.constraints, specId }, currentTask);
}

/**
 * 착수 가능한 태스크가 2개 이상일 때만 붙는 안내 문구.
 * 병렬 디스패치 판단은 호스트 몫이므로 정보만 전달한다.
 */
export function parallelHint(nextTaskIds: string[]): string {
  if (nextTaskIds.length < 2) return '';
  return ` 착수 가능한 태스크 ${nextTaskIds.length}개 — 동시 진행 가능합니다: ${nextTaskIds.join(', ')}.`;
}

/**
 * 프로젝트 메모리에 넣을 문장의 형태를 눌러 둔다.
 *
 * 메모리의 아키텍처 결정은 이후 모든 스펙 생성 프롬프트에 실린다. 리뷰 에이전트가 만든
 * 문장은 diff와 코멘트를 읽고 만든 것이라 신뢰 경계 바깥이다. 사람이 게이트에 남긴 답도
 * 붙여넣은 로그나 남의 문장이 섞일 수 있다 — 둘 다 그 경로로 프롬프트에 들어간다.
 *
 * 줄바꿈을 없애 프롬프트 안에서 새 절이나 목록을 만들지 못하게 한다. 길이를 잘라
 * 긴 지시문이 통째로 실리지 않게 한다. 내용 자체는 판단하지 않는다 — 그건 여기서
 * 할 수 있는 일이 아니다. 형태를 눌러 두는 것까지가 이 함수의 범위다.
 */
const MAX_MEMORY_CHARS = 300;

export function asMemoryNote(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_MEMORY_CHARS);
}
