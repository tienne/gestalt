import { describe, expect, it } from 'vitest';
import { BADGE_CSS, VISUAL_CSS } from '#design-system/theme/css.js';
import {
  ORDER_STATUS_ROLE,
  PR_STATUS_ROLE,
  PR_VERDICT_ROLE,
  badgeClass,
  statusRole,
  type StatusRole,
} from '#design-system/theme/status.js';

const ROLES: StatusRole[] = ['neutral', 'info', 'success', 'warning', 'danger'];

describe('상태 표와 상태 배지', () => {
  it('로컬 PR 상태와 판정은 상태 역할 하나에 이어진다', () => {
    expect(PR_STATUS_ROLE).toEqual({
      open: 'info',
      changes_requested: 'danger',
      merged: 'success',
      closed: 'neutral',
    });
    expect(PR_VERDICT_ROLE).toEqual({
      approve: 'success',
      request_changes: 'danger',
      comment: 'neutral',
    });
  });

  it('같은 뜻의 상태는 화면이 달라도 같은 역할로 칠한다', () => {
    expect(PR_STATUS_ROLE.merged).toBe(ORDER_STATUS_ROLE.merged);
    expect(PR_VERDICT_ROLE.approve).toBe(ORDER_STATUS_ROLE.done);
  });

  it('표에 없거나 프로토타입에 있는 키는 neutral로 떨어진다', () => {
    for (const key of ['unknown', 'constructor', '__proto__', 'toString', 'open evil']) {
      expect(statusRole(PR_STATUS_ROLE, key)).toBe('neutral');
    }
  });

  it('배지 CSS는 역할마다 글자색 규칙 하나를 두고 바탕을 채우지 않는다', () => {
    for (const role of ROLES) {
      expect(BADGE_CSS).toContain(`.${badgeClass(role).split(' ')[1]}{color:`);
    }
    expect(BADGE_CSS).not.toMatch(/background/);
    expect(BADGE_CSS).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|\d+px/i);
  });

  it('공통 시각화 CSS도 같은 배지 규칙을 쓴다', () => {
    expect(VISUAL_CSS).toContain(BADGE_CSS);
    expect(VISUAL_CSS.match(/\.vs-badge\{/g)).toHaveLength(1);
  });
});
