import { findExistingSpec } from '#engine/spec/repository.js';
import { rememberSpec } from '#engine/spec/finalize.js';
import type { IEventStore } from '#core/events/store.js';
import type { InterviewSession, Spec } from '#core/core/types.js';
import type { ProjectMemoryStore } from '#core/memory/project-memory-store.js';
import { gestaltNotify } from '#core/utils/notifier.js';

// normal과 passthrough 스펙 핸들러가 같이 쓰는 응답. 두 모드의 응답 꼴이 갈라지지 않게 한 곳에 둔다.

export function specErrorReply(message: string): string {
  return JSON.stringify({ error: message }, null, 2);
}

/** specId로 저장된 스펙을 찾는다. specId가 없거나 저장소가 없으면 null */
export function storedSpecReply(store: IEventStore | undefined, specId?: string): string | null {
  if (!specId || !store) return null;
  const spec = findExistingSpec(store, { specId });
  return JSON.stringify(
    spec
      ? { status: 'existing', spec }
      : { error: '저장된 Spec을 찾지 못했어요. 보관한 Spec JSON을 사용해 주세요' },
  );
}

/** reuse면 같은 세션으로 만든 스펙을 돌려준다. 다시 만들어야 하면 null */
export function reusedSpecReply(
  session: InterviewSession,
  reuse: boolean | undefined,
  store: IEventStore | undefined,
): string | null {
  if (!reuse || !store) return null;
  if (session.status !== 'completed')
    return JSON.stringify({ error: '완료된 인터뷰만 사용할 수 있어요' });
  const existing = findExistingSpec(store, { sessionId: session.sessionId });
  return existing ? JSON.stringify({ status: 'existing', spec: existing }) : null;
}

/** 저장까지 끝난 스펙을 프로젝트 메모리에 남기고 알린 뒤 응답을 만든다 */
export function generatedSpecReply(
  spec: Spec,
  session: InterviewSession | null,
  memoryStore?: ProjectMemoryStore,
): string {
  rememberSpec(spec, session, memoryStore);
  gestaltNotify({
    event: 'spec_generated',
    message: `Spec 생성 완료 — ${spec.goal.slice(0, 50)}`,
  });
  return JSON.stringify({ status: 'generated', spec }, null, 2);
}
