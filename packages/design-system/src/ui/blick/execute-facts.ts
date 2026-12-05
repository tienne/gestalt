import type { DetailActivity } from './view.js';

/**
 * 실행 세션에서 화면이 쓰는 값만 꺼내는 계산. Blick 상세와 컨덕터 단계 캔버스가 같은 세션을 그릴 때
 * 같은 값이 나와야 해서 한곳에 둔다. design-system은 engine 타입을 부르지 못하니 필요한 칸만 모양으로 받는다
 */
export interface ExecuteFactsSource {
  status: string;
  terminationReason?: string;
  nextTaskId: string | null;
  nextTaskIds: readonly string[];
  evaluateStage?: unknown;
  evolveStage?: unknown;
  taskResults: readonly { status: string; artifacts: readonly string[] }[];
  evaluationResult?: { overallScore: number };
  updatedAt: string;
}

/** 실행 이벤트 로그에서 읽은 마지막 이벤트. 로그를 못 읽었으면 세션 상태로 대신한다 */
export interface ExecuteLastEvent {
  lastEventType?: string;
  lastEventAt?: string;
}

/** 실행 세션의 상태 이름. 종료 사유가 있으면 그게 우선이다 */
export function executeStatusKey(
  s: Pick<ExecuteFactsSource, 'status' | 'terminationReason'>,
): string {
  const reason = s.terminationReason;
  if (reason && reason !== 'success') return reason;
  return s.status;
}

/** 지금 도는 태스크. 평가나 개선 단계에 들어갔으면 태스크는 돌지 않는다 */
export function activeTaskIds(s: ExecuteFactsSource): string[] {
  if (s.status !== 'executing') return [];
  if (s.evaluateStage !== undefined || s.evolveStage !== undefined) return [];
  if (s.nextTaskIds.length > 0) return [...s.nextTaskIds];
  return s.nextTaskId ? [s.nextTaskId] : [];
}

/** 완료 태스크가 보고한 파일을 겹치지 않게 모아 정렬한다 */
export function completedFiles(s: ExecuteFactsSource): string[] {
  return [
    ...new Set(s.taskResults.filter((r) => r.status === 'completed').flatMap((r) => r.artifacts)),
  ].sort();
}

export function executeActivity(
  s: ExecuteFactsSource,
  last: ExecuteLastEvent | undefined,
): DetailActivity {
  const evaluation = s.evaluationResult;
  return {
    lastEventType: last?.lastEventType ?? executeStatusKey(s),
    lastEventAt: last?.lastEventAt ?? s.updatedAt,
    activeTaskIds: activeTaskIds(s),
    ...(evaluation ? { score: evaluation.overallScore.toFixed(2) } : {}),
    scoreRole: evaluation ? (evaluation.overallScore >= 0.85 ? 'success' : 'warning') : 'neutral',
  };
}
