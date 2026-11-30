import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BOT_POLICY_FILE,
  decisionTarget,
  matchBotGate,
} from '#conductor/conductor/bot-approval.js';
import { applyBotDecision } from '#conductor/conductor/bot-decision.js';
import { InputError } from '#conductor/conductor/input-error.js';
import type { OrcaApprovalIssuer } from '#conductor/conductor/orca-approval-attestation.js';
import type { OrcaItemSource } from '#conductor/conductor/types.js';
import { overlapFixture, owner, repo } from './bot-fixtures.js';
import { cleanupStateDirs } from './fixtures.js';

// 실제 verifyOrcaApproval은 만료 증빙을 같은 문구의 Error로 먼저 막는다. 잠금 안의 만료 검사까지 보내려고 통과시킨다
vi.mock('#conductor/conductor/orca-approval-attestation.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#conductor/conductor/orca-approval-attestation.js')>()),
  verifyOrcaApproval: () => ({ id: 'orca-1', signer: 'orca:alice', expiresAt: Date.now() - 1 }),
}));

afterEach(cleanupStateDirs);

describe('applyBotDecision의 Orca 증빙 만료', () => {
  it('검증한 뒤 유효기간이 지난 증빙이면 게이트를 닫지 않는다', async () => {
    const { store, gate, ctx } = overlapFixture();
    const pem = generateKeyPairSync('ed25519')
      .publicKey.export({ type: 'spki', format: 'pem' })
      .toString();
    writeFileSync(
      join(store.dir, BOT_POLICY_FILE),
      JSON.stringify({ gateApprovers: { [repo]: { alice: pem } } }),
    );
    const target = matchBotGate(store, gate.id);
    const issuer: OrcaApprovalIssuer = { id: 'orca', publicKey: pem, read: async () => ({}) };
    const source: OrcaItemSource = {
      kind: 'orca-item',
      botId: owner.botId,
      chatId: owner.chatId,
      item: 1,
      itemUid: 'u-1',
      question: 'q',
    };
    const decided = applyBotDecision(
      ctx,
      { caller: owner, request: { decision: 'approved', issuer, proof: {}, source } },
      gate.id,
      decisionTarget(store, target),
      undefined,
    );
    await expect(decided).rejects.toBeInstanceOf(InputError);
    await expect(decided).rejects.toThrow('Orca 승인 증빙의 유효기간을 벗어났어요');
    expect(store.snapshot.gates[gate.id]?.status).toBe('open');
  });
});
