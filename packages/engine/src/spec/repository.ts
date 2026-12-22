import type { SessionOrigin, Spec } from '#core/core/types.js';
import type { IEventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { readSessionOrigin } from '#core/utils/session-origin.js';
import { storedSpecSchema } from './schema.js';

export function findExistingSpec(
  store: IEventStore,
  selector: { specId: string } | { sessionId: string },
): Spec | undefined {
  const byId = new Map<string, Spec>();
  const collect = (payload: unknown) => {
    if (payload === null || typeof payload !== 'object' || !('spec' in payload)) return;
    const result = storedSpecSchema.safeParse(payload.spec);
    if (!result.success) return;
    const spec = result.data;
    if (
      'specId' in selector
        ? spec.metadata.specId === selector.specId
        : spec.metadata.interviewSessionId === selector.sessionId
    ) {
      byId.set(spec.metadata.specId, spec);
    }
  };
  const records =
    'specId' in selector
      ? store.getByAggregate('spec', selector.specId)
      : Array.from(store.getAllByAggregateType('spec').values()).flat();
  for (const event of records) {
    if (event.eventType === EventType.SPEC_GENERATED) collect(event.payload);
  }
  if (byId.size === 0) {
    // 구버전 Spec 이벤트는 요약만 남겼다. 공식 플래닝을 시작했다면 그 세션에 Spec이 있다.
    for (const events of store.getAllByAggregateType('execute').values()) {
      const start = events[0];
      if (start?.eventType === EventType.EXECUTE_SESSION_STARTED) collect(start.payload);
    }
  }
  if (byId.size > 1) throw new Error('이 인터뷰의 Spec이 여러 개예요. Spec ID를 골라 주세요');
  return byId.values().next().value;
}

export interface SpecRecord {
  spec: Spec;
  /** spec.generated 이벤트가 남긴 레포 정보. 옛 이벤트면 빈 객체다 */
  origin: SessionOrigin;
  generatedAt: string;
}

/** 저장된 Spec 전부를 생성 시각 순으로 돌려준다. 같은 Spec이 여러 번 기록됐으면 마지막 것을 쓴다 */
export function listSpecRecords(store: IEventStore): SpecRecord[] {
  const byId = new Map<string, SpecRecord>();
  for (const events of store.getAllByAggregateType('spec').values()) {
    for (const event of events) {
      if (event.eventType !== EventType.SPEC_GENERATED) continue;
      const payload = event.payload as { spec?: unknown };
      const result = storedSpecSchema.safeParse(payload.spec);
      if (!result.success) continue;
      byId.set(result.data.metadata.specId, {
        spec: result.data,
        origin: readSessionOrigin(event.payload),
        generatedAt: event.timestamp,
      });
    }
  }
  return [...byId.values()].sort((a, b) => a.generatedAt.localeCompare(b.generatedAt));
}
