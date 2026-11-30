import { vi } from 'vitest';
import { changeBotOwner } from '#conductor/conductor/bot-owner.js';
import { openOrReuse } from '#conductor/conductor/gates.js';
import type { Ctx } from '#conductor/conductor/run-context.js';
import type { ConductorConfig } from '#conductor/conductor/scheduler.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { order, tempStateDir } from './fixtures.js';

export const owner = { botId: 'ops-bot', name: 'Conductor', chatId: 'ops-home' };
export const repo = 'acme/app';

const config: ConductorConfig = {
  workerLimits: { lookup: 2, review: 2, work: 2 },
  pollIntervalSec: 60,
  maxResumeAttempts: 3,
  staleAfterSec: 900,
  rateLimitEscalateAfterSec: 21600,
  waitingEscalateAfterSec: 21600,
  deployWaitMaxSec: 86400,
  orcaReleaseRetryMaxSec: 7200,
  defaultScope: 'approval',
  resultMaxChars: 2000,
  accounts: {},
  repoPaths: {},
  defaultAgent: 'claude',
  repoAgents: {},
  humanOwnedPollSec: 900,
  humanOwnedParkAfterSec: 86400,
};

/**
 * CLI 없이 패키지 함수에 넘길 실행 환경.
 * readOrcaItem과 currentBotOwner는 env 대신 process.env를 읽어서 env를 비워도 외부 호출이 막히지 않는다.
 */
export function runCtx(store: ConductorStore): Ctx {
  return { store, config, env: {}, cwd: store.dir, warn: vi.fn() };
}

/**
 * 운영권을 등록한 저장소에 PR이 없는 파일 중첩 게이트를 하나 연다.
 * PR이 없어서 GitHub와 Orca를 읽지 않고 채팅 승인까지 갈 수 있다.
 */
export function overlapFixture() {
  const store = ConductorStore.open(tempStateDir());
  const o = order({ repo, status: 'running' });
  store.addOrder(o);
  const { gate } = openOrReuse(store, { type: 'file-overlap', orderId: o.id, reason: '파일 중첩' });
  changeBotOwner(store.dir, undefined, owner);
  return { store, gate, order: o, ctx: runCtx(store) };
}
