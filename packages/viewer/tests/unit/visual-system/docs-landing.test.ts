import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Window } from 'happy-dom';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ACCENT_PRESETS,
  BACKGROUND_PRESETS,
  DEFAULT_THEME,
  resolveColorTheme,
} from '#design-system/theme/color.js';
import { checkAllThemes } from '#design-system/visual/contrast.js';
import { CATALOG } from '#design-system/visual/catalog.js';
import { buildDocsSite } from '#viewer/visual-system/docs-site.js';
import {
  LANDING_CSS,
  LANDING_LAYERS,
  backgroundReports,
  landingPage,
} from '#viewer/visual-system/docs-landing.js';

const site = buildDocsSite();
const sum = checkAllThemes();
const page = landingPage(sum);
const repoRoot = resolve(import.meta.dirname, '../../../../../');

/** 여는 표시부터 그다음 닫는 표시까지 자른다. 못 찾으면 빈 문자열이라 뒤 검사가 실패한다 */
function slice(html: string, open: string, close: string): string {
  const start = html.indexOf(open);
  if (start < 0) return '';
  const end = html.indexOf(close, start);
  return end < 0 ? '' : html.slice(start, end);
}

/** 통계 카드 하나를 값부터 다음 카드 값 앞까지 자른다 */
function statCard(value: string): string {
  return slice(page, `vs-stat-v">${value}<small>개</small>`, '</span>');
}

describe('랜딩 쇼케이스', () => {
  it('사이드 내비와 페이지 목록에 들어간다', () => {
    expect(site.renderedIds).toContain('landing');
    expect(site.html).toContain('<li><a href="#landing">랜딩 쇼케이스</a></li>');
    expect(site.renderedIds.indexOf('landing')).toBe(site.renderedIds.indexOf('overview') + 1);
  });

  it('랜딩 안 링크가 전부 사이트에 있는 페이지로 간다', () => {
    // 해시 라우터는 .page가 아닌 id를 개요로 돌려보내서 섹션 앵커를 쓰면 엉뚱한 데로 간다
    const targets = [...page.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]!);
    expect(targets.length).toBeGreaterThan(0);
    for (const id of targets) expect(site.renderedIds).toContain(id);
  });

  it('시각화 칸 숫자는 빌드 때 계산한 실제 값이 제자리에 들어간다', () => {
    expect(statCard(String(sum.themes))).toContain(`배경 ${BACKGROUND_PRESETS.length}개와`);
    expect(statCard(sum.checks.toLocaleString('ko-KR'))).toContain(
      `전체 테마 대비 검사, 실패 ${sum.failures.length}개`,
    );
    expect(statCard(String(CATALOG.length))).toContain('카탈로그의 시각화 항목');

    const perBg = backgroundReports(sum);
    const roles = perBg.reduce((t, b) => t + b.roles, 0);
    const kept = roles - perBg.reduce((t, b) => t + b.adjustedRoles, 0);
    expect(page).toContain(`${kept.toLocaleString('en-US')} / ${roles.toLocaleString('en-US')}`);

    const matrix = slice(page, 'data-vs="status-matrix"', '</tbody>');
    expect(matrix.split('<th scope="row">').length - 1).toBe(BACKGROUND_PRESETS.length);
  });

  it('대비 실패를 테마 id로 골라 그 배경 줄에만 센다', () => {
    // 지금 실제 실패는 0건이라 실제 요약으로는 id 대조가 어긋나도 통과한다. 가짜 실패 하나로 본다
    const bg = BACKGROUND_PRESETS[0]!.id;
    const id = resolveColorTheme({ background: bg, accent: ACCENT_PRESETS[0]!.id }).id;
    const fake = { ...sum, failures: [{ id, role: 'x', on: 'y', ratio: 1, min: 4.5 }] };
    const perBg = backgroundReports(fake);
    expect(perBg.map((b) => b.failures)).toEqual(
      BACKGROUND_PRESETS.map((_, i) => (i === 0 ? 1 : 0)),
    );
    expect(perBg.reduce((t, b) => t + b.failures, 0)).toBe(1);
  });

  it('지어낸 숫자 칸마다 그 자리에 예시라고 적는다', () => {
    expect(slice(page, 'class="lp-term"', '</header>')).toContain(
      'class="lp-note">예시 출력이에요',
    );
    expect(slice(page, 'class="lp-panel"', 'data-vs="layer-stack"')).toContain(
      'class="lp-note">작업 이름과 시간은 예시예요',
    );
  });

  it('단계 띠는 현재 단계를 하나만 그린다', () => {
    expect(page.split('data-state="current" aria-current="step"').length - 1).toBe(1);
  });

  it('패키지 층 이름은 레포에 실제로 있는 디렉토리다', () => {
    const packagesDir = join(repoRoot, 'packages');
    const groupSrcs = readdirSync(packagesDir).map((p) => join(packagesDir, p, 'src'));
    for (const layer of LANDING_LAYERS) {
      for (const name of layer.value.split(', ')) {
        const found =
          existsSync(join(repoRoot, 'src', name)) ||
          existsSync(join(packagesDir, name)) ||
          groupSrcs.some((dir) => existsSync(join(dir, name)));
        expect(found, `${layer.name}의 ${name}`).toBe(true);
      }
    }
  });

  it('테마 색을 따로 깔지 않는다', () => {
    expect(LANDING_CSS).not.toMatch(/data-gestalt-background=/);
    expect(LANDING_CSS).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(LANDING_CSS).not.toMatch(/(rgb|hsl|oklch|color-mix)\(/);
    expect(LANDING_CSS).not.toMatch(/--gestalt-color-[\w-]+\s*:/);
  });
});

describe('사이트 테마 선택기와 랜딩 배경 버튼', () => {
  const windows: Window[] = [];
  afterEach(async () => {
    for (const w of windows.splice(0)) await w.happyDOM.close();
  });

  type ThemeApi = { set(part: { background?: string; accent?: string }): void };

  // 스텁 없이 사이트 전체를 띄워 테마 런타임, 사이트 스크립트, 랜딩 스크립트가 실제 순서대로 돌게 한다.
  // 창마다 localStorage가 따로라 앞 테스트가 고른 테마가 남지 않는다
  function mount() {
    const window = new Window({
      url: 'https://viewer.example/',
      settings: {
        enableJavaScriptEvaluation: true,
        suppressInsecureJavaScriptEnvironmentWarning: true,
      },
    });
    windows.push(window);
    window.document.write(site.html);
    const doc = window.document;
    const theme = (window as unknown as { gestaltTheme: ThemeApi }).gestaltTheme;
    const checked = (name: string) =>
      [...doc.querySelectorAll(`input[name=${name}]`)]
        .filter((i) => (i as unknown as { checked: boolean }).checked)
        .map((i) => i.getAttribute('value'));
    const now = () => doc.getElementById('theme-now')?.textContent ?? '';
    return { window, doc, theme, checked, now };
  }

  const otherBg = BACKGROUND_PRESETS.find((b) => b.id !== DEFAULT_THEME.background)!.id;
  const otherAc = ACCENT_PRESETS.find((a) => a.id !== DEFAULT_THEME.accent)!.id;

  it('기본값이 아닌 배경으로 바꾸면 그 배경만 고른 상태가 되고 기본값 표시가 빠진다', () => {
    const { theme, checked, now } = mount();
    expect(now()).toContain('(기본값)');
    theme.set({ background: otherBg });
    expect(checked('bg')).toEqual([otherBg]);
    expect(now()).toContain(otherBg);
    expect(now()).not.toContain('(기본값)');
  });

  it('초기화를 누르면 기본 테마와 기본값 표시로 돌아온다', () => {
    const { doc, theme, checked, now } = mount();
    theme.set({ background: otherBg, accent: otherAc });
    (doc.getElementById('theme-reset') as unknown as { click(): void }).click();
    expect(checked('bg')).toEqual([DEFAULT_THEME.background]);
    expect(checked('ac')).toEqual([DEFAULT_THEME.accent]);
    expect(now()).toContain('(기본값)');
  });

  it('강조색 라디오를 바꾸면 현재 테마 문구에 그 강조색이 들어간다', () => {
    const { window, doc, checked, now } = mount();
    const input = doc.querySelector(`input[name=ac][value="${otherAc}"]`) as unknown as {
      checked: boolean;
      dispatchEvent(e: unknown): void;
    };
    input.checked = true;
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
    expect(checked('ac')).toEqual([otherAc]);
    expect(now()).toContain(otherAc);
  });

  it('랜딩 배경 버튼을 누르면 사이트 선택기와 버튼 눌림 상태가 같이 바뀐다', () => {
    const { doc, checked } = mount();
    const btn = doc.querySelector(`.lp-bg-switch button[data-lp-bg="${otherBg}"]`);
    (btn as unknown as { click(): void }).click();
    expect(checked('bg')).toEqual([otherBg]);
    const btns = [...doc.querySelectorAll('.lp-bg-switch button[data-lp-bg]')];
    expect(btns.length).toBe(BACKGROUND_PRESETS.length);
    for (const b of btns) {
      const on = b.getAttribute('data-lp-bg') === otherBg;
      expect(b.getAttribute('aria-pressed')).toBe(String(on));
      expect(b.getAttribute('data-state')).toBe(on ? 'on' : 'off');
    }
  });
});
