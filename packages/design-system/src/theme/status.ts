/** 상태 역할. info는 진행 중이라는 뜻이고 강조색과 다르다 */
export type StatusRole = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

/**
 * 컨덕터 주문 상태별 상태 역할. 결과 웹 배지와 Orca 패널, 보드, 모바일이 이 표를 같이 따른다.
 * 사람이 손대야 하는 상태는 warning, 끝까지 간 상태는 success, 멈추거나 거둔 상태는 neutral이다
 */
export const ORDER_STATUS_ROLE: Readonly<Record<string, StatusRole>> = {
  queued: 'neutral',
  running: 'info',
  'waiting-gate': 'warning',
  'awaiting-deploy': 'info',
  merged: 'success',
  done: 'success',
  failed: 'danger',
  escalated: 'warning',
  cancelled: 'neutral',
  'human-owned': 'info',
  parked: 'neutral',
};

/**
 * 실행 세션과 태스크, 종료 사유별 상태 역할. 키는 core의 ExecuteStatus, TaskExecutionStatus, TerminationReason 값을 합친 것이다.
 * 계획이 끝났을 뿐 아직 안 돈 plan_complete는 pending과 같이 neutral이고 사람이 멈춘 caller와 blocked_task_abort도 거둔 것이라 neutral이다
 */
export const PIPELINE_STATUS_ROLE: Readonly<Record<string, StatusRole>> = {
  pending: 'neutral',
  plan_complete: 'neutral',
  skipped: 'neutral',
  caller: 'neutral',
  blocked_task_abort: 'neutral',
  planning: 'info',
  executing: 'info',
  in_progress: 'info',
  awaiting_human: 'warning',
  human_escalation: 'warning',
  completed: 'success',
  success: 'success',
  failed: 'danger',
  stagnation: 'danger',
  oscillation: 'danger',
  hard_cap: 'danger',
};

/** Orca 컴포넌트와 상태줄이 받는 tone */
export type OrcaTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

// Orca tone에는 info가 없어서 진행 중 상태는 호스트의 accent로 그린다
export const orcaTone = (role: StatusRole): OrcaTone => (role === 'info' ? 'accent' : role);

/**
 * 로컬 PR 상태별 상태 역할. 머지는 끝까지 간 것, 변경 요청은 사람이 손대야 막힌 것, 닫힘은 거둔 것이다
 */
export const PR_STATUS_ROLE: Readonly<Record<string, StatusRole>> = {
  open: 'info',
  changes_requested: 'danger',
  merged: 'success',
  closed: 'neutral',
};

/** 로컬 PR 리뷰 판정별 상태 역할 */
export const PR_VERDICT_ROLE: Readonly<Record<string, StatusRole>> = {
  approve: 'success',
  request_changes: 'danger',
  comment: 'neutral',
};

/** 표에 없는 상태는 neutral로 그린다. constructor 같은 키가 프로토타입 값을 집어오지 않게 자기 키만 본다 */
export const statusRole = (table: Readonly<Record<string, StatusRole>>, key: string): StatusRole =>
  Object.hasOwn(table, key) ? table[key]! : 'neutral';

/** 세 화면이 같이 쓰는 상태 배지 클래스 */
export const badgeClass = (role: StatusRole): string => `vs-badge vs-badge-${role}`;
