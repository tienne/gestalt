import { describe, expect, it, vi } from 'vitest';
import { readConductorMonitor } from '#conductor/conductor/monitor.js';
import type { CommandRunner } from '#conductor/conductor/launcher.js';

const owner = { botId: 'bot-test', name: '컨덕터 fixture', chatId: 'chat-test' };
const slot = 1_795_537_500_000;
const automation = {
  id: 'automation-test',
  bot: { botId: owner.botId, runsIn: 'chat', resultsTo: 'chat', chat: { sessionId: owner.chatId } },
  rrule: '*/10 * * * *',
  precheck: null,
  nextRunAt: slot + 600_000,
  enabled: true,
};
const run = {
  id: 'run-test',
  automationId: automation.id,
  trigger: 'scheduled',
  scheduledFor: slot,
  dispatchedAt: slot + 20,
  chatSessionId: owner.chatId,
};
const postFailed = {
  ...run,
  status: 'dispatch_failed',
  error:
    "This run's message was answered together with another message, so its result wasn't posted.",
  outputSnapshot: null,
};
const chatUnavailable = {
  ...run,
  status: 'dispatch_failed',
  dispatchedAt: null,
  chatSessionId: null,
  error:
    '컨덕터 fixture has no chat chat:chat-test that takes mail, so pick one that `orca bot chats --bot "컨덕터 fixture"` lists.',
};
const skipped = {
  ...run,
  id: 'run-skip',
  scheduledFor: slot + 600_000,
  status: 'skipped_precheck',
  dispatchedAt: null,
  chatSessionId: null,
  precheckResult: { command: 'test -f ready', exitCode: 1, timedOut: false, error: null },
};
const completed = {
  ...run,
  status: 'completed',
  error: null,
  outputSnapshot: { format: 'plain_text', content: '합성 결과', capturedAt: slot + 9_000 },
};
const quiet = {
  ...completed,
  id: 'run-quiet',
  scheduledFor: slot + 600_000,
  dispatchedAt: slot + 600_020,
  outputSnapshot: null,
};

function cli(rows: unknown[], automations: unknown[] = [automation]) {
  return vi.fn<CommandRunner>(async (_command, args) => ({
    code: 0,
    stdout: JSON.stringify({
      ok: true,
      result: args[1] === 'list' ? { automations } : { runs: rows },
    }),
    stderr: '',
  }));
}

describe('readConductorMonitor', () => {
  it('닫힌 채팅으로 인해 실행되지 않은 기록과 게시하지 못한 기록을 구분한다', async () => {
    for (const [row, state] of [
      [chatUnavailable, 'chat-unavailable'],
      [postFailed, 'post-failed'],
    ] as const) {
      const result = await readConductorMonitor(owner, 'orca-fixture', cli([row]));
      expect(result?.latestPosting).toEqual({ id: run.id, at: slot, state });
    }
  });

  it('최근 점검이 건너뜀이어도 직전 결과와 Orca가 알려준 다음 실행 시각을 보여준다', async () => {
    const fake = cli([skipped, completed]);
    const result = await readConductorMonitor(owner, 'orca-fixture', fake);
    expect(result).toEqual({
      automationId: automation.id,
      nextCheckAt: slot + 600_000,
      latestRun: { id: 'run-skip', at: slot + 600_000, state: 'precheck-skipped' },
      latestPosting: { id: run.id, at: slot, state: 'completed' },
    });
    expect(fake.mock.calls.map(([, args]) => args)).toEqual([
      ['automations', 'list', '--environment', 'local', '--json'],
      [
        'automations',
        'runs',
        '--id',
        automation.id,
        '--limit',
        '100',
        '--environment',
        'local',
        '--json',
      ],
    ]);
  });

  it('실행 대상을 확인할 수 없으면 성공을 추정하지 않는다', async () => {
    const result = await readConductorMonitor(
      owner,
      'orca-fixture',
      cli([
        { ...completed, chatSessionId: 'different-chat' },
        { ...completed, automationId: 'unrelated-automation' },
      ]),
    );
    expect(result?.latestPosting?.state).toBe('unknown');
    expect(
      (
        await readConductorMonitor(
          owner,
          'orca-fixture',
          cli([{ ...completed, outputSnapshot: { format: 'plain_text', content: ' ' } }]),
        )
      )?.latestPosting?.state,
    ).toBe('unknown');
  });

  it('사전 검사 명령이 잘못돼 건너뛴 실행은 정상 건너뜀으로 보지 않는다', async () => {
    for (const exitCode of [2, 127]) {
      const broken = { ...skipped, precheckResult: { ...skipped.precheckResult, exitCode } };
      const result = await readConductorMonitor(owner, 'orca-fixture', cli([broken, completed]));
      expect(result?.latestPosting).toMatchObject({ id: broken.id, state: 'unknown' });
    }
  });

  it('게시 없이 끝난 점검은 최근 실행으로만 두고 직전 게시 결과를 찾는다', async () => {
    const result = await readConductorMonitor(owner, 'orca-fixture', cli([quiet, completed]));
    expect(result?.latestRun).toEqual({ id: quiet.id, at: slot + 600_000, state: 'no-output' });
    expect(result?.latestPosting).toEqual({ id: run.id, at: slot, state: 'completed' });
    const none = await readConductorMonitor(owner, 'orca-fixture', cli([quiet]));
    expect(none?.latestRun?.state).toBe('no-output');
    expect(none?.latestPosting).toBeNull();
  });

  it('주기와 사전 검사가 달라도 운영 채팅의 정기 점검을 찾는다', async () => {
    for (const change of [
      { rrule: '*/5 * * * *', precheck: { command: 'test -f ready' } },
      { rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0' },
      { nextRunAt: slot + 123_456 },
    ]) {
      const target = { ...automation, ...change };
      const result = await readConductorMonitor(owner, 'orca-fixture', cli([], [target]));
      expect(result?.nextCheckAt).toBe(target.nextRunAt);
    }
  });

  it('꺼진 옛 점검이 남아 있어도 켜진 점검을 고른다', async () => {
    const old = { ...automation, id: 'old', enabled: false };
    const result = await readConductorMonitor(owner, 'orca-fixture', cli([], [old, automation]));
    expect(result?.automationId).toBe(automation.id);
  });

  it('운영 자동화가 둘이거나 정기 일정이나 운영 채팅이 아니면 Orca 실행 이력을 요청하지 않는다', async () => {
    const ambiguous = cli([completed], [automation, { ...automation, id: 'other' }]);
    expect(await readConductorMonitor(owner, 'orca-fixture', ambiguous)).toBeNull();
    expect(ambiguous).toHaveBeenCalledTimes(1);
    for (const change of [
      { rrule: null },
      { bot: { ...automation.bot, chat: { sessionId: 'other-chat' } } },
      { bot: { ...automation.bot, resultsTo: 'none' } },
    ]) {
      const other = cli([completed], [{ ...automation, ...change }]);
      expect(await readConductorMonitor(owner, 'orca-fixture', other)).toBeNull();
      expect(other).toHaveBeenCalledTimes(1);
    }
  });

  it('Orca 조회 실패와 비활성 일정은 알 수 없음으로 남긴다', async () => {
    const broken = vi.fn<CommandRunner>().mockRejectedValue(new Error('unavailable'));
    expect(await readConductorMonitor(owner, 'orca-fixture', broken)).toBeNull();
    const result = await readConductorMonitor(
      owner,
      'orca-fixture',
      cli([], [{ ...automation, enabled: false }]),
    );
    expect(result).toMatchObject({ nextCheckAt: null, latestRun: null, latestPosting: null });
  });
});
