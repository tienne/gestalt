import { describe, expect, it } from 'vitest';
import { GestaltPrinciple, type ExecuteSession } from '#core/core/types.js';
import { buildBlickDetails } from '#viewer/blick/detail-model.js';
import { buildBlickList } from '#viewer/blick/list-model.js';
import { renderBlickPage, renderBlickParts } from '#viewer/blick/page.js';
import type { BlickData } from '#viewer/blick/store.js';
import {
  NOW,
  REPO_A,
  REPO_B,
  makeExecute,
  makeInterview,
  makeSpec,
  makeSpecRecord,
  minutesAgo,
  threeGroupPlan,
} from './fixtures.js';

// 화면 조각을 다른 패키지로 옮겨도 마크업과 CSS, 스크립트가 한 글자도 안 바뀌었는지 이 파일들로 확인한다.
// 화면을 일부러 바꾼 커밋에서만 `vitest -u`로 다시 뽑는다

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
      executeWith('ex-gate', { status: 'awaiting_human', updatedAt: minutesAgo(8) }),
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
      executeWith('ex-fail', {
        origin: REPO_B,
        status: 'failed',
        updatedAt: minutesAgo(40),
      }),
    ],
    interviews: [
      makeInterview('iv-1', {
        origin: REPO_A,
        rounds: [
          {
            roundNumber: 1,
            question: '누가 이 화면을 보나요?',
            userResponse: '실행을 지켜보는 개발자',
            gestaltFocus: GestaltPrinciple.CLOSURE,
            timestamp: minutesAgo(58),
          },
          {
            roundNumber: 2,
            question: '<b>굵게</b> 보이면 안 되는 답도 있나요?',
            userResponse: null,
            gestaltFocus: GestaltPrinciple.PROXIMITY,
            timestamp: minutesAgo(55),
          },
        ],
      }),
      makeInterview('iv-solo', { origin: REPO_B }),
    ],
    specs: [makeSpecRecord(makeSpec('sp-solo', { interviewSessionId: 'iv-solo' }), REPO_B)],
    activity: {
      'ex-run': {
        lastEventType: 'execute.task.completed',
        lastEventAt: minutesAgo(1),
        taskGeneration: { t4: 2 },
      },
    },
  };
}

const SNAP = './__snapshots__';

/** CSS와 스크립트 본문은 정적 화면 스냅샷 한 벌로 본다. 스크립트가 바뀌면 CSP 해시가 바뀌어 여기서도 걸린다 */
function withoutAssets(html: string): string {
  return html
    .replace(/<style>[\s\S]*?<\/style>/g, '<style>…</style>')
    .replace(/<script>[\s\S]*?<\/script>/g, '<script>…</script>');
}

describe('Blick 화면 스냅샷', () => {
  it('정적 화면은 목록과 상세 전부, CSS와 스크립트까지 그대로다', async () => {
    const data = sample();
    const list = buildBlickList(data, { now: NOW });
    const html = renderBlickPage(list, { details: buildBlickDetails(data, list) });
    await expect(html).toMatchFileSnapshot(`${SNAP}/blick-static.html`);
  });

  it('서버 화면은 상세 없이 목록과 갱신 스탬프만 싣는다', async () => {
    const data = sample();
    const list = buildBlickList(data, { now: NOW, repoRoot: REPO_A.repoRoot! });
    const html = renderBlickPage(list, { liveStamp: '1733400000000:4096' });
    await expect(withoutAssets(html)).toMatchFileSnapshot(`${SNAP}/blick-live.html`);
  });

  it('서버가 상세를 따로 받아 가는 조각도 그대로다', async () => {
    const data = sample();
    const list = buildBlickList(data, { now: NOW });
    const parts = renderBlickParts(list, { details: buildBlickDetails(data, list) });
    await expect(`${parts.list}\n${parts.details}\n`).toMatchFileSnapshot(
      `${SNAP}/blick-parts.html`,
    );
  });

  it('db가 없을 때 빈 화면 안내도 그대로다', async () => {
    const list = buildBlickList(
      { executes: [], interviews: [], specs: [], activity: {} },
      { now: NOW },
    );
    const html = renderBlickPage(list, { missingDb: '/work/.gestalt/events.db' });
    await expect(withoutAssets(html)).toMatchFileSnapshot(`${SNAP}/blick-empty.html`);
  });
});
