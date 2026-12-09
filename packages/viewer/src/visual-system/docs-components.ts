import {
  COMPONENTS,
  componentTokens,
  type ComponentEntry,
  type ComponentState,
} from '#design-system/visual/catalog.js';
import { colorCssText, resolveColorTheme } from '#design-system/theme/color.js';
import { CARD_CSS, SHARED_COMPONENT_CSS, shadowCssVars } from '#design-system/theme/css.js';
import { MEDIA_TOKENS, PAPER_TOKENS } from '#design-system/theme/fixed-color.js';
import {
  PIPELINE_STATUS_ROLE,
  badgeClass,
  statusRole,
  type StatusRole,
} from '#design-system/theme/status.js';
import {
  COMPONENT_TOKENS,
  DESIGN_TOKENS,
  FONT_ROLE_TOKENS,
  FONT_SIZE_STEPS,
  FONT_TOKENS,
  FONT_WEIGHT_TOKENS,
  GAP_TOKENS,
  RADIUS_ROLE_TOKENS,
  RADIUS_STEPS,
  RADIUS_TOKENS,
  RING_TOKENS,
  SHADOW_TONE_TOKENS,
  SHADOW_TOKENS,
  SPACE_STEPS,
  STROKE_TOKENS,
  TEXT_TOKENS,
  TINT_TOKENS,
  TRACKING_TOKENS,
  TYPE_TOKENS,
  WEIGHT_STEP_TOKENS,
} from '#design-system/theme/tokens.js';
import { CONTRAST_RULES } from '#design-system/visual/contrast.js';
import { UI_CSS } from '#design-system/ui/css.js';
import { disclosureHtml, toggleGroupHtml } from '#design-system/ui/html.js';
import { esc } from '#design-system/visual/render.js';

/**
 * 문서 사이트의 토큰 페이지와 컴포넌트 페이지. 견본은 같은 마크업을 라이트와 다크 두 칸에 그리고
 * 칸마다 다른 테마 변수를 범위로 깐다. 사이트 전체 테마 선택기와 상관없이 두 칸은 늘 종이와 차콜이다.
 */

export type PaneId = 'light' | 'dark';

const PANES: readonly { id: PaneId; name: string; background: string }[] = [
  { id: 'light', name: '라이트 (종이)', background: 'paper' },
  { id: 'dark', name: '다크 (차콜)', background: 'charcoal' },
];

const paneTheme = (background: string) => resolveColorTheme({ background });

/**
 * hover와 포커스는 마우스나 키보드가 있어야 보이는 상태라 정지 견본에서는 data 속성으로 같은 규칙을 건다.
 * 규칙을 손으로 다시 적으면 컴포넌트 CSS와 어긋나서 컴포넌트 CSS에서 해당 규칙만 뽑아 선택자만 바꾼다
 */
export function forcedStateCss(css: string): string {
  return css
    .split('}')
    .filter((rule) => /:hover|:focus-visible/.test(rule))
    .map(
      (rule) =>
        `${rule.replace(/:hover/g, '[data-demo-hover]').replace(/:focus-visible/g, '[data-demo-focus]')}}`,
    )
    .join('');
}

export const DOCS_PANE_CSS =
  PANES.map(
    (p) =>
      `.ds-pane-${p.id}{${colorCssText(paneTheme(p.background))};${shadowCssVars(paneTheme(p.background).tone)};color-scheme:${paneTheme(p.background).tone}}`,
  ).join('') +
  `.ds-pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr));gap:var(--gestalt-gap-stack);margin:var(--gestalt-space-2) 0 var(--gestalt-space-4)}` +
  `.ds-pane{min-width:0;padding:var(--gestalt-space-3);border:var(--gestalt-stroke-thin) solid var(--gestalt-color-border);border-radius:var(--gestalt-radius-panel);background:var(--gestalt-color-background);color:var(--gestalt-color-text)}` +
  `.ds-pane-name{margin:0 0 var(--gestalt-space-2);font-size:var(--gestalt-type-caption-size);color:var(--gestalt-color-text-muted)}` +
  `.ds-pane table.grid thead th{position:static}` +
  `.ds-states{display:flex;flex-wrap:wrap;gap:var(--gestalt-gap-stack);align-items:flex-start}` +
  `.ds-state{margin:0;display:grid;gap:var(--gestalt-space-1);justify-items:start}` +
  `.ds-state>figcaption{font-size:var(--gestalt-type-caption-size);color:var(--gestalt-color-text-muted)}` +
  `.ds-block{display:grid;gap:var(--gestalt-gap-inline);width:100%}` +
  `.ds-bar{display:inline-block;height:var(--gestalt-space-2);background:var(--gestalt-color-accent-fill);border-radius:var(--gestalt-radius-tab)}` +
  `.ds-box{display:inline-block;width:var(--gestalt-space-8);height:var(--gestalt-space-6);border:var(--gestalt-stroke-thin) solid var(--gestalt-color-border-strong);background:var(--gestalt-color-surface)}` +
  `.ds-line{display:block;width:var(--gestalt-space-8);height:var(--gestalt-space-2);overflow:visible}` +
  `.ds-line line{stroke:currentColor}` +
  `.ds-backdrop{padding:var(--gestalt-space-4);border-radius:var(--gestalt-radius-panel);background:var(--gestalt-dialog-backdrop)}` +
  `.ds-pane dialog[data-scope="dialog"],.ds-pane :where([data-scope="popover"])[data-part="content"]{position:static;margin:0}` +
  `.ds-pane :where([data-scope="popover"])[data-part="content"]{margin-top:var(--gestalt-space-1)}` +
  `.ds-subtle{display:inline-flex;gap:var(--gestalt-space-2);padding:var(--gestalt-space-2) var(--gestalt-space-3);border-radius:var(--gestalt-radius-tab);color:var(--gestalt-color-text)}` +
  `.ds-active{background:var(--gestalt-color-info-subtle);border:var(--gestalt-stroke-thin) solid var(--gestalt-color-info-fill);box-shadow:var(--gestalt-shadow-tab-active)}` +
  // 두 칸이 같이 돌면 한 화면에 하나라는 규칙을 어기므로 색 견본은 멈춘 모습으로 그린다. 움직임은 모션 예제에서 본다
  `.ds-flow{display:flex;align-items:center;gap:var(--gestalt-space-3)}.ds-flow svg{width:160px;height:24px}.ds-flow .vs-activity,[data-component] .vs-activity{animation:none;border-top-color:var(--gestalt-color-info-fill)}.ds-flow .vs-edge-dot{animation:none}` +
  // 문서 사이트의 VISUAL_CSS에는 카드 규칙이 없어서 견본용으로 따로 싣는다
  CARD_CSS +
  forcedStateCss(UI_CSS + SHARED_COMPONENT_CSS);

function pair(render: (pane: PaneId) => string): string {
  return `<div class="ds-pair">${PANES.map(
    (p) =>
      `<div class="ds-pane ds-pane-${p.id}" data-pane="${p.id}"><p class="ds-pane-name">${esc(p.name)}</p>${render(p.id)}</div>`,
  ).join('')}</div>`;
}

// 토큰 페이지

type SampleKind =
  | 'space'
  | 'text'
  | 'type'
  | 'font'
  | 'weight'
  | 'tracking'
  | 'radius'
  | 'tint'
  | 'shadow'
  | 'stroke'
  | 'component'
  | 'color';

const TOKEN_GROUPS: readonly { title: string; kind: SampleKind; names: readonly string[] }[] = [
  { title: '간격 primitive', kind: 'space', names: Object.keys(SPACE_STEPS) },
  { title: '간격 semantic', kind: 'space', names: Object.keys(GAP_TOKENS) },
  { title: '글자 크기 primitive', kind: 'text', names: Object.keys(FONT_SIZE_STEPS) },
  { title: '글자 semantic', kind: 'text', names: Object.keys(TEXT_TOKENS) },
  {
    title: '글꼴',
    kind: 'font',
    names: [...Object.keys(FONT_TOKENS), ...Object.keys(FONT_ROLE_TOKENS)],
  },
  {
    title: '굵기',
    kind: 'weight',
    names: [...Object.keys(FONT_WEIGHT_TOKENS), ...Object.keys(WEIGHT_STEP_TOKENS)],
  },
  { title: '자간', kind: 'tracking', names: Object.keys(TRACKING_TOKENS) },
  { title: '모서리 primitive', kind: 'radius', names: Object.keys(RADIUS_STEPS) },
  { title: '모서리 semantic', kind: 'radius', names: Object.keys(RADIUS_TOKENS) },
  { title: '반투명 채움', kind: 'tint', names: Object.keys(TINT_TOKENS) },
  { title: '그림자', kind: 'shadow', names: Object.keys(SHADOW_TOKENS) },
  { title: '선', kind: 'stroke', names: Object.keys(STROKE_TOKENS) },
  { title: 'component', kind: 'component', names: Object.keys(COMPONENT_TOKENS) },
  {
    title: '바탕이 정해진 고정색',
    kind: 'color',
    names: [...Object.keys(PAPER_TOKENS), ...Object.keys(MEDIA_TOKENS)],
  },
  { title: '글자 크기 단계', kind: 'type', names: Object.keys(TYPE_TOKENS) },
  { title: '모서리 역할', kind: 'radius', names: Object.keys(RADIUS_ROLE_TOKENS) },
  { title: '링', kind: 'shadow', names: Object.keys(RING_TOKENS) },
];

/** 토큰 페이지에 그리는 이름 전부. 검사가 DESIGN_TOKENS와 맞대어 빠진 그룹을 찾는다 */
export const TOKEN_PAGE_NAMES: readonly string[] = TOKEN_GROUPS.flatMap((g) => g.names);

function componentSample(name: string): string {
  const v = `var(${name})`;
  if (name.endsWith('-height'))
    return `<span class="ds-box" style="height:${v};width:var(--gestalt-space-8)"></span>`;
  if (name.endsWith('-bg') || name.endsWith('-backdrop'))
    return `<span class="sw" style="background:${v}"></span>`;
  if (name.endsWith('-ring'))
    return `<span class="ds-box" style="outline:${v};outline-offset:var(--gestalt-space-half)"></span>`;
  if (name.endsWith('-shadow')) return `<span class="ds-box" style="box-shadow:${v}"></span>`;
  return '';
}

// 글자 크기 단계는 크기, 줄 높이, 자간, 굵기, 대소문자가 한 그룹에 섞여 있어 이름 끝으로 견본 속성을 고른다
function typeSample(name: string): string {
  const v = `var(${name})`;
  if (name.endsWith('-line'))
    return `<span style="display:inline-block;line-height:${v}">가나다<br>Aa 123</span>`;
  if (name.endsWith('-tracking')) return `<span style="letter-spacing:${v}">가나다 Aa</span>`;
  if (name.endsWith('-weight')) return `<span style="font-weight:${v}">가나다 Aa 123</span>`;
  if (name.endsWith('-case')) return `<span style="text-transform:${v}">label aa</span>`;
  return `<span style="font-size:${v}">가나다 Aa 123</span>`;
}

function tokenSample(kind: SampleKind, name: string): string {
  const v = `var(${name})`;
  switch (kind) {
    case 'space':
      return `<span class="ds-bar" style="width:${v}"></span>`;
    case 'text':
      return `<span style="font-size:${v}">가나다 Aa 123</span>`;
    case 'type':
      return typeSample(name);
    case 'font':
      return `<span style="font-family:${v}">가나다 Aa 0O1l</span>`;
    case 'weight':
      return `<span style="font-weight:${v}">가나다 Aa 123</span>`;
    case 'tracking':
      return `<span style="font-size:var(--gestalt-type-title-size);letter-spacing:${v}">가나다 Aa</span>`;
    case 'tint':
      return name.endsWith('-line')
        ? `<span class="ds-box" style="border:var(--gestalt-stroke-thin) solid ${v}"></span>`
        : `<span class="ds-box" style="background:${v}"></span>`;
    case 'radius':
      return `<span class="ds-box" style="border-radius:${v}"></span>`;
    case 'shadow':
      return `<span class="ds-box" style="box-shadow:${v}"></span>`;
    case 'stroke': {
      const style = name.includes('dash')
        ? `stroke-width:var(--gestalt-stroke-base);stroke-dasharray:${v}`
        : `stroke-width:${v}`;
      return `<svg class="ds-line" viewBox="0 0 32 8" aria-hidden="true"><line x1="0" y1="4" x2="32" y2="4" style="${style}"/></svg>`;
    }
    case 'component':
      return componentSample(name);
    case 'color':
      return `<span class="sw" style="background:${v}"></span>`;
  }
}

function tokenTable(group: (typeof TOKEN_GROUPS)[number]): string {
  const rows = group.names
    .map(
      (n) =>
        `<tr data-token="${esc(n)}"><th scope="row"><code>${esc(n)}</code></th><td><code>${esc(DESIGN_TOKENS[n] ?? '')}</code></td><td>${tokenSample(group.kind, n)}</td></tr>`,
    )
    .join('');
  return `<div class="tbl"><table class="grid"><thead><tr><th scope="col">이름</th><th scope="col">값</th><th scope="col">견본</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

// 그림자 단계는 테마 밝기마다 값이 달라 DESIGN_TOKENS에 없다. 칸의 밝기로 값을 고른다
function shadowToneTable(pane: PaneId): string {
  const tone = paneTheme(PANES.find((p) => p.id === pane)!.background).tone;
  const rows = Object.entries(SHADOW_TONE_TOKENS[tone])
    .map(
      ([name, value]) =>
        `<tr data-shadow-token="${esc(name)}"><th scope="row"><code>${esc(name)}</code></th><td><code>${esc(value)}</code></td><td>${tokenSample('shadow', name)}</td></tr>`,
    )
    .join('');
  return `<div class="tbl"><table class="grid"><thead><tr><th scope="col">이름</th><th scope="col">값</th><th scope="col">견본</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function roleTable(pane: PaneId): string {
  const theme = paneTheme(PANES.find((p) => p.id === pane)!.background);
  const rows = Object.entries(theme.colors)
    .map(
      ([role, value]) =>
        `<tr><th scope="row"><code>${esc(role)}</code></th><td><span class="sw" style="background:var(--gestalt-color-${esc(role)})"></span>${esc(value)}</td></tr>`,
    )
    .join('');
  return `<div class="tbl"><table class="grid"><thead><tr><th scope="col">역할</th><th scope="col">값</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** 옅은 상태 바탕 견본. 검사가 칸마다 하나씩 그려졌는지 본다 */
export const SUBTLE_SAMPLE_IDS = [
  'info',
  'success',
  'warning',
  'danger',
  'accent',
  'active',
] as const;

function subtleSamples(): string {
  const cells = SUBTLE_SAMPLE_IDS.map((id) => {
    if (id === 'active')
      return `<figure class="ds-state" data-subtle="active"><span class="ds-subtle ds-active">진행 중인 작업</span><figcaption>활성: info-subtle, info-fill, shadow-active</figcaption></figure>`;
    return `<figure class="ds-state" data-subtle="${id}"><span class="ds-subtle" style="background:var(--gestalt-color-${id}-subtle)"><span>본문 글자</span><span style="color:var(--gestalt-color-${id}-text)">${id}-text</span></span><figcaption><code>${id}-subtle</code></figcaption></figure>`;
  }).join('');
  return `<div class="ds-states">${cells}</div>`;
}

/** 실행 세션 상태 배지 견본. 표의 키를 칸마다 하나씩 그린다 */
function pipelineBadges(): string {
  const badges = Object.keys(PIPELINE_STATUS_ROLE)
    .map(
      (k) =>
        `<span class="${badgeClass(statusRole(PIPELINE_STATUS_ROLE, k))}" data-pipeline-status="${esc(k)}">${esc(k)}</span>`,
    )
    .join('');
  return `<p class="vs-badges">${badges}</p>`;
}

/** 진행 중 선과 시작 전 선, 진행 중 기호 견본. 칸마다 한 벌씩 그린다 */
function flowSample(): string {
  return `<div class="ds-flow" data-flow-sample><span><span class="vs-activity" aria-hidden="true"></span> 진행 중</span><svg viewBox="0 0 160 24" aria-label="진행 중 선과 시작 전 선"><g class="vs-edge is-active"><line x1="4" y1="12" x2="76" y2="12"/><circle class="vs-edge-dot" cx="40" cy="12" r="3"/></g><g class="vs-edge is-pending"><line x1="84" y1="12" x2="156" y2="12"/></g></svg></div>`;
}

export function tokensPage(): string {
  const groups = TOKEN_GROUPS.map(
    (g) => `<h3>${esc(g.title)}</h3>${pair(() => tokenTable(g))}`,
  ).join('');
  const rules = CONTRAST_RULES.map(
    (r) =>
      `<tr><th scope="row"><code>${esc(r.role)}</code></th><td>${r.on.map((o) => `<code>${esc(o)}</code>`).join(', ')}</td><td>${r.min}:1</td></tr>`,
  ).join('');
  return `<section class="page" id="tokens" data-search="토큰 간격 글자 모서리 그림자 선 component tokens" aria-labelledby="h-tokens">
<h2 id="h-tokens">토큰</h2>
<p class="lede">primitive는 크기나 숫자 단계 이름이고 화면 코드는 semantic 이름만 읽어요. component 토큰은 화면 여럿이 같은 결정을 되풀이하는 자리에만 둬요. 같은 표를 라이트와 다크에 나란히 그려요.</p>
${groups}
<h3>그림자 단계</h3>
<p>테마 밝기마다 값이 달라요. 링은 따로 겹쳐 쓰고 panel과 tab-active는 테두리를 스스로 갖고 있어 링을 겹치지 않아요.</p>
${pair(shadowToneTable)}
<h3>색 역할</h3>
<p>테마마다 해석기가 값을 정해요. CSS 변수는 <code>--gestalt-color-역할</code>이에요.</p>
${pair(roleTable)}
<h3>옅은 상태 바탕</h3>
<p>상태 역할의 <code>-fill</code>을 surface에 14%로 섞고 본문 글자와 <code>-text</code>가 둘 다 4.5:1을 넘을 때까지 2%씩 줄여요. 4%에서도 못 넘으면 바탕을 글자 반대쪽으로 조금 밀어요. 활성 표시는 그림자만 쓰지 않고 info-subtle 바탕과 info-fill 테두리를 같이 써요.</p>
${pair(subtleSamples)}
<h3>실행 상태 배지</h3>
<p>실행 세션과 태스크, 종료 사유를 <code>PIPELINE_STATUS_ROLE</code> 표로 칠해요. 진행 중이면 info, 사람 차례면 warning, 끝나면 success, 멈추면 danger, 아직 안 돌았거나 거뒀으면 neutral이에요.</p>
${pair(pipelineBadges)}
<h3>진행 중 선</h3>
<p>진행 중인 연결은 info-fill 실선에 점 하나가 흐르고 시작 전 대상으로 가는 선만 점선이에요. 계속 도는 요소는 한 화면에 하나라서 여기서는 멈춘 모습으로 그려요. 움직임은 모션 실습의 진행 중 표시 예제에서 볼 수 있어요.</p>
${pair(flowSample)}
<h3>대비 기준</h3>
<p>역할마다 어느 바탕 위에서 몇 대비를 넘어야 하는지예요. 글자는 4.5:1, 도형과 선은 3:1이에요.</p>
<div class="tbl"><table class="grid"><thead><tr><th scope="col">역할</th><th scope="col">바탕</th><th scope="col">기준</th></tr></thead><tbody>${rules}</tbody></table></div>
</section>`;
}

// 컴포넌트 페이지

const STATE_LABEL: Record<ComponentState, string> = {
  default: '기본',
  hover: 'hover',
  focus: '포커스',
  pressed: '눌림',
  selected: '선택',
  open: '열림',
  disabled: '쓸 수 없음',
};

const BADGE_LABEL: Record<StatusRole, string> = {
  neutral: '대기',
  info: '진행',
  success: '완료',
  warning: '주의',
  danger: '실패',
};

const BUTTON_STATE: Record<ComponentState, string> = {
  default: '',
  hover: ' data-demo-hover',
  focus: ' data-demo-focus',
  pressed: ' data-state="on" aria-pressed="true"',
  selected: '',
  open: '',
  disabled: ' data-disabled="" aria-disabled="true"',
};

function stateCell(c: ComponentEntry, state: ComponentState, body: string): string {
  return `<figure class="ds-state" data-component-state="${c.id}:${state}"><figcaption>${STATE_LABEL[state]}</figcaption>${body}</figure>`;
}

const DEMOS: Record<string, (c: ComponentEntry, pane: PaneId) => string> = {
  badge: (c) =>
    stateCell(
      c,
      'default',
      `<span class="ds-states">${(Object.keys(BADGE_LABEL) as StatusRole[])
        .map((r) => `<span class="${badgeClass(r)}">${BADGE_LABEL[r]}</span>`)
        .join('')}</span>`,
    ),
  card: (c) =>
    stateCell(
      c,
      'default',
      `<div class="ds-block"><div class="vs-card">기본 카드</div><div class="vs-card is-accent">강조 카드</div><details class="vs-card"><summary>접기 카드</summary><p>열린 내용</p></details></div>`,
    ) +
    stateCell(
      c,
      'open',
      `<details class="vs-card" open><summary>접기 카드</summary>열린 내용이에요</details>`,
    ),
  table: (c) => {
    const t = (cls: string) =>
      `<table class="vs-table${cls}"><thead><tr><th scope="col">이름</th><th scope="col">상태</th></tr></thead><tbody><tr><td>첫 줄</td><td>완료</td></tr><tr><td>둘째 줄</td><td>대기</td></tr></tbody></table>`;
    return stateCell(
      c,
      'default',
      `<div class="ds-block">${t('')}${t(' is-grid')}${t(' is-compact')}</div>`,
    );
  },
  tabs: (c) => {
    const tabs = (selected: number) =>
      `<div class="vs-tabs" role="tablist" aria-label="예시 탭">${['요약', '원문', '노트']
        .map(
          (l, i) =>
            `<button type="button" role="tab" aria-selected="${i === selected ? 'true' : 'false'}">${l}</button>`,
        )
        .join('')}</div>`;
    return stateCell(c, 'default', tabs(-1)) + stateCell(c, 'selected', tabs(0));
  },
  button: (c) =>
    c.states
      .map((s) =>
        stateCell(
          c,
          s,
          `<span class="ds-states"><button type="button" data-scope="button" data-part="root"${BUTTON_STATE[s]}>버튼</button><button type="button" data-scope="button" data-part="root" data-variant="quiet"${BUTTON_STATE[s]}>조용한 버튼</button></span>`,
        ),
      )
      .join(''),
  'toggle-group': (c) =>
    stateCell(
      c,
      'default',
      toggleGroupHtml('보기', [
        { label: '쪽', pressed: true },
        { label: '글' },
        { label: '둘 다' },
      ]),
    ),
  field: (c, pane) =>
    c.states
      .map((s) => {
        const attr = s === 'disabled' ? ' data-disabled="" disabled' : BUTTON_STATE[s];
        const id = `ds-field-${pane}-${s}`;
        return stateCell(
          c,
          s,
          `<span class="ds-states"><label class="sr-only" for="${id}">예시 입력칸</label><input id="${id}" data-scope="field" data-part="root" placeholder="검색어"${attr}><select data-scope="field" data-part="root" aria-label="예시 선택"${attr}><option>모든 상태</option></select></span>`,
        );
      })
      .join(''),
  disclosure: (c) =>
    stateCell(
      c,
      'default',
      `<div class="ds-block">${disclosureHtml('옮긴 칸 보기', '<p>접힌 내용</p>')}${disclosureHtml('원문 표 보기', '<p>접힌 내용</p>', { quiet: true })}</div>`,
    ) +
    stateCell(c, 'open', disclosureHtml('옮긴 칸 보기', '<p>열린 내용이에요</p>', { open: true })),
  popover: (c) =>
    stateCell(
      c,
      'open',
      `<details data-scope="popover" data-part="root" data-state="open" open><summary data-scope="popover" data-part="trigger" data-variant="button">테마</summary><div data-scope="popover" data-part="content">배경과 강조색을 고르는 자리</div></details>`,
    ),
  dialog: (c, pane) => {
    const id = `ds-dialog-${pane}-title`;
    return stateCell(
      c,
      'open',
      `<div class="ds-backdrop"><dialog data-scope="dialog" data-part="content" data-state="open" open aria-labelledby="${id}"><h4 id="${id}" data-scope="dialog" data-part="label">그림 크게 보기</h4><p>뒷배경은 --gestalt-dialog-backdrop이에요</p><button type="button" data-scope="dialog" data-part="close">닫기</button></dialog></div>`,
    );
  },
  empty: (c) =>
    stateCell(c, 'default', `<p data-scope="empty" data-part="root">아직 열린 PR이 없어요</p>`),
  steps: (c) => {
    // 진행 중 단계의 회전 표시는 문서에서 멈춘 모습으로 그린다. 한 화면에 도는 요소는 하나여야 해서다
    const steps = (focus: boolean) =>
      `<ol data-scope="steps" data-part="root" aria-label="실행 단계"><li data-scope="steps" data-part="item" data-state="done">계획</li><li data-scope="steps" data-part="item" data-state="current" aria-current="step"${focus ? ' tabindex="0" data-demo-focus' : ''}><span class="vs-activity" data-scope="steps" data-part="indicator" aria-hidden="true"></span>실행</li><li data-scope="steps" data-part="item" data-state="current" data-tone="warning">사람 확인</li><li data-scope="steps" data-part="item" data-state="done" data-tone="danger">평가</li><li data-scope="steps" data-part="item" data-state="pending">개선</li></ol>`;
    return stateCell(c, 'default', steps(false)) + stateCell(c, 'focus', steps(true));
  },
  'task-row': (c) => {
    const rows = (focus: boolean) =>
      `<div class="ds-block"><div data-scope="task-row" data-part="root" data-state="inactive"><span data-scope="task-row" data-part="label">토큰 추가</span><span class="${badgeClass('success')}">완료</span><time data-scope="ago" data-part="root" datetime="2026-12-05T02:58:00Z">2분 전</time></div><div data-scope="task-row" data-part="root" data-state="active"${focus ? ' tabindex="0" data-demo-focus' : ''}><span data-scope="task-row" data-part="label">문서 견본</span><span class="${badgeClass('info')}">진행</span><time data-scope="ago" data-part="root" datetime="2026-12-05T03:00:00Z">방금</time></div></div>`;
    return stateCell(c, 'default', rows(false)) + stateCell(c, 'focus', rows(true));
  },
  ago: (c) =>
    stateCell(
      c,
      'default',
      `<span class="ds-states"><time data-scope="ago" data-part="root" datetime="2026-12-05T03:00:00Z">방금</time><time data-scope="ago" data-part="root" datetime="2026-12-05T02:55:00Z">5분 전</time><time data-scope="ago" data-part="root" datetime="2026-12-05T00:00:00Z">3시간 전</time></span>`,
    ),
};

function componentDemo(c: ComponentEntry, pane: PaneId): string {
  const demo = DEMOS[c.id];
  // 견본 함수가 없으면 아무것도 안 그려서 검사가 "페이지에 안 그려짐"으로 잡는다
  if (!demo) return '';
  return `<div class="ds-states" data-component="${c.id}" data-pane="${pane}">${demo(c, pane)}</div>`;
}

function componentSection(c: ComponentEntry): string {
  const origins = c.origins
    .map((o) => `<li>${esc(o.product)} <code>${esc(o.file)}</code></li>`)
    .join('');
  const tokens = componentTokens(c)
    .map((t) => `<li><code>${esc(t)}</code></li>`)
    .join('');
  return `<h3 id="component-${c.id}">${esc(c.name)} <code>${esc(c.selector)}</code></h3>
<p>${esc(c.purpose)}</p>
<dl class="meta"><dt>상태</dt><dd>${c.states.map((s) => STATE_LABEL[s]).join(', ')}</dd>${c.variants.length ? `<dt>변형</dt><dd>${c.variants.map(esc).join(', ')}</dd>` : ''}<dt>읽는 토큰</dt><dd><ul class="chips">${tokens}</ul></dd><dt>쓰는 화면</dt><dd><ul>${origins}</ul></dd></dl>
${pair((pane) => componentDemo(c, pane))}`;
}

export function componentsPage(): string {
  return `<section class="page" id="components" data-search="컴포넌트 배지 카드 표 탭 버튼 입력칸 접기 팝오버 대화상자 단계 작업 행 상대 시간 components" aria-labelledby="h-components">
<h2 id="h-components">컴포넌트</h2>
<p class="lede">제품 화면(영상 요약과 렌즈, 로컬 PR, 컨덕터, 실행 흐름 뷰어)이 같이 쓰는 컴포넌트예요. 상태는 뜻이 맞는 ARIA 속성이 있으면 그걸로, 없으면 is- 클래스로 만들고 hover와 포커스 견본은 같은 규칙을 data 속성에 걸어 정지 화면에 보여요.</p>
${COMPONENTS.map(componentSection).join('\n')}
</section>`;
}
