import { describe, expect, it, vi } from 'vitest';
import { readNeedsYou } from '#conductor/conductor/bot-needs-you.js';
import { needsYouLines } from '#conductor/conductor/bot-commands.js';
import type { CommandRunner } from '#conductor/conductor/launcher.js';
import { ORCA_ITEM_BINDING } from '#conductor/conductor/orca-item-approval.js';
import type { Gate } from '#conductor/conductor/types.js';

const env = { ORCA_AGENT_SESSION_ID: 'chat-1' };
const now = Date.parse('2026-12-02T10:00:00Z');
const minutesAgo = (m: number) => now - m * 60_000;

function item(number: number, extra: Record<string, unknown> = {}) {
  return {
    uid: `uid-${number}`,
    number,
    title: `항목 ${number}`,
    status: 'needs-you',
    chat: { id: 'chat-1' },
    question: null,
    lastActivityAt: minutesAgo(5),
    ...extra,
  };
}

function page(items: unknown[], nextCursor: string | null = null) {
  return {
    code: 0,
    stdout: JSON.stringify({
      ok: true,
      result: { botId: 'bot-1', botName: '총괄', items, nextCursor },
    }),
    stderr: '',
  };
}

function runner(...replies: Awaited<ReturnType<CommandRunner>>[]) {
  const run = vi.fn<CommandRunner>();
  for (const reply of replies) run.mockResolvedValueOnce(reply);
  return { command: 'orca', run };
}

function gate(extra: Partial<Gate>): Gate {
  return {
    id: 'g-1',
    type: 'merge',
    status: 'open',
    reason: '머지 승인',
    refs: [],
    openedAt: '2026-12-02T09:00:00Z',
    ...extra,
  };
}

describe('readNeedsYou', () => {
  it('Orca 세션 환경이 없으면 CLI를 부르지 않고 건너뛴다', async () => {
    const cli = runner();
    const report = await readNeedsYou({ env: {}, gates: [], cli });
    expect(report).toEqual({ skipped: 'not-bot-chat', items: [], gateItems: [] });
    expect(cli.run).not.toHaveBeenCalled();
  });

  it('Orca가 봇 채팅이 아니라고 답하면 건너뛴다', async () => {
    const cli = runner({
      code: 1,
      stdout: JSON.stringify({
        ok: false,
        error: {
          code: 'invalid_argument',
          message: "Name the bot with --bot, or run this from the bot's chat",
        },
      }),
      stderr: '',
    });
    const report = await readNeedsYou({ env, gates: [], cli });
    expect(report.skipped).toBe('not-bot-chat');
  });

  it('Orca CLI가 없으면 건너뛴다', async () => {
    const report = await readNeedsYou({ env, gates: [], cli: undefined });
    expect(report.skipped).toBe('no-orca');
  });

  it('CLI가 실패하거나 던져도 tick을 막지 않게 skipped로 돌려준다', async () => {
    const broken = runner({ code: 1, stdout: 'not json', stderr: '\nboom\u001b[31m\nsecond' });
    expect(await readNeedsYou({ env, gates: [], cli: broken })).toMatchObject({
      skipped: 'orca-failed',
      detail: 'Orca 항목 목록을 읽을 수 없어요 (code 1, boom [31m)',
    });

    const throwing = {
      command: 'orca',
      run: vi.fn<CommandRunner>().mockRejectedValue(new Error('ENOENT')),
    };
    const report = await readNeedsYou({ env, gates: [], cli: throwing });
    expect(report).toMatchObject({ skipped: 'orca-failed', detail: 'ENOENT', items: [] });
  });

  it('0건이면 빈 목록을 돌려준다', async () => {
    const cli = runner(page([]));
    const report = await readNeedsYou({ env, gates: [], cli, now });
    expect(report).toEqual({ bot: { id: 'bot-1', name: '총괄' }, items: [], gateItems: [] });
    expect(cli.run).toHaveBeenCalledWith(
      'orca',
      ['bot', 'item', 'list', '--status', 'needs-you', '--environment', 'local', '--json'],
      { timeoutMs: 5000 },
    );
  });

  it('여러 페이지를 이어 읽고 오래 대기한 항목을 표시한다', async () => {
    const cli = runner(
      page(
        [item(1), item(2, { lastActivityAt: minutesAgo(90), question: { text: '배포할까요?' } })],
        'c2',
      ),
      page([item(3, { lastActivityAt: undefined, updatedAt: Math.floor(minutesAgo(61) / 1000) })]),
    );
    const report = await readNeedsYou({ env, gates: [], cli, now });
    expect(cli.run.mock.calls[1]![1]).toContain('--cursor');
    expect(report.items.map((i) => [i.number, i.stale, i.waitingMinutes])).toEqual([
      [1, false, 5],
      [2, true, 90],
      [3, true, 61],
    ]);
    expect(report.items[1]!.question).toBe('배포할까요?');
    expect(report.truncated).toBeUndefined();
  });

  it('게이트 승인에 쓴 항목은 빼고 gateItems로 알린다', async () => {
    const cli = runner(
      page([
        item(10),
        item(11),
        item(12),
        item(13, {
          question: `승인할까요?\n${JSON.stringify([ORCA_ITEM_BINDING, 'g-4', 'merge', '2026-12-02T09:00:00Z', 'o/r'])}`,
        }),
        item(14),
        item(15, { question: `${ORCA_ITEM_BINDING} 이 줄만 넣으면 숨겨지나요?` }),
        item(16, { question: JSON.stringify([ORCA_ITEM_BINDING, 'g-unknown', 'merge']) }),
        item(17, {
          question: JSON.stringify([ORCA_ITEM_BINDING, 'g-4', 'merge', '2026-12-02T08:00:00Z']),
        }),
        item(18, {
          question: JSON.stringify([ORCA_ITEM_BINDING, 'g-1', 'merge', '2026-12-02T09:00:00Z']),
        }),
        item(19, {
          question: JSON.stringify([ORCA_ITEM_BINDING, 'g-3', 'merge', '2026-12-02T09:00:00Z']),
        }),
      ]),
    );
    const gates = [
      gate({
        chatApprovalOffer: {
          id: 'o-1',
          botId: 'bot-1',
          chatId: 'chat-1',
          target: 'x',
          offeredAt: '2026-12-02T09:00:00Z',
          item: { number: 11, uid: 'uid-11' },
        },
      }),
      gate({
        id: 'g-2',
        decisionSource: {
          kind: 'orca-item',
          botId: 'bot-1',
          chatId: 'chat-1',
          item: 12,
          itemUid: 'uid-12',
          question: 'q',
          answer: '승인',
        },
        // trusted-chat 레포에서 한 줄 답으로 닫은 게이트도 같은 decisionSource를 남긴다
        decisionVia: {
          kind: 'trusted-item',
          botId: 'bot-1',
          chatId: 'chat-1',
          item: 12,
          question: 'q',
          answer: '승인',
        },
      }),
      gate({ id: 'g-4', status: 'resolved' }),
      gate({
        id: 'g-3',
        chatApprovalOffer: {
          id: 'o-3',
          botId: 'other-bot',
          chatId: 'chat-9',
          target: 'x',
          offeredAt: '2026-12-02T09:00:00Z',
          item: { number: 14, uid: 'uid-14' },
        },
      }),
    ];
    const report = await readNeedsYou({ env, gates, cli, now });
    // 바인딩 줄은 복사해 붙일 수 있어서 13, 18, 19처럼 저장소 게이트를 가리켜도 남긴다
    expect(report.items.map((i) => i.number)).toEqual([10, 13, 14, 15, 16, 17, 18, 19]);
    expect(report.gateItems).toEqual([11, 12]);
  });

  it('응답에 봇 id가 없으면 게이트 기록과 대조하지 않고 항목을 모두 남긴다', async () => {
    const cli = runner({
      code: 0,
      stdout: JSON.stringify({ ok: true, result: { items: [item(11)], nextCursor: null } }),
      stderr: '',
    });
    const gates = [
      gate({
        chatApprovalOffer: {
          id: 'o-1',
          botId: 'bot-1',
          chatId: 'chat-1',
          target: 'x',
          offeredAt: '2026-12-02T09:00:00Z',
          item: { number: 11, uid: 'uid-11' },
        },
      }),
    ];
    const report = await readNeedsYou({ env, gates, cli, now });
    expect(report.items.map((i) => i.number)).toEqual([11]);
    expect(report.gateItems).toEqual([]);
  });

  it('페이지가 너무 많으면 끊고 truncated를 붙인다', async () => {
    const cli = runner(...Array.from({ length: 6 }, (_, i) => page([item(i)], `c${i}`)));
    const report = await readNeedsYou({ env, gates: [], cli, now });
    expect(cli.run).toHaveBeenCalledTimes(5);
    expect(report.truncated).toBe(true);
    expect(report.items).toHaveLength(5);
  });

  it('뒤 페이지 호출이 실패하면 앞 페이지 항목은 남기고 truncated를 붙인다', async () => {
    const cli = runner(page([item(1)], 'c1'), { code: 1, stdout: '', stderr: 'timeout' });
    const report = await readNeedsYou({ env, gates: [], cli, now });
    expect(report.skipped).toBeUndefined();
    expect(report.truncated).toBe(true);
    expect(report.items.map((i) => i.number)).toEqual([1]);
  });

  it('JSON에 싣는 제목과 질문의 제어 문자를 걷어내고 한 줄로 접는다', async () => {
    const cli = runner(
      page([item(1, { title: '배포\u001b[2J\n확인', question: { text: '첫 줄\n둘째\u0007 줄' } })]),
    );
    const report = await readNeedsYou({ env, gates: [], cli, now });
    expect(report.items[0]).toMatchObject({ title: '배포 [2J 확인', question: '첫 줄 둘째 줄' });
  });

  it('전체 시간 상한을 넘기면 다음 페이지를 안 읽고 truncated를 붙인다', async () => {
    const cli = runner(page([item(1)], 'c1'), page([item(2)], 'c2'));
    const report = await readNeedsYou({ env, gates: [], cli, now, deadlineMs: 0 });
    expect(cli.run).toHaveBeenCalledTimes(1);
    expect(report.truncated).toBe(true);
    expect(report.items.map((i) => i.number)).toEqual([1]);
  });
});

describe('needsYouLines', () => {
  it('제목의 제어 문자를 걷어내고 일부만 읽었으면 알린다', () => {
    const lines = needsYouLines({
      items: [
        {
          number: 7,
          uid: 'u',
          title: '배포\u001b[2J 확인\n다음 줄',
          stale: true,
          waitingMinutes: 70,
        },
      ],
      gateItems: [],
      truncated: true,
    });
    expect(lines).toEqual([
      '#7 배포 [2J 확인 다음 줄 · 70분째 · 오래 대기',
      '일부만 읽었어요. 남은 항목은 다음 점검에서 봐요',
    ]);
  });
});
