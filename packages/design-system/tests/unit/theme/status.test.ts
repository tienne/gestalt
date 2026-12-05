import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BADGE_CSS, VISUAL_CSS } from '#design-system/theme/css.js';
import {
  ORDER_STATUS_ROLE,
  PIPELINE_STATUS_ROLE,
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

  it('실행 상태 표의 키는 core 상태 타입 세 개의 값을 빠짐없이 그대로 쓴다', () => {
    // design-system은 core를 import하지 않는 층이라 타입 선언을 글자로 읽어 값을 모은다
    const src = readFileSync(
      new URL('../../../../core/src/core/types.ts', import.meta.url),
      'utf8',
    );
    const values = ['ExecuteStatus', 'TaskExecutionStatus', 'TerminationReason'].flatMap((name) => {
      const body = src.match(new RegExp(`export type ${name} =([^;]+);`))![1]!;
      return [...body.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
    });
    expect(values.length).toBeGreaterThan(10);
    expect(Object.keys(PIPELINE_STATUS_ROLE).sort()).toEqual([...new Set(values)].sort());
  });

  it('실행 상태는 진행 중이면 info, 사람 차례면 warning, 멈추면 danger다', () => {
    expect(statusRole(PIPELINE_STATUS_ROLE, 'executing')).toBe('info');
    expect(statusRole(PIPELINE_STATUS_ROLE, 'plan_complete')).toBe('neutral');
    expect(statusRole(PIPELINE_STATUS_ROLE, 'awaiting_human')).toBe('warning');
    expect(statusRole(PIPELINE_STATUS_ROLE, 'constructor')).toBe('neutral');
    expect(badgeClass(statusRole(PIPELINE_STATUS_ROLE, 'hard_cap'))).toBe(
      'vs-badge vs-badge-danger',
    );
    expect(PIPELINE_STATUS_ROLE.completed).toBe(ORDER_STATUS_ROLE.done);
    expect(PIPELINE_STATUS_ROLE.failed).toBe(ORDER_STATUS_ROLE.failed);
  });

  it('표에 없거나 프로토타입에 있는 키는 neutral로 떨어진다', () => {
    for (const key of ['unknown', 'constructor', '__proto__', 'toString', 'open evil']) {
      expect(statusRole(PR_STATUS_ROLE, key)).toBe('neutral');
    }
  });

  it('배지 CSS는 역할마다 글자색 규칙 하나를 두고 바탕은 반투명 토큰 하나로만 채운다', () => {
    for (const role of ROLES) {
      expect(BADGE_CSS).toContain(`.${badgeClass(role).split(' ')[1]}{color:`);
    }
    expect(BADGE_CSS.match(/background:[^;}]+/g)).toEqual(['background:var(--gestalt-tint-badge)']);
    expect(BADGE_CSS).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|\d+px/i);
  });

  it('공통 시각화 CSS도 같은 배지 규칙을 쓴다', () => {
    expect(VISUAL_CSS).toContain(BADGE_CSS);
    expect(VISUAL_CSS.match(/\.vs-badge\{/g)).toHaveLength(1);
  });
});
