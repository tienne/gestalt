import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { botGithubCommand, checkBotMutation } from '#conductor/conductor/bot-commands.js';
import type { OrderAddOptions } from '#conductor/conductor/order-commands.js';
import { slackDraft } from '#conductor/conductor/slack-commands.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { runCtx } from './bot-fixtures.js';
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
    vi.stubEnv('ORCA_AGENT_SESSION_ID', 'process-session');
    const ctx = runCtx(ConductorStore.open(tempStateDir()));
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
