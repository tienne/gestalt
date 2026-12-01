import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { acquireDecisionLock } from './bot-decision.js';
import { assertBotOwner } from './bot-owner.js';
import { resolveInput } from './command-options.js';
import { assertConductorSession } from './conductor-session.js';
import type { JsonOption } from './order-commands.js';
import type { CommandOutput, Ctx } from './run-context.js';
import { confirmSlackDelivery, draftSlack, pendingSlackDelivery } from './slack.js';
import { isSlackChannelId } from './slack-state.js';
import { tickBotCaller } from './tick.js';

export interface SlackDraftOptions extends JsonOption {
  channel: string;
  textFile: string;
  order?: string;
  thread?: string;
}

/** `slack draft` — 슬랙 초안을 승인 게이트로 올린다. 같은 초안이 이미 있으면 그 게이트를 다시 쓴다 */
export function slackDraft(ctx: Ctx, opts: SlackDraftOptions): CommandOutput {
  const { store } = ctx;
  if (!isSlackChannelId(opts.channel)) throw new Error('Slack 채널 이름 대신 채널 ID를 주세요');
  const text = readFileSync(resolveInput(opts.textFile, ctx.cwd), 'utf-8').trim();
  if (!text) throw new Error('초안이 비었어요');
  const lock = acquireDecisionLock(ctx);
  try {
    store.reload();
    const { gate, reused } = draftSlack(
      store,
      {
        channel: opts.channel,
        text,
        ...(opts.order ? { orderId: opts.order } : {}),
        ...(opts.thread ? { threadTs: opts.thread } : {}),
      },
      join(store.dir, 'slack'),
    );
    if (opts.json) return { json: { gateId: gate.id, reused } };
    return {
      lines: [`승인을 기다려요: ${gate.id}${reused ? ' (같은 초안이 이미 올라가 있어요)' : ''}`],
    };
  } finally {
    lock.release();
  }
}

/** `slack delivery` — 운영 봇 채팅이 승인된 슬랙 게시 내용을 받아 간다 */
export async function slackDelivery(ctx: Ctx, gateId: string): Promise<CommandOutput> {
  assertConductorSession(ctx, 'slack delivery');
  assertBotOwner(ctx.store.dir, await tickBotCaller(ctx));
  ctx.store.reload();
  return { json: pendingSlackDelivery(ctx.store, gateId) };
}

export interface SlackPostedOptions extends JsonOption {
  resultFile: string;
}

/** `slack posted` — 슬랙에 게시한 결과를 게이트에 남긴다 */
export async function slackPosted(
  ctx: Ctx,
  gateId: string,
  opts: SlackPostedOptions,
): Promise<CommandOutput> {
  assertConductorSession(ctx, 'slack posted');
  const caller = await tickBotCaller(ctx);
  const resultData: unknown = JSON.parse(
    readFileSync(resolveInput(opts.resultFile, ctx.cwd), 'utf8'),
  );
  const lock = acquireDecisionLock(ctx);
  try {
    assertBotOwner(ctx.store.dir, caller);
    const result = confirmSlackDelivery(ctx.store, gateId, resultData);
    ctx.store.flushSnapshot();
    if (opts.json) return { json: { gateId, ...result } };
    return {
      lines: [
        result.recorded ? 'Slack 게시 결과를 남겼어요' : '같은 Slack 게시 결과가 이미 있어요',
      ],
    };
  } finally {
    lock.release();
  }
}
