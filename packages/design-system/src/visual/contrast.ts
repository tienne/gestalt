import {
  ACCENT_PRESETS,
  BACKGROUND_PRESETS,
  COLOR_CATALOG,
  contrastRatio,
  resolveColorTheme,
  type ResolvedTheme,
} from '../theme/color.js';
import { CATEGORY_COLORS, categoryOnFill } from '../theme/category.js';

/**
 * 색 역할마다 어느 표면 위에서 몇 대비를 넘어야 하는지. 글자는 4.5:1, 도형과 차트 계열은 3:1(WCAG 1.4.3, 1.4.11).
 * 표면 위 역할은 surface-0~3 네 단계 전부에서 잰다. 어느 단계에 올려도 읽혀야 해서다.
 * tertiary와 disabled 하한은 COLOR_CATALOG.ladder.floors에서 읽는다.
 * line-subtle은 장식용 구분이라 대비 기준을 두지 않는다. 구분이 필요한 자리는 line-strong(3:1)이나 표면 차이, 라벨로 잡는다.
 * 옛 이름(text, text-muted, border-strong 등)은 사다리 값과 같아서 따로 재지 않는다.
 */
export interface ContrastRule {
  role: string;
  on: string[];
  min: number;
}

const STATUS = ['success', 'warning', 'danger', 'info'] as const;
const DIFF = ['added', 'removed', 'changed'] as const;
// accent는 STATUS에 없지만 옅은 바탕은 같은 규칙을 받는다.
const SUBTLE = [...STATUS, 'accent'] as const;
const SURFACES = ['surface-0', 'surface-1', 'surface-2', 'surface-3'];
const FLOORS = COLOR_CATALOG.ladder.floors;

export const CONTRAST_RULES: ContrastRule[] = [
  { role: 'text-primary', on: SURFACES, min: 4.5 },
  { role: 'text-secondary', on: SURFACES, min: 4.5 },
  { role: 'text-tertiary', on: SURFACES, min: FLOORS.tertiary },
  { role: 'text-disabled', on: SURFACES, min: FLOORS.disabled },
  { role: 'line-strong', on: SURFACES, min: 3 },
  { role: 'focus', on: SURFACES, min: 3 },
  { role: 'accent-text', on: SURFACES, min: 4.5 },
  { role: 'accent-fill', on: SURFACES, min: 3 },
  { role: 'on-accent', on: ['accent-fill'], min: 4.5 },
  { role: 'text', on: ['highlight'], min: 4.5 },
  ...STATUS.flatMap((s): ContrastRule[] => [
    { role: `${s}-text`, on: SURFACES, min: 4.5 },
    { role: `${s}-fill`, on: SURFACES, min: 3 },
    { role: `on-${s}`, on: [`${s}-fill`], min: 4.5 },
  ]),
  ...SUBTLE.flatMap((s): ContrastRule[] => [
    { role: 'text', on: [`${s}-subtle`], min: 4.5 },
    { role: `${s}-text`, on: [`${s}-subtle`], min: 4.5 },
  ]),
  ...DIFF.flatMap((d): ContrastRule[] => [
    { role: 'text', on: [`diff-${d}-bg`], min: 4.5 },
    { role: `diff-${d}-text`, on: [`diff-${d}-bg`], min: 3 },
  ]),
  ...[1, 2, 3, 4, 5, 6].map(
    (n): ContrastRule => ({
      role: `series-${n}`,
      on: SURFACES,
      min: 3,
    }),
  ),
];

export interface ContrastCheck {
  role: string;
  on: string;
  min: number;
  ratio: number;
  pass: boolean;
}

export interface ThemeContrastReport {
  id: string;
  tone: ResolvedTheme['tone'];
  checks: ContrastCheck[];
  failures: ContrastCheck[];
  adjusted: number;
}

export function checkThemeContrast(theme: ResolvedTheme): ThemeContrastReport {
  const checks: ContrastCheck[] = [];
  for (const rule of CONTRAST_RULES) {
    const fg = theme.colors[rule.role];
    for (const on of rule.on) {
      const bg = theme.colors[on];
      if (!fg || !bg) {
        checks.push({ role: rule.role, on, min: rule.min, ratio: 0, pass: false });
        continue;
      }
      const raw = contrastRatio(fg, bg);
      // 반올림한 값으로 판정하면 4.495가 4.5로 올라 통과한다. 문서 사이트 스크립트와 같은 기준으로 원값을 본다
      const ratio = Math.round(raw * 100) / 100;
      checks.push({ role: rule.role, on, min: rule.min, ratio, pass: raw >= rule.min - 1e-9 });
    }
  }
  return {
    id: theme.id,
    tone: theme.tone,
    checks,
    failures: checks.filter((c) => !c.pass),
    adjusted: theme.adjustments.filter((a) => a.seed !== a.value).length,
  };
}

export interface CatalogContrastSummary {
  themes: number;
  checks: number;
  failures: { id: string; role: string; on: string; ratio: number; min: number }[];
  adjustedRoles: number;
}

/** 배경 6개 × 강조색 34개 전체를 해석하고 역할별 대비를 확인한다 */
export function checkAllThemes(): CatalogContrastSummary {
  const failures: CatalogContrastSummary['failures'] = [];
  let checks = 0;
  let adjustedRoles = 0;
  let themes = 0;
  for (const bg of BACKGROUND_PRESETS) {
    for (const ac of ACCENT_PRESETS) {
      const report = checkThemeContrast(resolveColorTheme({ background: bg.id, accent: ac.id }));
      themes++;
      checks += report.checks.length;
      adjustedRoles += report.adjusted;
      for (const f of report.failures)
        failures.push({ id: report.id, role: f.role, on: f.on, ratio: f.ratio, min: f.min });
    }
  }
  return { themes, checks, failures, adjustedRoles };
}

/**
 * 범주색 대비 기준. text는 노드 아이콘과 선에 쓰는 도형 색이라 3:1, 브릭 위 글자는 4.5:1이다.
 * 범주색은 해석기 밖 고정값이라 CONTRAST_RULES 대신 배경 6개의 바탕과 면 위에서 따로 잰다.
 * 구조도 노드는 surface-0과 surface-1 위에만 올라간다. surface-2와 3 위에서는 밝은 배경 몇 곳이 3:1 밑이라 그 자리에 범주색을 쓰지 않는다
 */
export const CATEGORY_CONTRAST = { text: 3, onFill: 4.5 } as const;

export interface CategoryContrastFailure {
  category: string;
  part: 'text' | 'on-fill';
  on: string;
  ratio: number;
  min: number;
}

export function checkCategoryContrast(): CategoryContrastFailure[] {
  const failures: CategoryContrastFailure[] = [];
  for (const bg of BACKGROUND_PRESETS) {
    const { tone, colors } = resolveColorTheme({ background: bg.id });
    for (const [i, c] of CATEGORY_COLORS.entries()) {
      for (const on of ['background', 'surface'] as const) {
        const ratio = contrastRatio(c[tone], colors[on]!);
        if (ratio < CATEGORY_CONTRAST.text - 1e-9)
          failures.push({
            category: `${i + 1} ${c.name}`,
            part: 'text',
            on: `${bg.id} ${on}`,
            ratio: Math.round(ratio * 100) / 100,
            min: CATEGORY_CONTRAST.text,
          });
      }
    }
  }
  for (const [i, c] of CATEGORY_COLORS.entries()) {
    const ratio = contrastRatio(categoryOnFill(i + 1), c.fill);
    if (ratio < CATEGORY_CONTRAST.onFill - 1e-9)
      failures.push({
        category: `${i + 1} ${c.name}`,
        part: 'on-fill',
        on: 'fill',
        ratio: Math.round(ratio * 100) / 100,
        min: CATEGORY_CONTRAST.onFill,
      });
  }
  return failures;
}
