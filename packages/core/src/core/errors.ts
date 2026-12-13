export class GestaltError extends Error {
  public readonly recoveryHint?: string;

  constructor(
    message: string,
    public readonly code: string,
    recoveryHint?: string,
  ) {
    super(message);
    this.name = 'GestaltError';
    if (recoveryHint !== undefined) {
      this.recoveryHint = recoveryHint;
    }
  }
}

export class InterviewError extends GestaltError {
  constructor(message: string) {
    super(message, 'INTERVIEW_ERROR');
    this.name = 'InterviewError';
  }
}

export class SessionNotFoundError extends InterviewError {
  constructor(sessionId: string) {
    super(
      `세션을 찾을 수 없습니다 (${sessionId}). ges_interview action=start로 새 세션을 시작하세요.`,
    );
    this.name = 'SessionNotFoundError';
  }
}

export class SessionAlreadyCompletedError extends InterviewError {
  constructor(sessionId: string) {
    super(`Session already completed: ${sessionId}`);
    this.name = 'SessionAlreadyCompletedError';
  }
}

/** 기준값을 넘었는데도 완료할 수 없는 이유. gate에서만 생긴다 */
export type RescoreHold = 'pending' | 'held';

export class InterviewNotReadyError extends InterviewError {
  constructor(score: number | null, threshold: number, rescoreHold?: RescoreHold) {
    const current = score === null ? '측정 전' : score.toFixed(2);
    super(
      rescoreHold === 'pending'
        ? `해상도 점수(${current})가 기준값(${threshold})을 넘었지만 다시 채점을 아직 받지 않아 인터뷰를 완료할 수 없습니다. 다시 채점을 받거나 인터뷰를 계속 진행하세요.`
        : rescoreHold === 'held'
          ? `해상도 점수(${current})가 기준값(${threshold})을 넘었지만 다시 채점 결과 때문에 완료가 보류됐습니다. 인터뷰를 계속 진행하세요.`
          : `해상도 점수(${current})가 임계값(${threshold})에 못 미쳐 인터뷰를 완료할 수 없습니다. 인터뷰를 계속 진행하거나 force=true로 넘기세요.`,
    );
    this.name = 'InterviewNotReadyError';
  }
}

export class ResolutionThresholdError extends GestaltError {
  constructor(score: number, threshold: number) {
    super(
      `해상도 점수(${score.toFixed(2)})가 임계값(${threshold}) 미만입니다. 인터뷰를 계속 진행하거나 force=true로 강제 생성하세요.`,
      'RESOLUTION_THRESHOLD',
    );
    this.name = 'ResolutionThresholdError';
  }
}

export class SpecGenerationError extends GestaltError {
  constructor(message: string) {
    super(message, 'SPEC_GENERATION_ERROR');
    this.name = 'SpecGenerationError';
  }
}

export class LLMError extends GestaltError {
  constructor(message: string) {
    super(message, 'LLM_ERROR');
    this.name = 'LLMError';
  }
}

export class SkillParseError extends GestaltError {
  constructor(message: string) {
    super(message, 'SKILL_PARSE_ERROR');
    this.name = 'SkillParseError';
  }
}

export class EventStoreError extends GestaltError {
  constructor(message: string) {
    super(message, 'EVENT_STORE_ERROR');
    this.name = 'EventStoreError';
  }
}

export class ConfigError extends GestaltError {
  constructor(message: string) {
    super(message, 'CONFIG_ERROR');
    this.name = 'ConfigError';
  }
}

export class ExecuteError extends GestaltError {
  constructor(message: string) {
    super(message, 'EXECUTE_ERROR');
    this.name = 'ExecuteError';
  }
}

export class PlanRepositoryError extends ExecuteError {
  constructor(
    message: string,
    readonly nextStep: string,
  ) {
    super(message);
    this.name = 'PlanRepositoryError';
  }
}

export class ExecuteSessionNotFoundError extends ExecuteError {
  constructor(sessionId: string) {
    super(`Execute session not found: ${sessionId}`);
    this.name = 'ExecuteSessionNotFoundError';
  }
}

export class InvalidPlanningStepError extends ExecuteError {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidPlanningStepError';
  }
}

export class DAGCycleError extends ExecuteError {
  public readonly cyclePath: string[];

  constructor(details: string, cyclePath: string[] = []) {
    const pathInfo =
      cyclePath.length > 0
        ? `DAG 순환이 감지되었습니다: ${cyclePath.join(' → ')}. 태스크 의존관계를 확인하세요.`
        : `DAG contains cycles: ${details}`;
    super(pathInfo);
    this.name = 'DAGCycleError';
    this.cyclePath = cyclePath;
  }
}

export class TaskExecutionError extends ExecuteError {
  constructor(message: string) {
    super(message);
    this.name = 'TaskExecutionError';
  }
}

export class EvaluationError extends ExecuteError {
  constructor(message: string) {
    super(message);
    this.name = 'EvaluationError';
  }
}

export class AgentCreationError extends GestaltError {
  constructor(message: string) {
    super(message, 'AGENT_CREATION_ERROR');
    this.name = 'AgentCreationError';
  }
}

export class ValidationError extends GestaltError {
  constructor(
    message: string,
    public readonly issues: string[] = [],
  ) {
    super(message, 'VALIDATION_ERROR');
    this.name = 'ValidationError';
  }
}

/** catch로 받은 값을 사람이 읽을 메시지로 바꾼다. Error가 아니면 문자열로 바꿔 그대로 싣는다 */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
