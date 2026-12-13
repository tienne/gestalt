import type { IEventStore } from '#core/events/store.js';
import type {
  DomainEvent,
  InterviewSession,
  InterviewRound,
  ResolutionScore,
  ResolutionSignals,
  ProjectType,
  GestaltPrinciple,
  CompressedContext,
} from '#core/core/types.js';
import { EventType } from '#core/events/types.js';
import { EventSourcedSessionRepository } from '#core/events/event-sourced-session.js';
import { originField, readSessionOrigin } from '#core/utils/session-origin.js';
import { RESOLUTION_THRESHOLD } from '#core/core/constants.js';

export const INTERVIEW_AGGREGATE_TYPE = 'interview';

/**
 * InterviewSessionRepository — Event Replay 기반 InterviewSession 재구성.
 * 도메인 전용 Repository: aggregate_type='interview' 이벤트만 처리.
 */
export class InterviewSessionRepository extends EventSourcedSessionRepository<InterviewSession> {
  /**
   * @param resolutionThreshold isReady가 저장되지 않은 옛 ambiguity 이벤트를 읽을 때만 쓴다.
   *   그 밖의 채점 이벤트는 저장된 isReady를 다시 계산하지 않는다
   */
  constructor(
    eventStore: IEventStore,
    private resolutionThreshold: number = RESOLUTION_THRESHOLD,
  ) {
    super(eventStore, INTERVIEW_AGGREGATE_TYPE);
  }

  protected foldEvents(sessionId: string, events: DomainEvent[]): InterviewSession {
    // 초기 상태 — SESSION_STARTED 이벤트에서 시작
    const firstEvent = events[0]!;
    const startPayload = firstEvent.payload as { topic: string; projectType: ProjectType };
    const origin = readSessionOrigin(firstEvent.payload);

    const session: InterviewSession = {
      sessionId,
      topic: startPayload.topic ?? '',
      status: 'in_progress',
      projectType: startPayload.projectType ?? 'greenfield',
      ...originField(origin),
      rounds: [],
      resolutionScore: null,
      createdAt: firstEvent.timestamp,
      updatedAt: firstEvent.timestamp,
    };

    // 순차적으로 이벤트를 fold
    for (const event of events) {
      this.applyEvent(session, event);
    }

    return session;
  }

  private applyEvent(session: InterviewSession, event: DomainEvent): void {
    session.updatedAt = event.timestamp;
    const payload = event.payload as Record<string, unknown>;

    switch (event.eventType) {
      case EventType.INTERVIEW_SESSION_STARTED:
        // 이미 초기 상태에서 처리됨
        break;

      case EventType.INTERVIEW_QUESTION_ASKED: {
        const round: InterviewRound = {
          roundNumber: payload.roundNumber as number,
          question: payload.question as string,
          userResponse: null,
          gestaltFocus: payload.gestaltFocus as GestaltPrinciple,
          timestamp: event.timestamp,
        };
        session.rounds.push(round);
        break;
      }

      case EventType.INTERVIEW_RESPONSE_RECORDED: {
        const roundNumber = payload.roundNumber as number;
        const round = session.rounds.find((r) => r.roundNumber === roundNumber);
        if (round) {
          round.userResponse = payload.response as string;
        }
        break;
      }

      case EventType.INTERVIEW_RESOLUTION_SCORED: {
        const contradictions = (payload.contradictions as string[] | undefined) ?? [];
        session.resolutionScore = {
          overall: payload.overall as number,
          isReady: payload.isReady as boolean,
          dimensions: (payload.dimensions as ResolutionScore['dimensions']) ?? [],
          ...(contradictions.length > 0 && { contradictions }),
          ...(typeof payload.threshold === 'number' && { threshold: payload.threshold }),
          ...(payload.signals != null && {
            signals: payload.signals as ResolutionSignals,
          }),
        };

        if (contradictions.length > 0) {
          const roundNumber = payload.roundNumber as number | null;
          const round =
            roundNumber != null
              ? session.rounds.find((r) => r.roundNumber === roundNumber)
              : undefined;
          const targetRound = round ?? session.rounds[session.rounds.length - 1];
          if (targetRound) {
            targetRound.contradictions = contradictions;
          }
        }
        break;
      }
      case EventType.INTERVIEW_RESOLUTION_RESCORED: {
        const score = session.resolutionScore;
        if (score) {
          score.isReady = payload.isReady as boolean;
          score.signals = payload.signals as ResolutionSignals;
        }
        break;
      }

      // Backward compatibility: old ambiguity score was inverted (low = clear)
      // Convert to resolution score by inverting: resolution = 1 - ambiguity
      case 'interview.ambiguity.scored' as EventType: {
        const ambiguity = payload.overall as number;
        const resolution = 1 - ambiguity;
        session.resolutionScore = {
          overall: resolution,
          isReady: resolution >= this.resolutionThreshold,
          dimensions: (payload.dimensions as ResolutionScore['dimensions']) ?? [],
        };
        break;
      }

      case EventType.INTERVIEW_SESSION_COMPLETED:
        session.status = 'completed';
        if (payload.forced === true) session.forcedComplete = true;
        break;

      case EventType.INTERVIEW_SESSION_ABORTED:
        session.status = 'aborted';
        break;

      case EventType.INTERVIEW_CONTEXT_COMPRESSED:
        session.compressedContext = payload.compressedContext as CompressedContext;
        break;

      // BROWNFIELD_DETECTED, GESTALT_PRINCIPLE_APPLIED — 세션 상태에는 직접 영향 없음
      default:
        break;
    }
  }
}
