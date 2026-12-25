/**
 * 사람에게 묻는 자리의 공용 모양.
 *
 * execute 끝과 인터뷰, 스펙, 플랜 시작 응답이 같은 질문을 같은 모양으로 싣는다.
 * MCP 응답으로 직렬화되므로 함수를 담지 않는다.
 */

export type DecisionKind = 'command-approval' | 'human-eye-check' | 'blocked-task';

export interface DecisionOption {
  id: string;
  label: string;
}

/** 답을 고른 뒤 할 일. 이름과 인자만 싣고 실행은 읽는 쪽이 한다 */
export interface DecisionAction {
  name:
    | 'approve-command'
    | 'reject-command'
    | 'confirm-human-eye'
    | 'reject-human-eye'
    | 'retry-blocked-task'
    | 'fix-blocked-task'
    | 'skip-blocked-task'
    | 'abort-blocked-session';
  /** 대기 항목 id */
  args: { id: string };
}

export interface Decision {
  /** 같은 질문이면 늘 같은 값이다. 명령 승인과 사람 확인, 막힌 태스크는 대기 항목 id를 쓴다 */
  id: string;
  kind: DecisionKind;
  question: string;
  options: DecisionOption[];
  /** 이 결정을 기다리는 컨덕터 주문 id. 주문에 안 묶였으면 null */
  owner: string | null;
  /** 옵션 id마다 할 일 */
  onAnswer: Record<string, DecisionAction>;
}
