import { describe, expect, it } from 'vitest';
import { MOTIONS, MOTION_TOKENS, motionById } from '#design-system/theme/motion.js';

describe('계속 도는 모션', () => {
  it('motion-activity는 일곱째 모션이고 1.2초 linear로 돈다', () => {
    expect(MOTIONS[6]!.id).toBe('motion-activity');
    const m = motionById('motion-activity')!;
    expect(m.timing).toEqual({
      duration: '--gestalt-motion-activity',
      easing: '--gestalt-ease-linear',
    });
    expect(MOTION_TOKENS['--gestalt-motion-activity']).toBe('1200ms');
    expect(MOTION_TOKENS['--gestalt-ease-linear']).toBe('linear');
  });

  it('줄이면 멈춘 기호와 진행 중 라벨을 남기고 한 화면에 하나만 돈다', () => {
    const m = motionById('motion-activity')!;
    expect(m.reduced).toContain('멈춘 기호');
    expect(m.reduced).toContain('진행 중 라벨');
    expect(m.replay).toContain('1.2초 주기');
    expect(m.replay).toContain('한 화면에 하나');
    expect(m.replay).toContain('motion-live');
  });
});

describe('장면 배경 흐름', () => {
  it('motion-ambient는 여덟째 모션이고 3.2초 linear로 돈다', () => {
    expect(MOTIONS).toHaveLength(8);
    expect(MOTIONS[7]!.id).toBe('motion-ambient');
    expect(motionById('motion-ambient')!.timing).toEqual({
      duration: '--gestalt-motion-ambient',
      easing: '--gestalt-ease-linear',
    });
    expect(MOTION_TOKENS['--gestalt-motion-ambient']).toBe('3200ms');
    expect(MOTION_TOKENS['--gestalt-motion-flash']).toBe('1500ms');
  });

  it('줄이면 토큰이 정지 자리에 남고 단계 조작은 그대로다', () => {
    const m = motionById('motion-ambient')!;
    expect(m.reduced).toContain('정지 자리');
    expect(m.reduced).toContain('단계 버튼');
  });
});
