import { afterEach, describe, expect, it } from 'vitest';
import { decisionTargets, matchBotGate } from '#conductor/conductor/bot-approval.js';
import { setApprovalPolicy } from '#conductor/conductor/bot-decision.js';
import {
  ambiguousCandidate,
  ambiguousGuidance,
  assertOrcaItemInChat,
  chatDecide,
  chatOffer,
  chatOfferStatus,
  openTrustedGate,
  shownTextChange,
  type ChatOfferStatus,
} from '#conductor/conductor/chat-approval.js';
import { openOrReuse, resolveGate } from '#conductor/conductor/gates.js';
import { InputError } from '#conductor/conductor/input-error.js';
import type { readOrcaItem } from '#conductor/conductor/orca-item-approval.js';
import { prUrlOfRef } from '#conductor/conductor/pr-ref.js';
import { TRUSTED_CHAT_OFF } from '#conductor/conductor/trusted-chat-approval.js';
import type { ChatApprovalOffer, Gate } from '#conductor/conductor/types.js';
import { overlapFixture, owner } from './bot-fixtures.js';
import { cleanupStateDirs } from './fixtures.js';

afterEach(cleanupStateDirs);

describe('채팅 승인 흐름', () => {
  it('안내한 게이트를 "<ID> 승인해줘"로 승인하고 같은 문구를 다시 받으면 이미 닫혔다고 알린다', async () => {
    const { ctx, gate, order } = overlapFixture();
    const view = await chatOffer(ctx, owner, gate.id, {});
    expect(view).toMatchObject({
      gateId: gate.id,
      orderId: order.id,
      ids: [gate.id, order.id],
      commands: [`${gate.id} 승인해줘`, `${order.id} 승인해줘`],
      reason: '파일 중첩',
    });
    expect(await chatOffer(ctx, owner, gate.id, {})).toMatchObject({
      offerId: view.offerId,
      reused: true,
    });

    const decided = await chatDecide(ctx, owner, `${order.id} 승인해줘`);
    expect(decided).toMatchObject({
      gateId: gate.id,
      decision: 'approved',
      signer: `trusted-chat:${owner.botId}:${owner.chatId}`,
      via: { kind: 'trusted-chat', offerId: view.offerId },
      delivery: 'pending',
      errors: [],
    });
    expect(ctx.store.snapshot.gates[gate.id]?.status).toBe('resolved');
    expect(await chatDecide(ctx, owner, `${gate.id} 승인해줘`)).toMatchObject({
      alreadyResolved: true,
    });
  });

  it('맞는 게이트가 없으면 결정하지 않고 not-found를 돌려준다', async () => {
    const { ctx } = overlapFixture();
    expect(await chatDecide(ctx, owner, 'nope 승인해줘')).toEqual({
      status: 'not-found',
      guidance: '해당 ID로 채팅 승인할 수 있는 게이트가 없어요',
      candidates: [],
    });
  });

  it('안내하지 않은 게이트는 승인하지 않는다', async () => {
    const { ctx, gate } = overlapFixture();
    const decided = chatDecide(ctx, owner, `${gate.id} 승인해줘`);
    await expect(decided).rejects.toBeInstanceOf(InputError);
    await expect(decided).rejects.toThrow(
      '먼저 chat-offer로 승인 대상을 안내한 뒤 승인을 받아 주세요',
    );
    expect(ctx.store.snapshot.gates[gate.id]?.status).toBe('open');
  });

  it('주문 ID에 게이트가 둘 걸리면 결정하지 않고 후보를 돌려준다', async () => {
    const { ctx, gate, order, store } = overlapFixture();
    const { gate: other } = openOrReuse(store, {
      type: 'file-overlap',
      orderId: order.id,
      reason: '파일 중첩',
      payload: { overlapWith: 'ord-other' },
    } as Parameters<typeof openOrReuse>[1]);
    const result = await chatDecide(ctx, owner, `${order.id} 승인해줘`);
    expect(result).toMatchObject({ status: 'ambiguous' });
    expect('candidates' in result ? result.candidates.map((c) => c.gateId).sort() : []).toEqual(
      [gate.id, other.id].sort(),
    );
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
    expect(store.snapshot.gates[other.id]?.status).toBe('open');
  });
});

describe('chatOffer --item', () => {
  it.each(['0', 'abc', '01'])('항목 번호가 아닌 %s는 Orca를 읽기 전에 거절한다', async (item) => {
    const { ctx, gate } = overlapFixture();
    const offered = chatOffer(ctx, owner, gate.id, { item });
    await expect(offered).rejects.toBeInstanceOf(InputError);
    await expect(offered).rejects.toThrow('--item은 Orca 항목 번호예요');
  });
});

describe('chatOfferStatus', () => {
  it('닫힌 게이트, 서명 정책 레포, 안내 없는 게이트를 이유별로 가른다', async () => {
    const { ctx, gate, store } = overlapFixture();
    expect(chatOfferStatus(ctx, gate, owner, undefined)).toMatchObject({
      ready: false,
      reason: 'no-offer',
    });
    expect(chatOfferStatus(ctx, gate, owner, { defaultApprovalPolicy: 'signed' })).toMatchObject({
      ready: false,
      reason: 'policy-off',
    });
    await chatOffer(ctx, owner, gate.id, {});
    const offered = store.snapshot.gates[gate.id]!;
    expect(chatOfferStatus(ctx, offered, owner, undefined)).toMatchObject({ ready: true });
    const closed = resolveGate(store, gate.id, 'approved');
    expect(chatOfferStatus(ctx, closed, owner, undefined)).toEqual({
      ready: false,
      reason: 'closed',
      message: '이미 결정한 게이트예요',
    });
  });
});

describe('승인 대상 해시', () => {
  it('게이트 사유와 refs만 바뀌면 안내가 유지되고 업그레이드 전 해시의 안내는 그대로일 때만 받는다', async () => {
    const { ctx, gate, store } = overlapFixture();
    await chatOffer(ctx, owner, gate.id, {});
    openOrReuse(store, {
      type: 'file-overlap',
      orderId: gate.orderId,
      reason: '보고 갱신',
      refs: ['r.md'],
    });
    expect(chatOfferStatus(ctx, store.snapshot.gates[gate.id]!, owner, undefined)).toMatchObject({
      ready: true,
    });

    const [current, legacy] = decisionTargets(store, matchBotGate(store, gate.id));
    expect(legacy).not.toBe(current);
    const offer = store.snapshot.gates[gate.id]!.chatApprovalOffer!;
    store.append({
      type: 'gate-chat-offered',
      gateId: gate.id,
      at: store.timestamp(),
      offer: { ...offer, id: 'legacy-offer', target: legacy! },
    });
    expect(chatOfferStatus(ctx, store.snapshot.gates[gate.id]!, owner, undefined)).toMatchObject({
      ready: true,
    });
    openOrReuse(store, { type: 'file-overlap', orderId: gate.orderId, reason: '다시 갱신' });
    expect(chatOfferStatus(ctx, store.snapshot.gates[gate.id]!, owner, undefined)).toMatchObject({
      ready: false,
      reason: 'stale',
    });
  });
});

describe('PR 없는 게이트의 안내 문구', () => {
  const shownGate = (reason: string, refs: string[]) => ({ reason, refs }) as Gate;
  const shownOffer = (extra: Partial<ChatApprovalOffer> = {}) =>
    ({ shown: { reason: '사유', refs: ['a.md', 'b.md'] }, ...extra }) as ChatApprovalOffer;

  it.each([
    ['refs만 바뀜', shownGate('사유', ['a.md', 'c.md'])],
    ['사유만 바뀜', shownGate('새 사유', ['a.md', 'b.md'])],
    ['refs 순서만 바뀜', shownGate('사유', ['b.md', 'a.md'])],
    ['refs 개수가 바뀜', shownGate('사유', ['a.md'])],
  ])('%s이면 안내 때 문구와 지금 문구를 함께 돌려준다', (_label, gate) => {
    expect(shownTextChange(gate, shownOffer())).toEqual({
      shownReason: '사유',
      shownRefs: ['a.md', 'b.md'],
      reason: gate.reason,
      refs: gate.refs,
    });
  });

  it('PR이 걸린 안내나 안내 때 문구가 없는 안내는 비교하지 않는다', () => {
    const changed = shownGate('새 사유', []);
    expect(shownTextChange(changed, shownOffer({ prRef: 'acme/app#1' }))).toEqual({});
    expect(shownTextChange(changed, { ...shownOffer(), shown: undefined })).toEqual({});
    expect(shownTextChange(shownGate('사유', ['a.md', 'b.md']), shownOffer())).toEqual({});
  });

  it('재보고로 사유와 refs가 바뀌어도 승인하고 안내 때 문구와 지금 문구를 함께 돌려준다', async () => {
    const { ctx, gate, store } = overlapFixture();
    await chatOffer(ctx, owner, gate.id, {});
    openOrReuse(store, {
      type: 'file-overlap',
      orderId: gate.orderId,
      reason: '파일 중첩 다시 보고',
      refs: ['r2.md'],
    });
    const decided = await chatDecide(ctx, owner, `${gate.id} 승인해줘`);
    expect(decided).toMatchObject({
      decision: 'approved',
      shownReason: '파일 중첩',
      shownRefs: [],
      reason: '파일 중첩 다시 보고',
      refs: ['r2.md'],
    });
  });

  it('문구가 그대로면 안내 때 문구를 따로 돌려주지 않는다', async () => {
    const { ctx, gate } = overlapFixture();
    await chatOffer(ctx, owner, gate.id, {});
    const decided = await chatDecide(ctx, owner, `${gate.id} 승인해줘`);
    expect(decided).not.toHaveProperty('shownReason');
  });

  it('겹친 파일 목록(overlapDigest)이 바뀌면 안내가 만료된다', async () => {
    const { ctx, order, store } = overlapFixture();
    const payload = { overlapWith: 'ord-other', overlapDigest: 'd1' };
    const { gate } = openOrReuse(store, {
      type: 'file-overlap',
      orderId: order.id,
      reason: '파일 중첩',
      payload,
    } as Parameters<typeof openOrReuse>[1]);
    await chatOffer(ctx, owner, gate.id, {});
    openOrReuse(store, {
      type: 'file-overlap',
      orderId: order.id,
      reason: '파일 중첩',
      payload: { ...payload, overlapDigest: 'd2' },
    } as Parameters<typeof openOrReuse>[1]);
    expect(chatOfferStatus(ctx, store.snapshot.gates[gate.id]!, owner, undefined)).toMatchObject({
      ready: false,
      reason: 'stale',
    });
  });
});

describe('후보가 여럿이거나 없을 때 안내', () => {
  const blocked = (reason: Extract<ChatOfferStatus, { ready: false }>['reason']) =>
    ({ ready: false, reason, message: reason }) as ChatOfferStatus;

  it('막힌 이유가 하나로 모이면 그 안내를 쓰고 갈리면 후보를 보라고 한다', () => {
    expect(ambiguousGuidance([blocked('closed'), blocked('closed')])).toBe(
      '이미 닫힌 게이트만 남았어요. 후보마다 결정 상태를 확인해 주세요',
    );
    expect(
      ambiguousGuidance([blocked('other-chat'), blocked('stale'), blocked('closed')]),
    ).toContain('chat-offer --refresh');
    expect(ambiguousGuidance([blocked('no-offer'), blocked('policy-off')])).toBe(
      '후보마다 막힌 이유가 달라요. 후보의 reason을 보고 확인할 게이트를 하나 골라 주세요',
    );
  });

  it('승인할 수 있는 후보에는 명령 문구를, 막힌 후보에는 이유를 싣는다', () => {
    const { ctx, gate } = overlapFixture();
    const target = matchBotGate(ctx.store, gate.id);
    const offer = {
      id: 'o',
      botId: owner.botId,
      chatId: owner.chatId,
      target: 't',
      offeredAt: 't',
    };
    expect(ambiguousCandidate(gate, { ready: true, offer, target }, owner)).toMatchObject({
      gateId: gate.id,
      command: `${gate.id} 승인해줘`,
    });
    expect(ambiguousCandidate(gate, blocked('stale'), owner)).toMatchObject({
      gateId: gate.id,
      reason: 'stale',
    });
  });
});

describe('assertOrcaItemInChat', () => {
  const show = (over: Partial<{ number: number; botId: string; chatId: string; uid: string }>) =>
    ({
      item: { number: 42, botId: owner.botId, chatId: owner.chatId, uid: 'u-1', ...over },
    }) as Awaited<ReturnType<typeof readOrcaItem>>;

  it('다른 채팅의 항목이나 UID가 바뀐 항목을 거절한다', () => {
    expect(() => assertOrcaItemInChat(show({}), owner, 42, '다름')).not.toThrow();
    expect(() => assertOrcaItemInChat(show({ chatId: 'x' }), owner, 42, '다름')).toThrow(
      new InputError('다름'),
    );
    expect(() =>
      assertOrcaItemInChat(show({ uid: 'u-2' }), owner, 42, '다름', {
        expected: 'u-1',
        message: 'UID 바뀜',
      }),
    ).toThrow(new InputError('UID 바뀜'));
  });
});

describe('openTrustedGate', () => {
  it('닫힌 게이트나 서명 정책 레포는 안내하지 않는다', async () => {
    const { ctx, gate, store } = overlapFixture();
    expect(openTrustedGate(ctx, gate.id).target.gate.id).toBe(gate.id);
    await setApprovalPolicy(ctx, owner, undefined, 'signed');
    expect(() => openTrustedGate(ctx, gate.id)).toThrow(new InputError(TRUSTED_CHAT_OFF));
    resolveGate(store, gate.id, 'approved');
    expect(() => openTrustedGate(ctx, gate.id)).toThrow(
      new InputError('열린 게이트만 안내할 수 있어요'),
    );
  });
});

describe('prUrlOfRef', () => {
  it('owner/name#번호를 PR 주소로 바꾼다', () => {
    expect(prUrlOfRef('acme/app#42')).toBe('https://github.com/acme/app/pull/42');
  });
});
