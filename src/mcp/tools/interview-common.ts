import { log } from '#core/core/log.js';
import { errorMessage } from '#core/core/errors.js';
import type { ProjectMemoryStore } from '#core/memory/project-memory-store.js';
import type { InterviewSession } from '#core/core/types.js';
import {
  MemoryContextInjector,
  formatMemoryContextForPrompt,
  type MemoryContext,
  type RelatedSpecOptions,
} from '#core/memory/memory-context-injector.js';

export interface TopicMemory {
  context: MemoryContext;
  /** 첫 질문 프롬프트에 붙일 문자열. 맥락이 없으면 undefined */
  prompt: string | undefined;
}

// normal과 passthrough 인터뷰 핸들러가 같이 쓰는 메모리 처리와 응답. 두 모드의 응답 꼴이 갈라지지 않게 한 곳에 둔다.

export function formatError(message: string): string {
  return JSON.stringify({ error: message }, null, 2);
}

export function completedReply(session: InterviewSession, message: string): string {
  return JSON.stringify(
    {
      status: 'completed',
      sessionId: session.sessionId,
      totalRounds: session.rounds.length,
      finalResolutionScore: session.resolutionScore?.overall.toFixed(2) ?? 'N/A',
      forced: session.forcedComplete === true,
      message,
    },
    null,
    2,
  );
}

export function compressedReply(sessionId: string, roundsCompressed: number): string {
  return JSON.stringify(
    {
      status: 'compressed',
      sessionId,
      roundsCompressed,
      message: `Context compressed (${roundsCompressed} rounds summarized). Continue with respond action.`,
    },
    null,
    2,
  );
}

/** 인터뷰를 시작할 때 주제와 관련된 과거 스펙과 압축 요약을 프로젝트 메모리에서 꺼낸다 */
export async function loadTopicMemory(
  topic: string,
  cwd: string | undefined,
  options?: RelatedSpecOptions,
): Promise<TopicMemory> {
  const context = await new MemoryContextInjector(cwd).getContextForTopic(topic, options);
  return {
    context,
    prompt: context.hasContext ? formatMemoryContextForPrompt(context) : undefined,
  };
}

/** start 응답에 싣는 메모리 필드 */
export function memoryStartFields(memory: TopicMemory) {
  return {
    memoryInjected: memory.context.hasContext,
    ...(memory.context.hasContext && { priorContext: memory.context }),
  };
}

/** 압축 요약을 프로젝트 메모리에도 남긴다. 기록이 던져도 로그만 남기고 인터뷰는 계속 간다 */
export function rememberCompression(
  sessionId: string,
  summary: string,
  store: Pick<ProjectMemoryStore, 'addCompressedContext'>,
): void {
  try {
    store.addCompressedContext(sessionId, summary);
  } catch (e) {
    log(`[interview] failed to save compressed context to project memory: ${errorMessage(e)}`);
  }
}
