import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { COLOR_RESOLVER_JS } from '#design-system/theme/color-resolver-js.js';
import {
  ACCENT_PRESETS,
  BACKGROUND_PRESETS,
  COLOR_CATALOG,
  colorCssText,
  contrastRatio,
  resolveColorTheme,
} from '#design-system/theme/color.js';

const SURFACES = ['surface-0', 'surface-1', 'surface-2', 'surface-3'] as const;
const TEXTS = ['text-primary', 'text-secondary', 'text-tertiary', 'text-disabled'] as const;
const LINES = ['line-subtle', 'line-strong'] as const;
const HEX = /^#[0-9A-F]{6}$/;

/** resolver와 따로 쓴 OKLCH 명도. 같은 코드로 재면 계산이 틀려도 테스트가 따라 틀린다 */
function oklabL(hex: string): number {
  const lin = [1, 3, 5].map((o) => {
    const v = parseInt(hex.slice(o, o + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const [r, g, b] = lin as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
}

describe('표면, 텍스트, 테두리 사다리', () => {
  it('배경 여섯 개 모두 표면 4, 텍스트 4, 테두리 2 역할을 유효한 색으로 돌려준다', () => {
    for (const b of BACKGROUND_PRESETS) {
      const { colors } = resolveColorTheme({ background: b.id });
      for (const role of [...SURFACES, ...TEXTS, ...LINES]) {
        expect(colors[role], `${b.id} ${role}`).toMatch(HEX);
      }
    }
  });

  it('surface-0은 배경 color이고 primary와 secondary는 프리셋의 ink와 muted다', () => {
    for (const b of BACKGROUND_PRESETS) {
      const { colors } = resolveColorTheme({ background: b.id });
      expect(colors['surface-0']).toBe(b.color);
      expect(colors['text-primary']).toBe(b.ink);
      expect(colors['text-secondary']).toBe(b.muted);
    }
  });

  it('어두운 배경은 단계가 오를수록 명도가 커지고 밝은 배경은 작아진다', () => {
    for (const b of BACKGROUND_PRESETS) {
      const { colors } = resolveColorTheme({ background: b.id });
      const ls = SURFACES.map((r) => oklabL(colors[r]!));
      for (let i = 1; i < ls.length; i++) {
        if (b.light) expect(ls[i]!, `${b.id} ${i}`).toBeLessThan(ls[i - 1]!);
        else expect(ls[i]!, `${b.id} ${i}`).toBeGreaterThan(ls[i - 1]!);
      }
    }
  });

  it('간격은 기준 사다리의 OKLCH 명도 차이를 따르고 좁혀도 0.3배 밑으로 가지 않는다', () => {
    const base = oklabL(COLOR_CATALOG.ladder.surfaces[0]);
    const want = COLOR_CATALOG.ladder.surfaces.map((c) => oklabL(c) - base);
    for (const b of BACKGROUND_PRESETS) {
      const { colors } = resolveColorTheme({ background: b.id });
      const got = SURFACES.map((r) => Math.abs(oklabL(colors[r]!) - oklabL(b.color)));
      const scale = got[3]! / want[3]!;
      expect(scale, b.id).toBeGreaterThanOrEqual(0.29);
      expect(scale, b.id).toBeLessThanOrEqual(1.02);
      // hex 반올림 때문에 단계마다 0.01 안쪽 오차는 받는다
      for (let i = 1; i < 4; i++)
        expect(Math.abs(got[i]! - want[i]! * scale), `${b.id} ${i}`).toBeLessThan(0.01);
    }
  });

  it('tertiary와 disabled, 두 테두리의 출발값은 기준 사다리의 비율과 간격을 따른다', () => {
    // fit이 최종값을 대비 하한까지 밀어 바꾸므로 비율은 adjustments의 seed로 대조한다
    const ref = COLOR_CATALOG.ladder;
    const L0 = oklabL(ref.surfaces[0]);
    const gap = (c: string) => oklabL(c) - L0;
    const ratio = {
      'text-tertiary': gap(ref.text.tertiary) / gap(ref.text.primary),
      'text-disabled': gap(ref.text.disabled) / gap(ref.text.primary),
    };
    for (const b of BACKGROUND_PRESETS) {
      const theme = resolveColorTheme({ background: b.id });
      const seed = (role: string) => theme.adjustments.find((a) => a.role === role)!.seed;
      const l0 = oklabL(b.color);
      const li = oklabL(b.ink);
      for (const role of ['text-tertiary', 'text-disabled'] as const) {
        expect(
          Math.abs(oklabL(seed(role)) - (l0 + (li - l0) * ratio[role])),
          `${b.id} ${role}`,
        ).toBeLessThan(0.01);
      }
      const dir = b.light ? -1 : 1;
      const scale = Math.abs(oklabL(theme.colors['surface-3']!) - l0) / gap(ref.surfaces[3]);
      const lineAt = (i: 0 | 1) => l0 + dir * gap(ref.lines[i]) * scale;
      expect(
        Math.abs(oklabL(theme.colors['line-subtle']!) - lineAt(0)),
        `${b.id} line-subtle`,
      ).toBeLessThan(0.01);
      expect(Math.abs(oklabL(seed('line-strong')) - lineAt(1)), `${b.id} line-strong`).toBeLessThan(
        0.01,
      );
    }
  });

  it('tertiary와 disabled, line-strong의 최종값은 네 표면 모두에서 대비 하한을 지킨다', () => {
    const floors = {
      'text-tertiary': COLOR_CATALOG.ladder.floors.tertiary,
      'text-disabled': COLOR_CATALOG.ladder.floors.disabled,
      'line-strong': 3,
    };
    for (const b of BACKGROUND_PRESETS) {
      const { colors } = resolveColorTheme({ background: b.id });
      for (const [role, min] of Object.entries(floors)) {
        for (const s of SURFACES) {
          expect(
            contrastRatio(colors[role]!, colors[s]!),
            `${b.id} ${role} ${s}`,
          ).toBeGreaterThanOrEqual(min);
        }
      }
    }
  });

  it('white는 뜬 표면이 line 테두리로 구분된다', () => {
    const { colors } = resolveColorTheme({ background: 'white' });
    const line = oklabL(colors['line-subtle']!);
    for (const r of ['surface-0', 'surface-1', 'surface-2'] as const) {
      expect(oklabL(colors[r]!) - line, r).toBeGreaterThan(0.05);
    }
  });

  it('텍스트는 primary에서 disabled로 갈수록 대비가 줄어든다', () => {
    for (const b of BACKGROUND_PRESETS) {
      const { colors } = resolveColorTheme({ background: b.id });
      const c = TEXTS.map((r) => contrastRatio(colors[r]!, colors['surface-0']!));
      expect(c[0]!, b.id).toBeGreaterThan(c[1]!);
      expect(c[1]!, b.id).toBeGreaterThanOrEqual(c[2]!);
      expect(c[2]!, b.id).toBeGreaterThan(c[3]!);
    }
  });

  it('기존 역할 이름은 사다리 값을 그대로 가리킨다', () => {
    for (const b of BACKGROUND_PRESETS) {
      const { colors } = resolveColorTheme({ background: b.id });
      expect(colors.background).toBe(colors['surface-0']);
      expect(colors.surface).toBe(colors['surface-1']);
      expect(colors['surface-raised']).toBe(colors['surface-2']);
      expect(colors.text).toBe(colors['text-primary']);
      expect(colors['text-muted']).toBe(colors['text-secondary']);
      expect(colors.border).toBe(colors['line-subtle']);
      expect(colors['border-strong']).toBe(colors['line-strong']);
    }
  });

  it('배경 프리셋에 사다리용 필드를 더하지 않는다', () => {
    for (const b of BACKGROUND_PRESETS) {
      expect(Object.keys(b).sort()).toEqual(
        ['color', 'id', 'ink', 'light', 'line', 'muted', 'name', 'panel'].sort(),
      );
    }
  });
});

describe('Node 해석과 브라우저 런타임의 일치', () => {
  // color.ts는 같은 문자열을 new Function으로 실행한다. 여기서는 별도 vm 문맥에 JSON으로 옮긴 카탈로그를 넣어
  // 브라우저에서 도는 꼴(문자열과 직렬화한 카탈로그)을 그대로 만든다
  const browser = runInNewContext(
    `${COLOR_RESOLVER_JS}\ngestaltColorSystem(${JSON.stringify(COLOR_CATALOG)});`,
  ) as {
    resolve(sel: { background: string; accent: string }): { colors: Record<string, string> };
    cssText(t: unknown): string;
  };

  it('배경 6개와 강조색 전체 조합에서 모든 역할이 같은 값이다', () => {
    let n = 0;
    for (const b of BACKGROUND_PRESETS) {
      for (const a of ACCENT_PRESETS) {
        const node = resolveColorTheme({ background: b.id, accent: a.id });
        const web = browser.resolve({ background: b.id, accent: a.id });
        expect(JSON.parse(JSON.stringify(web.colors)), `${b.id}/${a.id}`).toEqual(node.colors);
        expect(browser.cssText(web)).toBe(colorCssText(node));
        n++;
      }
    }
    expect(n).toBe(BACKGROUND_PRESETS.length * ACCENT_PRESETS.length);
  });
});
