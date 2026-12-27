import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { answerChoices } from '#conductor/conductor/bot-answer.js';
import { answerGateRepo } from '#conductor/conductor/bot-approval.js';
import { inboxDirOf, writeReport } from '#conductor/conductor/engine.js';
import { resolveGate } from '#conductor/conductor/gates.js';
import {
  readPostDeployDecision,
  type PostDeployDecision,
} from '#conductor/conductor/post-deploy-decision.js';
import type { ConductorEvent, Order, PostDeployRecord } from '#conductor/conductor/types.js';
import { gateResolve } from '#conductor/conductor/worker-commands.js';
import { runCtx } from './bot-fixtures.js';
import { cleanupStateDirs } from './fixtures.js';
import {
  BOTH_ENVIRONMENTS,
  checksFor,
  DEV_COMMAND,
  fail,
  MIN,
  ok,
  REPO,
  RUN1,
  RUN2,
  setup,
} from './post-deploy-fixtures.js';

const ALERT_AT_ONCE = {
  postDeployChecks: { failureThreshold: 1, environments: BOTH_ENVIRONMENTS },
};
const CHOICES = ['(1) 되돌리기', '(2) 고치기', '(3) 넘어가기'];

type Setup = ReturnType<typeof setup>;

afterEach(cleanupStateDirs);

/** 한 배포에 든 주문이 확인 한 번에 바로 알림까지 간 상태. 먼저 만든 ord-a는 merged, ord-b는 done이다 */
async function alerted(shell = fail) {
  const t = setup({ config: ALERT_AT_ONCE, shell });
  t.merged('ord-b', {
    status: 'done',
    prRef: 'acme/app#8',
    issueType: 'task',
    jiraStatus: 'In-QA',
    createdAt: '2026-11-01T00:00:02.000Z',
  });
  t.merged('ord-a', { createdAt: '2026-11-01T00:00:01.000Z', workerKind: 'git-worktree' });
  for (const id of ['ord-a', 'ord-b']) t.deployed(id, RUN1, 'dev');
  await t.run();
  const [gate] = t.store.openGates();
  for (const id of ['ord-a', 'ord-b'])
    expect(t.dev(id), id).toMatchObject({ state: 'alerted', gateId: gate!.id });
  expect(t.store.order('ord-a')!.status).toBe('merged');
  return { ...t, gate: gate! };
}

const followUps = (t: Pick<Setup, 'store'>): Order[] =>
  t.store.orders().filter((o) => o.sourceRef.endsWith(':approved'));

/** 저장소에 특정 이벤트를 쓰려는 순간 던지게 한다. tick이 그 자리에서 끊긴 상황을 만든다 */
function failOn(
  t: Setup,
  method: 'append' | 'appendIfCurrent',
  hit: (e: ConductorEvent) => boolean,
) {
  const { store } = t;
  const original = store[method].bind(store) as (...args: unknown[]) => unknown;
  let done = false;
  Object.assign(store, {
    [method]: (event: ConductorEvent, ...rest: unknown[]) => {
      if (!done && hit(event)) {
        done = true;
        throw new Error('디스크가 가득 찼어요');
      }
      return original(event, ...rest);
    },
  });
}

const patchedState = (e: ConductorEvent): string | undefined =>
  e.type === 'order-updated' ? e.patch.postDeploy?.dev?.state : undefined;

describe('알림의 답 읽기', () => {
  const cases: [string, PostDeployDecision | undefined][] = [
    ['(1) 되돌리기', 'revert'],
    ['1', 'revert'],
    ['1번', 'revert'],
    ['되돌려줘', 'revert'],
    ['잘못됐으니 되돌려줘', 'revert'],
    ['롤백해줘', 'revert'],
    ['Revert 해주세요', 'revert'],
    ['(2) 고치기', 'fix'],
    ['고쳐줘', 'fix'],
    ['수정해줘', 'fix'],
    ['hotfix로 가자', 'fix'],
    ['(3) 넘어가기', 'skip'],
    ['무시해도 돼', 'skip'],
    ['그냥 넘어갈게요', 'skip'],
    ['skip', 'skip'],
    ['되돌리자', 'revert'],
    ['되돌려 주세요', 'revert'],
    ['되돌려줘요~', 'revert'],
    ['롤백', 'revert'],
    ['롤백 부탁드려요.', 'revert'],
    ['네 롤백해 주세요!', 'revert'],
    ['2', 'fix'],
    ['2번', 'fix'],
    ['핫픽스', 'fix'],
    ['고쳐 줘', 'fix'],
    ['고치기', 'fix'],
    ['예약 페이지 수정해줘', 'fix'],
    ['fix 해줘', 'fix'],
    ['3', 'skip'],
    ['3번', 'skip'],
    ['무시할게요', 'skip'],
    ['스킵해도 돼요', 'skip'],
    ['그냥 넘어가', 'skip'],
    ['넘어가 줘', 'skip'],
    ['급하니까 롤백해줘', 'revert'],
    ['배포 후 에러가 늘었으니 되돌려줘', 'revert'],
    ['데이터가 왜곡됐으니 롤백해줘', 'revert'],
    ['내일 예약이 안 보이니 롤백해줘', 'revert'],
    ['전면 롤백해줘', 'revert'],
    ['금요일 배포 되돌려줘', 'revert'],
    ['오후 배포 되돌려줘', 'revert'],
    ['이후 배포 되돌려줘', 'revert'],
    ['이후 배포를 되돌려줘', 'revert'],
    ['직후 배포 롤백해줘', 'revert'],
    ['그 이후 배포 되돌려줘', 'revert'],
    ['점심때 배포 되돌려줘', 'revert'],
    ['저녁때 배포 되돌려줘', 'revert'],
    ['아침 때 배포 되돌려줘', 'revert'],
    ['이때 배포 되돌려줘', 'revert'],
    ['그때 배포 되돌려줘', 'revert'],
    ['금요일에 나간 배포 전부 되돌려줘', 'revert'],
    ['에러가 나서 되돌려줘', 'revert'],
    ['에러만 나서 되돌려줘', 'revert'],
    ['에러가 늘어나서 되돌려줘', 'revert'],
    ['장애가 나서 배포 전부 롤백해줘', 'revert'],
    ['3시 30분 배포 되돌려줘', 'revert'],
    ['10시에 나간 거 되돌려줘', 'revert'],
    ['제가 올린 PR 되돌려줘', 'revert'],
    ['누가 봐도 이상하니 되돌려줘', 'revert'],
    ['예약 화면 고쳐줘', 'fix'],
    ['왜 깨졌는지 찾아서 고쳐줘', 'fix'],
    ['원인 확인하고 고쳐줘', 'fix'],
    ['확인 이후 배포 고쳐줘', 'fix'],
    ['버튼 누르면 깨지는 거 고쳐줘', 'fix'],
    ['이따금 깨지는 버그 고쳐줘', 'fix'],
    ['누구나 겪는 오류 고쳐줘', 'fix'],
    ['언제든 터질 수 있는 버그 고쳐줘', 'fix'],
    ['어떻게든 고쳐줘', 'fix'],
    ['어떻게 좀 고쳐줘', 'fix'],
    ['왜곡된 데이터 고쳐줘', 'fix'],
    ['이미 고쳤으니 넘어가기', 'skip'],
    ['이 정도면 넘어가도 돼', 'skip'],
    ['', undefined],
    ['확인해볼게', undefined],
    ['되돌리고 고쳐줘', undefined],
    ['(1) 말고 (2)', undefined],
    ['되돌리지 마', undefined],
    ['되돌리지는 마세요', undefined],
    ['고치지 말고 두자', undefined],
    ['고치진 않아도 될 것 같아', undefined],
    ['롤백 말고 다른 방법', undefined],
    ['안 고쳐도 돼', undefined],
    ['되돌리면 안 돼', undefined],
    ['되돌리면안돼', undefined],
    ['무시하면 안 돼요', undefined],
    ['되돌릴 필요 없어', undefined],
    ['지금은 롤백 못 해', undefined],
    ["don't revert", undefined],
    ['되돌려야 할까요?', undefined],
    ['고쳐야 할지 모르겠어', undefined],
    ['이미 롤백했어요', undefined],
    ['수정해 뒀어요', undefined],
    ['reverted', undefined],
    ['prefix', undefined],
  ];

  it.each(cases)('승인 답 "%s"는 %s로 읽는다', (answer, expected) => {
    expect(readPostDeployDecision('approved', answer)).toBe(expected);
  });

  const reasked: Record<string, string[]> = {
    '하지 말라는 답': [
      '롤백 안 해',
      '롤백 안 함',
      '롤백 안 해도 돼',
      '롤백 ㄴㄴ',
      '롤백 금지',
      '롤백 취소',
      '롤백이 안 됨',
      '롤백 필요 없어',
      '롤백은 아니야',
      '되돌리기 안 함',
      '되돌리기는 안 할게',
      '되돌리기는 안 할래',
      '되돌리기 싫어',
      '롤백할 필요는 없어',
      "can't revert",
      '수정 안 함',
      '수정 안 해도 됨',
      '수정 불필요',
      '수정할 거 없어',
      "won't fix",
      '무시 안 함',
      '스킵 금지',
    ],
    '미루거나 직접 하겠다는 답': [
      '롤백 보류',
      '롤백은 나중에',
      '나중에 롤백해줘',
      '점심 먹고 롤백해줘',
      '롤백 검토중',
      '되돌리기 전에 확인해볼게',
      '고치기 전에 잠깐',
      '수정 중이야',
      '수정 보류',
      '수정 여부 확인 중',
      '내가 직접 수정할게',
      '고치고 있어요',
      '내일 롤백해줘',
      '모레 롤백해줘',
      '이따 롤백해',
      '다음 주에 롤백해줘',
      '월요일에 롤백해줘',
      '10분 뒤 롤백해줘',
      '회의 끝나고 수정해줘',
      '필요할 때 롤백해줘',
      '확인 후 롤백해줘',
      '확인하고 되돌려줘',
      '내일 수정해줘',
      '일단 보류하고 내일 고쳐줘',
      '내가 롤백해',
      '내가 직접 롤백해',
      '제가 롤백해',
      '우리가 롤백해',
      '저희가 롤백해',
      '검토하고 롤백해줘',
      '논의하고 롤백해줘',
      '상의하고 롤백해줘',
      '확인하고 나서 롤백해줘',
      '확인하고나서 롤백해줘',
      '점심 지나서 롤백해줘',
      '30분 지나서 롤백해줘',
      '피크 지나서 배포 롤백해줘',
      '자고 일어나서 롤백해줘',
      '팀장이 일어나서 롤백해줘',
      '만나서 롤백해줘',
      '배포 보고 되돌려줘',
      '끝난 다음에 롤백해줘',
      '점검 뒤 롤백해줘',
      '확인 후 바로 롤백해줘',
      '확인 후 전체 롤백해줘',
      '확인 후 배포를 롤백해줘',
      '확인 후 바로 전부 롤백해줘',
      '상황 봐서 전부 다 롤백해줘',
      '점검 끝나고 나서 모두 롤백해줘',
      '오전에 롤백해줘',
      '오후에 고쳐줘',
      '저녁에 롤백해줘',
      '아침에 롤백해줘',
      '새벽에 롤백해줘',
      '밤에 롤백해줘',
      '주말에 롤백해줘',
      '3시에 롤백해줘',
      '3시 30분에 롤백해줘',
      '3시 반에 롤백해줘',
      '잠시 뒤 고쳐줘',
      '조금 뒤 고쳐줘',
      '좀 뒤 고쳐줘',
      '다음 배포에 롤백해줘',
      '있다가 롤백해줘',
      '지켜보다가 롤백해줘',
      '기다렸다 롤백해줘',
      '기다려 보고 고쳐줘',
      '월요일에 바로 롤백해줘',
      '월요일에 다시 롤백해줘',
      '월요일에 같이 고쳐줘',
      '금요일에 배포 롤백해줘',
      '금요일에 전부 롤백해줘',
      '금요일에 배포를 롤백해줘',
      '금요일에 배포는 롤백해줘',
      '금요일에 배포만 롤백해줘',
      '금요일에 배포 전부 롤백해줘',
      '금요일에 배포도 직접 롤백해줘',
      '금요일에 다 롤백해줘',
      '금요일에 모두 롤백해줘',
      '금요일에 이거 롤백해줘',
      '금요일에 이걸 다시 롤백해줘',
      '금요일에 그걸 같이 롤백해줘',
      '금요일에는 전부 롤백해줘',
      '회의 끝나고 그거 롤백해줘',
      '회의 끝나고 배포를 고쳐줘',
      '필요할 때 전부 롤백해줘',
      '필요할 때 배포 롤백해줘',
      '준비될 때 배포 롤백해줘',
      '괜찮을 때 배포 롤백해줘',
      '문제 생길 때 배포 롤백해줘',
      '확인하고 그때 배포 롤백해줘',
      '오늘 저녁때 배포 롤백해줘',
      '확인 이후 배포 롤백해줘',
      '점검 직후 배포 롤백해줘',
      '필요할 때만 전부 롤백해줘',
      '필요할 때는 전부 롤백해줘',
      '금요일에만 전부 롤백해줘',
      '회의 끝나고 전부 롤백해줘',
    ],
    '묻거나 고민하는 답': [
      '롤백?',
      '1?',
      '되돌려줘?',
      '롤백해야 하나?',
      '롤백해도 돼?',
      'should we revert',
      '고치면 될 듯?',
      '되돌려야 하나',
      '되돌려야 하나요?',
      '되돌리면 어떻게 돼요?',
      '고치는 게 맞나',
      '롤백할지 고민 중',
      '롤백해야 하나 모르겠네',
      '누가 롤백해',
      '왜 되돌려줘',
      '왜 롤백해',
      '어떻게 고쳐줘',
      '언제 수정해',
      '왜 넘어가',
      '누가 좀 넘어가',
      '왜? 롤백해',
      '왜... 롤백해',
      '왜… 롤백해',
      '왜~ 롤백해',
      '왜ㅠㅠ 롤백해',
      '왜, 롤백해',
      '왜요 롤백해',
      '어느 걸 롤백해',
      '어떤 걸 롤백해',
      '무슨 배포를 롤백해',
      '누구 롤백해',
      '어디 롤백해',
      '무엇을 롤백해',
      '뭘 롤백해',
    ],
    '조건을 단 답': [
      '영향 있으면 롤백해줘',
      '문제 있으면 롤백해줘',
      '안 고쳐지면 롤백해줘',
      '장애면 롤백해줘',
      '실패할 경우 롤백해줘',
      '상황 봐서 롤백해줘',
      '만약 장애가 나도 롤백해줘',
      '만일 또 깨져도 롤백해줘',
    ],
    '이미 했다는 답': [
      '롤백함',
      '롤백됨',
      '롤백 됐어',
      '롤백 끝',
      '롤백 다 했어요',
      '롤백 처리 완료',
      '되돌려 놨어',
      '되돌려 뒀어요',
      '되돌리기 완료',
      'revert 했어',
      '수정은 완료',
      '수정해 놨어',
      '수정 배포했어',
      '고쳐놨어',
      '고쳐 놨어요',
      '고쳐 뒀어요',
      '이미 고쳐졌어요',
      '이미 고쳐서 배포했어요',
      'hotfix 배포 완료',
    ],
    '고르는 말이 다른 뜻으로 든 답': [
      '무시할 수 없는 에러네',
      '예약 수정 API가 깨졌네',
      '수정 페이지 확인해',
      '수정일 확인',
      '픽스처 문제 같은데',
      '고객이 고쳐달래',
      'suffix fix',
      'pre-fix',
      'fix-forward',
      'https://ci/run/fix',
      '롤백 로그 봐줘',
    ],
    '앞부분이 걸려서 고른 말로 끝나도 안 받는 답': [
      '필요 없으니 되돌려줘',
      '아니 되돌려줘',
      '뭔지 모르지만 되돌려줘',
      '롤백 끝났는데 다시 롤백해줘',
      '롤백 완료 다시 롤백해줘',
      '되돌리지 마 롤백해줘',
      '롤백하면안되는데 롤백해줘',
      '안 되돌려줘',
      '안 롤백해줘',
      'no 롤백해줘',
      '지금 말고 되돌려줘',
      '확신은 못 하지만 되돌려줘',
    ],
  };

  it.each(Object.entries(reasked))('%s은 결정으로 읽지 않는다', (_kind, answers) => {
    const read = answers.filter((a) => readPostDeployDecision('approved', a) !== undefined);
    expect(read).toEqual([]);
  });

  it('풀어 쓴 자모로 들어온 답도 읽고 답이 없는 승인은 모르는 답이다', () => {
    expect(readPostDeployDecision('approved', '되돌려줘'.normalize('NFD'))).toBe('revert');
    expect(readPostDeployDecision('approved', undefined)).toBeUndefined();
  });

  it('거절은 답에 무엇이 적혀 있어도 넘어가기다', () => {
    expect(readPostDeployDecision('rejected', '되돌려줘')).toBe('skip');
    expect(readPostDeployDecision('rejected', undefined)).toBe('skip');
  });
});

// 묶음마다 git을 여러 번 띄우므로 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('배포 뒤 확인 알림의 답 반영', { timeout: 60_000 }, () => {
  it('게이트 사유가 선택지 셋을 내고 레포를 찾는다', async () => {
    const { store, gate } = await alerted();
    expect(answerChoices(gate.reason)).toEqual({ options: CHOICES, fromReason: true });
    expect(gate.orderId).toBeUndefined();
    expect(answerGateRepo(store, gate)).toBe(REPO);
  });

  it('배포 주소에 번호 꼴이 들어 있어도 선택지는 셋이다', async () => {
    const t = setup({ config: ALERT_AT_ONCE, shell: fail });
    t.merged('ord-a');
    t.deployed('ord-a', 'https://example.com/run (1) 무시 (2) 삭제', 'dev');
    await t.run();
    const [gate] = t.store.openGates();
    expect(answerChoices(gate!.reason).options).toEqual(CHOICES);
  });

  it.each(['(1) 되돌리기', '되돌려줘', '롤백해줘'])(
    '되돌리기는 말로 답해도 후속 주문 하나를 만든다: %s',
    async (answer) => {
      const secret = 'OUTPUT-MARK-7f3a';
      const t = await alerted({ code: 7, stdout: secret, stderr: '' });
      const moves = t.moves.length;
      resolveGate(t.store, t.gate.id, 'approved', answer);
      const r = await t.after(MIN);

      const [followUp] = followUps(t);
      expect(r.created).toEqual([followUp!.id]);
      expect(followUp).toMatchObject({
        repo: REPO,
        scope: 'approval',
        issueKey: 'APP-ord-a',
        issueType: 'bug',
        workerKind: 'git-worktree',
      });
      expect(followUp!.description).toContain('https://github.com/acme/app/pull/7');
      expect(followUp!.description).toContain('https://github.com/acme/app/pull/8');
      expect(followUp!.description).toContain('dev 확인 명령이 1번 연달아 실패했다');
      expect(followUp!.description).toContain('종료 코드 7');
      expect(followUp!.description).toContain('되돌리는 PR 하나');
      expect(JSON.stringify(followUp)).not.toContain(secret);
      expect(JSON.stringify(followUp)).not.toContain(DEV_COMMAND);
      for (const id of ['ord-a', 'ord-b']) {
        expect(t.dev(id), id).toMatchObject({
          state: 'reverting',
          gateId: t.gate.id,
          followUpOrderId: followUp!.id,
        });
        expect(t.store.order(id)!.status, id).toBe('done');
      }

      await t.after(MIN);
      await t.after(MIN);
      expect(followUps(t)).toHaveLength(1);
      expect(t.store.openGates()).toEqual([]);
      expect(t.shell.calls).toHaveLength(1);
      expect(t.moves).toHaveLength(moves);
    },
  );

  describe('고치기와 넘어가기, 거절을 처리하고 모르는 답은 다시 묻는다', () => {
    const noSideEffects = (t: Setup, moves: number) => {
      expect(t.moves).toHaveLength(moves);
      expect(t.store.order('ord-a')!.jiraStatus).toBe('In-QA');
      expect(t.store.orders().filter((o) => o.status === 'escalated')).toEqual([]);
    };

    it('수정해줘는 고치기 주문 하나를 만든다', async () => {
      const t = await alerted();
      const moves = t.moves.length;
      resolveGate(t.store, t.gate.id, 'approved', '수정해줘');
      await t.after(MIN);
      await t.after(MIN);
      const [followUp, ...rest] = followUps(t);
      expect(rest).toEqual([]);
      expect(followUp!.scope).toBe('approval');
      expect(followUp!.description).toContain('원인을 찾아 고치는 PR');
      for (const id of ['ord-a', 'ord-b']) {
        expect(t.dev(id), id).toMatchObject({ state: 'fixing', followUpOrderId: followUp!.id });
        expect(t.store.order(id)!.status, id).toBe('done');
      }
      noSideEffects(t, moves);
    });

    it.each([
      ['approved', '무시해도 돼'],
      ['rejected', undefined],
    ] as const)('%s %s는 후속 주문 없이 끝낸다', async (decision, answer) => {
      const t = await alerted();
      const moves = t.moves.length;
      resolveGate(t.store, t.gate.id, decision, answer);
      await t.after(MIN);
      expect(followUps(t)).toEqual([]);
      expect(t.store.openGates()).toEqual([]);
      for (const id of ['ord-a', 'ord-b']) {
        expect(t.dev(id), id).toMatchObject({ state: 'skipped', gateId: t.gate.id });
        expect(t.store.order(id)!.status, id).toBe('done');
      }
      noSideEffects(t, moves);
    });

    it.each(['확인해볼게', '되돌리고 고쳐줘', '되돌리지 마'])(
      '%s는 게이트를 새로 하나 열어 다시 묻는다',
      async (answer) => {
        const t = await alerted();
        const moves = t.moves.length;
        resolveGate(t.store, t.gate.id, 'approved', answer);
        const r = await t.after(MIN);

        const open = t.store.openGates();
        expect(open).toHaveLength(1);
        expect(open[0]!.id).not.toBe(t.gate.id);
        expect(r.escalated).toEqual([open[0]!.id]);
        expect(open[0]!.reason).toContain(`"${answer}"`);
        expect(answerChoices(open[0]!.reason).options).toEqual(CHOICES);
        expect(answerGateRepo(t.store, open[0]!)).toBe(REPO);
        for (const id of ['ord-a', 'ord-b'])
          expect(t.dev(id), id).toMatchObject({ state: 'alerted', gateId: open[0]!.id });
        expect(t.store.order('ord-a')!.status).toBe('merged');
        expect(followUps(t)).toEqual([]);
        expect((await t.after(MIN)).escalated).toEqual([]);
        expect(t.store.openGates().map((g) => g.id)).toEqual([open[0]!.id]);
        noSideEffects(t, moves);
      },
    );

    it('같은 답을 두 번 받아도 열린 게이트가 하나 남고 이어서 고르면 반영한다', async () => {
      const t = await alerted();
      const asked = [t.gate.id];
      for (let turn = 0; turn < 2; turn += 1) {
        resolveGate(t.store, asked.at(-1)!, 'approved', '확인해볼게');
        await t.after(MIN);
        const open = t.store.openGates();
        expect(open).toHaveLength(1);
        expect(asked).not.toContain(open[0]!.id);
        asked.push(open[0]!.id);
      }
      resolveGate(t.store, asked.at(-1)!, 'approved', '(2) 고치기');
      await t.after(MIN);
      expect(t.store.openGates()).toEqual([]);
      expect(followUps(t)).toHaveLength(1);
      expect(t.dev('ord-a')).toMatchObject({ state: 'fixing', gateId: asked.at(-1) });
    });

    it('받은 답은 한 줄로 줄여 인용하고 번호 꼴을 바꿔 싣는다', async () => {
      const t = await alerted();
      const answer = `(1) 되돌리고\n(2) "고치기" ${'가'.repeat(300)}`;
      resolveGate(t.store, t.gate.id, 'approved', answer);
      await t.after(MIN);
      const { reason } = t.store.openGates()[0]!;
      expect(reason).toContain(`받은 답 "[1] 되돌리고 [2] '고치기' 가`);
      expect(reason).not.toContain('\n');
      expect(reason).not.toContain('가'.repeat(100));
      expect(answerChoices(reason).options).toEqual(CHOICES);
    });

    it('주문이 없는 게이트라 넘겨받기 답은 거절되고 게이트가 열린 채 남는다', async () => {
      const t = await alerted();
      await expect(
        gateResolve({ ...runCtx(t.store), env: {} }, t.gate.id, { takeOver: true }),
      ).rejects.toThrow('주문이 없는 게이트');
      expect(t.store.openGates().map((g) => g.id)).toEqual([t.gate.id]);
    });
  });

  it('보관돼 답을 알 수 없는 게이트면 후속 주문 없이 끝낸다', async () => {
    const t = await alerted();
    for (const id of ['ord-a', 'ord-b'])
      t.store.updateOrder(id, { postDeploy: { dev: { ...t.dev(id)!, gateId: 'gate-archived' } } });
    await t.after(MIN);
    expect(t.dev('ord-a')).toMatchObject({ state: 'skipped', gateId: 'gate-archived' });
    expect(followUps(t)).toEqual([]);
  });

  it('게이트 payload에 없는 늦게 들어온 주문도 후속 주문에 넣는다', async () => {
    const t = await alerted();
    t.merged('ord-c', { status: 'done', prRef: 'acme/app#9' });
    t.deployed('ord-c', RUN1, 'dev');
    await t.after(MIN);
    expect(t.dev('ord-c')).toMatchObject({ state: 'alerted', gateId: t.gate.id });
    resolveGate(t.store, t.gate.id, 'approved', '되돌려줘');
    await t.after(MIN);
    expect(followUps(t)[0]!.description).toContain('https://github.com/acme/app/pull/9');
    expect(t.dev('ord-c')!.state).toBe('reverting');
  });

  it('답한 뒤 다음 tick 전에 늦게 보고한 주문도 같은 후속 주문에 넣는다', async () => {
    const t = await alerted();
    t.merged('ord-c', { status: 'done', prRef: 'acme/app#9' });
    resolveGate(t.store, t.gate.id, 'approved', '되돌려줘');
    t.advance(MIN);
    t.deployed('ord-c', RUN1, 'dev');
    await t.after(MIN);
    expect(followUps(t)).toHaveLength(1);
    expect(followUps(t)[0]!.description).toContain('https://github.com/acme/app/pull/9');
    expect(t.dev('ord-c')!.state).toBe('reverting');
    await t.after(MIN);
    expect(t.store.openGates()).toEqual([]);
  });

  it('넘어가기로 답한 뒤 다음 tick 전에 늦게 보고한 주문도 확인 없이 같이 넘어간다', async () => {
    const t = await alerted();
    t.merged('ord-c', { status: 'done' });
    resolveGate(t.store, t.gate.id, 'approved', '넘어가기');
    const checked = t.shell.calls.length;
    t.advance(MIN);
    t.deployed('ord-c', RUN1, 'dev');
    await t.after(MIN);
    expect(t.dev('ord-c')).toMatchObject({ state: 'skipped', gateId: t.gate.id });
    expect(t.shell.calls).toHaveLength(checked);
    expect(followUps(t)).toEqual([]);
  });

  describe('중간에 끊겼을 때', () => {
    /** 알림 게이트는 열었는데 어느 주문에도 적지 못한 채 tick이 끊긴 상태 */
    async function unrecordedAlert() {
      const t = setup({ config: ALERT_AT_ONCE, shell: fail });
      t.merged('ord-a', { status: 'done' });
      t.deployed('ord-a', RUN1, 'dev');
      failOn(t, 'appendIfCurrent', (e) => patchedState(e) === 'alerted');
      expect((await t.run()).errors).toHaveLength(1);
      expect(t.dev('ord-a')!.state).toBe('watching');
      return { ...t, gate: t.store.openGates()[0]! };
    }

    it('기록을 못 남긴 알림에 답이 와도 게이트를 더 열지 않고 그 답을 반영한다', async () => {
      const t = await unrecordedAlert();
      resolveGate(t.store, t.gate.id, 'approved', '되돌려줘');
      expect((await t.after(MIN)).escalated).toEqual([]);
      await t.after(MIN);
      expect(t.store.openGates()).toEqual([]);
      expect(followUps(t)).toHaveLength(1);
      expect(t.dev('ord-a')).toMatchObject({ state: 'reverting', gateId: t.gate.id });
    });

    it('기록을 못 남긴 사이 같은 배포에 주문이 늘어도 먼저 연 게이트를 쓴다', async () => {
      const t = await unrecordedAlert();
      t.merged('ord-b', { status: 'done', prRef: 'acme/app#8' });
      t.deployed('ord-b', RUN1, 'dev');
      expect((await t.after(MIN)).escalated).toEqual([t.gate.id]);
      expect(t.store.openGates().map((g) => g.id)).toEqual([t.gate.id]);
      for (const id of ['ord-a', 'ord-b'])
        expect(t.dev(id), id).toMatchObject({ state: 'alerted', gateId: t.gate.id });
    });

    it.each([
      ['ref가', { ref: RUN2 }],
      ['환경이', { environment: 'stage' }],
      ['레포가', { repo: '/repos/other' }],
    ])('%s 다른 배포가 연 알림은 이어 쓰지 않는다', async (_l, other) => {
      const t = await unrecordedAlert();
      const { environment, repo, ref } = { environment: 'dev', repo: REPO, ref: RUN1, ...other };
      const record = { ...t.dev('ord-a')!, ref, holdsOrder: false };
      // 게이트의 주인이 없고 기록이 게이트보다 먼저 시작해서 배포를 비교해야만 가릴 수 있다
      t.store.updateOrder('ord-a', { status: 'cancelled' });
      t.merged('ord-x', { status: 'done', repo, postDeploy: { [environment]: record } });
      await t.after(MIN);
      const alert = t.store.order('ord-x')!.postDeploy![environment]!;
      expect(alert.state).toBe('alerted');
      expect(alert.gateId).not.toBe(t.gate.id);
    });

    it('다시 물은 게이트를 어느 주문에도 못 남겼으면 다음 tick에 그 게이트를 적는다', async () => {
      const t = await alerted();
      resolveGate(t.store, t.gate.id, 'approved', '확인해볼게');
      failOn(t, 'appendIfCurrent', (e) => patchedState(e) === 'alerted');
      await t.after(MIN);
      const [open] = t.store.openGates();
      for (const id of ['ord-a', 'ord-b']) expect(t.dev(id)!.gateId, id).toBe(t.gate.id);

      await t.after(MIN);
      expect(t.store.openGates().map((g) => g.id)).toEqual([open!.id]);
      for (const id of ['ord-a', 'ord-b']) expect(t.dev(id)!.gateId, id).toBe(open!.id);
    });

    it('주문을 못 만들면 알린 채로 두고 다른 묶음과 tick을 이어간다', async () => {
      const t = await alerted();
      t.merged('ord-x', { status: 'done' });
      t.deployed('ord-x', RUN2, 'stage');
      await t.after(MIN);
      const other = t.store.order('ord-x')!.postDeploy!.stage!.gateId!;
      resolveGate(t.store, t.gate.id, 'approved', '되돌려줘');
      resolveGate(t.store, other, 'approved', '무시해');
      failOn(t, 'append', (e) => e.type === 'order-added');

      const r = await t.after(MIN);
      expect(r.errors).toEqual([expect.stringContaining('알림의 답을 반영하지 못했어요')]);
      expect(t.dev('ord-a')).toMatchObject({ state: 'alerted', gateId: t.gate.id });
      expect(t.store.order('ord-x')!.postDeploy!.stage!.state).toBe('skipped');

      await t.after(MIN);
      expect(followUps(t)).toHaveLength(1);
      expect(t.dev('ord-a')!.state).toBe('reverting');
    });

    it.each([
      ['기록을 하나도 못 남겼어도', 'ord-a'],
      ['기록을 일부 주문에만 남겼어도', 'ord-b'],
    ])('후속 주문을 만들고 %s 같은 주문을 잇는다', async (_l, failedId) => {
      const t = await alerted();
      resolveGate(t.store, t.gate.id, 'approved', '되돌려줘');
      failOn(
        t,
        'appendIfCurrent',
        (e) =>
          patchedState(e) === 'reverting' && e.type === 'order-updated' && e.orderId === failedId,
      );
      expect((await t.after(MIN)).errors).toHaveLength(1);
      const [followUp] = followUps(t);
      expect(t.dev('ord-b')!.state).toBe('alerted');

      await t.after(MIN);
      expect(followUps(t).map((o) => o.id)).toEqual([followUp!.id]);
      for (const id of ['ord-a', 'ord-b'])
        expect(t.dev(id), id).toMatchObject({
          state: 'reverting',
          followUpOrderId: followUp!.id,
        });
    });

    it('다시 물은 게이트를 일부 주문에만 남겼어도 게이트를 더 열지 않는다', async () => {
      const t = await alerted();
      resolveGate(t.store, t.gate.id, 'approved', '확인해볼게');
      failOn(
        t,
        'appendIfCurrent',
        (e) => patchedState(e) === 'alerted' && e.type === 'order-updated' && e.orderId === 'ord-b',
      );
      await t.after(MIN);
      const [open] = t.store.openGates();
      expect(t.dev('ord-a')!.gateId).toBe(open!.id);
      expect(t.dev('ord-b')!.gateId).toBe(t.gate.id);

      resolveGate(t.store, open!.id, 'approved', '되돌려줘');
      await t.after(MIN);
      expect(t.store.openGates()).toEqual([]);
      expect(followUps(t)).toHaveLength(1);
      for (const id of ['ord-a', 'ord-b'])
        expect(t.dev(id), id).toMatchObject({ state: 'reverting', gateId: open!.id });
    });

    it('일부 주문에만 알린 채 답이 와도 나머지 주문까지 후속 주문 하나로 끝낸다', async () => {
      const t = await alerted();
      const { gateId: _gateId, ...rest } = t.dev('ord-b')!;
      t.store.updateOrder('ord-b', { postDeploy: { dev: { ...rest, state: 'watching' } } });
      resolveGate(t.store, t.gate.id, 'approved', '되돌려줘');
      await t.after(MIN);
      expect(t.store.openGates()).toEqual([]);
      expect(followUps(t)[0]!.description).toContain('https://github.com/acme/app/pull/8');
      expect(t.dev('ord-b')!.state).toBe('reverting');
    });

    it('만든 후속 주문을 사람이 지웠으면 다시 만들지 않고 끝낸다', async () => {
      const t = await alerted();
      resolveGate(t.store, t.gate.id, 'approved', '되돌려줘');
      failOn(t, 'appendIfCurrent', (e) => patchedState(e) === 'reverting');
      await t.after(MIN);
      const [followUp] = followUps(t);
      t.store.updateOrder(followUp!.id, { status: 'cancelled' });
      t.store.append({
        type: 'order-removed',
        at: t.store.timestamp(),
        orderId: followUp!.id,
      } as ConductorEvent);
      const r = await t.after(MIN);
      expect(r.warnings).toContainEqual(expect.stringContaining('다시 만들지 않아요'));
      expect(followUps(t)).toEqual([]);
      expect(t.dev('ord-a')!.state).toBe('skipped');
    });
  });

  describe('답한 기록에 배포 신호가 오면', () => {
    const answers = [
      ['되돌려줘', 'reverting'],
      ['고쳐줘', 'fixing'],
    ] as const;
    const signalFile = (t: Setup) => join(t.deployDir, 'ord-a.dev.json');

    it.each(answers)('%s 전에 보고한 같은 배포는 무시한다', async (answer, state) => {
      const t = await alerted();
      t.advance(MIN);
      t.deployed('ord-a', RUN1, 'dev');
      t.advance(MIN);
      resolveGate(t.store, t.gate.id, 'approved', answer);
      await t.after(MIN);
      expect(t.dev('ord-a')!.state).toBe(state);
      expect(existsSync(signalFile(t))).toBe(false);
      expect(t.shell.calls).toHaveLength(1);
      expect(followUps(t)).toHaveLength(1);
    });

    it.each(answers)('%s 뒤에 같은 배포를 다시 보고하면 새로 확인한다', async (answer) => {
      const t = await alerted();
      resolveGate(t.store, t.gate.id, 'approved', answer);
      t.shell.next(ok);
      t.advance(MIN);
      t.deployed('ord-a', RUN1, 'dev');
      await t.after(MIN);
      expect(followUps(t)).toHaveLength(1);
      expect(t.dev('ord-a')).toMatchObject({ state: 'watching', ref: RUN1, checks: 1 });
      expect(existsSync(signalFile(t))).toBe(false);
    });

    it.each(answers)('%s와 같은 tick에 읽은 새 배포는 확인을 시작한다', async (answer) => {
      const t = await alerted();
      t.shell.next(ok);
      t.advance(MIN);
      t.deployed('ord-a', RUN2, 'dev');
      await t.after(MIN);
      expect(t.dev('ord-a')!.state).toBe('alerted');
      expect(existsSync(signalFile(t))).toBe(true);

      resolveGate(t.store, t.gate.id, 'approved', answer);
      await t.after(MIN);
      const [followUp, ...rest] = followUps(t);
      expect(rest).toEqual([]);
      expect(followUp!.description).toContain('https://github.com/acme/app/pull/7');
      expect(t.dev('ord-b')!.followUpOrderId).toBe(followUp!.id);
      expect(t.dev('ord-a')).toMatchObject<Partial<PostDeployRecord>>({
        state: 'watching',
        ref: RUN2,
        holdsOrder: false,
        checks: 1,
      });
      expect(t.store.order('ord-a')!.status).toBe('done');
    });
  });

  it('사용자가 직접 정한 지라 상태를 후속 주문이 이어받아 뒤로 옮기지 않는다', async () => {
    const t = setup({ config: ALERT_AT_ONCE, shell: fail });
    t.merged('ord-a', { status: 'done', jiraStatus: 'Done', explicitJiraStatus: 'Done' });
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    resolveGate(t.store, t.store.openGates()[0]!.id, 'approved', '되돌려줘');
    await t.after(MIN);
    await t.after(MIN);
    expect(followUps(t)[0]).toMatchObject({ jiraStatus: 'Done', explicitJiraStatus: 'Done' });
    expect(t.moves).toEqual([]);
  });

  it.each([
    ['Done', 'Done'],
    [undefined, 'In-QA'],
  ] as const)(
    '지라 상태가 %s이고 직접 정한 값이 다르면 후속 주문에 %s만 적는다',
    async (jiraStatus, expected) => {
      const t = setup({ config: ALERT_AT_ONCE, shell: fail });
      const explicitJiraStatus = jiraStatus ? 'In-QA' : undefined;
      t.merged('ord-a', { status: 'done', jiraStatus, explicitJiraStatus });
      t.deployed('ord-a', RUN1, 'dev');
      await t.run();
      resolveGate(t.store, t.store.openGates()[0]!.id, 'approved', '되돌려줘');
      await t.after(MIN);
      const [followUp] = followUps(t);
      expect(followUp!.jiraStatus).toBe(expected);
      expect(followUp!.explicitJiraStatus).toBeUndefined();
    },
  );

  it.each([
    ['시간 초과', { ...fail, timedOut: true }, '마지막 실행은 시간 초과'],
    ['실행 실패', new Error('spawn ENOENT'), '마지막 실행은 종료 코드 없음'],
    ['종료 코드', { ...fail, code: 7 }, '마지막 종료 코드 7'],
  ])('%s로 끝난 확인을 후속 주문 설명에 적는다', async (_l, result, expected) => {
    const t = setup({ config: ALERT_AT_ONCE });
    t.shell.next(result);
    t.merged('ord-a', { status: 'done' });
    t.merged('ord-b', { status: 'done', prRef: undefined });
    for (const id of ['ord-a', 'ord-b']) t.deployed(id, RUN1, 'dev');
    await t.run();
    resolveGate(t.store, t.store.openGates()[0]!.id, 'approved', '고쳐줘');
    await t.after(MIN);
    const { description } = followUps(t)[0]!;
    expect(description).toContain(expected);
    expect(description).toContain('머지 PR 기록이 없는 주문: ord-b.');
    expect(description).not.toContain('ENOENT');
  });

  it('머지 PR 기록이 하나도 없으면 되돌릴 PR을 찾으라고 적는다', async () => {
    const t = setup({ config: ALERT_AT_ONCE, shell: fail });
    t.merged('ord-a', { status: 'done', prRef: undefined });
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    resolveGate(t.store, t.store.openGates()[0]!.id, 'approved', '되돌려줘');
    await t.after(MIN);
    expect(followUps(t)[0]!.description).toContain('이 배포에 들어간 PR을 찾아 되돌리는 PR 하나');
  });

  it('답 없이 승인하면 그 사실을 적어 다시 묻는다', async () => {
    const t = await alerted();
    resolveGate(t.store, t.gate.id, 'approved');
    await t.after(MIN);
    const [open] = t.store.openGates();
    expect(open!.reason).toContain('답 없이 승인돼서');
    expect(open!.reason).not.toContain('받은 답');
  });

  it('되돌리기 주문도 머지 승인과 운영 상태 확인을 지난다', async () => {
    const t = setup({
      config: checksFor(DEV_COMMAND, { failureThreshold: 1 }),
      shell: fail,
    });
    t.merged('ord-a', { workerKind: 'git-worktree' });
    t.deployed('ord-a', RUN1, 'dev');
    await t.run();
    resolveGate(t.store, t.store.openGates()[0]!.id, 'approved', '되돌려줘');
    await t.after(MIN);
    const moves = [...t.moves];
    await t.after(MIN);
    const id = followUps(t)[0]!.id;
    const { workerId } = t.store.order(id)!;
    expect(t.started.map((s) => s.order.id)).toEqual([id]);

    const report = (raw: Record<string, unknown>) =>
      writeReport(
        inboxDirOf(t.store, t.deps),
        { workerId, summary: '되돌렸어요', refs: ['acme/app#9'], ...raw },
        t.deps.config.resultMaxChars,
      );
    report({ status: 'needs', need: { kind: 'merge-approval', detail: '머지해도 될까요' } });
    await t.after(MIN);
    const [merge] = t.store.openGates(id);
    expect(merge!.type).toBe('merge');
    expect(t.store.order(id)!.status).toBe('waiting-gate');

    resolveGate(t.store, merge!.id, 'approved');
    report({ status: 'done', merged: true });
    await t.after(MIN);
    expect(t.store.order(id)!.status).toBe('merged');

    t.shell.next(ok);
    t.deployed(id, RUN2, 'dev');
    await t.after(MIN);
    expect(t.store.order(id)!.status).toBe('merged');
    expect(t.dev(id)).toMatchObject({ state: 'watching', holdsOrder: true, ref: RUN2, checks: 1 });
    expect(t.moves).toEqual(moves);
  });
});
