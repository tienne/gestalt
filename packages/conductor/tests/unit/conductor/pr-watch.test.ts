import { afterEach, describe, expect, it } from 'vitest';
import {
  openReviewReapproval,
  pollPrs,
  type PrWatchSource,
  type WatchedPr,
} from '#conductor/conductor/pr-watch.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { archiveOrders } from '#conductor/conductor/archive.js';
import { openOrReuse } from '#conductor/conductor/gates.js';
import { cleanupStateDirs, order, tempStateDir } from './fixtures.js';

afterEach(cleanupStateDirs);

const config = { defaultScope: 'approval' as const };

function source(authored: WatchedPr[], reviewing: WatchedPr[]): PrWatchSource {
  return { authored: async () => authored, reviewing: async () => reviewing };
}

const base = { repo: 'acme/app', title: '배너', headSha: 'b' };

describe('PR 감시', () => {
  it('내 PR에 새 코멘트가 오면 review-reply 주문을 한 번 만든다', async () => {
    const s = ConductorStore.open(tempStateDir());
    const src = source([{ ...base, ref: 'acme/app#1', latestOtherCommentId: 'c1' }], []);
    const first = await pollPrs(s, src, config);
    await pollPrs(s, src, config);
    expect(first.created).toHaveLength(1);
    expect(first.created[0]).toMatchObject({
      source: 'pr-watch',
      skillChain: ['review-reply'],
      prRef: 'acme/app#1',
    });
    expect(s.orders()).toHaveLength(1);
    expect(
      (
        await pollPrs(
          s,
          source(
            [{ ...base, ref: 'acme/app#9', unansweredThreads: 2 }],
            [{ ...base, ref: 'acme/app#8', unansweredThreads: 1 }],
          ),
          config,
        )
      ).unansweredThreads,
    ).toBe(3);

    s.updateOrder(first.created[0]!.id, { status: 'done' });
    const next = await pollPrs(
      s,
      source([{ ...base, ref: 'acme/app#1', latestOtherCommentId: 'c2' }], []),
      config,
    );
    expect(next.created).toHaveLength(1);
  });

  it('도는 주문이 있는 PR은 건드리지 않는다', async () => {
    const s = ConductorStore.open(tempStateDir());
    await pollPrs(
      s,
      source([{ ...base, ref: 'acme/app#1', latestOtherCommentId: 'c1' }], []),
      config,
    );
    const r = await pollPrs(
      s,
      source([{ ...base, ref: 'acme/app#1', latestOtherCommentId: 'c2' }], []),
      config,
    );
    expect(r.created).toEqual([]);
  });

  it('사람 결정을 기다리는 escalated 주문의 PR에도 새 주문을 만들지 않는다', async () => {
    const s = ConductorStore.open(tempStateDir());
    const first = await pollPrs(
      s,
      source([{ ...base, ref: 'acme/app#1', latestOtherCommentId: 'c1' }], []),
      config,
    );
    s.updateOrder(first.created[0]!.id, { status: 'escalated' });
    const r = await pollPrs(
      s,
      source([{ ...base, ref: 'acme/app#1', latestOtherCommentId: 'c2' }], []),
      config,
    );
    expect(r.created).toEqual([]);
  });

  it('리뷰한 PR은 head가 바뀌면 재리뷰 주문, 답만 오면 사람에게 한 번 올린다', async () => {
    const s = ConductorStore.open(tempStateDir());
    const moved = await pollPrs(
      s,
      source([], [{ ...base, ref: 'acme/app#2', headSha: 'new', reviewedHeadSha: 'old' }]),
      config,
    );
    expect(moved.created[0]).toMatchObject({ skillChain: ['review-loop'], prRef: 'acme/app#2' });

    const repliesOnly = source(
      [],
      [{ ...base, ref: 'acme/app#3', reviewedHeadSha: 'b', repliesSinceReview: 2 }],
    );
    const r = await pollPrs(s, repliesOnly, config);
    await pollPrs(s, repliesOnly, config);
    expect(r.gated.map((g) => g.type)).toEqual(['review-manual-switch']);
    expect(s.openGates().filter((g) => g.type === 'review-manual-switch')).toHaveLength(1);
  });
});

describe('감시 철자가 저장된 PR과 대소문자만 다를 때', () => {
  it.each(['running', 'human-owned', 'parked'] as const)(
    '%s 주문의 PR로는 새 주문을 만들지 않는다',
    async (status) => {
      const s = ConductorStore.open(tempStateDir());
      s.addOrder(order({ id: 'ord-1', repo: 'Acme/App', status, prRef: 'Acme/App#5' }));
      const pr = { ...base, ref: 'acme/app#5' };
      const src = source(
        [{ ...pr, latestOtherCommentId: 'c1' }],
        [{ ...pr, headSha: 'new', reviewedHeadSha: 'old' }],
      );
      expect((await pollPrs(s, src, config)).created).toEqual([]);
    },
  );

  it('감시 철자에만 대문자가 있어도 새 주문을 만들지 않는다', async () => {
    const s = ConductorStore.open(tempStateDir());
    s.addOrder(order({ id: 'ord-1', repo: 'acme/app', status: 'running', prRef: 'acme/app#5' }));
    const pr = { ...base, ref: 'Acme/App#5' };
    const mine = source([{ ...pr, latestOtherCommentId: 'c1' }], []);
    const theirs = source([], [{ ...pr, headSha: 'new', reviewedHeadSha: 'old' }]);
    expect((await pollPrs(s, mine, config)).created).toEqual([]);
    expect((await pollPrs(s, theirs, config)).created).toEqual([]);
  });

  it('같은 PR이 내 PR과 리뷰한 PR 목록에 같이 있으면 주문을 하나만 만든다', async () => {
    const s = ConductorStore.open(tempStateDir());
    const pr = { ...base, ref: 'Acme/App#6' };
    const both = source(
      [{ ...pr, latestOtherCommentId: 'c1' }],
      [{ ...pr, headSha: 'new', reviewedHeadSha: 'old' }],
    );
    expect((await pollPrs(s, both, config)).created).toHaveLength(1);
  });

  function reapproval(s: ConductorStore, ref = 'Acme/App#5'): { previousId: string; id: string } {
    const previous = openOrReuse(s, {
      type: 'review-manual-switch',
      reason: '재리뷰',
      refs: [ref],
      payload: { prRef: ref },
    }).gate;
    s.append({
      type: 'gate-resolved',
      at: s.timestamp(),
      gateId: previous.id,
      decision: 'approved',
    });
    const scope = { ref, head: 'new', base: 'main' };
    return { previousId: previous.id, id: openReviewReapproval(s, previous, scope, '바뀜')! };
  }
  const movedAs = (ref: string) =>
    source([], [{ ...base, ref, headSha: 'new', reviewedHeadSha: 'old' }]);

  it.each([
    ['Acme/App#5', 'acme/app#5'],
    ['acme/app#5', 'Acme/App#5'],
  ])(
    '재승인 게이트(%s)가 열려 있거나 같은 head에서 닫혔으면 %s의 재리뷰 주문을 만들지 않는다',
    async (stored, watched) => {
      const s = ConductorStore.open(tempStateDir());
      const { id } = reapproval(s, stored);
      expect((await pollPrs(s, movedAs(watched), config)).created).toEqual([]);

      s.append({ type: 'gate-resolved', at: s.timestamp(), gateId: id, decision: 'rejected' });
      expect((await pollPrs(s, movedAs(watched), config)).created).toEqual([]);
    },
  );

  it.each([
    ['Acme/App#5', 'acme/app#5'],
    ['acme/app#5', 'Acme/App#5'],
  ])(
    '거절하고 보관한 재승인(%s)이 있으면 %s의 재리뷰 주문을 만들지 않는다',
    async (stored, watched) => {
      const dir = tempStateDir();
      const s = ConductorStore.open(dir, { now: () => new Date('2026-11-01T00:00:00.000Z') });
      const { id } = reapproval(s, stored);
      s.append({ type: 'gate-resolved', at: s.timestamp(), gateId: id, decision: 'rejected' });
      await archiveOrders(dir, { settleMs: 5, now: () => new Date('2026-11-20T00:00:00.000Z') });

      const store = ConductorStore.open(dir);
      expect(store.snapshot.gates[id]).toBeUndefined();
      expect((await pollPrs(store, movedAs(watched), config)).created).toEqual([]);
    },
  );

  it('철자가 다른 재승인 요청은 열린 게이트를 다시 쓴다', () => {
    const s = ConductorStore.open(tempStateDir());
    const { previousId, id } = reapproval(s);
    const scope = { ref: 'acme/app#5', head: 'newer', base: 'main' };
    expect(openReviewReapproval(s, s.snapshot.gates[previousId]!, scope, '또 바뀜')).toBe(id);
  });
});
