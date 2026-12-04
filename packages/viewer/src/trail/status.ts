import { PIPELINE_STATUS_ROLE, statusRole, type StatusRole } from '#design-system/theme/status.js';

/** 목록 아이콘과 묶음이 쓰는 다섯 상태. 상태 색 역할 하나에 하나씩 대응한다 */
export type TrailState = 'running' | 'gate' | 'done' | 'failed' | 'idle';

const STATE_BY_ROLE: Record<StatusRole, TrailState> = {
  info: 'running',
  warning: 'gate',
  success: 'done',
  danger: 'failed',
  neutral: 'idle',
};

export const ROLE_BY_STATE: Record<TrailState, StatusRole> = {
  running: 'info',
  gate: 'warning',
  done: 'success',
  failed: 'danger',
  idle: 'neutral',
};

/** 파이프라인 상태 이름(executing, awaiting_human, hard_cap …)의 색 역할. 표에 없는 이름은 neutral이다 */
export function pipelineRole(key: string): StatusRole {
  return statusRole(PIPELINE_STATUS_ROLE, key);
}

export function stateOf(key: string): TrailState {
  return STATE_BY_ROLE[pipelineRole(key)];
}

export const STATE_LABEL: Record<TrailState, string> = {
  running: '진행 중',
  gate: '사람 판단 대기',
  done: '성공',
  failed: '실패',
  idle: '시작 전',
};

/**
 * 역할의 글자색 CSS 변수. neutral은 text-muted다.
 * 바탕은 `${role}-subtle`, 채움은 `${role}-fill`을 쓴다
 */
export function roleTextVar(role: StatusRole): string {
  return role === 'neutral'
    ? 'var(--gestalt-color-text-muted)'
    : `var(--gestalt-color-${role}-text)`;
}
