import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  botGithubCommand,
  checkBotMutation,
  handoffLines,
} from '#conductor/conductor/bot-commands.js';
import type { BotHandoffResult } from '#conductor/conductor/bot-handoff.js';
import { changeBotOwner } from '#conductor/conductor/bot-owner.js';
import type { OrderAddOptions } from '#conductor/conductor/order-commands.js';
import { slackDraft } from '#conductor/conductor/slack-commands.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { owner, runCtx } from './bot-fixtures.js';
import { cleanupStateDirs, tempStateDir } from './fixtures.js';

afterEach(() => {
  vi.unstubAllEnvs();
  cleanupStateDirs();
});

describe('slackDraft', () => {
  it('상대 경로 초안 파일을 Ctx의 cwd 기준으로 읽어 게이트를 올리고 같은 초안은 다시 쓴다', () => {
    const cwd = resolve(tempStateDir());
    writeFileSync(join(cwd, 'draft.txt'), '배포했어요\n');
    const ctx = { ...runCtx(ConductorStore.open(tempStateDir())), cwd };
    const opts = { channel: 'C0123ABCD', textFile: 'draft.txt', json: true };

    const first = slackDraft(ctx, opts) as { json: { gateId: string; reused: boolean } };
    const again = slackDraft(ctx, opts) as { json: { gateId: string; reused: boolean } };

    expect(first.json.reused).toBe(false);
    expect(again.json).toEqual({ gateId: first.json.gateId, reused: true });
    expect(ctx.store.openGates().find((g) => g.id === first.json.gateId)?.type).toBe('slack-post');
  });

  it('채널 이름이나 빈 초안은 거절한다', () => {
    const cwd = resolve(tempStateDir());
    writeFileSync(join(cwd, 'empty.txt'), '  \n');
    const ctx = { ...runCtx(ConductorStore.open(tempStateDir())), cwd };

    expect(() => slackDraft(ctx, { channel: '#general', textFile: 'empty.txt' })).toThrow(
      'Slack 채널 이름 대신 채널 ID를 주세요',
    );
    expect(() => slackDraft(ctx, { channel: 'C0123ABCD', textFile: 'empty.txt' })).toThrow(
      '초안이 비었어요',
    );
  });
});

describe('봇 채팅 확인은 Ctx의 env만 본다', () => {
  it('checkBotMutation은 봇 세션 변수가 프로세스에만 있으면 운영자 터미널로 보고 통과시킨다', async () => {
    // 운영권이 있으면 세션 확인 실패가 그대로 던져진다. 프로세스 쪽 Orca도 막아 둬서 process.env를 읽으면 실패한다
    vi.stubEnv('ORCA_AGENT_SESSION_ID', 'process-session');
    vi.stubEnv('ORCA_CLI_COMMAND', undefined);
    vi.stubEnv('PATH', resolve(tempStateDir()));
    const ctx = runCtx(ConductorStore.open(tempStateDir()));
    changeBotOwner(ctx.store.dir, undefined, owner);
    const opts: Partial<OrderAddOptions> = { scope: 'merge' };

    await expect(checkBotMutation(ctx, 'order cancel', opts)).resolves.toBeUndefined();
    expect(opts).toEqual({ scope: 'merge' });
  });

  it('botGithubCommand는 Ctx의 env에 봇 세션이 없으면 Orca를 부르지 않고 거절한다', async () => {
    vi.stubEnv('ORCA_AGENT_SESSION_ID', 'process-session');
    const ctx = runCtx(ConductorStore.open(tempStateDir()));
    writeFileSync(
      join(ctx.store.dir, 'bot-policy.json'),
      JSON.stringify({ githubIntakeBotId: 'intake-bot' }),
    );

    await expect(botGithubCommand(ctx, 'https://github.com/acme/app/pull/1')).rejects.toThrow(
      '등록된 팀 주문 접수 봇 채팅에서 실행해 주세요',
    );
  });
});

describe('handoffLines', () => {
  const base: BotHandoffResult = {
    status: 'ready',
    requestId: 'req-1',
    automationId: 'auto-1',
    fromChatId: 'chat-a',
    toChatId: 'chat-b',
    ownerRevision: 3,
  };

  it('기본 줄은 상태, 채팅, 책임 채팅, 자동화 대상 순이다', () => {
    expect(handoffLines(base)).toEqual([
      '승인 가능 · 요청 req-1',
      '인계 채팅 chat-a → chat-b',
      '현재 책임 채팅: 등록 없음 (리비전 3)',
      '자동화 auto-1: 현재 대상 미확인',
    ]);
  });

  it('있는 값만 정해진 순서로 덧붙인다', () => {
    expect(
      handoffLines({
        ...base,
        status: 'partial',
        responsibleChatId: 'chat-a',
        automationChatId: 'chat-a',
        replayed: true,
        schedule: '0 9 * * *',
        orcaVerification: 'observed',
        verifiedNextRunAt: Date.parse('2026-12-01T00:00:00Z'),
        approval: 'appr-1',
        retryStage: 'retarget',
        editAttemptId: 'att-1',
        editDispatchedAt: '2026-11-30T23:00:00.000Z',
        detail: '편집을 기다려요',
      }),
    ).toEqual([
      '인계 진행 중 · 요청 req-1',
      '인계 채팅 chat-a → chat-b',
      '현재 책임 채팅: chat-a (리비전 3)',
      '종료 당시 자동화 auto-1: chat-a',
      '주기: 0 9 * * *',
      'Orca의 채팅과 일정은 별도로 조회했어요',
      '조회 당시 다음 정기 실행: 2026-12-01T00:00:00.000Z',
      '인계 승인: 같은 명령에 --approve appr-1',
      '재개 단계: retarget',
      'Orca 편집 시도 ID att-1',
      'Orca 편집 요청 시각 2026-11-30T23:00:00.000Z',
      '편집을 기다려요',
    ]);
  });
});
