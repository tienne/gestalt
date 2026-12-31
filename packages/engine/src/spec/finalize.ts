import { randomUUID } from 'node:crypto';
import type {
  AcceptanceCriterionInput,
  InterviewSession,
  Spec,
  SpecHistoryEntry,
} from '#core/core/types.js';
import { ResolutionThresholdError, SpecGenerationError } from '#core/core/errors.js';
import { READINESS_RULE_VERSION } from '#core/core/constants.js';
import { log } from '#core/core/log.js';
import { logger } from '#core/core/logger.js';
import { type Result, ok, err } from '#core/core/result.js';
import type { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { resolveSessionOrigin } from '#core/utils/session-origin.js';
import { ProjectMemoryStore } from '#core/memory/project-memory-store.js';
import { describeCriteriaFixes } from './acceptance-criteria.js';
import { specSchema } from './schema.js';

/** 인터뷰 없이 텍스트로 만든 스펙이 metadata.interviewSessionId에 남기는 값 */
export const TEXT_INPUT_SESSION_ID = 'text-input';

/** 모델이 만든 스펙 본문. bugfix와 metadata는 저장할 때 붙인다 */
export interface SpecBody {
  goal: string;
  constraints: string[];
  acceptanceCriteria: AcceptanceCriterionInput[];
  ontologySchema: { entities: unknown[]; relations: unknown[] };
  gestaltAnalysis: unknown[];
}

export interface StoreSpecOptions {
  cwd?: string;
  /** 버그 수정 스펙인지. 모델이 짐작하지 않게 본문과 따로 받는다 */
  bugfix?: boolean;
}

export interface StoredSpec {
  spec: Spec;
  /** 저장하면서 서버가 고친 AC를 알리는 문구. 고친 게 없으면 빈 배열이다 */
  warnings: string[];
}

export interface SpecReadiness {
  resolution: number;
  belowThreshold: boolean;
}

/**
 * 스펙이 어디서 왔는지. 인터뷰 기반이면 force로 임계값을 넘겼는지 감사 이벤트에 남긴다.
 * source는 SPEC_GENERATED 이벤트에 그대로 실린다. passthrough 경로만 'passthrough'를 넘기고 normal은 넘기지 않는다.
 */
export type SpecOrigin =
  | {
      kind: 'interview';
      session: InterviewSession;
      readiness: SpecReadiness;
      force: boolean;
      threshold: number;
      source?: 'passthrough';
    }
  | { kind: 'text' };

/** 인터뷰 기반 스펙을 만들어도 되는 세션인지 본다. 모델을 부르기 전에 확인한다 */
export function checkSpecReadiness(
  session: InterviewSession,
  threshold: number,
  force: boolean,
): Result<SpecReadiness, SpecGenerationError | ResolutionThresholdError> {
  const resolution = session.resolutionScore?.overall ?? 0.0;
  const belowThreshold = resolution < threshold;
  if (!force && belowThreshold) {
    return err(new ResolutionThresholdError(resolution, threshold));
  }
  if (session.status !== 'completed') {
    return err(
      new SpecGenerationError('Interview session must be completed before generating a spec'),
    );
  }
  return ok({ resolution, belowThreshold });
}

/** 본문에 metadata를 붙여 스키마로 검증하고 이벤트를 남긴다. 검증에 실패하면 아무것도 안 남긴다 */
export function storeSpec(
  eventStore: EventStore,
  body: SpecBody,
  origin: SpecOrigin,
  { cwd, bugfix }: StoreSpecOptions = {},
): Result<StoredSpec, SpecGenerationError> {
  const fromInterview = origin.kind === 'interview';
  const sessionId = fromInterview ? origin.session.sessionId : TEXT_INPUT_SESSION_ID;
  // AC는 입력 꼴 그대로 넣고 specSchema가 레코드로 정규화한다
  const draft = {
    version: '1.0.0',
    goal: body.goal,
    constraints: body.constraints,
    acceptanceCriteria: body.acceptanceCriteria,
    ontologySchema: body.ontologySchema as Spec['ontologySchema'],
    gestaltAnalysis: body.gestaltAnalysis as Spec['gestaltAnalysis'],
    ...(bugfix !== undefined && { bugfix }),
    metadata: {
      specId: randomUUID(),
      interviewSessionId: sessionId,
      resolutionScore: fromInterview ? origin.readiness.resolution : null,
      generatedAt: new Date().toISOString(),
    },
  };

  const validation = specSchema.safeParse(draft);
  if (!validation.success) {
    return err(new SpecGenerationError(`Spec validation failed: ${validation.error.message}`));
  }
  const spec: Spec = validation.data;
  const specId = spec.metadata.specId;

  if (fromInterview && origin.force && origin.readiness.belowThreshold) {
    eventStore.append('spec', specId, EventType.SPEC_FORCE_OVERRIDE, {
      sessionId,
      specId,
      resolutionScore: origin.readiness.resolution,
      threshold: origin.threshold,
      timestamp: new Date().toISOString(),
    });
  }

  const source = fromInterview ? origin.source : 'text';
  eventStore.append('spec', specId, EventType.SPEC_GENERATED, {
    sessionId,
    spec,
    goal: spec.goal,
    constraintCount: spec.constraints.length,
    criteriaCount: spec.acceptanceCriteria.length,
    ...(source && { source }),
    // 인터뷰가 남긴 자리를 이어받는다. 옛 인터뷰라 없으면 지금 자리를 남긴다
    ...((fromInterview ? origin.session.origin : undefined) ?? resolveSessionOrigin(cwd)),
  });

  logger.info('spec.generated', { module: 'spec', sessionId, specId });
  return ok({
    spec,
    warnings: describeCriteriaFixes(body.acceptanceCriteria, spec.acceptanceCriteria),
  });
}

/** 프로젝트 메모리의 스펙 이력 한 줄. session이 없으면 텍스트 기반 스펙이다 */
export function specHistoryEntry(spec: Spec, session: InterviewSession | null): SpecHistoryEntry {
  const base = {
    specId: spec.metadata.specId,
    goal: spec.goal,
    createdAt: spec.metadata.generatedAt,
  };
  if (!session) return { ...base, sourceType: 'text', resolutionScore: null };
  return {
    ...base,
    interviewSessionId: session.sessionId,
    sourceType: 'interview',
    resolutionScore: spec.metadata.resolutionScore,
    ...(session.resolutionScore?.signals && {
      resolutionSignals: session.resolutionScore.signals,
    }),
    readinessRuleVersion: READINESS_RULE_VERSION,
  };
}

/** 만든 스펙을 프로젝트 메모리에 남긴다. 기록이 던져도 로그만 남기고 스펙 생성은 막지 않는다 */
export function rememberSpec(
  spec: Spec,
  session: InterviewSession | null,
  store: Pick<ProjectMemoryStore, 'addSpec'> = new ProjectMemoryStore(),
): void {
  try {
    store.addSpec(specHistoryEntry(spec, session));
  } catch (e) {
    log('스펙을 메모리에 기록하지 못했어요:', e);
  }
}
