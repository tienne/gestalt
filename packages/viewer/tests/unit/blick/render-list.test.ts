import { afterEach, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Window } from 'happy-dom';
import { THEME_BOOT_JS } from '#design-system/theme/theme-color.js';
import { GRAPH_THEME_JS } from '#design-system/theme/graph-theme.js';
import { buildBlickList } from '#viewer/blick/list-model.js';
import { renderBlickPage } from '#viewer/blick/page.js';
import { renderListSection, LIST_COLUMNS } from '#design-system/ui/blick/render-list.js';
import { BLICK_CSS } from '#design-system/ui/blick/css.js';
import { BLICK_LIST_JS } from '#design-system/ui/blick/client.js';
import {
  emptyData,
  makeExecute,
  makeInterview,
  makeSpec,
  makeSpecRecord,
  NOW,
  REPO_A,
  REPO_B,
} from './fixtures.js';

const noGit = () => undefined;
const HEX = /#[0-9a-fA-F]{3,8}\b/;

function sample() {
  const s = (id: string) => makeSpec(id);
  return {
    executes: [
      makeExecute('ex-run', s('s1'), { origin: REPO_A }),
      makeExecute('ex-gate', s('s2'), { status: 'awaiting_human', origin: REPO_A }),
      makeExecute('ex-done', s('s3'), {
        status: 'completed',
        terminationReason: 'success',
        origin: REPO_A,
      }),
      makeExecute('ex-fail', s('s4'), {
        status: 'failed',
        terminationReason: 'oscillation',
        origin: REPO_A,
      }),
      makeExecute('ex-other', s('s5'), { origin: REPO_B }),
      makeExecute('ex-old', s('s6')),
    ],
    interviews: [makeInterview('iv-alone', { origin: REPO_A, status: 'completed' })],
    specs: [makeSpecRecord(s('sp-alone'), REPO_A)],
  };
}

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
});

function open(html: string) {
  const window = new Window({
    url: 'http://127.0.0.1/',
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  window.document.write(html.replace(/<script>[\s\S]*?<\/script>/g, ''));
  window.eval(THEME_BOOT_JS);
  window.eval(GRAPH_THEME_JS);
  window.eval(BLICK_LIST_JS);
  const doc = window.document;
  const visibleIds = () =>
    [...doc.querySelectorAll<HTMLElement>('tr[data-id]')]
      .filter((r) => !r.hidden)
      .map((r) => r.dataset.id);
  return { window, doc, visibleIds };
}

describe('목록 렌더러', () => {
  const list = buildBlickList(sample(), {
    now: NOW,
    resolveRepo: noGit,
    repoRoot: REPO_A.repoRoot,
  });
  const html = renderBlickPage(list);

  it('필터 칩 개수가 NaN이어도 마크업에 그 글자가 새지 않는다', () => {
    const broken = { ...list, counts: { ...list.counts, all: NaN, running: Infinity } };
    const section = renderListSection(broken);
    expect(section).not.toContain('NaN');
    expect(section).not.toContain('Infinity');
  });

  it('열이 7개이고 행마다 data-id에 세션 ID가 있다', () => {
    const { doc } = open(html);
    expect(LIST_COLUMNS).toHaveLength(7);
    expect(doc.querySelectorAll('thead th')).toHaveLength(7);
    const rows = [...doc.querySelectorAll('tr[data-id]')];
    expect(rows.length).toBe(list.rows.length);
    for (const row of rows) expect(row.querySelectorAll('td')).toHaveLength(7);
    expect(rows.map((r) => r.getAttribute('data-id')).sort()).toEqual(
      list.rows.map((r) => r.id).sort(),
    );
  });

  it('표는 section 안쪽의 가로 스크롤 래퍼에 들고 단계 띠는 상태를 sr-only 글자로 싣는다', () => {
    const { doc } = open(html);
    const wrap = doc.querySelector('#blick-list > .blick-table-wrap')!;
    expect(wrap.querySelector('table.blick-table')).not.toBeNull();
    expect(BLICK_CSS).toContain('.blick-table-wrap{overflow-x:auto}');
    // 키보드로만 쓰는 사람도 가로로 넘길 수 있게 초점을 받는다
    expect(wrap.getAttribute('tabindex')).toBe('0');
    expect(wrap.getAttribute('role')).toBe('region');
    expect(wrap.getAttribute('aria-label')).toBe('세션 목록');
    expect(BLICK_CSS).toContain('.blick-table-wrap:focus-visible');
    const step = doc.querySelector('.blick-ms [data-part="item"]')!;
    expect(step.querySelector('[aria-hidden="true"]')!.textContent).toBe('I');
    expect(step.querySelector('.sr-only')!.textContent).toMatch(/^Interview /);
  });

  it('묶음을 진행 중, 사람 판단 대기, 최근 순서로 그리고 제목 옆 숫자가 행 수와 같다', () => {
    const { doc } = open(html);
    const groups = [...doc.querySelectorAll('tbody[data-group]')];
    expect(groups.map((g) => g.getAttribute('data-group'))).toEqual(['running', 'gate', 'recent']);
    for (const g of groups) {
      expect(Number(g.querySelector('.blick-count')!.textContent)).toBe(
        g.querySelectorAll('tr[data-id]').length,
      );
    }
    const gateHome = groups.filter((g) => g.querySelector('tr[data-id="ex-gate"]'));
    expect(gateHome.map((g) => g.getAttribute('data-group'))).toEqual(['gate']);
  });

  it('행이 없는 묶음은 그리지 않는다', () => {
    const only = buildBlickList(
      { ...emptyData(), executes: [makeExecute('x', makeSpec('a'), { status: 'completed' })] },
      { now: NOW, resolveRepo: noGit },
    );
    const { doc } = open(renderBlickPage(only));
    expect(
      [...doc.querySelectorAll('tbody[data-group]')].map((g) => g.getAttribute('data-group')),
    ).toEqual(['recent']);
  });

  it('필터 칩 네 개에 개수가 적히고 누르면 맞는 행만 남는다', async () => {
    const { window, doc, visibleIds } = open(html);
    const chips = [...doc.querySelectorAll<HTMLButtonElement>('[data-filter]')];
    expect(chips.map((c) => c.textContent)).toEqual(['전체6', '진행 중1', '사람 대기1', '완료4']);

    const click = async (key: string) => {
      doc.querySelector<HTMLButtonElement>(`[data-filter="${key}"]`)!.click();
      await window.happyDOM.waitUntilComplete();
    };
    await click('gate');
    expect(visibleIds()).toEqual(['ex-gate']);
    expect(doc.querySelector('[data-filter="gate"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(
      [...doc.querySelectorAll<HTMLElement>('tbody[data-group]')]
        .filter((g) => !g.hidden)
        .map((g) => g.dataset.group),
    ).toEqual(['gate']);

    await click('done');
    expect(visibleIds().sort()).toEqual(['ex-done', 'ex-fail', 'iv-alone', 'sp-alone']);
    expect(doc.querySelector('tbody[data-group="recent"] .blick-count')!.textContent).toBe('4');

    await click('running');
    expect(visibleIds()).toEqual(['ex-run']);

    await click('all');
    expect(visibleIds()).toHaveLength(6);
  });

  it('현재 레포로 좁히면 다른 레포 세션 ID가 HTML에 한 번도 안 나온다', () => {
    expect(html).not.toContain('ex-other');
    expect(html).not.toContain('ex-old');
    expect(html).toContain('다른 레포 세션 2개');
    const all = renderBlickPage(buildBlickList(sample(), { now: NOW, resolveRepo: noGit }));
    expect(all).toContain('ex-other');
    expect(all).toContain('ex-old');
  });

  it('레포 정보가 없는 옛 세션은 워크트리 칸에 —를 그린다', () => {
    const all = buildBlickList(sample(), { now: NOW, resolveRepo: noGit });
    const { doc } = open(renderBlickPage(all));
    expect(doc.querySelector('tr[data-id="ex-old"] .blick-c-wt')!.textContent).toBe('—');
    expect(doc.querySelector('tr[data-id="ex-run"] .blick-c-wt')!.textContent).toBe('feature-a');
  });

  it('상태 다섯 개가 PIPELINE_STATUS_ROLE 역할로 그려진다', () => {
    const { doc } = open(html);
    const role = (id: string) =>
      doc.querySelector(`tr[data-id="${id}"]`)!.getAttribute('data-role');
    const icon = (id: string) => doc.querySelector(`tr[data-id="${id}"] .blick-icon`)!.className;
    expect([
      role('ex-run'),
      role('ex-gate'),
      role('ex-done'),
      role('ex-fail'),
      role('sp-alone'),
    ]).toEqual(['info', 'warning', 'success', 'danger', 'neutral']);
    expect(icon('sp-alone')).toContain('is-idle');
    expect(BLICK_CSS).toContain('.blick-icon.is-running{color:var(--gestalt-color-info-text)}');
    expect(BLICK_CSS).toContain('.blick-icon.is-gate{color:var(--gestalt-color-warning-text)}');
    expect(BLICK_CSS).toContain('.blick-icon.is-done{color:var(--gestalt-color-success-text)}');
    expect(BLICK_CSS).toContain('.blick-icon.is-failed{color:var(--gestalt-color-danger-text)}');
    expect(BLICK_CSS).toContain('.blick-icon.is-idle{color:var(--gestalt-color-text-muted)}');
    expect(BLICK_CSS).toContain('stroke-dasharray:var(--gestalt-dash-pending)');
  });

  it('계속 도는 표시는 화면에 하나만 있다', () => {
    const { doc } = open(html);
    expect(doc.querySelectorAll('.vs-activity')).toHaveLength(1);
  });

  it('테마 선택기가 있고 줄인 모션에서는 blick 전환과 애니메이션을 끈다', () => {
    const { doc } = open(html);
    expect(doc.querySelector('.theme-pop [data-theme-set="auto"]')).not.toBeNull();
    expect(BLICK_CSS).toMatch(
      /prefers-reduced-motion:reduce\)\{[^}]*\.blick-app \*\{transition:none!important;animation:none!important\}/,
    );
  });

  it('db 파일이 없으면 빈 목록 안내를 낸다', () => {
    const empty = buildBlickList(emptyData(), { now: NOW, resolveRepo: noGit });
    const { doc } = open(renderBlickPage(empty, { missingDb: '/home/.gestalt/events.db' }));
    expect(doc.querySelector('[data-scope="empty"]')!.textContent).toContain(
      '아직 기록된 세션이 없어요',
    );
    expect(doc.querySelectorAll('tr[data-id]')).toHaveLength(0);
  });

  it('blick이 만든 CSS와 목록 HTML, 소스 파일에 hex 색이 없다', () => {
    expect(BLICK_CSS).not.toMatch(HEX);
    expect(renderListSection(list)).not.toMatch(HEX);
    const dir = join(import.meta.dirname, '../../../src/blick');
    for (const f of readdirSync(dir)) {
      const text = readFileSync(join(dir, f), 'utf8');
      expect(text, f).not.toMatch(HEX);
      expect(text, f).not.toMatch(/\b(rgba?|hsla?)\(/);
    }
  });
});
