import {
  CARD_H,
  CARD_W,
  PHASES,
  type BlickDetail,
  type BlickList,
  type BlickRow,
  type DetailCard,
} from '#design-system/ui/blick/view.js';

// 세션 모델 없이 화면 모양만으로 만든 견본이다. 다른 패키지 화면도 이 모양을 채워 조각을 부른다

export const AT = '2026-12-05T12:00:00.000Z';
const COL = CARD_W + 72;
const ROW = CARD_H + 32;

function card(
  groupId: string,
  col: number,
  row: number,
  over: Partial<DetailCard> = {},
): DetailCard {
  return {
    groupId,
    name: `묶음 ${groupId}`,
    domain: 'ui',
    principle: 'figure',
    state: 'done',
    active: false,
    done: 1,
    total: 1,
    files: 1,
    tasks: [{ taskId: `${groupId}-t`, title: `${groupId} 작업`, state: 'done', spawned: false }],
    x: col * COL,
    y: row * ROW,
    ...over,
  };
}

/** 의존 깊이 세 열에 카드 넷. 가운데 열의 g2가 지금 고치는 카드다 */
export function sampleDetail(id = 'ex-1'): BlickDetail {
  const cards = [
    card('g1', 0, 0),
    card('g2', 1, 0, {
      state: 'running',
      active: true,
      done: 0,
      tasks: [{ taskId: 'g2-t', title: 'g2 작업', state: 'running', spawned: false }],
    }),
    card('g3', 1, 1),
    card('g4', 2, 0, {
      state: 'idle',
      done: 0,
      tasks: [{ taskId: 'g4-t', title: 'g4 작업', state: 'idle', spawned: false }],
    }),
  ];
  return {
    id,
    title: '견본 실행',
    statusKey: 'executing',
    state: 'running',
    pills: PHASES.map((p, i) => ({
      key: p.key,
      name: p.name,
      mark: i < 3 ? 'done' : i === 3 ? 'active' : '',
      metric: '',
    })),
    stages: [
      {
        key: 'interview',
        items: [
          { question: '무엇을 만들까요?', answer: '목록 화면' },
          { question: '누가 보나요?' },
        ],
      },
      { key: 'spec', items: [{ question: '목표', answer: '견본 목표' }] },
    ],
    cards,
    edges: [
      { from: 'g1', to: 'g2' },
      { from: 'g1', to: 'g3' },
      { from: 'g2', to: 'g4' },
    ],
    files: ['src/a.ts', 'src/lib/b.ts'],
    fileTree: [
      {
        name: 'src',
        path: 'src',
        children: [
          { name: 'a.ts', path: 'src/a.ts', children: [] },
          {
            name: 'lib',
            path: 'src/lib',
            children: [{ name: 'b.ts', path: 'src/lib/b.ts', children: [] }],
          },
        ],
      },
    ],
    activity: {
      lastEventType: 'execute.task.completed',
      lastEventAt: AT,
      activeTaskIds: ['g2-t'],
      scoreRole: 'neutral',
    },
    origin: {},
    updatedAt: AT,
    width: 2 * COL + CARD_W,
    height: ROW + CARD_H,
  };
}

export function sampleList(id = 'ex-1'): BlickList {
  const row: BlickRow = {
    id,
    kind: 'execute',
    title: '견본 실행',
    entrySkill: 'execute',
    statusKey: 'executing',
    state: 'running',
    stale: false,
    phases: ['done', 'done', 'done', 'active', ''],
    nowCode: '',
    nowRole: 'info',
    nowDetail: '',
    score: '',
    scoreRole: 'neutral',
    origin: {},
    updatedAt: AT,
    executeId: id,
  };
  return {
    rows: [row],
    groups: [{ key: 'running', label: '진행 중', rows: [row] }],
    counts: { all: 1, running: 1, gate: 0, done: 0 },
    hiddenCount: 0,
  };
}
