import { describe, expect, it } from 'vitest';
import { MOTIONS } from '#design-system/theme/motion.js';
import { CATALOG } from '#design-system/visual/catalog.js';
import {
  ENTER_KEYFRAMES,
  ENTER_NUMBERED,
  ENTER_ROLE_MOTION,
  ENTER_RUNTIME_JS,
  VISUAL_ENTER_CSS,
  VISUAL_ENTER_ROLES,
  WIDGET_REVEAL_CSS,
  enterMotionCss,
} from '#design-system/visual/enter-motion.js';

const GATE = ':root:not([data-gestalt-motion="reduce"]) ';

describe('그림 진입 모션', () => {
  it('자리마다 카탈로그 MotionId를 쓴다', () => {
    const ids = new Set(MOTIONS.map((m) => m.id));
    for (const id of Object.values(ENTER_ROLE_MOTION)) expect(ids.has(id)).toBe(true);
    // 카탈로그가 진입을 선언한 그림이 있어야 이 모션을 거는 의미가 있다
    expect(CATALOG.some((c) => c.motions.includes('motion-enter'))).toBe(true);
  });

  it('키프레임은 시작 상태만 적어 끝 상태를 요소의 원래 값으로 둔다', () => {
    for (const line of ENTER_KEYFRAMES.split('\n')) expect(line).not.toContain(' to{');
  });

  it('규칙은 화면 출력이고 reduce가 아닐 때만 걸린다', () => {
    const css = enterMotionCss({ pop: '.a', draw: 'path.b', mark: '.c' }, { scope: '.s ' });
    expect(css.startsWith('@media screen{')).toBe(true);
    const body = css.split('\n').slice(1, -2);
    expect(body.length).toBeGreaterThan(0);
    for (const line of body) expect(line.startsWith(`${GATE}.s .vs-armed`)).toBe(true);
    expect(css).toContain(`${GATE}.s .vs-armed:not(.vs-play) .a{opacity:0}`);
    expect(css).toContain(`${GATE}.s .vs-armed path.b{stroke-dasharray:1}`);
    expect(css).toContain(
      'animation:vs-enter-pop var(--gestalt-duration-pop) var(--gestalt-ease-base) calc(var(--vs-enter-base,0s) + var(--i,0) * var(--vs-enter-step,var(--gestalt-motion-stagger))) backwards',
    );
  });

  it('모션 시간은 토큰만 쓰고 무한 반복이 없다', () => {
    expect(VISUAL_ENTER_CSS).not.toMatch(/\d+m?s\b(?![^(]*\))/);
    expect(VISUAL_ENTER_CSS).not.toContain('infinite');
  });

  it('공용 그림 자리는 런타임이 차례를 붙이는 항목 안에 있다', () => {
    for (const role of ['pop', 'trail', 'rise', 'grow'] as const) {
      for (const sel of VISUAL_ENTER_ROLES[role]!.split(',')) expect(ENTER_NUMBERED).toContain(sel);
    }
    expect(ENTER_RUNTIME_JS).toContain(JSON.stringify(ENTER_NUMBERED));
  });

  it('글 한 덩어리로 끝나는 그림(출처 인용, 인용구, 수치, 표)도 진입 자리가 있다', () => {
    for (const sel of ['.vs-prose', '.vs-quote', '.vs-stat', '.vs-table'])
      expect(VISUAL_ENTER_CSS).toContain(`.vs-armed.vs-play ${sel}`);
    expect(VISUAL_ENTER_CSS).toContain(`.vs-armed.vs-play .vs-table{animation:vs-enter-up`);
  });

  it('위젯 단계 공개는 줄인 움직임에서 안 돌고 full이면 OS 설정보다 앞선다', () => {
    expect(WIDGET_REVEAL_CSS).toContain('@media screen and (prefers-reduced-motion:no-preference)');
    expect(WIDGET_REVEAL_CSS).toContain(':root[data-gestalt-motion="full"] [data-widget]');
    expect(WIDGET_REVEAL_CSS).toContain('[data-w-state].vs-revealed{');
    expect(WIDGET_REVEAL_CSS).not.toMatch(/\[data-w-state\]\{/);
    expect(WIDGET_REVEAL_CSS).toContain('var(--gestalt-duration-view-in)');
  });

  it('런타임은 움직임을 줄였으면 무장하지 않고 타이머를 쓰지 않는다', () => {
    expect(ENTER_RUNTIME_JS).toContain("if (reduced() || !('IntersectionObserver' in window))");
    expect(ENTER_RUNTIME_JS).not.toMatch(/setTimeout|setInterval|Date\.now|`|\$\{/);
  });

  it('다시 재생 click 리스너는 gestaltEnter 밖에서 한 번만 건다', () => {
    const body = ENTER_RUNTIME_JS.slice(
      ENTER_RUNTIME_JS.indexOf('window.gestaltEnter'),
      ENTER_RUNTIME_JS.indexOf('return { observe: observe };'),
    );
    expect(body).not.toContain("addEventListener('click'");
    expect(ENTER_RUNTIME_JS.match(/addEventListener\('click'/g)).toHaveLength(1);
  });
});
