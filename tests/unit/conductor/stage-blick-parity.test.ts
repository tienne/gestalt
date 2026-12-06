import { describe, expect, it } from 'vitest';
import { buildBlickList } from '#viewer/blick/list-model.js';
import { buildBlickDetails } from '#viewer/blick/detail-model.js';
import { buildOrderStage } from '#conductor/conductor-web/stage.js';
import { workerPlace } from '#conductor/conductor/stage-sources.js';
import {
  NOW,
  REPO_A,
  makeExecute,
  makeInterview,
  makeSpec,
  minutesAgo,
} from '../../../packages/viewer/tests/unit/blick/fixtures.js';
import { order, worker } from '../../../packages/conductor/tests/unit/conductor/fixtures.js';

// 같은 실행 세션을 Blick 상세와 컨덕터 단계 캔버스가 따로 읽는다. 두 화면이 다른 값을 보이면
// 사용자는 어느 쪽이 맞는지 모르니 질문 답변과 고친 파일, 활동이 같은지 대조한다
function sessions() {
  const spec = makeSpec('sp-1', { interviewSessionId: 'iv-1' });
  const interview = makeInterview('iv-1', {
    rounds: [
      { question: '어느 화면인가요?', userResponse: '목록 화면이요' },
      { question: '갱신 주기는요?', userResponse: '' },
    ],
    origin: REPO_A,
  } as never);
  const execute = makeExecute('ex-1', spec, {
    origin: REPO_A,
    completedTaskIds: ['t1'],
    nextTaskId: 't2',
    nextTaskIds: ['t2'],
    taskResults: [
      { taskId: 't1', status: 'completed', output: '', artifacts: ['src/b.ts', 'src/a.ts'] },
      { taskId: 't2', status: 'failed', output: '', artifacts: ['src/c.ts'] },
    ],
  } as never);
  const last = { lastEventType: 'execute.task_completed', lastEventAt: minutesAgo(2) };
  return { spec, interview, execute, last };
}

describe('Blick 상세와 컨덕터 단계 캔버스 대조', () => {
  it('같은 세션이면 질문 답변과 고친 파일, 활동이 같다', () => {
    const { interview, execute, last } = sessions();

    const data = {
      executes: [execute],
      interviews: [interview],
      specs: [],
      activity: { 'ex-1': { ...last, taskGeneration: {} } },
    };
    const detail = buildBlickDetails(data, buildBlickList(data, { now: NOW })).find(
      (d) => d.id === 'ex-1',
    )!;

    const o = order({ id: 'ord-1', status: 'running' });
    const view = buildOrderStage({
      order: o,
      places: [
        workerPlace(worker(o.id, { id: 'wrk-1', startedAt: minutesAgo(70) }), REPO_A.worktreePath!),
      ],
      checkpoint: undefined,
      sessions: {
        executes: [execute],
        interviews: [interview],
        specs: [],
        lastEvent: new Map([['ex-1', last]]),
      },
      rounds: null,
      children: [],
    });

    const qa = (key: string) => view.canvas.cards.find((c) => c.kind === key)!.qa;
    // 양쪽이 다 비어서 같다고 나오지 않게 값이 실제로 있는지부터 본다
    expect(qa('interview')!.items).toHaveLength(2);
    expect(view.files).toEqual(['src/a.ts', 'src/b.ts']);
    expect(qa('interview')).toEqual(detail.stages.find((s) => s.key === 'interview'));
    expect(qa('spec')).toEqual(detail.stages.find((s) => s.key === 'spec'));
    expect(view.files).toEqual(detail.files);
    expect(view.tree).toEqual(detail.fileTree);
    expect(view.activity).toEqual(detail.activity);
    expect(view.origin).toEqual(detail.origin);
  });
});
