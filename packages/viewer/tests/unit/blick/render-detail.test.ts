import { afterEach, describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import type { ExecuteSession } from '#core/core/types.js';
import { THEME_BOOT_JS } from '#design-system/theme/theme-color.js';
import { GRAPH_THEME_JS } from '#design-system/theme/graph-theme.js';
import { SHARED_COMPONENT_CSS } from '#design-system/theme/css.js';
import { buildExecuteDetail, buildBlickDetails } from '#viewer/blick/detail-model.js';
import { buildBlickList } from '#viewer/blick/list-model.js';
import { renderBlickPage } from '#viewer/blick/page.js';
import { renderDetail } from '#design-system/ui/blick/render-detail.js';
import { BLICK_CSS } from '#design-system/ui/blick/css.js';
import { BLICK_DETAIL_JS, BLICK_LIST_JS } from '#design-system/ui/blick/client.js';
import type { BlickData } from '#viewer/blick/store.js';
import {
  NOW,
  REPO_A,
  makeExecute,
  makeInterview,
  makeSpec,
  minutesAgo,
  threeGroupPlan,
} from './fixtures.js';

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
  window.eval(BLICK_DETAIL_JS);
  const go = (hash: string) => {
    window.location.hash = hash;
    (window as unknown as { gestaltBlick: { route(): void } }).gestaltBlick.route();
  };
  return { window, doc: window.document, go };
}

function executeWith(id: string, over: Partial<ExecuteSession> = {}): ExecuteSession {
  const spec = makeSpec(`sp-${id}`, { interviewSessionId: 'iv-1' });
  return makeExecute(id, spec, {
    origin: REPO_A,
    executionPlan: threeGroupPlan(`sp-${id}`),
    taskResults: [
      { taskId: 't1', status: 'completed', output: '', artifacts: ['src/a.ts', 'src/lib/b.ts'] },
      { taskId: 't2', status: 'completed', output: '', artifacts: ['src/a.ts', 'README.md'] },
    ],
    completedTaskIds: ['t1', 't2'],
    nextTaskId: 't3',
    nextTaskIds: ['t3'],
    subTasks: [
      {
        taskId: 't3-a',
        parentTaskId: 't3',
        title: '쪼갠 태스크',
        description: '',
        inheritedContext: '',
        dependsOn: [],
        status: 'pending',
        createdAt: minutesAgo(3),
      },
    ],
    ...over,
  });
}

function sample(): BlickData {
  return {
    executes: [
      executeWith('ex-run'),
      executeWith('ex-done', {
        status: 'completed',
        terminationReason: 'success',
        completedTaskIds: ['t1', 't2', 't3', 't4', 't5'],
        nextTaskIds: [],
        nextTaskId: null,
        evaluationResult: {
          verifications: [],
          overallScore: 0.9,
          goalAlignment: 0.9,
          recommendations: [],
        },
      }),
      makeExecute('ex-text', makeSpec('sp-text'), {
        origin: REPO_A,
        executionPlan: threeGroupPlan('sp-text'),
      }),
    ],
    interviews: [makeInterview('iv-1', { origin: REPO_A })],
    specs: [],
    activity: {
      'ex-run': {
        lastEventType: 'execute.task.completed',
        lastEventAt: minutesAgo(1),
        taskGeneration: { t4: 2 },
      },
    },
  };
}

function page(data = sample()) {
  const list = buildBlickList(data, { now: NOW });
  return renderBlickPage(list, { details: buildBlickDetails(data, list) });
}

const shown = (doc: Document) => doc.querySelector<HTMLElement>('#blick-detail .blick-detail');

describe('상세 화면과 해시 라우팅', () => {
  it('행을 누르면 해시에 세션 ID가 담기고 상세로 바뀐다', () => {
    const { window, doc } = open(page());
    const row = [...doc.querySelectorAll<HTMLElement>('tr[data-id]')].find(
      (r) => r.dataset.id === 'ex-run',
    )!;
    row.querySelector<HTMLElement>('td')!.click();
    expect(window.location.hash).toBe('#s/ex-run');
    (window as unknown as { gestaltBlick: { route(): void } }).gestaltBlick.route();
    expect(shown(doc)?.dataset.id).toBe('ex-run');
    expect(doc.getElementById('blick-list')!.hidden).toBe(true);
  });

  it('뒤로 버튼을 누르면 목록으로 돌아오고 고른 필터가 남는다', () => {
    const { doc, go } = open(page());
    doc.querySelector<HTMLElement>('[data-filter="done"]')!.click();
    go('#s/ex-done');
    expect(shown(doc)).not.toBeNull();
    doc.querySelector<HTMLElement>('#blick-detail [data-back]')!.click();
    expect(doc.getElementById('blick-list')!.hidden).toBe(false);
    expect(doc.getElementById('blick-detail')!.hidden).toBe(true);
    expect(doc.querySelector('[data-filter="done"]')!.getAttribute('aria-pressed')).toBe('true');
    const visible = [...doc.querySelectorAll<HTMLElement>('tr[data-id]')].filter((r) => !r.hidden);
    expect(visible.map((r) => r.dataset.id)).toEqual(['ex-done']);
  });

  it('없는 세션 해시는 안내와 뒤로 버튼을 그리고 정적 화면에는 --all 힌트를 안 붙인다', () => {
    const { doc, go } = open(page());
    go('#s/nope');
    expect(doc.querySelector('#blick-detail .blick-detail-missing')!.textContent).toContain('nope');
    expect(doc.querySelector('#blick-detail .blick-detail-missing')!.textContent).not.toContain(
      '--all',
    );
    expect(doc.querySelector('#blick-detail [data-back]')).not.toBeNull();
  });

  it('레포 안에서 뽑은 정적 파일도 scoped 표시와 --all 힌트가 없다', () => {
    const data = sample();
    const list = buildBlickList(data, { now: NOW, repoRoot: REPO_A.repoRoot! });
    expect(list.repoRoot).toBe(REPO_A.repoRoot);
    const { doc, go } = open(renderBlickPage(list, { details: buildBlickDetails(data, list) }));
    expect(doc.body.hasAttribute('data-blick-scoped')).toBe(false);
    go('#s/nope');
    expect(doc.querySelector('#blick-detail .blick-detail-missing')!.textContent).toContain('nope');
    expect(doc.querySelector('#blick-detail .blick-detail-missing')!.textContent).not.toContain(
      '--all',
    );
  });

  it('알약 다섯 개와 요약 수치를 그리고 text-input이면 Interview 알약이 빈다', () => {
    const { doc, go } = open(page());
    go('#s/ex-run');
    const pills = [...doc.querySelectorAll<HTMLElement>('#blick-detail .blick-pill')];
    expect(pills.map((p) => p.querySelector('b')!.textContent)).toEqual([
      'Interview',
      'Spec',
      'Plan',
      'Execute',
      'Evolve',
    ]);
    expect(pills[2]!.querySelector('em')!.textContent).toBe('3그룹 5태스크');
    go('#s/ex-text');
    const first = doc.querySelector<HTMLElement>('#blick-detail .blick-pill')!;
    expect(first.classList.contains('is-empty')).toBe(true);
    expect(first.textContent).toContain('텍스트 입력');
  });

  it('카드 수가 그룹 수, 선 수가 그룹 사이 의존 수와 같고 카드에 원리 태그와 진행률, 파일 수가 있다', () => {
    const { doc, go } = open(page());
    go('#s/ex-run');
    const cards = [...doc.querySelectorAll<HTMLElement>('#blick-detail [data-group]')];
    expect(cards).toHaveLength(3);
    expect(doc.querySelectorAll('#blick-detail .blick-edges line')).toHaveLength(3);
    const g1 = cards[0]!;
    expect(g1.querySelector('.blick-tag')!.textContent).toBe('FIGURE');
    expect(g1.querySelector('.blick-card-progress')!.textContent).toBe('2/2');
    expect(g1.querySelector('.blick-card-meta')!.textContent).toContain('파일 3');
  });

  it('카드를 누르면 태스크 행이 펼쳐지고 Spawned와 Gen N이 series-4로 붙는다', () => {
    const { doc, go } = open(page());
    go('#s/ex-run');
    for (const card of doc.querySelectorAll<HTMLElement>('#blick-detail [data-group]')) {
      const list = card.querySelector<HTMLElement>('.blick-tasks')!;
      expect(list.hidden).toBe(true);
      card.querySelector<HTMLElement>('[data-toggle]')!.click();
      expect(list.hidden).toBe(false);
      expect(card.querySelector('[data-toggle]')!.getAttribute('aria-expanded')).toBe('true');
    }
    const counts = [...doc.querySelectorAll('#blick-detail [data-group]')].map(
      (c) => c.querySelectorAll('.blick-task').length,
    );
    expect(counts).toEqual([2, 2, 2]);
    const tags = [...doc.querySelectorAll('#blick-detail .blick-tag.is-evolve')].map(
      (t) => t.textContent,
    );
    expect(tags).toEqual(['Spawned', 'Gen 2']);
    const busy = [
      ...doc.querySelectorAll('#blick-detail [data-scope="task-row"][data-state="active"]'),
    ];
    expect(busy.length).toBeGreaterThan(0);
    expect(doc.querySelector('#blick-detail [aria-busy]')).toBeNull();
    for (const b of doc.querySelectorAll('#blick-detail .blick-card-title b')) {
      expect(b.getAttribute('title')).toBe(b.textContent);
    }
    expect(BLICK_CSS).toContain('.blick-tag.is-evolve{color:var(--gestalt-color-series-4)');
  });

  it('펼친 카드는 같은 상세를 다시 그려도 펼쳐진 채로 남는다', () => {
    const { doc, go } = open(page());
    go('#s/ex-run');
    doc.querySelector<HTMLElement>('#blick-detail [data-group="g2"] [data-toggle]')!.click();
    go('');
    go('#s/ex-run');
    expect(
      doc.querySelector<HTMLElement>('#blick-detail [data-group="g2"] .blick-tasks')!.hidden,
    ).toBe(false);
  });

  it('좌표와 수치가 NaN이나 Infinity여도 마크업에 그 글자가 새지 않는다', () => {
    const data = sample();
    const list = buildBlickList(data, { now: NOW });
    const d = buildBlickDetails(data, list).find((x) => x.id === 'ex-run')!;
    const card = d.cards[0]!;
    d.width = Infinity;
    d.height = NaN;
    card.x = NaN;
    card.y = Infinity;
    card.done = NaN;
    card.total = Infinity;
    card.files = NaN;
    card.tasks[0]!.generation = Infinity;
    const html = renderDetail(d);
    expect(html).not.toContain('NaN');
    expect(html).not.toContain('Infinity');
    expect(html).toContain('left:0px;top:0px');
  });

  it('파일 트리가 완료된 태스크 artifacts의 합집합과 같다', () => {
    const { doc, go } = open(page());
    go('#s/ex-run');
    const files = [...doc.querySelectorAll<HTMLElement>('#blick-detail [data-file]')].map(
      (f) => f.dataset.file,
    );
    expect(files.sort()).toEqual(['README.md', 'src/a.ts', 'src/lib/b.ts']);
  });

  it('패널에 마지막 이벤트와 진행 중 태스크, 평가 점수가 나온다', () => {
    const { doc, go } = open(page());
    go('#s/ex-run');
    expect(doc.querySelector('#blick-detail [data-last-event]')!.textContent).toBe(
      'execute.task.completed',
    );
    expect(doc.querySelector('#blick-detail [data-active-tasks]')!.textContent).toBe('t3');
    expect(doc.querySelector('#blick-detail [data-score]')!.textContent).toBe('평가 전');
    go('#s/ex-done');
    expect(doc.querySelector('#blick-detail [data-score]')!.textContent).toBe('0.90');
  });
});

describe('상세 상태 색', () => {
  const five: [string, Partial<ExecuteSession>, string][] = [
    ['진행 중', {}, 'info'],
    ['사람 판단 대기', { status: 'awaiting_human', nextTaskIds: [], nextTaskId: null }, 'warning'],
    ['성공', { status: 'completed', terminationReason: 'success', nextTaskIds: [] }, 'success'],
    ['실패', { status: 'failed', terminationReason: 'hard_cap', nextTaskIds: [] }, 'danger'],
    ['시작 전', { status: 'plan_complete', nextTaskIds: [], nextTaskId: null }, 'neutral'],
  ];

  it.each(five)('%s 세션은 %s 역할로 그린다', (_label, over, role) => {
    const data = { ...sample(), executes: [executeWith('ex-x', over)] };
    const list = buildBlickList(data, { now: NOW });
    const [detail] = buildBlickDetails(data, list);
    const doc = new Window().document;
    doc.body.innerHTML = renderDetail(detail!);
    const section = doc.querySelector<HTMLElement>('.blick-detail')!;
    expect(section.dataset.role).toBe(role);
    expect(section.querySelector('.blick-d-head .vs-badge')!.className).toContain(
      `vs-badge-${role}`,
    );
  });

  it('카드와 태스크 상태 다섯 개가 역할 토큰으로 이어진다', () => {
    const e = executeWith('ex-y', {
      taskResults: [
        { taskId: 't1', status: 'completed', output: '', artifacts: ['a.ts'] },
        { taskId: 't2', status: 'completed', output: '', artifacts: ['b.ts'] },
        { taskId: 't4', status: 'failed', output: '', artifacts: [] },
      ],
    });
    const d = buildExecuteDetail(
      {
        id: 'ex-y',
        title: 'x',
        statusKey: 'executing',
        state: 'running',
        origin: {},
        updatedAt: minutesAgo(1),
      },
      e,
      undefined,
      undefined,
    );
    const doc = new Window().document;
    doc.body.innerHTML = renderDetail(d);
    const roles = Object.fromEntries(
      [...doc.querySelectorAll<HTMLElement>('[data-group]')].map((c) => [
        c.dataset.group,
        c.dataset.role,
      ]),
    );
    expect(roles).toEqual({ g1: 'success', g2: 'info', g3: 'danger' });
    const taskRoles = new Set(
      [...doc.querySelectorAll<HTMLElement>('.blick-task')].map((t) => t.dataset.role),
    );
    expect(taskRoles).toEqual(new Set(['success', 'info', 'danger', 'neutral']));
    // 시작 전은 text-muted와 점선
    expect(BLICK_CSS).toContain('.blick-icon.is-idle{color:var(--gestalt-color-text-muted)}');
    expect(BLICK_CSS).toContain(
      '.blick-icon.is-idle circle{stroke-dasharray:var(--gestalt-dash-pending)}',
    );
    expect(SHARED_COMPONENT_CSS).toContain(
      '.vs-badge-neutral{color:var(--gestalt-color-text-secondary)}',
    );
  });

  it('계속 도는 표시는 진행 중 카드 링 하나, 평가 중이면 알약 하나, 끝났으면 없다', () => {
    const count = (over: Partial<ExecuteSession>) => {
      const e = executeWith('ex-z', over);
      const d = buildExecuteDetail(
        {
          id: 'ex-z',
          title: 'x',
          statusKey: e.status,
          state: over.status === 'completed' ? 'done' : 'running',
          origin: {},
          updatedAt: minutesAgo(1),
        },
        e,
        undefined,
        undefined,
      );
      const doc = new Window().document;
      doc.body.innerHTML = renderDetail(d);
      return {
        total: doc.querySelectorAll('.vs-activity').length,
        inCard: doc.querySelectorAll('.blick-card .vs-activity').length,
        inPill: doc.querySelectorAll('.blick-pill .vs-activity').length,
      };
    };
    expect(count({})).toEqual({ total: 1, inCard: 1, inPill: 0 });
    expect(count({ evaluateStage: 'structural', nextTaskIds: [] })).toEqual({
      total: 1,
      inCard: 0,
      inPill: 1,
    });
    expect(count({ status: 'completed', terminationReason: 'success', nextTaskIds: [] })).toEqual({
      total: 0,
      inCard: 0,
      inPill: 0,
    });
  });

  it('상세가 붙은 페이지에서도 보이는 화면의 계속 도는 표시는 하나다', () => {
    const { doc, go } = open(page());
    go('#s/ex-run');
    const live = [...doc.querySelectorAll<HTMLElement>('.vs-activity')].filter(
      (el) => !el.closest('[hidden]') && !el.closest('template'),
    );
    expect(live).toHaveLength(1);
  });

  it('줄인 모션에서는 상세의 전환과 애니메이션도 꺼진다', () => {
    expect(BLICK_CSS).toContain(
      '@media (prefers-reduced-motion:reduce){:root:not([data-gestalt-motion="full"]) .blick-app *{transition:none!important;animation:none!important}}',
    );
    const { doc, go } = open(page());
    go('#s/ex-run');
    expect(doc.querySelector('.theme-pop [data-theme-set="auto"]')).not.toBeNull();
    expect(shown(doc)).not.toBeNull();
  });
});
