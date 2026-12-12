import { CATALOG, CATEGORIES } from '#design-system/visual/catalog.js';
import {
  ACCENT_PRESETS,
  BACKGROUND_PRESETS,
  DEFAULT_THEME,
  resolveColorTheme,
  type StatusKind,
} from '#design-system/theme/color.js';
import type { checkAllThemes } from '#design-system/visual/contrast.js';
import { RADIUS_ROLE_TOKENS, TYPE_TOKENS } from '#design-system/theme/tokens.js';
import { disclosureHtml, toggleGroupHtml } from '#design-system/ui/html.js';
import { uiAttrs } from '#design-system/ui/contract.js';
import {
  barHorizontal,
  donut,
  esc,
  layerStack,
  statCard,
  statusBadge,
  statusMatrix,
} from '#design-system/visual/render.js';

/**
 * 문서 사이트의 랜딩 쇼케이스. 디자인 시스템 토큰과 ui 조각, 공통 시각화 렌더러만으로 제품 랜딩 한 장을 그린다.
 * 색은 문서 사이트 테마 선택기가 :root에 쓴 역할 변수를 그대로 읽어서 페이지 안에 테마 CSS를 따로 깔지 않는다.
 * 시각화 칸의 숫자는 빌드할 때 색 해석기와 카탈로그에서 뽑은 실제 값이다.
 */

type ThemeSummary = ReturnType<typeof checkAllThemes>;

const v = (role: string) => `var(--gestalt-color-${role})`;
const sp = (step: number | string) => `var(--gestalt-space-${step})`;
const HAIRLINE = `var(--gestalt-hairline) solid ${v('line-subtle')}`;

// 간격 토큰에 없는 큰 여백은 새 토큰을 더하지 않고 기존 단계를 더하거나 곱해 만든다
const BAND_PAD = `calc(${sp(8)} + ${sp(6)})`;
const HERO_PAD = `calc(${sp(8)} * 2)`;

// 제목은 cqi로 줄여 그리는데 줄 높이 토큰은 절대값이라 좁은 폭에서 줄 사이가 벌어진다. 줄 높이는 글자 크기에 비례하는 배수로 둔다
const DISPLAY_LINE = 1.1;
const HEADLINE_LINE = 1.15;
// 터미널 예시는 명령과 결과 줄을 한눈에 가르려고 본문보다 줄 사이를 넓힌다
const TERM_LINE = 1.9;
// 컨테이너 폭 기준점과 그리드 칸 최소 폭. 랜딩 안에서만 쓰는 배치 값이라 토큰으로 올리지 않는다
const NARROW = '720px';
const COMPACT = '480px';
const COL_MIN = { g5: '9rem', g3: '13rem', g2: '19rem' } as const;

export const LANDING_CSS = `
.lp{container:lp/inline-size;margin-top:${sp(4)};border:${HAIRLINE};border-radius:var(--gestalt-radius-panel);overflow:hidden;background:${v('surface-0')};color:${v('text-primary')};font-family:var(--gestalt-font-sans);font-size:var(--gestalt-type-body-size);line-height:var(--gestalt-type-body-line)}
.lp-wrap{padding:0 clamp(${sp(4)},5cqi,${sp(8)})}
.lp-nav{display:flex;flex-wrap:wrap;align-items:center;gap:${sp(3)};padding:${sp(3)} clamp(${sp(4)},5cqi,${sp(8)});border-bottom:${HAIRLINE}}
.lp-logo{display:flex;align-items:center;gap:${sp(2)};font-family:var(--gestalt-font-heading);font-weight:var(--gestalt-weight-heavy);font-size:var(--gestalt-type-title-size);letter-spacing:var(--gestalt-type-title-tracking)}
.lp-logo i{display:inline-flex;gap:${sp('half')}}
.lp-logo i span{width:${sp(3)};height:${sp(3)};border-radius:50%;background:${v('text-primary')}}
.lp-logo i span+span{background:${v('line-strong')}}
.lp-nav-links{display:flex;flex-wrap:wrap;gap:${sp(1)};margin-left:auto}
.lp .lp-nav-links a{color:${v('text-secondary')};text-decoration:none;font-size:var(--gestalt-type-caption-size);padding:${sp(1)} ${sp(2)};border-radius:var(--gestalt-radius-tab)}
.lp .lp-nav-links a:hover{background:${v('surface-3')};color:${v('text-primary')}}
.lp-eyebrow{margin:0 0 ${sp(3)};font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-eyebrow-size);letter-spacing:var(--gestalt-type-eyebrow-tracking);font-weight:var(--gestalt-type-eyebrow-weight);text-transform:var(--gestalt-type-eyebrow-case);color:${v('text-tertiary')}}
.lp .lp-display{margin:0;font-family:var(--gestalt-font-heading);font-size:min(var(--gestalt-type-display-size),9cqi);line-height:${DISPLAY_LINE};letter-spacing:var(--gestalt-type-display-tracking);font-weight:var(--gestalt-weight-heavy);color:${v('text-secondary')}}
.lp-display strong{display:block;font-weight:inherit;color:${v('text-primary')}}
.lp .lp-h{margin:0;font-family:var(--gestalt-font-heading);font-size:min(var(--gestalt-type-headline-size),7cqi);line-height:${HEADLINE_LINE};letter-spacing:var(--gestalt-type-headline-tracking);font-weight:var(--gestalt-weight-bold)}
.lp-lead{max-width:32em;margin:${sp(4)} 0 ${sp(6)};color:${v('text-secondary')};font-size:var(--gestalt-type-title-size);line-height:var(--gestalt-type-body-line)}
.lp-hero{display:grid;grid-template-columns:1.15fr 1fr;gap:${sp(8)};align-items:center;padding:${HERO_PAD} 0 ${BAND_PAD}}
.lp-cta{display:flex;flex-wrap:wrap;gap:${sp(2)}}
.lp .lp-cta [data-scope="button"]{min-height:calc(${sp(8)} + ${sp(3)});padding:0 calc(${sp(4)} + ${sp(1)});border-radius:var(--gestalt-radius-pill);font-weight:var(--gestalt-weight-semibold);color:${v('text-primary')};text-decoration:none}
.lp .lp-cta .lp-primary{background:var(--gestalt-control-pressed-bg);border-color:var(--gestalt-control-pressed-bg);color:${v('on-accent')}}
.lp-term{min-width:0;padding:${sp(4)};background:${v('surface-1')};border:${HAIRLINE};border-radius:var(--gestalt-radius-panel);font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);line-height:${TERM_LINE};color:${v('text-secondary')};overflow-wrap:anywhere}
.lp-term b{color:${v('text-primary')};font-weight:var(--gestalt-weight-semibold)}
.lp-term .lp-ok{color:${v('success-text')}}
.lp-term .lp-val{color:${v('info-text')}}
.lp-dots{display:flex;gap:${sp(1)};margin-bottom:${sp(3)}}
.lp-dots span{width:${sp(2)};height:${sp(2)};border-radius:50%;background:${v('line-strong')}}
.lp-note{margin:${sp(3)} 0 0;font-family:var(--gestalt-font-sans);font-size:var(--gestalt-type-caption-size);line-height:var(--gestalt-type-caption-line);color:${v('text-tertiary')}}
.lp-band{padding:${BAND_PAD} 0;border-top:${HAIRLINE}}
.lp-band.is-alt{background:${v('surface-1')}}
.lp-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:end;gap:${sp(4)};margin-bottom:${sp(6)}}
.lp-head>p{max-width:28em;margin:0;color:${v('text-secondary')}}
.lp-grid{display:grid;gap:var(--gestalt-gap-stack)}
.lp-grid+.lp-grid,.lp-grid+.vs-fig{margin-top:var(--gestalt-gap-stack)}
.lp-g5{grid-template-columns:repeat(auto-fit,minmax(min(100%,${COL_MIN.g5}),1fr))}
.lp-g3{grid-template-columns:repeat(auto-fit,minmax(min(100%,${COL_MIN.g3}),1fr))}
.lp-g2{grid-template-columns:repeat(auto-fit,minmax(min(100%,${COL_MIN.g2}),1fr))}
.lp-card{padding:${sp(4)};background:${v('surface-0')};border:${HAIRLINE};border-radius:var(--gestalt-radius-panel);transition:border-color var(--gestalt-duration-color) var(--gestalt-ease-color)}
.lp-card:hover{border-color:${v('line-strong')}}
.lp-card svg{display:block;margin-bottom:${sp(3)}}
.lp-card svg .f{fill:${v('text-primary')}}
.lp-card svg .g{fill:${v('line-strong')}}
.lp-card svg .s{fill:none;stroke:${v('line-strong')};stroke-width:var(--gestalt-stroke-strong)}
.lp-card h4{margin:0;font-family:var(--gestalt-font-heading);font-size:var(--gestalt-type-body-size);font-weight:var(--gestalt-weight-bold)}
.lp-en{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);color:${v('text-tertiary')}}
.lp-card p{margin:${sp(2)} 0 0;color:${v('text-secondary')}}
.lp-panel{display:flex;flex-direction:column;gap:${sp(3)};min-width:0;padding:${sp(4)};background:${v('surface-0')};border:${HAIRLINE};border-radius:var(--gestalt-radius-panel)}
.lp-panel ul{display:flex;flex-direction:column;gap:${sp(1)};margin:0;padding:0;list-style:none}
.lp .vs-fig{min-width:0}
.lp .vs-layer>span{white-space:nowrap}
.lp-ladder{display:grid;grid-template-columns:repeat(4,1fr);border:${HAIRLINE};border-radius:var(--gestalt-radius-panel);overflow:hidden}
.lp-ladder div{display:flex;align-items:flex-end;min-height:calc(${sp(8)} * 3);padding:${sp(4)} ${sp(3)};font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);color:${v('text-secondary')}}
.lp-chips{display:flex;flex-wrap:wrap;gap:${sp(2)};margin:${sp(3)} 0 0;padding:0;list-style:none}
.lp-chips li{display:inline-flex;align-items:center;gap:${sp(1)};padding:${sp(1)} ${sp(2)};border-radius:var(--gestalt-radius-pill);background:var(--gestalt-tint-badge);font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);color:${v('text-secondary')}}
.lp-chips i{width:${sp(2)};height:${sp(2)};border-radius:50%}
.lp-sub{margin:${sp(6)} 0 ${sp(3)};font-family:var(--gestalt-font-heading);font-size:var(--gestalt-type-body-size);font-weight:var(--gestalt-weight-bold)}
.lp-g2 .lp-sub:first-child{margin-top:0}
.lp-radii{display:flex;flex-wrap:wrap;gap:${sp(3)}}
.lp-radii div{display:flex;align-items:flex-end;justify-content:center;width:calc(${sp(8)} * 2 + ${sp(6)});text-align:center;height:calc(${sp(8)} + ${sp(6)});padding-bottom:${sp(1)};border:var(--gestalt-stroke-base) solid ${v('line-strong')};background:${v('surface-2')};font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);color:${v('text-tertiary')}}
.lp-type-row{display:grid;grid-template-columns:calc(${sp(8)} * 3) minmax(0,1fr);align-items:baseline;gap:${sp(3)};padding:${sp(2)} 0;border-bottom:${HAIRLINE}}
.lp-type-row code{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);color:${v('text-tertiary')}}
.lp-type-row span{font-family:var(--gestalt-font-heading);overflow-wrap:anywhere}
.lp-switch{display:flex;flex-wrap:wrap;align-items:center;gap:${sp(2)};margin-bottom:${sp(6)}}
.lp-switch>span{font-family:var(--gestalt-font-mono);font-size:var(--gestalt-type-caption-size);color:${v('text-tertiary')}}
html:not(.js) .lp-switch{display:none}
.lp-faq [data-scope="disclosure"][data-part="root"]{padding:${sp(3)} 0;border-bottom:${HAIRLINE}}
.lp-faq summary{font-weight:var(--gestalt-weight-semibold)}
.lp-faq [data-scope="disclosure"][data-part="root"]>p{margin:${sp(2)} 0 0;color:${v('text-secondary')}}
.lp-closing{padding:${HERO_PAD} 0;text-align:center}
.lp-closing>p{margin:${sp(3)} 0 0;color:${v('text-secondary')}}
.lp-closing .lp-cta{justify-content:center;margin-top:${sp(6)}}
.lp-foot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:${sp(2)};padding:${sp(6)} clamp(${sp(4)},5cqi,${sp(8)});border-top:${HAIRLINE};font-size:var(--gestalt-type-caption-size);color:${v('text-tertiary')}}
@container lp (max-width:${NARROW}){.lp-hero{grid-template-columns:minmax(0,1fr);gap:${sp(6)}}.lp-nav-links{margin-left:0;flex-basis:100%}}
@container lp (max-width:${COMPACT}){.lp-ladder{grid-template-columns:repeat(2,1fr)}.lp-type-row{grid-template-columns:minmax(0,1fr)}}
`;

/**
 * 랜딩 안 배경 바꾸기 버튼. 따로 테마를 들지 않고 문서 사이트 테마 선택기(window.gestaltTheme)를 부른다.
 * 색상 실습에서 바꾼 값도 gestalt-theme 이벤트로 받아 눌림 표시를 맞춘다. 사이트 선택기와는 set 호출과 이 이벤트로만 주고받는다.
 * 템플릿 리터럴 안이라 백틱을 쓰지 않는다
 */
export const LANDING_JS = `(function(){
  var grp = document.querySelector('.lp-bg-switch');
  if (!grp || !window.gestaltTheme) return;
  var btns = Array.prototype.slice.call(grp.querySelectorAll('button[data-lp-bg]'));
  function sync(){
    var bg = document.documentElement.getAttribute('data-gestalt-background');
    btns.forEach(function(b){ var on = b.getAttribute('data-lp-bg') === bg; b.setAttribute('aria-pressed', String(on)); b.setAttribute('data-state', on ? 'on' : 'off'); });
  }
  grp.addEventListener('click', function(ev){
    var b = ev.target.closest('button[data-lp-bg]');
    if (b) window.gestaltTheme.set({ background: b.getAttribute('data-lp-bg') });
  });
  document.addEventListener('gestalt-theme', sync);
  sync();
})();`;

const PRINCIPLES: readonly { ko: string; en: string; body: string; svg: string }[] = [
  {
    ko: '근접',
    en: 'Proximity',
    body: '흩어진 요구사항 조각을 가까운 것끼리 묶어 덩어리로 봐요.',
    svg: '<circle class="f" cx="10" cy="20" r="6"/><circle class="f" cx="24" cy="20" r="6"/><circle class="g" cx="52" cy="20" r="6"/>',
  },
  {
    ko: '유사',
    en: 'Similarity',
    body: '역할이 같은 에이전트는 같은 기준으로 판단해요.',
    svg: '<rect class="f" x="4" y="14" width="12" height="12" rx="3"/><rect class="f" x="22" y="14" width="12" height="12" rx="3"/><circle class="g" cx="48" cy="20" r="6"/>',
  },
  {
    ko: '폐쇄',
    en: 'Closure',
    body: '빈 칸이 보이면 인터뷰로 채워 스펙을 닫아요.',
    svg: '<path class="s" d="M12 32 A14 14 0 1 1 40 32"/><circle class="f" cx="26" cy="20" r="4"/>',
  },
  {
    ko: '연속',
    en: 'Continuity',
    body: '인터뷰에서 스펙, 실행, 리뷰까지 한 줄로 이어져요.',
    svg: '<path class="s" d="M4 30 C18 4, 34 36, 60 10"/><circle class="f" cx="60" cy="10" r="4"/>',
  },
  {
    ko: '전경과 배경',
    en: 'Figure / Ground',
    body: '지금 할 일만 앞으로 꺼내고 나머지는 뒤로 물려요.',
    svg: '<rect class="g" x="4" y="6" width="56" height="28" rx="6" opacity=".35"/><rect class="f" x="18" y="12" width="28" height="16" rx="4"/>',
  },
];

export const LANDING_LAYERS = [
  { name: 'apps', value: 'cli, mcp' },
  { name: '기능 그룹', value: 'local-pr, peer, code-graph, conductor, viewer' },
  { name: 'engine', value: 'interview, spec, execute, review' },
  { name: 'design-system', value: 'theme, visual, ui' },
  { name: 'core', value: 'llm, memory, events' },
];

const CHIP_ROLES = [
  'accent-fill',
  'info-fill',
  'success-fill',
  'warning-fill',
  'danger-fill',
  'series-1',
  'series-2',
  'series-3',
];

const FAQ: readonly [string, string][] = [
  [
    'API 키가 없어도 되나요?',
    '네. 실행 엔진은 늘 Passthrough로 돌아서 Claude Code 세션이 직접 파일을 고치고 코드를 돌려요.',
  ],
  [
    '어떤 클라이언트에서 쓸 수 있나요?',
    'Claude Code, Codex, Grok, Orca가 같은 plugin/ 디렉토리의 스킬을 읽어요.',
  ],
  [
    '리뷰는 원격 PR에 남나요?',
    '로컬 PR은 레포 안에서만 돌고 원격에 나가지 않아요. 사람에게 넘길 때만 GitHub PR을 만들어요.',
  ],
];

const link = (href: string, label: string, extra = '') =>
  `<a href="${href}" data-scope="button" data-part="root"${extra}>${esc(label)}</a>`;

function hero(): string {
  return `<header class="lp-hero">
<div>
<p class="lp-eyebrow">AI Development Harness</p>
<h3 class="lp-display">흩어진 요구사항을 <strong>하나의 스펙으로</strong></h3>
<p class="lp-lead">Gestalt는 하네스예요. 질문으로 빈 칸을 찾아 채우고 스펙을 실행 계획으로 바꿔서 리뷰까지 한 흐름으로 이어 가요.</p>
<div class="lp-cta">${link('#overview', '시작하기', ' class="lp-primary"')}${link('#components', '컴포넌트 보기')}${link('#tokens', '토큰 보기 →', ' data-variant="quiet"')}</div>
</div>
<div class="lp-term" role="group" aria-label="터미널 예시">
<div class="lp-dots" aria-hidden="true"><span></span><span></span><span></span></div>
<div><b>$</b> gestalt interview "예약 취소 정책 정리"</div>
<div>질문 7개, 해상도 <span class="lp-val">0.42 → 0.86</span></div>
<div><b>$</b> gestalt spec</div>
<div><span class="lp-ok">✓</span> 수용 기준 12개, 제약 4개</div>
<div><b>$</b> gestalt execute</div>
<div><span class="lp-ok">✓</span> 태스크 9개 통과, 리뷰 <span class="lp-val">blocking 0</span></div>
<p class="lp-note">예시 출력이에요. 숫자는 실제 실행 결과가 아니에요.</p>
</div>
</header>`;
}

function principles(): string {
  const cards = PRINCIPLES.map(
    (p) =>
      `<article class="lp-card"><svg width="64" height="40" viewBox="0 0 64 40" aria-hidden="true">${p.svg}</svg><h4>${esc(p.ko)}</h4><span class="lp-en">${esc(p.en)}</span><p>${esc(p.body)}</p></article>`,
  ).join('');
  return `<section class="lp-band is-alt" aria-labelledby="lp-h-principles"><div class="lp-wrap">
<div class="lp-head"><div><p class="lp-eyebrow">Five principles</p><h3 class="lp-h" id="lp-h-principles">지각 원리를 그대로 옮겼어요</h3></div>
<p>게슈탈트 다섯 원리가 인터뷰 질문부터 리뷰 판정까지 같은 기준으로 돌아요.</p></div>
<div class="lp-grid lp-g5">${cards}</div>
</div></section>`;
}

function pipeline(): string {
  const row = (
    state: 'active' | 'inactive',
    kind: StatusKind,
    label: string,
    task: string,
    ago: string,
  ) =>
    `<li${uiAttrs('task-row', 'root', { state })}>${statusBadge(kind, label)} <span${uiAttrs('task-row', 'label')}>${esc(task)}</span> <time data-scope="ago" data-part="root">${esc(ago)}</time></li>`;
  return `<section class="lp-band" aria-labelledby="lp-h-flow"><div class="lp-wrap">
<div class="lp-head"><div><p class="lp-eyebrow">Pipeline</p><h3 class="lp-h" id="lp-h-flow">한 줄로 이어지는 흐름</h3></div>
<p>단계 띠와 작업 행은 컨덕터와 실행 뷰어가 쓰는 조각 그대로예요. 오른쪽은 이 레포의 실제 패키지 층이에요.</p></div>
<div class="lp-grid lp-g2">
<div class="lp-panel">
<ol data-scope="steps" data-part="root" aria-label="실행 단계">
<li data-scope="steps" data-part="item" data-state="done">인터뷰</li>
<li data-scope="steps" data-part="item" data-state="done">스펙</li>
<li data-scope="steps" data-part="item" data-state="current" aria-current="step">실행</li>
<li data-scope="steps" data-part="item" data-state="pending" data-tone="warning">사람 확인</li>
<li data-scope="steps" data-part="item" data-state="pending">리뷰</li>
</ol>
<ul>
${row('inactive', 'success', '끝남', '취소 수수료 계산 모듈', '3분 전')}
${row('active', 'info', '진행 중', '환불 API 연결', '방금')}
${row('inactive', 'warning', '대기', '정책 문구 검토', '—')}
${row('inactive', 'danger', '실패', '경계값 테스트', '12분 전')}
</ul>
<p class="lp-note">작업 이름과 시간은 예시예요.</p>
</div>
${layerStack({ layers: LANDING_LAYERS, source: { label: 'docs/module-boundaries.md' } })}
</div>
</div></section>`;
}

interface BackgroundReport {
  name: string;
  failures: number;
  /** 강조색 역할을 하나도 보정하지 않고 원색 그대로 쓰는 강조색 수 */
  accentClean: number;
  accents: number;
  roles: number;
  adjustedRoles: number;
}

/** 배경마다 강조색 전부와 짝지어 대비와 보정을 센다. 대비 실패는 전체 검사 결과에서 테마 id로 골라 와서 검사를 두 번 돌리지 않는다 */
export function backgroundReports(sum: ThemeSummary): BackgroundReport[] {
  return BACKGROUND_PRESETS.map((b) => {
    const report: BackgroundReport = {
      name: b.name,
      failures: 0,
      accentClean: 0,
      accents: ACCENT_PRESETS.length,
      roles: 0,
      adjustedRoles: 0,
    };
    for (const a of ACCENT_PRESETS) {
      const theme = resolveColorTheme({ background: b.id, accent: a.id });
      const changed = theme.adjustments.filter((x) => x.seed !== x.value);
      report.failures += sum.failures.filter((f) => f.id === theme.id).length;
      report.roles += theme.adjustments.length;
      report.adjustedRoles += changed.length;
      if (!changed.some((x) => x.role.startsWith('accent'))) report.accentClean++;
    }
    return report;
  });
}

function accentKind(b: BackgroundReport): StatusKind {
  if (b.accentClean === b.accents) return 'success';
  if (b.accentClean === 0) return 'warning';
  return 'info';
}

function proof(sum: ThemeSummary): string {
  const perBg = backgroundReports(sum);
  const roles = perBg.reduce((t, b) => t + b.roles, 0);
  const kept = roles - perBg.reduce((t, b) => t + b.adjustedRoles, 0);
  const byCategory = CATEGORIES.map((c) => ({
    label: c.name,
    value: CATALOG.filter((item) => item.category === c.id).length,
  }));
  const most = Math.max(...byCategory.map((c) => c.value));
  const source = { label: '문서를 뽑을 때 색 해석기와 카탈로그에서 계산' };
  return `<section class="lp-band is-alt" aria-labelledby="lp-h-proof"><div class="lp-wrap">
<div class="lp-head"><div><p class="lp-eyebrow">Visual system</p><h3 class="lp-h" id="lp-h-proof">숫자도 같은 언어로</h3></div>
<p>리포트와 영상 요약이 쓰는 시각화 렌더러를 그대로 불렀어요. 이 칸의 숫자는 문서를 뽑을 때 디자인 시스템에서 계산한 실제 값이에요.</p></div>
<div class="lp-grid lp-g3">
${statCard({ value: String(sum.themes), unit: '개', label: `배경 ${BACKGROUND_PRESETS.length}개와 강조색 ${ACCENT_PRESETS.length}개로 만드는 테마` })}
${statCard({ value: sum.checks.toLocaleString('ko-KR'), unit: '개', label: `전체 테마 대비 검사, 실패 ${sum.failures.length}개` })}
${statCard({ value: String(CATALOG.length), unit: '개', label: `카탈로그의 시각화 항목, ${CATEGORIES.length}개 분류` })}
</div>
<div class="lp-grid lp-g2">
${barHorizontal({ title: '분류별 시각화 항목 수', unit: '개', max: most, items: byCategory, source })}
${donut({ value: kept, denominator: roles, unit: '%', label: '전체 테마에서 대비 기준에 맞춰 보는 역할 색 가운데 보정 없이 원색 그대로 쓰는 색', source })}
</div>
<div class="lp-grid">
${statusMatrix({
  cols: ['대비 실패 없음', '강조색 원색 그대로'],
  rows: perBg.map((b) => ({
    label: `${b.name} (강조색 ${b.accentClean}/${b.accents})`,
    cells: [b.failures === 0 ? 'success' : 'danger', accentKind(b)],
  })),
  source,
})}
</div>
<p class="lp-note">강조색 칸은 원색 그대로 쓰는 강조색이 전부면 성공, 일부면 정보, 하나도 없으면 경고로 칠했어요. 밝은 배경에서는 강조색을 대비 기준까지 끌어올려 써요.</p>
</div></section>`;
}

// 본문 계열은 보통 굵기로 보여 준다. eyebrow는 대문자 모노 라벨이라 한글 견본 문장과 안 맞아 뺀다
const REGULAR_STEPS = new Set(['body', 'caption']);
const EXCLUDED_STEPS = new Set(['eyebrow']);

function typeStepNames(): string[] {
  return Object.keys(TYPE_TOKENS)
    .filter((k) => k.endsWith('-size'))
    .map((k) => k.replace('--gestalt-type-', '').replace('-size', ''))
    .filter((s) => !EXCLUDED_STEPS.has(s))
    .reverse();
}

function tokens(): string {
  const ladder = [0, 1, 2, 3]
    .map((n) => `<div style="background:${v(`surface-${n}`)}">surface-${n}</div>`)
    .join('');
  const chips = CHIP_ROLES.map(
    (r) => `<li><i style="background:${v(r)}" aria-hidden="true"></i>${esc(r)}</li>`,
  ).join('');
  const radii = Object.keys(RADIUS_ROLE_TOKENS)
    .map(
      (k) =>
        `<div style="border-radius:var(${k})">${esc(k.replace('--gestalt-radius-', ''))}</div>`,
    )
    .join('');
  const typeRows = typeStepNames()
    .map((s) => {
      const weight = REGULAR_STEPS.has(s) ? 'regular' : 'bold';
      return `<div class="lp-type-row"><code>${esc(s)}</code><span style="font-size:var(--gestalt-type-${s}-size);line-height:var(--gestalt-type-${s}-line);letter-spacing:var(--gestalt-type-${s}-tracking,normal);font-weight:var(--gestalt-weight-${weight})">전체는 부분의 합보다 크다</span></div>`;
    })
    .join('');
  const bgSwitch = toggleGroupHtml(
    '랜딩 배경',
    BACKGROUND_PRESETS.map((b) => ({
      label: b.name,
      pressed: b.id === DEFAULT_THEME.background,
      data: { 'lp-bg': b.id },
    })),
    { className: 'lp-bg-switch' },
  );
  return `<section class="lp-band" aria-labelledby="lp-h-tokens"><div class="lp-wrap">
<div class="lp-head"><div><p class="lp-eyebrow">Tokens</p><h3 class="lp-h" id="lp-h-tokens">표면은 사다리, 깊이는 선으로</h3></div>
<p>그림자 대신 표면 네 단계와 헤어라인으로 깊이를 나눠요. 배경을 바꾸면 문서 사이트 전체가 같이 바뀌어요.</p></div>
<div class="lp-switch"><span>배경</span>${bgSwitch}</div>
<div class="lp-grid lp-g2">
<div>
<div class="lp-ladder">${ladder}</div>
<ul class="lp-chips">${chips}</ul>
</div>
<div>
<h4 class="lp-sub">모서리 역할</h4>
<div class="lp-radii">${radii}</div>
</div>
</div>
<h4 class="lp-sub">글자 크기 단계</h4>
<div>${typeRows}</div>
</div></section>`;
}

function faq(): string {
  const items = FAQ.map(([q, a], i) =>
    disclosureHtml(esc(q), `<p>${esc(a)}</p>`, { open: i === 0 }),
  ).join('');
  return `<section class="lp-band is-alt" aria-labelledby="lp-h-faq"><div class="lp-wrap lp-faq">
<div class="lp-head"><div><p class="lp-eyebrow">FAQ</p><h3 class="lp-h" id="lp-h-faq">자주 묻는 것</h3></div></div>
${items}
</div></section>`;
}

function closing(): string {
  return `<section class="lp-closing" aria-labelledby="lp-h-closing"><div class="lp-wrap">
<p class="lp-eyebrow">Get started</p>
<h3 class="lp-h" id="lp-h-closing">전체는 부분의 합보다 크다</h3>
<p>조각을 모아 스펙으로, 스펙을 코드로.</p>
<div class="lp-cta">${link('#color', '색상 실습 열기', ' class="lp-primary"')}${link('#motion', '모션 실습')}</div>
</div></section>`;
}

export function landingPage(sum: ThemeSummary): string {
  return `<section class="page" id="landing" data-search="랜딩 쇼케이스 landing 예시 제품 페이지" aria-labelledby="h-landing">
<h2 id="h-landing">랜딩 쇼케이스</h2>
<p class="lede">토큰과 ui 조각, 시각화 렌더러만으로 만든 제품 랜딩 예시예요. 색은 이 문서 사이트의 테마 선택을 그대로 따라요.</p>
<div class="lp">
<nav class="lp-nav" aria-label="랜딩 예시 메뉴"><span class="lp-logo"><i aria-hidden="true"><span></span><span></span></i>Gestalt</span>
<div class="lp-nav-links"><a href="#overview">개요</a><a href="#color">색상</a><a href="#tokens">토큰</a><a href="#components">컴포넌트</a></div></nav>
<div class="lp-wrap">${hero()}</div>
${principles()}
${pipeline()}
${proof(sum)}
${tokens()}
${faq()}
${closing()}
<footer class="lp-foot"><span>Gestalt 디자인 시스템 예시</span><span>packages/design-system 토큰과 조각으로 그렸어요</span></footer>
</div>
</section>`;
}
