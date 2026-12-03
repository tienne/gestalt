import { onFillColor } from './color.js';

/**
 * 범주색. "이 노드가 어떤 종류인지"를 알리는 색이라 상태색과 다른 묶음이다.
 * 구조도는 204벌 테마를 다 쓰지 않는다. 해석기에 넣으면 정적 HTML마다 실리는 부트 스크립트가 커지므로 라이트, 다크 두 벌 고정값으로 둔다.
 *
 * text는 화면 테마에 따라 라이트 값과 다크 값이 갈린다. 노드 아이콘, 칩 바탕 틴트, 선에 쓴다.
 * fill은 흰 글자를 올리는 진한 면이라 두 테마가 같은 값이다. 제품 브릭이 쓴다. on-fill은 해석기 onFill 규칙으로 고른다.
 */
export interface CategoryColor {
  name: string;
  light: string;
  dark: string;
  fill: string;
}

// 라이트 값 여덟 개(step, state, api, client-endpoint, workflow, build, deploy-target, bucket)는 흰 면 위 3:1에 못 미쳐서
// 원래 색에 검정을 기준을 넘는 데까지만 섞었다. 700 단계로 통째로 내리면 같은 팩의 다른 종류와 색이 겹친다
// 번호는 render-classes, web-product, harness 순으로 처음 나온 차례다. 번호가 곧 토큰 이름이라 중간에 끼우지 않고 뒤에 붙인다
export const CATEGORY_COLORS: readonly CategoryColor[] = [
  { name: 'actor', light: '#b45309', dark: '#fbbf24', fill: '#92400e' },
  { name: 'client', light: '#4f46e5', dark: '#818cf8', fill: '#4f46e5' },
  { name: 'service', light: '#2563eb', dark: '#60a5fa', fill: '#2563eb' },
  { name: 'gateway', light: '#475569', dark: '#94a3b8', fill: '#475569' },
  { name: 'store', light: '#dc2626', dark: '#f87171', fill: '#dc2626' },
  { name: 'queue', light: '#0f766e', dark: '#5eead4', fill: '#0f766e' },
  { name: 'external', light: '#57534e', dark: '#a8a29e', fill: '#57534e' },
  { name: 'infra', light: '#9333ea', dark: '#c084fc', fill: '#9333ea' },
  { name: 'step', light: '#0888a7', dark: '#22d3ee', fill: '#0e7490' },
  { name: 'state', light: '#568b0b', dark: '#a3e635', fill: '#4d7c0f' },
  { name: 'document', light: '#c026d3', dark: '#e879f9', fill: '#a21caf' },
  { name: 'remote', light: '#0369a1', dark: '#7dd3fc', fill: '#0369a1' },
  { name: 'api', light: '#058d63', dark: '#34d399', fill: '#047857' },
  { name: 'server', light: '#7c3aed', dark: '#a78bfa', fill: '#6d28d9' },
  { name: 'client-endpoint', light: '#bb6605', dark: '#fbbf24', fill: '#b45309' },
  { name: 'datastore', light: '#be123c', dark: '#fb7185', fill: '#be123c' },
  { name: 'workflow', light: '#0283c5', dark: '#38bdf8', fill: '#0369a1' },
  { name: 'build', light: '#0c8b80', dark: '#2dd4bf', fill: '#0f766e' },
  { name: 'deploy-target', light: '#d7510b', dark: '#fb923c', fill: '#c2410c' },
  { name: 'domain', light: '#db2777', dark: '#f472b6', fill: '#be185d' },
  { name: 'cdn', light: '#4338ca', dark: '#a5b4fc', fill: '#4338ca' },
  { name: 'bucket', light: '#138f41', dark: '#4ade80', fill: '#15803d' },
  { name: 'ai-client', light: '#a16207', dark: '#facc15', fill: '#a16207' },
  { name: 'mcp', light: '#047857', dark: '#6ee7b7', fill: '#047857' },
] as const;

/** 범주 번호(1부터). 번호가 토큰 이름에 들어간다 */
export type CategoryId = number;

/** 팩이 범주를 이름으로 가리키는 표. 값은 CATEGORY_COLORS 순서와 같다 */
export const CATEGORY = {
  actor: 1,
  client: 2,
  service: 3,
  gateway: 4,
  store: 5,
  queue: 6,
  external: 7,
  infra: 8,
  step: 9,
  state: 10,
  document: 11,
  remote: 12,
  api: 13,
  server: 14,
  'client-endpoint': 15,
  datastore: 16,
  workflow: 17,
  build: 18,
  'deploy-target': 19,
  domain: 20,
  cdn: 21,
  bucket: 22,
  'ai-client': 23,
  mcp: 24,
} as const satisfies Record<string, CategoryId>;

/**
 * 제품 브릭이 차례로 쓰는 범주. 예전 PRODUCT_PALETTE와 같은 면 색이 나오도록 색상이 가까운 범주를 골랐다.
 * 제품이 이보다 많으면 처음부터 다시 돈다
 */
export const PRODUCT_CATEGORY_ORDER: readonly CategoryId[] = [
  CATEGORY.queue,
  CATEGORY['deploy-target'],
  CATEGORY.domain,
  CATEGORY.remote,
  CATEGORY.state,
  CATEGORY.actor,
  CATEGORY.server,
  CATEGORY.gateway,
];

export const categoryVar = (id: CategoryId, part: 'text' | 'fill' | 'on-fill'): string =>
  `--gestalt-color-category-${id}-${part}`;

function categoryAt(id: CategoryId): CategoryColor {
  const c = CATEGORY_COLORS[id - 1];
  if (!c) throw new Error(`범주색 ${id}번이 없다 (1~${CATEGORY_COLORS.length})`);
  return c;
}

export const categoryText = (id: CategoryId, theme: 'light' | 'dark'): string =>
  categoryAt(id)[theme];

export const categoryFill = (id: CategoryId): string => categoryAt(id).fill;

export const categoryOnFill = (id: CategoryId): string => onFillColor(categoryAt(id).fill);

/**
 * 선언 블록 안에 넣을 `name:value;` 문자열. 라이트는 text, fill, on-fill을 다 깔고
 * 다크는 바뀌는 text만 덮는다
 */
export function categoryCssVars(theme: 'light' | 'dark'): string {
  return CATEGORY_COLORS.map((c, i) => {
    const id = i + 1;
    const text = `${categoryVar(id, 'text')}:${c[theme]};`;
    if (theme === 'dark') return text;
    return `${text}${categoryVar(id, 'fill')}:${c.fill};${categoryVar(id, 'on-fill')}:${onFillColor(c.fill)};`;
  }).join('');
}
