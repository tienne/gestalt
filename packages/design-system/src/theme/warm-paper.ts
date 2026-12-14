import { COLOR_RESOLVER_JS } from './color-resolver-js.js';
import {
  COLOR_CATALOG,
  contrastRatio,
  type AccentPreset,
  type BackgroundPreset,
  type ResolvedTheme,
} from './color.js';
import { round2 } from '../visual/round.js';

/**
 * 종이 톤 테마 변형. 라이트는 크림색 종이 바탕, 다크는 따뜻한 먹색 바탕이고 제목 표식과 강조는 주황 계열이다.
 * 룩은 Bento(MIT, lhz56/bento)의 화면을 참고해 색을 골랐고 코드는 옮기지 않았다.
 *
 * 기본 카탈로그(COLOR_CATALOG)에 배경 프리셋으로 넣지 않고 따로 둔다. 넣으면 영상 요약과 읽기 렌즈의 테마 선택기에
 * 항목이 늘고 부트 스크립트에 실리는 카탈로그 바이트가 바뀐다. 쓰는 화면이 warmPaperThemeCss()를 직접 깔아야 켜진다.
 * 색 역할 해석은 기본 테마와 같은 COLOR_RESOLVER_JS가 하므로 표면 사다리와 대비 보정 규칙이 그대로 적용된다
 */

export const WARM_PAPER_BACKGROUNDS = {
  light: {
    id: 'cream',
    name: '크림',
    color: '#FBF8F3',
    panel: '#FFFDFA',
    ink: '#1F1B16',
    muted: '#4F4841',
    line: '#DDD3C5',
    light: true,
  },
  dark: {
    id: 'dusk',
    name: '먹',
    color: '#18171B',
    panel: '#1D1C21',
    ink: '#F3EFE9',
    muted: '#CFC8BF',
    line: '#3A3740',
    light: false,
  },
} as const satisfies Record<'light' | 'dark', BackgroundPreset>;

export const WARM_PAPER_ACCENT = {
  id: 'ember',
  name: '엠버',
  dark: '#FF8A5B',
  light: '#BD4218',
  lightFill: '#E0552A',
} as const satisfies AccentPreset;

export type WarmPaperTone = keyof typeof WARM_PAPER_BACKGROUNDS;

/**
 * 파일 역할 다섯 가지의 색. 트리맵 타일, 도넛 조각, 구조 카드 띠처럼 역할을 색으로 가르는 자리가 읽는다.
 * 채움은 이 색을 표면과 섞어 옅게 만들고 선과 글자는 그대로 쓴다. 두 톤 모두 surface-0 위에서 3:1을 넘는다
 */
export const WARM_PAPER_ROLE_COLORS = {
  screen: { light: '#BD4218', dark: '#FF8A5B' },
  door: { light: '#2362B5', dark: '#6AAEFF' },
  brain: { light: '#6347E0', dark: '#A58BFF' },
  memory: { light: '#0B7354', dark: '#3FD1A3' },
  backstage: { light: '#7A6F63', dark: '#A09AA7' },
} as const;

export type WarmPaperRole = keyof typeof WARM_PAPER_ROLE_COLORS;
export const WARM_PAPER_ROLES = Object.keys(WARM_PAPER_ROLE_COLORS) as WarmPaperRole[];

export const warmPaperRoleVar = (role: WarmPaperRole): string => `--gestalt-color-role-${role}`;

const CATALOG = {
  ...COLOR_CATALOG,
  defaults: { background: WARM_PAPER_BACKGROUNDS.light.id, accent: WARM_PAPER_ACCENT.id },
  backgrounds: [WARM_PAPER_BACKGROUNDS.light, WARM_PAPER_BACKGROUNDS.dark],
  accents: [WARM_PAPER_ACCENT],
};

const api = new Function('catalog', `${COLOR_RESOLVER_JS}\nreturn gestaltColorSystem(catalog);`)(
  CATALOG,
) as { resolve(sel: { background: string }): ResolvedTheme; cssText(t: ResolvedTheme): string };

/** 톤 하나의 색 역할. 기본 테마와 같은 역할 이름(`surface-0`, `text-primary` …)을 돌려준다 */
export function resolveWarmPaperTheme(tone: WarmPaperTone): ResolvedTheme {
  return api.resolve({ background: WARM_PAPER_BACKGROUNDS[tone].id });
}

/**
 * 기본 역할 밖에 이 변형이 더 까는 색.
 * sheet는 캔버스 위에 올린 종이 카드 바탕이다. 사다리의 surface-1은 밝은 톤에서 캔버스보다 어두워지는데
 * 종이 톤은 카드가 캔버스보다 한 톤 밝아야 종이를 겹친 것처럼 보여서 배경 프리셋의 panel을 따로 싣는다.
 * mark는 섹션 머리표와 제목 안 강조 단어 글자색이다. 누르는 자리의 강조색(accent)과 색상은 같지만 장식 글자라 이름을 나눴다.
 * mark-subtle은 그 표식 뒤 옅은 바탕이다
 */
export function warmPaperExtraVars(tone: WarmPaperTone): Record<string, string> {
  const t = resolveWarmPaperTheme(tone);
  const out: Record<string, string> = {
    '--gestalt-color-sheet': WARM_PAPER_BACKGROUNDS[tone].panel,
    '--gestalt-color-mark': tone === 'light' ? WARM_PAPER_ACCENT.light : WARM_PAPER_ACCENT.dark,
    '--gestalt-color-mark-subtle': t.colors['accent-subtle']!,
  };
  for (const role of WARM_PAPER_ROLES)
    out[warmPaperRoleVar(role)] = WARM_PAPER_ROLE_COLORS[role][tone];
  return out;
}

function block(tone: WarmPaperTone): string {
  const extra = Object.entries(warmPaperExtraVars(tone))
    .map(([k, v]) => `${k}:${v}`)
    .join(';');
  return `color-scheme:${tone};${api.cssText(resolveWarmPaperTheme(tone))};${extra}`;
}

let cssCache: string | undefined;

/**
 * 종이 톤을 켜는 CSS. 기본 테마 CSS(digestThemeCss 등) 뒤에 실어야 같은 변수를 덮는다.
 * OS 설정을 따르고 html의 data-theme이 있으면 그걸 따른다. 선택자 구조는 digestThemeCss와 같다
 */
export function warmPaperThemeCss(): string {
  cssCache ??=
    `:root{${block('light')}}` +
    `@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${block('dark')}}}` +
    `:root[data-theme="dark"]{${block('dark')}}`;
  return cssCache;
}

export interface WarmPaperContrastCheck {
  tone: WarmPaperTone;
  name: string;
  ratio: number;
  min: number;
}

/**
 * 캔버스(surface-0)와 종이 카드(sheet) 위 대비. 본문 글자와 mark는 4.5:1, 역할 색은 선과 도형이라 3:1이 하한이다
 */
export function checkWarmPaperContrast(): WarmPaperContrastCheck[] {
  const out: WarmPaperContrastCheck[] = [];
  for (const tone of ['light', 'dark'] as const) {
    const t = resolveWarmPaperTheme(tone);
    const extra = warmPaperExtraVars(tone);
    const fg: [string, string, number][] = [
      ['text-primary', t.colors['text-primary']!, 4.5],
      ['text-secondary', t.colors['text-secondary']!, 4.5],
      ['text-tertiary', t.colors['text-tertiary']!, 4.5],
      ['mark', extra['--gestalt-color-mark']!, 4.5],
      ...WARM_PAPER_ROLES.map((r): [string, string, number] => [
        `role-${r}`,
        extra[warmPaperRoleVar(r)]!,
        3,
      ]),
    ];
    const surfaces: [string, string][] = [
      ['surface-0', t.colors['surface-0']!],
      ['sheet', extra['--gestalt-color-sheet']!],
    ];
    for (const [sName, bg] of surfaces)
      for (const [name, color, min] of fg)
        out.push({
          tone,
          name: `${name} on ${sName}`,
          ratio: round2(contrastRatio(color, bg)),
          min,
        });
  }
  return out;
}
