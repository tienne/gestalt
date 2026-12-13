import { log } from '#core/core/log.js';
import { errorMessage } from '#core/core/errors.js';
import { ProjectMemoryStore } from '#core/memory/project-memory-store.js';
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

/** 압축 요약을 프로젝트 메모리에도 남긴다. 실패해도 인터뷰는 계속 간다 */
export function rememberCompression(
  sessionId: string,
  summary: string,
  store: ProjectMemoryStore = new ProjectMemoryStore(),
): void {
  try {
    store.addCompressedContext(sessionId, summary);
  } catch (e) {
    log(`[interview] failed to save compressed context to project memory: ${errorMessage(e)}`);
  }
}
