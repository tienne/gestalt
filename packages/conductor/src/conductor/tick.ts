import { rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  fileQueue,
  GhAccounts,
  GhAccountSwitcher,
  GhPrStateSource,
  GhPrWatchSource,
  hostJiraClient,
  hostSlackClient,
  prWatchTargets,
  storeDeploySource,
} from './adapters.js';
import { dailyArchiveFor } from './archive.js';
import { readMergeEvidence } from './bot-approval.js';
import { assertBotOwner, botCaller, type BotOwner } from './bot-owner.js';
import { readAutoCompactWindow } from './claude-settings.js';
import { assertConductorSession } from './conductor-session.js';
import {
  decisionSeenKey,
  readOpenDecisions,
  type OpenDecision,
  workerPlaces,
} from './decisions.js';
import { readDeploymentEvidence } from './deployment-evidence.js';
import { restoreBotEditGuard, restoreEditGuard } from './edit-guard.js';
import { tick, type EngineDeps } from './engine.js';
import {
  currentSessionId,
  handoffRecordPath,
  handoffStatus,
  readHandoffRecord,
  readSessionRegisteredAt,
  registerSession,
  type HandoffStatus,
} from './handoff.js';
import { closeHandedOffTabs, type HandoffCloseResult } from './handoff-close.js';
import { detectOrca, type HostAction } from './launcher.js';
import { launchersFor } from './launcher-set.js';
import type { ShipReader } from './resume.js';
import type { Ctx } from './run-context.js';
import type { ConductorConfig } from './scheduler.js';
import {
  findActiveConductor,
  readSupersededRecord,
  supersededRecordPath,
  supersedeOthers,
  touchSessionTick,
} from './session-owner.js';
import { currentSessionTab, nameConductorTab } from './tab-title.js';
import { withWaitOwnerLock, type WaitTickOutcome } from './wait.js';
import { totalLimit } from './work-class.js';

export interface TickRunOptions {
  force?: boolean;
  takeOver?: boolean;
  prWatch?: boolean;
  queue?: boolean;
}

export interface TickDeps {
  /** ship 체크포인트 읽기. 로컬 PR 대조는 이 패키지가 local-pr를 import하지 않아서 CLI가 넘겨준다 */
  readShip: ShipReader;
  /**
   * 테스트가 tick 끝 일일 보관의 settle 대기를 줄이는 자리. 운영에서는 워커가 덧붙이는 줄을 기다려야 해서
   * CLI 옵션이나 환경 변수로 열지 않는다
   */
  archiveSettleMs?: number;
}

export function queueDirOf(ctx: Pick<Ctx, 'store'>): string {
  return join(ctx.store.dir, 'queue');
}

/** 예전 전체 상한이 설정에 남아 있으면 안 쓴다고 알린다. 두 번째 상한으로 쓰지 않는다 */
export function legacyLimitWarning(config: ConductorConfig): string | undefined {
  if (config.maxConcurrentWorkers === undefined) return undefined;
  return `conductor.maxConcurrentWorkers(${config.maxConcurrentWorkers})는 이제 안 써요. 전체 한도는 workerLimits의 합(${totalLimit(config.workerLimits)})이에요. 설정에서 workerLimits로 옮겨 주세요`;
}

/**
 * 다른 세션이 살아 있는 컨덕터인지 보는 기한. 반복이 한가할 때 깨우는 간격이 staleAfterSec 근처까지
 * 늘어나서 그 두 배를 쓴다. 이보다 오래 tick이 없었으면 닫힌 세션으로 보고 새 세션이 넘겨받는다
 */
export function activeConductorWindowMs(config: ConductorConfig): number {
  return config.staleAfterSec * 2 * 1000;
}

export const tickBotCaller = (ctx: Pick<Ctx, 'store' | 'env'>): Promise<BotOwner | undefined> =>
  botCaller(ctx.env, [ctx.store.dir]);

// 세션을 처음 등록한 tick에서만 부른다. 실패는 warn 한 줄로만 알리고 tick은 그대로 돈다
async function nameTabOnce(ctx: Pick<Ctx, 'env' | 'cwd' | 'warn'>): Promise<void> {
  const orca = detectOrca(ctx.env);
  const failure = await nameConductorTab({
    env: ctx.env,
    cwd: ctx.cwd,
    ...(orca ? { orcaCommand: orca } : {}),
  });
  if (failure) ctx.warn(failure);
}

/**
 * 인계했거나 넘겨받힌 세션이면 거절하고 처음 보는 세션이면 등록해 탭 이름을 붙인다. 세션 id를 돌려준다.
 * 다른 탭에서 주문만 넣으려다 컨덕터가 둘이 되지 않도록, 처음 등록하는 세션은 최근에 tick을 돌린
 * 다른 컨덕터 세션이 있으면 거절한다. takeOver면 그 세션을 넘겨받는다.
 */
export async function enterTickSession(
  ctx: Ctx,
  takeOver: boolean,
  caller?: BotOwner,
): Promise<string | undefined> {
  assertBotOwner(ctx.store.dir, caller);
  if (caller) {
    restoreBotEditGuard(ctx.store.dir);
    return undefined;
  }
  const sessionId = currentSessionId(ctx.env);
  if (!sessionId) return undefined;
  const dir = ctx.store.dir;
  const isNew = withWaitOwnerLock(dir, () => {
    if (takeOver) rmSync(supersededRecordPath(dir, sessionId), { force: true });
    // 등록과 탭 이름 붙이기 전에 거절한다. 인계한 세션이 자기를 새 세션으로 다시 올리면 안 된다
    assertStillConductor(ctx, sessionId);
    const now = new Date();
    const registered = readSessionRegisteredAt(dir, sessionId) !== undefined;
    if (!registered && !takeOver) {
      const active = findActiveConductor(
        dir,
        sessionId,
        now.getTime(),
        activeConductorWindowMs(ctx.config),
      );
      if (active) {
        throw new Error(
          `다른 컨덕터 세션이 돌고 있어요(세션 ${active.sessionId}${active.cwd ? `, ${active.cwd}` : ''}, 마지막 tick ${active.lastTickAt}). 이 세션은 컨덕터로 등록하지 않았어요. 주문만 넣으려면 order add를 쓰면 그 세션이 다음 tick에 받아요. 그 세션이 닫힌 게 맞으면 tick --take-over로 넘겨받아요`,
        );
      }
    }
    const isNew = registerSession(dir, sessionId, ctx.cwd, now);
    // wait가 안에서 돌리는 tick마다 되살리면 이미 떠 있는 wait 때문에 풀자마자 다시 막힌다
    restoreEditGuard(dir, sessionId);
    if (isNew || takeOver) {
      for (const id of supersedeOthers(dir, sessionId, now))
        ctx.warn(`컨덕터 세션 ${id}를 넘겨받았어요. 그 세션의 tick은 이제 거절돼요`);
    }
    return isNew;
  });
  if (isNew) await nameTabOnce(ctx);
  return sessionId;
}

/** tick 한 번. tick 명령과 wait가 함께 쓴다. onClose는 tick 본문이 던져도 닫기 결과를 남기게 한다 */
export async function runConductorTick(
  ctx: Ctx,
  deps: TickDeps,
  opts: Pick<TickRunOptions, 'force' | 'prWatch' | 'queue'>,
  sessionId: string | undefined,
  caller: BotOwner | undefined,
  onClose: (r: HandoffCloseResult[]) => void = () => {},
): Promise<WaitTickOutcome> {
  // wait가 도는 사이 인계했거나 다른 세션이 넘겨받았으면 다음 tick에서 거절해 wait를 끝낸다
  if (sessionId) {
    withWaitOwnerLock(ctx.store.dir, () => {
      assertStillConductor(ctx, sessionId);
      touchSessionTick(ctx.store.dir, sessionId, new Date());
    });
  }
  const handoffClose = sessionId ? await closePreviousTabs(ctx, sessionId) : [];
  onClose(handoffClose);
  const deferred: HostAction[] = [];
  const watch =
    opts.prWatch !== false
      ? prWatchTargets(ctx.config.prWatchRepos, ctx.config.repoPaths, ctx.config.accounts)
      : undefined;
  // 토큰과 로그인 계정 캐시를 PR 감시와 계정 맞추기가 tick 하나 동안 함께 쓴다.
  // wait도 tick마다 새로 만든다. 길게 들고 있으면 그사이 gh auth switch로 바뀐 계정을 못 본다
  const gh = new GhAccounts(ctx.config.accounts);
  const prSource =
    watch && Object.keys(watch.repoPaths).length > 0
      ? new GhPrWatchSource({ repoPaths: watch.repoPaths, accounts: gh })
      : undefined;
  const queue = opts.queue !== false ? fileQueue(queueDirOf(ctx)) : undefined;
  const archive = dailyArchiveFor(ctx.config, ctx.store.dir, deps.archiveSettleMs);
  const engineDeps: EngineDeps = {
    config: ctx.config,
    readShip: deps.readShip,
    env: ctx.env,
    ...launchersFor(ctx, ctx.env),
    jira: hostJiraClient(deferred),
    slack: hostSlackClient(deferred),
    deploy: storeDeploySource(ctx.store.dir),
    deploymentEvidence: (target) => readDeploymentEvidence(target, gh),
    ...(prSource ? { prSource } : {}),
    prState: new GhPrStateSource({ accounts: gh }),
    readApprovalEvidence: (ref) => readMergeEvidence(ref, gh),
    ...(queue ? { queue } : {}),
    ...(Object.keys(ctx.config.accounts).length > 0
      ? { accounts: new GhAccountSwitcher({ accounts: gh }) }
      : {}),
    ...(archive ? { archive } : {}),
  };
  const report = await tick(ctx.store, engineDeps, {
    force: opts.force === true,
    admit: () => assertBotOwner(ctx.store.dir, caller),
    inputErrors: () => [
      ...(queue?.errors ?? []),
      ...(watch?.errors ?? []),
      ...[...(prSource?.truncatedRepos ?? [])].map(
        (repo) => `${repo}: 열린 PR이 상한에 닿아 뒤쪽 PR은 이번 감시에서 빠졌어요`,
      ),
    ],
  });
  report.hostActions.push(...deferred);
  // status를 안 보는 동안에도 옛 상한이 무시되고 있다는 걸 tick 출력으로 알린다
  const legacy = legacyLimitWarning(ctx.config);
  if (legacy) report.warnings.push(legacy);
  const { decisions, warning } = readOpenDecisions(workerPlaces(ctx.store, ctx.config.repoPaths));
  if (warning) report.warnings.push(warning);
  const handoff = sessionId ? sessionHandoff(ctx, sessionId) : undefined;
  return {
    report,
    ...(decisions.length > 0 ? { decisions } : {}),
    ...(warning ? { decisionsUnread: true as const } : {}),
    ...(handoff ? { handoff } : {}),
    handoffClose,
  };
}

/**
 * `tick` 명령 한 번. 워커 세션이면 거절하고 세션을 등록한 뒤 tick을 돌린다.
 * onClose는 tick 본문이 던져도 이전 탭을 닫은 결과를 CLI가 찍을 수 있게 한다
 */
export async function conductorTick(
  ctx: Ctx,
  deps: TickDeps,
  opts: TickRunOptions,
  onClose: (r: HandoffCloseResult[]) => void = () => {},
): Promise<WaitTickOutcome> {
  assertConductorSession(ctx, 'tick');
  const caller = await tickBotCaller(ctx);
  const sessionId = await enterTickSession(ctx, opts.takeOver === true, caller);
  return runConductorTick(ctx, deps, opts, sessionId, caller, onClose);
}

/** tick 결과를 --json과 wait 보고서에 싣는 꼴로 펼친다. seen에 있는 결정은 질문을 빼고 id만 싣는다 */
export function tickJson(
  o: WaitTickOutcome,
  seen: ReadonlySet<string> = new Set(),
): Record<string, unknown> {
  const isSeen = (d: OpenDecision) => seen.has(decisionSeenKey(d));
  const fresh = (o.decisions ?? []).filter((d) => !isSeen(d));
  const waiting = (o.decisions ?? []).filter(isSeen);
  return {
    ...o.report,
    ...(fresh.length > 0 ? { decisions: fresh.map(({ decision }) => decision) } : {}),
    ...(waiting.length > 0 ? { decisionsWaiting: waiting.map(({ decision }) => decision.id) } : {}),
    ...(o.handoff ? { handoff: o.handoff } : {}),
    ...(o.carriedHandoffs ? { carriedHandoffs: o.carriedHandoffs } : {}),
    ...(o.handoffClose.length > 0 ? { handoffClose: o.handoffClose } : {}),
  };
}

// 닫기 실패는 tick을 멈추지 않는다. 예외만 warn으로 남기고 나머지 결과는 handoffClose로 알린다
async function closePreviousTabs(ctx: Ctx, sessionId: string): Promise<HandoffCloseResult[]> {
  try {
    const orca = detectOrca(ctx.env);
    const currentTab = currentSessionTab(ctx.env);
    return await closeHandedOffTabs({
      stateDir: ctx.store.dir,
      sessionId,
      ...(currentTab ? { currentTab } : {}),
      closeAfterSec: ctx.config.handoffCloseAfterSec,
      now: new Date(),
      cwd: ctx.cwd,
      ...(orca ? { orcaCommand: orca } : {}),
    });
  } catch (e) {
    ctx.warn(`경고: 이전 지휘자 탭을 닫지 못했어요: ${(e as Error).message}`);
    return [];
  }
}

export function sessionHandoff(
  ctx: Pick<Ctx, 'store' | 'config' | 'cwd' | 'env'>,
  sessionId: string,
): HandoffStatus {
  return handoffStatus(ctx.store.dir, sessionId, {
    thresholdPercent: ctx.config.handoffContextPercent,
    ...(ctx.config.contextWindowTokens !== undefined
      ? { contextWindowTokens: ctx.config.contextWindowTokens }
      : { autoCompactWindowTokens: () => readAutoCompactWindow({ cwd: ctx.cwd, env: ctx.env }) }),
  });
}

/** 인계했거나 다른 세션이 넘겨받은 세션의 반복이 안 멈췄으면 tick을 거절해 컨덕터가 둘이 되지 않게 한다 */
export function assertStillConductor(ctx: Pick<Ctx, 'store'>, sessionId: string): void {
  const superseded = readSupersededRecord(ctx.store.dir, sessionId);
  if (superseded) {
    throw new Error(
      `이 세션은 ${superseded.at}에 다른 컨덕터 세션(${superseded.by})이 넘겨받았어요. 반복을 멈춰 주세요. 이 세션에서 다시 돌리려면 tick --take-over를 써요`,
    );
  }
  const prev = readHandoffRecord(ctx.store.dir, sessionId);
  if (!prev) return;
  const record = handoffRecordPath(ctx.store.dir, sessionId);
  throw new Error(
    `이 세션은 ${prev.at}에 새 세션으로 인계했어요(${prev.file}). 반복을 멈추고 새 세션에서 돌려 주세요. 새 세션이 닫혀 반복이 끊겼을 때만 이 세션에서 이어 돌릴 수 있어요. 새 탭이 닫혔는지 사람에게 확인한 뒤에만 ${record}를 지워 주세요. status의 마지막 tick이 staleAfterSec(기본 30분)보다 오래됐는지는 참고로만 봐요. 간격이 긴 반복에서도 오래돼 보여요`,
  );
}
