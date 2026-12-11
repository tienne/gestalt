import { describe, expect, it } from 'vitest';
import { checkAllThemes } from '#design-system/visual/contrast.js';
import { CATALOG } from '#design-system/visual/catalog.js';
import { buildDocsSite } from '#viewer/visual-system/docs-site.js';
import { LANDING_CSS, LANDING_JS, landingPage } from '#viewer/visual-system/docs-landing.js';

const site = buildDocsSite();
const sum = checkAllThemes();
const page = landingPage(sum);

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

  it('시각화 칸 숫자는 빌드 때 계산한 실제 값이다', () => {
    expect(page).toContain(String(sum.themes));
    expect(page).toContain(sum.checks.toLocaleString('ko-KR'));
    expect(page).toContain(`실패 ${sum.failures.length}건`);
    expect(page).toContain(String(CATALOG.length));
  });

  it('지어낸 숫자 칸에는 예시라고 적는다', () => {
    expect(page).toContain('예시 출력이에요');
    expect(page).toContain('작업 이름과 시간은 예시예요');
  });

  it('테마 CSS를 따로 깔지 않고 사이트 선택기를 부른다', () => {
    expect(LANDING_CSS).not.toMatch(/data-gestalt-background=/);
    expect(LANDING_CSS).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(LANDING_JS).toContain('gestaltTheme.set');
    expect(LANDING_JS).toContain('gestalt-theme');
  });
});
