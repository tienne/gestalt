import type { MotionId } from '../theme/motion.js';

/**
 * 그림 진입 모션(motion-enter)과 위젯 단계 공개(motion-reveal). 영상 요약, 렌즈, 온보딩이 같은 시간표로 그림을 띄운다.
 * 스크립트가 그림에 vs-armed를 붙이면 시작 상태로 숨기고 화면에 35% 들어와 vs-play가 붙을 때 차례로 띄운다.
 * 스크립트가 없거나 움직임을 줄였거나 인쇄할 때는 규칙이 하나도 안 걸려서 렌더러가 그린 최종 상태가 그대로 보인다.
 * 키프레임은 시작 상태만 적는다. 끝 상태를 요소의 원래 값으로 두어야 단계 넘기기로 흐려 둔 항목(.vs-off)이 진입 뒤에 다시 진해지지 않는다
 */

/** 진입 모션 자리마다 고를 선택자. 쉼표로 구분한 단순 선택자만 받는다(쉼표마다 그림 선택자를 앞에 붙여서 :is()나 괄호 안 쉼표는 깨진다). 비워 둔 자리는 규칙을 만들지 않는다 */
export interface EnterRoles {
  /** 블록이 아래에서 올라온다. 차례 지연 없이 바로 */
  up?: string;
  /** 형광펜. 블록이 올라오기 시작하고 guide 길이만큼 기다렸다 칠한다 */
  mark?: string;
  /** 도식 단계가 --i 차례로 작게 시작해 커진다 */
  pop?: string;
  /** HTML 항목이 --i 차례로 아래에서 올라온다 */
  rise?: string;
  /** 선이 --i 차례로 그려진다. 선에 pathLength="1"이 있어야 한다 */
  draw?: string;
  /** 선 끝 화살표처럼 같은 차례 선이나 단계가 끝난 뒤 나타나는 것 */
  trail?: string;
  /** 점과 칸이 --i 차례로 나타난다 */
  fade?: string;
  /** 축과 라벨. 시작할 때 한 번에 나타난다 */
  frame?: string;
  /** 막대가 왼쪽부터 --i 차례로 자란다 */
  grow?: string;
}

export interface EnterOptions {
  /** 그림 바깥 범위. 문서 사이트처럼 규칙이 예제 칸 밖으로 새면 안 되는 곳에서 붙인다 */
  scope?: string;
  /** 차례 하나의 간격 기본값. 그림마다 --vs-enter-step으로 덮어쓴다 */
  step?: string;
  /** 형광펜 높이. 글자 아래쪽 일부만 칠하는 화면이 있어서 받는다 */
  markHeight?: string;
  /** 자리 밖 규칙. [그림 안 선택자, 선언] 꼴이고 시작 상태(hide)와 재생(play)에 같은 조건이 붙는다. 선택자 제약은 EnterRoles와 같다 */
  extra?: {
    hide?: ReadonlyArray<readonly [string, string]>;
    play?: ReadonlyArray<readonly [string, string]>;
  };
}

/** 자리마다 쓰는 MotionId. 자리와 모션 카탈로그가 어긋나지 않는지 테스트가 이 표로 확인한다 */
export const ENTER_ROLE_MOTION: Record<keyof EnterRoles, MotionId> = {
  up: 'motion-enter',
  mark: 'motion-emphasis',
  pop: 'motion-enter',
  rise: 'motion-enter',
  draw: 'motion-enter',
  trail: 'motion-enter',
  fade: 'motion-enter',
  frame: 'motion-enter',
  grow: 'motion-data',
};

export const ENTER_KEYFRAMES = [
  '@keyframes vs-enter-up{from{opacity:0;transform:translateY(10px)}}',
  '@keyframes vs-enter-pop{from{opacity:0;transform:scale(.6)}}',
  '@keyframes vs-enter-fade{from{opacity:0}}',
  '@keyframes vs-enter-draw{from{stroke-dashoffset:1}}',
  '@keyframes vs-enter-mark{from{background-size:0 var(--vs-mark-h,100%)}}',
  '@keyframes vs-enter-grow{from{transform:scaleX(0)}}',
].join('\n');

const DUR = {
  fadeUp: 'var(--gestalt-duration-fade-up)',
  pop: 'var(--gestalt-duration-pop)',
  guide: 'var(--gestalt-duration-guide)',
  base: 'var(--gestalt-duration-base)',
};
const EASE = 'var(--gestalt-ease-base)';
const BASE = 'var(--vs-enter-base,0s)';

/** 차례 지연. 그림이 시작하는 시각(--vs-enter-base)에 차례 번호(--i)만큼 간격을 더한다 */
export function enterDelay(step: string, after = ''): string {
  return `calc(${BASE} + var(--i,0) * var(--vs-enter-step,${step})${after ? ` + ${after}` : ''})`;
}

/** 움직임을 줄이지 않았고 화면에 그릴 때만 거는 조건. 인쇄와 reduce에서는 규칙이 아예 안 걸린다 */
const GATE = ':root:not([data-gestalt-motion="reduce"]) ';

export function enterMotionCss(roles: EnterRoles, o: EnterOptions = {}): string {
  const scope = o.scope ?? '';
  const step = o.step ?? 'var(--gestalt-motion-stagger)';
  const armed = `${GATE}${scope}.vs-armed`;
  const sel = (state: string, list: string) =>
    list
      .split(',')
      .map((s) => `${armed}${state} ${s.trim()}`)
      .join(',');
  const hide = (list: string) => sel(':not(.vs-play)', list);
  const play = (list: string) => sel('.vs-play', list);
  const anim = (name: string, dur: string, delay?: string) =>
    `animation:vs-enter-${name} ${dur} ${EASE}${delay ? ` ${delay}` : ''} backwards`;
  const out: string[] = [];
  if (o.markHeight) out.push(`${armed}{--vs-mark-h:${o.markHeight}}`);
  const hidden = [roles.up, roles.pop, roles.rise, roles.trail, roles.fade, roles.frame]
    .filter(Boolean)
    .join(',');
  if (hidden) out.push(`${hide(hidden)}{opacity:0}`);
  if (roles.mark) out.push(`${hide(roles.mark)}{background-size:0 var(--vs-mark-h,100%)}`);
  if (roles.draw) {
    out.push(`${sel('', roles.draw)}{stroke-dasharray:1}`);
    out.push(`${hide(roles.draw)}{stroke-dashoffset:1}`);
  }
  if (roles.grow) out.push(`${hide(roles.grow)}{transform:scaleX(0)}`);
  for (const [s, body] of o.extra?.hide ?? []) out.push(`${hide(s)}{${body}}`);
  if (roles.up) out.push(`${play(roles.up)}{${anim('up', DUR.fadeUp)}}`);
  if (roles.mark) out.push(`${play(roles.mark)}{${anim('mark', DUR.fadeUp, DUR.guide)}}`);
  if (roles.pop)
    out.push(
      `${play(roles.pop)}{${anim('pop', DUR.pop, enterDelay(step))};transform-box:fill-box;transform-origin:center}`,
    );
  if (roles.rise) out.push(`${play(roles.rise)}{${anim('up', DUR.fadeUp, enterDelay(step))}}`);
  if (roles.draw) out.push(`${play(roles.draw)}{${anim('draw', DUR.fadeUp, enterDelay(step))}}`);
  if (roles.trail)
    out.push(`${play(roles.trail)}{${anim('fade', DUR.base, enterDelay(step, DUR.fadeUp))}}`);
  if (roles.fade) out.push(`${play(roles.fade)}{${anim('fade', DUR.guide, enterDelay(step))}}`);
  if (roles.frame) out.push(`${play(roles.frame)}{${anim('fade', DUR.guide, BASE)}}`);
  if (roles.grow)
    out.push(
      `${play(roles.grow)}{${anim('grow', DUR.fadeUp, enterDelay(step))};transform-origin:left center}`,
    );
  for (const [s, body] of o.extra?.play ?? []) out.push(`${play(s)}{${body}}`);
  return `@media screen{\n${out.join('\n')}\n}\n`;
}

/**
 * 공통 시각화 그림(.vs-fig)의 진입 자리. 렌더러가 차례 번호를 안 적어서 런타임이 무장할 때 ENTER_NUMBERED 순서대로 --i를 붙인다.
 * 관계 그래프 선은 대기 중 점선(dasharray)을 써서 그리기 대신 노드가 뜬 뒤 나타나게 한다
 */
export const VISUAL_ENTER_ROLES: EnterRoles = {
  up: '.vs-prose,.vs-quote,.vs-stat,.vs-table',
  pop: '.vs-node',
  trail: '.vs-edge',
  rise: '.vs-group,.vs-layer,.vs-bar-row,.vs-term,.vs-lines>li',
  grow: '.vs-bar',
  frame: '.vs-legend,.vs-axis,.vs-op',
};

/** 런타임이 --i를 붙이는 항목. 선택자마다 따로 0부터 센다 */
export const ENTER_NUMBERED: readonly string[] = [
  '.vs-node',
  '.vs-edge',
  '.vs-group',
  '.vs-layer',
  '.vs-bar-row',
  '.vs-bar',
  '.vs-term',
  '.vs-lines>li',
];

/**
 * 위젯 단계 공개. 규칙은 vs-revealed 클래스에만 건다. 단계 런타임이 숨어 있던 [data-w-state]를 보이게 바꿀 때 이 클래스를 붙이고
 * 그 단계가 view-in 길이로 나타난다. 처음 그린 단계에는 클래스가 없어서 첫 렌더에는 안 돈다. 진입 런타임의 무장과 상관없이 걸려서 미디어 조건으로 줄인 움직임을 직접 막는다. full은 OS 설정보다 앞선다
 */
const REVEAL_RULE = `[data-widget] [data-w-state].vs-revealed{animation:vs-enter-fade var(--gestalt-duration-view-in) var(--gestalt-ease-view-in) backwards}`;
export const WIDGET_REVEAL_CSS = `@media screen and (prefers-reduced-motion:no-preference){${GATE}${REVEAL_RULE}}
@media screen{:root[data-gestalt-motion="full"] ${REVEAL_RULE}}
`;

/** 공통 시각화 그림과 위젯이 함께 쓰는 진입 CSS. 키프레임까지 들어 있다 */
export const VISUAL_ENTER_CSS = `${ENTER_KEYFRAMES}\n${enterMotionCss(VISUAL_ENTER_ROLES)}${WIDGET_REVEAL_CSS}`;

/** 런타임 두 벌(단계 넘기기, 진입)이 같이 읽는 움직임 줄이기 판정. 속성이 OS 설정보다 앞선다 */
export const REDUCED_MOTION_JS = `function(){
    var r = document.documentElement.getAttribute('data-gestalt-motion');
    if (r === 'reduce') return true;
    if (r === 'full') return false;
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }`;

/**
 * 진입 런타임. window.gestaltEnter(targets)가 targets에 맞는 그림을 무장하고 화면에 35% 들어오면 한 번 재생한다.
 * 그림이 화면보다 길면 보이는 비율이 35%에 못 미쳐서 화면 높이의 35%를 채운 것도 보인 것으로 친다.
 * 다른 target 안에 든 target은 바깥과 함께 재생해서 따로 무장하지 않는다.
 * 다시 재생 버튼([data-vs-replay])은 무장한 뒤에만 보인다. 차례와 시간은 CSS에만 두고 타이머를 쓰지 않는다.
 * 움직임 줄이기 여부는 gestaltEnter를 부를 때 한 번만 판정한다. 그 뒤 OS 설정이나 data-gestalt-motion을 바꿔도 이미 무장한 그림과 무장하지 않은 그림은 그대로다.
 * 다시 재생 click 리스너는 gestaltEnter를 여러 번 불러도 한 번만 건다.
 * 템플릿 리터럴 안이라 백틱과 달러 중괄호를 쓰지 않는다
 */
export const ENTER_RUNTIME_JS = `(function(){
  var reduced = ${REDUCED_MOTION_JS};
  var NUMBERED = ${JSON.stringify(ENTER_NUMBERED)};
  var SHOWN = 0.35;
  function number(fig){
    NUMBERED.forEach(function(sel){
      Array.prototype.forEach.call(fig.querySelectorAll(sel), function(el, i){
        if (!el.style.getPropertyValue('--i')) el.style.setProperty('--i', String(i));
      });
    });
  }
  window.gestaltEnter = function(targets){
    if (reduced() || !('IntersectionObserver' in window)) return { observe: function(){} };
    var io = new IntersectionObserver(function(entries){
      entries.forEach(function(en){
        if (!en.isIntersecting) return;
        var tall = en.rootBounds && en.intersectionRect.height >= en.rootBounds.height * SHOWN;
        if (en.intersectionRatio < SHOWN && !tall) return;
        en.target.classList.add('vs-play');
        io.unobserve(en.target);
      });
    }, { threshold: [0, 0.1, 0.2, 0.3, SHOWN] });
    function observe(root){
      var figs = Array.prototype.slice.call(root.querySelectorAll(targets));
      if (root.matches && root.matches(targets)) figs.unshift(root);
      figs.forEach(function(f){
        if (f.classList.contains('vs-armed') || (f.parentElement && f.parentElement.closest(targets))) return;
        number(f);
        f.classList.add('vs-armed');
        io.observe(f);
      });
      root.querySelectorAll('[data-vs-replay]').forEach(function(b){ b.hidden = false; });
    }
    observe(document);
    return { observe: observe };
  };
  document.addEventListener('click', function(ev){
    var btn = ev.target.closest ? ev.target.closest('[data-vs-replay]') : null;
    var fig = btn ? btn.closest('.vs-armed') : null;
    if (!fig) return;
    fig.classList.remove('vs-play');
    // 클래스를 뗀 상태를 한 번 그려야 같은 애니메이션이 처음부터 다시 돈다
    void fig.offsetWidth;
    fig.classList.add('vs-play');
  });
})();`;
