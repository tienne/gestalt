import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Window } from 'happy-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { BACKGROUND_PRESETS } from '#design-system/theme/color.js';
import { checkAllThemes } from '#design-system/visual/contrast.js';
import { CATALOG } from '#design-system/visual/catalog.js';
import { buildDocsSite } from '#viewer/visual-system/docs-site.js';
import {
  LANDING_CSS,
  LANDING_JS,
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

  it('배경별 대비 실패를 더하면 전체 검사의 실패 수와 같다', () => {
    const perBg = backgroundReports(sum);
    expect(perBg.reduce((t, b) => t + b.failures, 0)).toBe(sum.failures.length);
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

describe('랜딩 배경 버튼', () => {
  const windows: Window[] = [];
  afterEach(async () => {
    for (const w of windows.splice(0)) await w.happyDOM.close();
  });

  function mount() {
    const window = new Window({
      url: 'https://viewer.example/',
      settings: {
        enableJavaScriptEvaluation: true,
        suppressInsecureJavaScriptEnvironmentWarning: true,
      },
    });
    windows.push(window);
    const calls: unknown[] = [];
    (window as unknown as { gestaltTheme: unknown }).gestaltTheme = {
      set: (part: unknown) => {
        calls.push(part);
      },
    };
    window.document.write(`<!doctype html><body>${page}</body>`);
    window.eval(LANDING_JS);
    return { window, calls };
  }

  it('gestalt-theme 이벤트를 받으면 지금 배경 버튼만 눌림으로 바꾼다', () => {
    const { window } = mount();
    const target = BACKGROUND_PRESETS[BACKGROUND_PRESETS.length - 1]!.id;
    window.document.documentElement.setAttribute('data-gestalt-background', target);
    window.document.dispatchEvent(new window.CustomEvent('gestalt-theme'));
    const btns = [...window.document.querySelectorAll('.lp-bg-switch button[data-lp-bg]')];
    expect(btns.length).toBe(BACKGROUND_PRESETS.length);
    for (const b of btns) {
      const on = b.getAttribute('data-lp-bg') === target;
      expect(b.getAttribute('aria-pressed')).toBe(String(on));
      expect(b.getAttribute('data-state')).toBe(on ? 'on' : 'off');
    }
  });

  it('버튼을 누르면 사이트 선택기의 set을 배경 값으로 부른다', () => {
    const { window, calls } = mount();
    const id = BACKGROUND_PRESETS[0]!.id;
    const btn = window.document.querySelector(`.lp-bg-switch button[data-lp-bg="${id}"]`);
    (btn as unknown as { click(): void }).click();
    expect(calls).toEqual([{ background: id }]);
  });
});
