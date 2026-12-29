import { describe, expect, it } from 'vitest';
import {
  ORCA_ITEM_BINDING,
  ORCA_OPS_BINDING,
  parseItemShow,
  readItemAnswer,
  readItemDecision,
} from '#conductor/conductor/orca-item-approval.js';
import { orcaAskData } from './fixtures.js';

// 가상 봇과 게이트만 쓴다
const owner = { botId: 'ops-bot', name: 'Conductor', chatId: 'ops-home' };
const bot = { kind: 'bot', botId: owner.botId, chatId: owner.chatId };
const binding = JSON.stringify([ORCA_ITEM_BINDING, 'gate-1', 'merge']);
const otherBinding = JSON.stringify([ORCA_ITEM_BINDING, 'gate-2', 'merge']);
const opsBinding = JSON.stringify([ORCA_OPS_BINDING, 'release', 1]);
const legacy = (context: string) => ({ text: context });

type Data = Record<string, unknown>;

const input = (question: Data, between: Data[], text: string) => ({
  show: parseItemShow({
    item: { uid: 'uid-7', number: 7, owner: { botId: owner.botId }, chat: { id: owner.chatId } },
    events: [
      { id: 'e11', kind: 'commented', actor: bot, data: question },
      ...between.map((data, i) => ({ id: `e11-${i}`, kind: 'commented', actor: bot, data })),
      { id: 'e12', kind: 'commented', actor: { kind: 'owner' }, data: { text, answers: 'e11' } },
    ],
  }),
  owner,
  item: 7,
  question: 'e11',
  answer: 'e12',
  binding,
});
const decide = (question: Data, between: Data[] = [], text = '승인') =>
  readItemDecision(input(question, between, text));
const answer = (question: Data, between: Data[] = [], text = '처리했어요') =>
  readItemAnswer({ ...input(question, between, text), rejectOption: '거절' });

const asked = orcaAskData(`사유\n${binding}`);
const NOT_QUESTION = '묻는 운영 봇의 질문이 아니에요';
const NEWER = '더 새 질문이 있어요';
const UNREADABLE = 'data.ask를 읽을 수 없어요';

describe('질문과 선택지가 text 끝에 붙은 Orca 항목', () => {
  it('맥락 글 끝 줄의 binding으로 승인, 거절, 자유 답을 읽는다', () => {
    expect(asked.text.trimEnd().endsWith(binding)).toBe(false);
    expect(decide(asked)).toMatchObject({ decision: 'approved', kind: 'button' });
    expect(decide(asked, [], '거절')).toMatchObject({ decision: 'rejected', kind: 'button' });
    expect(answer(asked)).toMatchObject({ decision: 'approved', text: '처리했어요' });
  });

  it.each<[string, Data]>([
    ['맥락 글 중간', orcaAskData(`초안\n${binding}\n이어지는 글`)],
    ['다른 게이트 질문의 맥락 글 중간', orcaAskData(`초안\n${binding}\n${otherBinding}`)],
    ['질문 문구', orcaAskData('사유', { prompt: `진행할까요?\n${binding}` })],
    ['마지막 선택지', orcaAskData('사유', { options: ['승인', binding] })],
    ['맥락 없는 질문 문구', orcaAskData(undefined, { prompt: binding })],
    ['맥락 없는 질문의 text 끝 줄', { ...orcaAskData(undefined), text: `진행할까요?\n${binding}` }],
    ['ask에는 없고 text 끝 줄', { ...orcaAskData('사유'), text: `사유\n${binding}` }],
  ])('%s에 심은 binding은 받지 않는다', (_where, question) => {
    expect(() => decide(question)).toThrow(NOT_QUESTION);
    expect(() => answer(question)).toThrow(NOT_QUESTION);
  });
});

const text = `사유\n${binding}`;
const questions = [{ prompt: '진행할까요?' }];
const malformed: [string, unknown][] = [
  ['null', null],
  ['문자열', text],
  ['배열', [{ context: text, questions }]],
  ['질문 목록이 없는 객체', { context: text }],
  ['질문이 빈 객체', { context: text, questions: [] }],
  ['질문 모양이 다른 객체', { context: text, questions: ['진행할까요?'] }],
  ['질문 문구가 없는 객체', { context: text, questions: [{ options: [] }] }],
  [
    '질문 하나만 어긋난 객체',
    { context: text, questions: [{ prompt: '진행할까요?' }, { options: [] }] },
  ],
  ['맥락이 문자열이 아닌 객체', { context: [text], questions }],
  ['맥락이 null인 객체', { context: null, questions }],
];

describe('모양이 어긋난 data.ask', () => {
  it.each(malformed)('ask가 %s이면 text 끝 줄이 binding이어도 받지 않는다', (_name, ask) => {
    expect(() => decide({ text, ask })).toThrow(UNREADABLE);
    expect(() => answer({ text, ask })).toThrow(UNREADABLE);
  });

  it.each(malformed)(
    '질문과 답 사이에 ask가 %s인 댓글이 끼면 더 새 질문으로 센다',
    (_name, ask) => {
      expect(() => decide(asked, [{ text: '다시 물어요', ask }])).toThrow(NEWER);
      expect(() => decide(legacy(text), [{ text: '다시 물어요', ask }])).toThrow(NEWER);
    },
  );
});

describe('새 모양과 옛 모양이 섞인 이력의 더 새 질문', () => {
  const shapes = { 옛: legacy, 새: (context: string) => orcaAskData(context) };
  const pairs = (['옛', '새'] as const).flatMap((first) =>
    (['옛', '새'] as const).map((second) => [first, second] as const),
  );

  it.each(pairs)('%s 모양 질문 뒤에 %s 모양 질문이 오면 앞 질문의 답을 받지 않는다', (a, b) => {
    const first = shapes[a](text);
    for (const later of [binding, otherBinding, opsBinding]) {
      const newer = shapes[b](`다시 물어요\n${later}`);
      expect(() => decide(first, [newer])).toThrow(NEWER);
      expect(() => answer(first, [newer])).toThrow(NEWER);
    }
  });

  it.each(['옛', '새'] as const)('%s 모양 질문 뒤에 질문이 아닌 댓글이 와도 답을 받는다', (a) => {
    const first = shapes[a](text);
    expect(decide(first, [{ text: '진행 중이에요' }, {}])).toMatchObject({ decision: 'approved' });
    // 게이트를 묻지 않는 질문은 binding이 없다
    expect(decide(first, [orcaAskData(undefined), orcaAskData('참고할 글')])).toMatchObject({
      decision: 'approved',
    });
  });
});
