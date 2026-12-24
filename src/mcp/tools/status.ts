import { diagnoseModelAliases } from '#core/core/model-diagnostics.js';
import type { ClientHostDetection } from '../client-host.js';
import type { InterviewEngine } from '#engine/interview/engine.js';
import type { PassthroughEngine } from '#engine/interview/passthrough-engine.js';
import type { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import type { EvolutionGeneration, ExecuteSession, InterviewSession } from '#core/core/types.js';
import type { StatusInput } from '../schemas.js';
import type { EventStore } from '#core/events/store.js';
import type { GestaltConfig } from '#core/core/config.js';
import { ExecuteSessionRepository } from '#engine/execute/repository.js';
import { getVersion, getCachedUpdateResult, getSessionVersion } from '#core/core/version.js';
import { resolveStatusSessionId } from '../session-selector.js';
import { formatSignalLine } from '#core/gestalt/signals.js';
import {
  errorMessage,
  ExecuteSessionNotFoundError,
  SessionNotFoundError,
} from '#core/core/errors.js';

/** 응답 하나에 실어 보낼 오류 줄 수. 넘는 만큼은 개수로만 알린다 */
const MAX_ERROR_LINES = 20;

/**
 * 깨진 선언의 이유를 응답에 실을 꼴로 줄인다.
 *
 * zod 가 받은 값을 에러 문구에 되풀이하므로 줄 길이도 줄 수도 묶는다. 이 값은
 * 매 응답에 실려 에이전트 컨텍스트로 들어간다.
 *
 * **ruleSources 는 자르지 않는다.** 스킬이 읽는 ref 가 이 값뿐이라 한 글자만 바뀌어도
 * 못 읽는 경로가 된다. 그 실패는 onMissing 을 타고 조용히 지나간다. 길이는 스키마가
 * 거부로 막는다.
 */
function projectErrorLines(lines: string[]): string[] {
  return lines.slice(0, MAX_ERROR_LINES).map((message) => clamp(message, 200));
}

function clamp(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

/** status 응답에 싣는 config 정보. 두 모드 모두 buildStatusResponse에서 이 함수 하나로 만든다. */
export function buildStatusConfigInfo(
  config?: GestaltConfig,
  clientDetection?: ClientHostDetection,
) {
  return {
    client: config?.client ?? null,
    hostClient: config?.hostClient ?? null,
    clientDetection: clientDetection ?? null,
    modelWarnings: config ? diagnoseModelAliases(config) : [],
    reasoningModel: config?.reasoningModel ?? null,
    reasoningModelFallback: config?.reasoningModelFallback ?? null,
    // 등록 에이전트가 없는 인라인 서브에이전트(예: review-reply의 스레드 분류)도
    // tier 모델을 골라야 한다. ges_agent get은 에이전트 이름을 요구하므로
    // 그런 자리에서는 이 표가 유일한 조회 경로다. 소비처 개수는 여기 적지 않는다 —
    // 스킬이 늘 때 같이 안 고쳐져서 어긋난다. 규칙은 _shared/agent-model.md에 있다.
    tierModels: config?.tierModels ?? null,
    // execute Phase 0이 레포 밖 기준을 읽을 때 쓴다. 스킬이 gestalt.json을 직접
    // 파싱하면 resolve 규칙이 두 벌이 되므로 서버가 resolve한 값만 내보낸다.
    // 적용 규칙은 _shared/rule-sources.md에 있다.
    ruleSources: config?.ruleSources ?? [],
    // 비어 있지 않으면 선언 일부가 빠진 것이다. 무엇이 빠졌는지 모르면
    // onMissing: "stop"으로 걸어둔 검사가 안 돈 채 지나간다.
    // 안에 든 문구는 대상 레포가 쓴 값이다 — 읽는 쪽 규칙은 rule-sources.md에 있다.
    ruleSourceErrors: projectErrorLines(config?.ruleSourceErrors ?? []),
    // 멈출 사유는 아니고 짚어줄 거리다. 둘을 한 필드에 담으면 탐지기를 넓힐 때마다
    // 그게 세션을 세우는 레버가 된다
    ruleSourceWarnings: projectErrorLines(config?.ruleSourceWarnings ?? []),
    // 몇 줄이 안 실렸는지는 문자열이 아니라 수로 싣는다. 스킬이 이 배열을 사용자에게
    // 옮겨 적으므로, 문장으로 끼워 넣으면 그게 오류 한 건처럼 읽힌다
    ruleSourceErrorCount: (config?.ruleSourceErrors ?? []).length,
    ruleSourceWarningCount: (config?.ruleSourceWarnings ?? []).length,
    visualReview: summarizeVisualReview(config),
    // 스킬은 브라우저 도구를 이 순서로 고른다(plugin/skills/_shared/browser-choice.md)
    browser: config?.browser ?? null,
  };
}

/**
 * 이 작업 트리의 gestalt.json 기준이다. review 스킬은 리뷰할 때 PR의 base 커밋에서
 * 다시 읽으므로 이 값은 설정이 잘 들어갔는지 보는 용도로만 쓴다.
 * 명령 문자열은 싣지 않고 있는지만 싣는다. status 응답은 대화에 그대로 옮겨진다.
 */
function summarizeVisualReview(config?: GestaltConfig) {
  if (!config) return null;
  const { enabled, preview, local, routes, viewport } = config.visualReview;
  const hasPreview = Boolean(preview?.head && preview?.base);
  const hasLocal = Boolean(local?.dev);
  let captureMode: 'preview' | 'local' | 'none' = 'none';
  if (hasPreview) captureMode = 'preview';
  else if (hasLocal) captureMode = 'local';
  return {
    enabled,
    captureMode,
    preview: { head: Boolean(preview?.head), base: Boolean(preview?.base) },
    local: {
      install: Boolean(local?.install),
      dev: hasLocal,
      ports: local?.ports ?? null,
    },
    routeCount: routes.length,
    viewport,
  };
}

/** status 응답이 세션을 읽는 자리. 두 모드는 세션을 꺼내는 엔진만 다르다 */
export interface StatusSources {
  listInterviewSessions(): InterviewSession[];
  /** 없으면 던진다 */
  getInterviewSession(sessionId: string): InterviewSession;
  listExecuteSessions(): ExecuteSession[];
  /** 없으면 null */
  getExecuteSession(sessionId: string): ExecuteSession | null;
  /**
   * 실행 상세의 taskProgress 꼴. 두 모드가 원래 내던 꼴을 지킨다.
   * normal은 "완료/전체" 문자열, passthrough는 개수 객체다. 개수는 두 모드 모두 taskCounts에 싣는다
   */
  executeDetailTaskProgress: 'fraction' | 'counts';
}

export function handleStatus(
  engine: InterviewEngine,
  rawInput: StatusInput,
  eventStore?: EventStore,
  config?: GestaltConfig,
  clientDetection?: ClientHostDetection,
): string {
  const repo = eventStore ? new ExecuteSessionRepository(eventStore) : null;
  return buildStatusResponse(
    {
      listInterviewSessions: () => engine.listSessions(),
      getInterviewSession: (id) => engine.getSession(id),
      listExecuteSessions: () => repo?.reconstructAll() ?? [],
      getExecuteSession: (id) => repo?.reconstruct(id) ?? null,
      executeDetailTaskProgress: 'fraction',
    },
    rawInput,
    config,
    clientDetection,
  );
}

export function handleStatusPassthrough(
  engine: PassthroughEngine,
  executeEngine: PassthroughExecuteEngine,
  rawInput: StatusInput,
  config?: GestaltConfig,
  clientDetection?: ClientHostDetection,
): string {
  return buildStatusResponse(
    {
      listInterviewSessions: () => engine.listSessions(),
      getInterviewSession: (id) => engine.getSession(id),
      listExecuteSessions: () => executeEngine.listSessions(),
      getExecuteSession: (id) => {
        try {
          return executeEngine.getSession(id);
        } catch (e) {
          // 세션이 없을 때만 null로 바꾼다. 없다는 응답은 buildStatusResponse가 만든다
          if (e instanceof ExecuteSessionNotFoundError) return null;
          throw e;
        }
      },
      executeDetailTaskProgress: 'counts',
    },
    rawInput,
    config,
    clientDetection,
  );
}

/**
 * ges_status 응답을 만든다. normal과 passthrough가 같은 필드를 내도록 한 곳에서 만든다.
 * 스킬이 읽는 필드(설정 필드, 인터뷰 상세의 forcedComplete)의 이름과 꼴은 바꾸지 않는다.
 */
export function buildStatusResponse(
  sources: StatusSources,
  rawInput: StatusInput,
  config?: GestaltConfig,
  clientDetection?: ClientHostDetection,
): string {
  const updateResult = getCachedUpdateResult();
  // current 는 이 세션이 실제로 로드한 플러그인 버전이다. 서버 자기 버전과 어긋날 수
  // 있어서 server 를 따로 싣는다 — 둘이 다르면 GESTALT_MCP_BIN 지정이나 핀을 못 읽은 경우처럼
  // 서버가 핀과 다른 빌드로 뜬 상태다.
  const session = getSessionVersion();
  const versionInfo = {
    current: session.version,
    source: session.source,
    server: getVersion(),
    latest: updateResult?.latestVersion ?? null,
    updateAvailable: updateResult?.updateAvailable ?? false,
  };
  const statusConfigInfo = buildStatusConfigInfo(config, clientDetection);
  const sessionType = rawInput.sessionType ?? 'all';

  const resolvedSessionId = rawInput.sessionId
    ? resolveStatusSessionId(rawInput.sessionId, sessionType, {
        listInterviewSessions: () => sources.listInterviewSessions(),
        listExecuteSessions: () => sources.listExecuteSessions(),
      })
    : null;
  if (resolvedSessionId && !resolvedSessionId.ok) {
    return JSON.stringify({ ...statusConfigInfo, error: resolvedSessionId.error }, null, 2);
  }
  const sessionId = resolvedSessionId?.sessionId;

  try {
    if (sessionId) {
      let interview: InterviewSession | null = null;
      try {
        interview = sources.getInterviewSession(sessionId);
      } catch (e) {
        // 인터뷰에 없으면 실행 세션에서 찾는다. 다른 오류는 그대로 올린다
        if (!(e instanceof SessionNotFoundError)) throw e;
      }
      if (interview) {
        const detail = formatInterviewSession(interview);
        return JSON.stringify(
          {
            versionInfo,
            ...statusConfigInfo,
            type: 'interview',
            summary: detail.summary,
            session: detail.session,
          },
          null,
          2,
        );
      }

      const execSession = sources.getExecuteSession(sessionId);
      if (!execSession) throw new Error(`Session not found: ${sessionId}`);
      const formatted = formatExecuteSession(execSession, sources.executeDetailTaskProgress);
      return JSON.stringify(
        {
          versionInfo,
          ...statusConfigInfo,
          type: 'execute',
          summary: formatted.summary,
          session: formatted,
        },
        null,
        2,
      );
    }

    const interviewSessions =
      sessionType === 'interview' || sessionType === 'all'
        ? sources.listInterviewSessions().map((s) => ({
            sessionId: s.sessionId,
            topic: s.topic,
            status: s.status,
            projectType: s.projectType,
            totalRounds: s.rounds.length,
            resolutionScore: s.resolutionScore?.overall.toFixed(2) ?? 'N/A',
            hasContradictions: (s.resolutionScore?.contradictions?.length ?? 0) > 0,
            createdAt: s.createdAt,
          }))
        : [];

    const executeSessions =
      sessionType === 'execute' || sessionType === 'all'
        ? sources.listExecuteSessions().map(formatExecuteSessionSummary)
        : [];

    return JSON.stringify(
      {
        versionInfo,
        ...statusConfigInfo,
        interviewSessions,
        executeSessions,
        total: { interview: interviewSessions.length, execute: executeSessions.length },
      },
      null,
      2,
    );
  } catch (e) {
    return JSON.stringify({ ...statusConfigInfo, error: errorMessage(e) }, null, 2);
  }
}

function formatInterviewSession(session: InterviewSession) {
  const answeredRounds = session.rounds.filter((r) => r.userResponse).length;
  const scoreStr = session.resolutionScore
    ? ` (score ${session.resolutionScore.overall.toFixed(2)})`
    : '';
  const signals = session.resolutionScore?.signals;
  const signalLine = signals ? formatSignalLine(signals, session.rounds.length) : null;
  return {
    summary: `세션 ${session.sessionId.slice(0, 8)}: ${session.status} — ${answeredRounds}/${session.rounds.length} 라운드 완료${scoreStr}${signalLine ? `\n신호: ${signalLine}` : ''}`,
    session: {
      sessionId: session.sessionId,
      topic: session.topic,
      status: session.status,
      projectType: session.projectType,
      totalRounds: session.rounds.length,
      answeredRounds,
      forcedComplete: session.forcedComplete === true,
      resolutionScore: session.resolutionScore
        ? {
            overall: session.resolutionScore.overall.toFixed(2),
            isReady: session.resolutionScore.isReady,
            contradictions: session.resolutionScore.contradictions ?? [],
            ...(signals && { signals }),
          }
        : null,
      ...(signalLine && { signalSummary: signalLine }),
      rounds: session.rounds.map((r) => ({
        roundNumber: r.roundNumber,
        gestaltFocus: r.gestaltFocus,
        contradictions: r.contradictions ?? [],
      })),
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    },
  };
}

function taskCounts(session: ExecuteSession) {
  const total = session.executionPlan?.atomicTasks.length ?? 0;
  const completed = session.taskResults.filter((t) => t.status === 'completed').length;
  const failed = session.taskResults.filter((t) => t.status === 'failed').length;
  return { total, completed, failed };
}

/** 점수는 채웠는데 아직 성공이 아닌 이유. 확인이 필요 없거나 끝났으면 빈 문자열이다 */
function humanEyeNote({ humanEyeCheck }: ExecuteSession): string {
  if (humanEyeCheck?.status === 'waiting') {
    return ` — 사람 확인 대기(${humanEyeCheck.acIds.join(', ')})`;
  }
  if (humanEyeCheck?.status === 'rejected') {
    return ` — 사람이 거절함(${(humanEyeCheck.failedAcIds ?? []).join(', ')})`;
  }
  return '';
}

function summarizeExecuteSession(session: ExecuteSession): string {
  const { total, completed } = taskCounts(session);
  const shortId = session.sessionId.slice(0, 8);
  if (session.status === 'completed') {
    const scoreStr =
      session.evaluationResult?.overallScore != null
        ? ` score ${session.evaluationResult.overallScore.toFixed(2)}`
        : '';
    const alignStr =
      session.evaluationResult?.goalAlignment != null
        ? `, alignment ${session.evaluationResult.goalAlignment.toFixed(2)}`
        : '';
    return `세션 ${shortId}: completed —${scoreStr}${alignStr}${humanEyeNote(session)}`;
  }
  if (session.status === 'awaiting_human') {
    return `세션 ${shortId}: 사람 판단 대기 — ges_execute gate_resolve로 답을 넘겨야 이어져요`;
  }
  if (total > 0) {
    const pct = Math.round((completed / total) * 100);
    return `세션 ${shortId}: ${session.status} 단계, ${completed}/${total} 태스크 완료 (${pct}%)`;
  }
  return `세션 ${shortId}: ${session.status} 단계, 0개 태스크 완료`;
}

function formatExecuteSessionSummary(session: ExecuteSession) {
  const { total, completed } = taskCounts(session);
  return {
    sessionId: session.sessionId,
    specId: session.specId,
    status: session.status,
    goal: session.spec.goal,
    summary: summarizeExecuteSession(session),
    currentStep: session.currentStep,
    hasPlan: !!session.executionPlan,
    taskProgress: total > 0 ? `${completed}/${total}` : null,
    evaluationScore: session.evaluationResult?.overallScore ?? null,
    goalAlignment: session.evaluationResult?.goalAlignment ?? null,
    selfGraded: session.evaluationResult?.selfGraded ?? null,
    evaluateStage: session.evaluateStage ?? null,
    ...(session.humanEyeCheck ? { humanEyeCheck: session.humanEyeCheck } : {}),
    evolveStage: session.evolveStage ?? null,
    currentGeneration: session.currentGeneration,
    lateralPersonas: session.lateralTriedPersonas.length > 0 ? session.lateralTriedPersonas : null,
    terminationReason: session.terminationReason ?? null,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  };
}

function formatExecuteSession(
  session: ExecuteSession,
  taskProgressShape: StatusSources['executeDetailTaskProgress'],
) {
  const { total, completed, failed } = taskCounts(session);
  const counts = { total, completed, failed, pending: total - completed - failed };
  const fraction = total > 0 ? `${completed}/${total}` : null;
  const totalACs = session.spec.acceptanceCriteria.length;
  const satisfiedACs = session.evaluationResult
    ? session.evaluationResult.verifications.filter((v) => v.satisfied).length
    : 0;

  return {
    sessionId: session.sessionId,
    specId: session.specId,
    status: session.status,
    goal: session.spec.goal,
    summary: summarizeExecuteSession(session),
    currentStep: session.currentStep,
    stepsCompleted: session.planningSteps.map((s) => s.principle),
    hasPlan: !!session.executionPlan,
    taskProgress: taskProgressShape === 'counts' ? counts : fraction,
    taskCounts: counts,
    satisfiedACs: `${satisfiedACs}/${totalACs}`,
    evaluateStage: session.evaluateStage ?? null,
    ...(session.humanEyeCheck ? { humanEyeCheck: session.humanEyeCheck } : {}),
    hasEvaluation: !!session.evaluationResult,
    evaluationScore: session.evaluationResult?.overallScore ?? null,
    goalAlignment: session.evaluationResult?.goalAlignment ?? null,
    selfGraded: session.evaluationResult?.selfGraded ?? null,
    driftAlerts: session.driftHistory.filter((d) => d.thresholdExceeded).length,
    evolution:
      session.evolutionHistory.length > 0
        ? {
            scoreProgression: scoredGenerations(session).map((gen) => ({
              generation: gen.generation,
              score: gen.evaluationScore,
              goalAlignment: gen.goalAlignment,
              fieldsChanged: gen.delta
                ? Object.keys(gen.delta).filter((k) => {
                    const val = gen.delta![k as keyof typeof gen.delta];
                    return Array.isArray(val) ? val.length > 0 : val !== undefined;
                  })
                : [],
            })),
            summary: summarizeEvolution(session),
          }
        : null,
    evolveStage: session.evolveStage ?? null,
    currentGeneration: session.currentGeneration,
    terminationReason: session.terminationReason ?? null,
    lateral:
      session.lateralTriedPersonas.length > 0
        ? {
            triedPersonas: session.lateralTriedPersonas,
            totalAttempts: session.lateralAttempts,
            currentPersona: session.lateralCurrentPersona ?? null,
            currentPattern: session.lateralCurrentPattern ?? null,
          }
        : null,
    roleAgent: session.roleMatches
      ? {
          matchedAgents: session.roleMatches.map((m) => m.agentName),
          hasConsensus: !!session.roleConsensus,
        }
      : null,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  };
}

interface ScoredGeneration {
  generation: number;
  evaluationScore: number;
  goalAlignment: number;
  /** 다음 세대로 넘어가며 바뀐 칸. 아직 패치하지 않은 현재 세대는 없다 */
  delta?: EvolutionGeneration['delta'];
}

/**
 * 진화 이력에 현재 세대의 평가를 이어 붙인다.
 * 이력은 패치 직전에만 쌓여서 패치 없이 끝난 마지막 세대의 점수는 이력에 없다.
 * 패치 뒤 재평가 전에는 evaluationResult가 이전 세대 것이라 붙이지 않는다
 */
function scoredGenerations(session: ExecuteSession): ScoredGeneration[] {
  const history: ScoredGeneration[] = session.evolutionHistory;
  const last = history.at(-1);
  const result = session.evaluationResult;
  const evaluatedCurrent =
    last !== undefined &&
    result !== undefined &&
    session.evaluateStage === 'complete' &&
    session.evolveStage !== 'patch' &&
    session.evolveStage !== 're_executing' &&
    session.currentGeneration > last.generation;
  if (!evaluatedCurrent) return history;
  return [
    ...history,
    {
      generation: session.currentGeneration,
      evaluationScore: result.overallScore,
      goalAlignment: result.goalAlignment,
    },
  ];
}

function summarizeEvolution(session: ExecuteSession): string {
  const history = scoredGenerations(session);
  if (history.length === 0) return 'No evolution';
  const first = history[0]!;
  const last = history[history.length - 1]!;
  const scoreDelta = (last.evaluationScore - first.evaluationScore).toFixed(2);
  const sign = Number(scoreDelta) >= 0 ? '+' : '';
  const parts = [
    `${history.length} generation${history.length > 1 ? 's' : ''}`,
    `Score: ${first.evaluationScore.toFixed(2)} → ${last.evaluationScore.toFixed(2)} (${sign}${scoreDelta})`,
    `Goal: ${first.goalAlignment.toFixed(2)} → ${last.goalAlignment.toFixed(2)}`,
  ];
  if (session.terminationReason) {
    parts.push(`Terminated: ${session.terminationReason}`);
  }
  return parts.join(' | ');
}
