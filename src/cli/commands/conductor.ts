import { type ApprovalPolicy } from '#conductor/conductor/trusted-chat-approval.js';
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { handleGithubOrder, readGithubOrder } from '#conductor/conductor/bot-github.js';
import {
  handoffBot,
  handoffDeps,
  type BotHandoffOptions,
} from '#conductor/conductor/bot-handoff.js';
import { readBotPolicy } from '#conductor/conductor/bot-approval.js';
import {
  assertBotOwner,
  changeBotOwner,
  currentBotOwner,
  targetBotOwner,
  readBotOwnership,
  type BotOwner,
} from '#conductor/conductor/bot-owner.js';
import { loadConfig } from '#core/core/config.js';
import { getVersion } from '#core/core/version.js';
import { GhAccounts, writeDeploySignal } from '#conductor/conductor/adapters.js';
import { rateLimitLine } from '#conductor/conductor/engine.js';
import { existingRepoContext, repoContextPath } from '#conductor/conductor/context.js';
import { handoffNotice } from '#conductor/conductor/handoff.js';
import { readConductorMonitor } from '#conductor/conductor/monitor.js';
import { type DeploySignal } from '#conductor/conductor/jira.js';
import { measure } from '#conductor/conductor/metrics.js';
import { type HumanOwnedChange } from '#conductor/conductor/ownership.js';
import { type ShipReader } from '#conductor/conductor/resume.js';
import { checkCheckpoint, defaultObserveDeps } from '#engine/ship/checkpoint.js';
import { readLocalPrForShip } from '#local-pr/local-pr/ship-lookup.js';
import { handoffCloseLine, type HandoffCloseResult } from '#conductor/conductor/handoff-close.js';
import { type ConductorConfig } from '#conductor/conductor/scheduler.js';
import {
  confirmSlackDelivery,
  draftSlack,
  pendingSlackDelivery,
} from '#conductor/conductor/slack.js';
import { isSlackChannelId } from '#conductor/conductor/slack-state.js';
import { type WaitLoopDeps, type WaitTickOutcome } from '#conductor/conductor/wait.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import type { CommandOutput, Ctx as RunCtx } from '#conductor/conductor/run-context.js';
import { oneOf } from '#conductor/conductor/command-options.js';
import {
  assertGateResolveChoice,
  gateList,
  gateResolve,
  handoffSession,
  workerDecision,
  workerReport,
  type GateResolveOptions,
  type HandoffOptions,
  type WorkerDecisionOptions,
  type WorkerReportOptions,
} from '#conductor/conductor/worker-commands.js';
import {
  archiveOrders,
  checkpointSave,
  orderAdd,
  orderCancel,
  orderMarkMerged,
  orderRemove,
  orderShow,
  orderTakeOver,
  pruneArchiveMonths,
  queueAdd,
  type ArchiveOptions,
  type CheckpointSaveOptions,
  type OrderAddOptions,
  type OrderCancelOptions,
  type QueueAddOptions,
} from '#conductor/conductor/order-commands.js';
import {
  assertConductorSession as assertSessionAt,
  assertOwnWorkerId,
} from '#conductor/conductor/conductor-session.js';
import {
  acquireDecisionLock,
  approvalPolicyKey,
  botDecide,
  botGateView,
  botItemDecide,
  requireBotOperator,
  setApprovalPolicy,
} from '#conductor/conductor/bot-decision.js';
import { chatDecide, chatOffer } from '#conductor/conductor/chat-approval.js';
import {
  conductorTick,
  tickBotCaller as tickBotCallerAt,
  tickJson,
} from '#conductor/conductor/tick.js';
import { conductorWait, type WaitReport } from '#conductor/conductor/wait-run.js';
import { resolveStateDir } from '#conductor/conductor/state-dir.js';
import { buildStatusReport } from '#conductor/conductor/status-report.js';

/** ship 체크포인트를 읽을 때 로컬 PR까지 대조한다. conductor는 local-pr를 import하지 않아서 여기서 끼운다 */
export const shipReader: ShipReader = (dir) =>
  checkCheckpoint(dir, defaultObserveDeps(readLocalPrForShip));

/**
 * `gestalt conductor` — 컨덕터 스킬과 워커가 실행 상태 저장소를 읽고 쓰는 명령.
 *
 * 컨덕터 세션은 이 명령의 짧은 출력만 대화에 싣는다. 저장소를 대화 밖에 두니까
 * 세션이 압축되거나 다시 떠도 `status`로 진행 상황을 되찾는다.
 * 실패하면 stderr에 이유를 쓰고 1로 끝난다.
 */

export interface ConductorCommonOptions {
  stateDir?: string;
  json?: boolean;
}

export interface Ctx {
  store: ConductorStore;
  config: ConductorConfig;
}

export function open(opts: ConductorCommonOptions): Ctx {
  const config = loadConfig().conductor;
  return { store: ConductorStore.open(resolveStateDir(opts.stateDir, config)), config };
}

/** 프로세스의 환경 변수와 작업 디렉토리, stderr를 읽는 자리. 패키지 로직은 여기서 조립한 값만 받는다 */
function processScope(): Pick<RunCtx, 'env' | 'cwd' | 'warn'> {
  return { env: process.env, cwd: process.cwd(), warn: (line) => console.error(line) };
}

/** 패키지 로직에 넘길 실행 환경. 환경 변수와 작업 디렉토리는 부른 시점의 값을 싣는다 */
export function runContext(ctx: Ctx): RunCtx {
  return { ...ctx, ...processScope() };
}

/** 워커 안에서 컨덕터 전용 명령을 부르면 거절한다. 판정은 패키지의 같은 이름 함수가 한다 */
export function assertConductorSession(ctx: Ctx, command: string): void {
  assertSessionAt(runContext(ctx), command);
}

export interface ConductorOrderAddOptions extends ConductorCommonOptions, OrderAddOptions {}

/** stdout에 찍을 출력을 원래 스트림과 순서로 찍는다 */
function emit(out: CommandOutput): void {
  if ('json' in out) return print(out.json);
  for (const line of out.lines) console.log(line);
}

export function conductorOrderAddCommand(opts: ConductorOrderAddOptions): void {
  run(() => emit(orderAdd(runContext(open(opts)), opts)));
}

/** 끝난 주문을 저장소에서 지운다. 하나도 못 지웠으면 출력 뒤 이유를 stderr에 쓰고 1로 끝난다 */
export async function conductorOrderRemoveCommand(
  orderIds: string[],
  opts: ConductorCommonOptions,
): Promise<void> {
  try {
    const { output, failure } = await orderRemove(runContext(open(opts)), orderIds, opts);
    emit(output);
    if (failure !== undefined) exitWithError(new Error(failure));
  } catch (e) {
    exitWithError(e);
  }
}

export interface ConductorArchiveOptions extends ConductorCommonOptions, ArchiveOptions {}

/** 끝나고 기간이 지난 주문을 보관소로 옮긴다. tick과 같은 잠금을 못 잡으면 1로 끝난다 */
export async function conductorArchiveCommand(opts: ConductorArchiveOptions): Promise<void> {
  try {
    emit(await archiveOrders(runContext(open(opts)), opts));
  } catch (e) {
    exitWithError(e);
  }
}

/** `archive [action]`을 나눈다. 모르는 동작도 다른 오류처럼 exitWithError로 끝낸다 */
export async function conductorArchiveAction(
  action: string | undefined,
  opts: ConductorArchiveOptions,
): Promise<void> {
  if (action === undefined) return conductorArchiveCommand(opts);
  if (action === 'prune') return conductorArchivePruneCommand(opts);
  exitWithError(new Error(`모르는 동작이에요: ${action}. prune만 받아요`));
}

/** `before`보다 앞선 달의 보관소를 지운다. 자동으로는 안 돌고 사람이 부른다 */
export function conductorArchivePruneCommand(opts: ConductorArchiveOptions): void {
  run(() => emit(pruneArchiveMonths(runContext(open(opts)), opts)));
}

export function conductorOrderShowCommand(id: string, opts: ConductorCommonOptions): void {
  run(() => emit(orderShow(open(opts), id, opts)));
}

export interface ConductorContextPathOptions extends ConductorCommonOptions {
  repo: string;
}

/**
 * 레포 공통 맥락 파일 경로를 알려 준다. 디렉토리는 만들어 두고 파일은 만들지 않는다.
 * 컨덕터가 경로를 받아 직접 쓰고 워커는 지시서에 실린 경로로 읽는다.
 */
export function conductorContextPathCommand(opts: ConductorContextPathOptions): void {
  run(() => {
    const ctx = open(opts);
    const path = repoContextPath(resolve(ctx.store.dir), opts.repo);
    mkdirSync(dirname(path), { recursive: true });
    if (opts.json)
      return print({
        repo: opts.repo,
        path,
        exists: existingRepoContext(ctx.store.dir, opts.repo) !== undefined,
      });
    console.log(path);
  });
}

export interface ConductorExecPathOutput {
  node: string;
  args: string[];
  env: Record<string, string>;
  version: string;
}

/**
 * 지금 도는 CLI를 런처 없이 다시 부를 명령을 알려 준다. 오르카 플러그인이 한 번 받아 두고
 * 이후 호출은 `node <args> ...`로 바로 부른다. 셸 런처와 npm exec를 매번 타면 호출마다 2~3초가 더 든다.
 * 런처가 다른 버전으로 넘겼어도 이 명령은 넘겨받은 마지막 프로세스에서 돌아서 그 경로가 나온다
 */
export function execPathOf(
  proc: Pick<NodeJS.Process, 'execPath' | 'execArgv' | 'argv' | 'env'> = process,
): ConductorExecPathOutput {
  const entry = proc.argv[1];
  if (!entry) throw new Error('실행 중인 CLI 경로를 못 찾았어요');
  // 개발 체크아웃은 tsx 로더로 돈다. 로더가 대상 프로젝트 tsconfig를 안 읽게 런처가 건 값을 그대로 넘긴다
  const tsconfig = proc.env['TSX_TSCONFIG_PATH'];
  return {
    node: proc.execPath,
    args: [...proc.execArgv, realpathSync(entry)],
    env: tsconfig ? { TSX_TSCONFIG_PATH: tsconfig } : {},
    version: getVersion(),
  };
}

export function conductorExecPathCommand(opts: { json?: boolean }): void {
  run(() => {
    const out = execPathOf();
    if (opts.json) return print(out);
    console.log([out.node, ...out.args].join(' '));
  });
}

export interface ConductorStatusOptions extends ConductorCommonOptions {
  /** 끝난 주문도 보여준다. bypass로 넘긴 일을 사후 보고할 때 쓴다 */
  all?: boolean;
  /** JSON 주문마다 작업 내용(지금 tool, 고친 파일, todo, 서브에이전트)을 싣는다. 기본 출력은 그대로 둔다 */
  withActivity?: boolean;
}

export async function conductorMonitorCommand(
  opts: Pick<ConductorCommonOptions, 'stateDir'>,
): Promise<void> {
  try {
    const dir = resolveStateDir(opts.stateDir, loadConfig().conductor);
    const owner = readBotOwnership(dir).active;
    const orca = await readConductorMonitor(owner);
    print({ owner: owner ?? null, orca });
  } catch (e) {
    exitWithError(e);
  }
}

export function conductorStatusCommand(opts: ConductorStatusOptions): void {
  run(() => {
    const report = buildStatusReport(runContext(open(opts)), opts);
    if ('json' in report) return print(report.json);
    for (const line of report.lines) console.log(line);
  });
}

export interface ConductorTickOptions extends ConductorCommonOptions {
  force?: boolean;
  takeOver?: boolean;
  prWatch?: boolean;
  queue?: boolean;
}

/**
 * 테스트가 tick 끝 일일 보관의 settle 대기를 줄이는 자리. 운영에서는 워커가 덧붙이는 줄을 기다려야 해서
 * CLI 옵션이나 환경 변수로 열지 않는다
 */
export interface ConductorTickTestDeps {
  archiveSettleMs?: number;
}

export async function conductorTickCommand(
  opts: ConductorTickOptions,
  deps: ConductorTickTestDeps = {},
): Promise<void> {
  // handoff.json에 기록되면 다시 안 실리는 결과라 tick 본문이 예외로 끝나도 stderr로 남긴다
  let handoffClose: HandoffCloseResult[] = [];
  try {
    const outcome = await conductorTick(
      runContext(open(opts)),
      { readShip: shipReader, ...deps },
      opts,
      (r) => (handoffClose = r),
    );
    if (opts.json) return print(tickJson(outcome));
    printTickLines(outcome);
  } catch (e) {
    for (const r of handoffClose) console.error(handoffCloseLine(r));
    exitWithError(e);
  }
}

/** 패키지의 같은 이름 함수를 CLI의 Ctx로 부른다. 환경 변수는 부른 시점의 값을 쓴다 */
export const tickBotCaller = (ctx: Ctx): Promise<BotOwner | undefined> =>
  tickBotCallerAt(runContext(ctx));

function printTickLines({ report, handoff, handoffClose }: WaitTickOutcome): void {
  const handoffLine = handoffNotice(handoff);
  if (report.skipped) {
    console.log(`건너뛰었어요${report.errors[0] ? `: ${report.errors[0]}` : ' (감시 간격 안)'}`);
    for (const r of handoffClose) console.log(handoffCloseLine(r));
    if (handoffLine) console.log(handoffLine);
    return;
  }
  const c = report.counts;
  console.log(
    `대기 ${c.queued}, 진행 ${c.running}, 게이트 ${c.openGates}, 새 주문 ${report.created.length}, 띄움 ${report.launched.length}`,
  );
  for (const a of report.hostActions) console.log(`할 일: ${JSON.stringify(a)}`);
  for (const l of report.rateLimited) console.log(`${l.orderId} ${rateLimitLine(l)}`);
  for (const h of report.humanOwned) console.log(humanOwnedLine(h));
  for (const d of report.deployTargets)
    console.log(
      d.outcome === 'recorded'
        ? `배포 성공 기록: ${d.orderId} (배포 주문 ${d.deployOrderId})`
        : `배포 기록 건너뜀: ${d.orderId} (${d.reason ?? '-'})`,
    );
  for (const w of report.warnings) console.log(`경고: ${w}`);
  for (const e of report.errors) console.log(`오류: ${e}`);
  if (report.idleTicks > 0) console.log(`변화 없는 tick ${report.idleTicks}번째`);
  for (const r of handoffClose) console.log(handoffCloseLine(r));
  if (handoffLine) console.log(handoffLine);
}

export interface ConductorWaitOptions extends ConductorTickOptions {
  maxWaitSec?: number;
}

/**
 * 할 일이 생길 때까지 tick을 감시 간격마다 돌린다. 지휘자 세션이 백그라운드로 띄우고 끝나면 결과만 처리한다.
 * 할 일 없는 tick은 출력하지 않는다. 상한 시간이 지나면 할 일이 없어도 한 줄 남기고 끝난다.
 */
export async function conductorWaitCommand(
  opts: ConductorWaitOptions,
  loop: Partial<Pick<WaitLoopDeps, 'sleep' | 'now'>> & ConductorTickTestDeps = {},
): Promise<void> {
  // tick 명령과 같다. 닫기 결과는 handoff.json에 기록되면 다시 안 실려서 tick이 던져도 stderr로 남긴다
  let handoffClose: HandoffCloseResult[] = [];
  try {
    await conductorWait(
      runContext(open(opts)),
      { readShip: shipReader, ...loop },
      opts,
      (r) => (handoffClose = r),
      (report) => printWaitResult(opts, report),
    );
  } catch (e) {
    for (const r of handoffClose) console.error(handoffCloseLine(r));
    exitWithError(e);
  }
}

function printWaitResult(
  opts: ConductorWaitOptions,
  { result, full, inline, reportFile }: WaitReport,
): void {
  const minutes = Math.round(result.elapsedMs / 60_000);
  if (opts.json)
    return print({
      reason: result.reason,
      reasons: result.reasons,
      ticks: result.ticks,
      elapsedSec: Math.round(result.elapsedMs / 1000),
      ...(full ? { reportFile } : {}),
      ...(inline ? { tick: full } : {}),
    });
  if (result.reason === 'superseded') {
    console.log('다른 wait가 이어받아 이 wait는 끝났어요. 다시 띄우지 않아요');
    return;
  }
  if (result.reason === 'timeout') {
    console.log(`할 일 없이 ${minutes}분 지나 끝났어요(tick ${result.ticks}번). 다시 띄워 주세요`);
    return;
  }
  console.log(
    `할 일이 생겨 끝났어요: ${result.reasons.join(', ')} (tick ${result.ticks}번, ${minutes}분)`,
  );
  if (!inline) {
    console.log(`결과가 길어 파일로 뒀어요: ${reportFile}`);
    return;
  }
  printTickLines(result.last!);
}

const HUMAN_OWNED_TO: Record<HumanOwnedChange['to'], string> = {
  merged: '사람이 머지했어요. 머지 뒤 처리를 이어요',
  cancelled: 'PR이 머지 없이 닫혀 취소했어요',
  parked: '오래 안 움직여 parked로 내렸어요',
};

function humanOwnedLine(h: HumanOwnedChange): string {
  return `${h.orderId}${h.prRef ? ` (${h.prRef})` : ''}: ${HUMAN_OWNED_TO[h.to]}`;
}

export interface ConductorHandoffOptions extends ConductorCommonOptions, HandoffOptions {}

/**
 * 컨덕터 세션을 새 세션으로 넘긴다. 인계 기록이나 탭 이름 바꾸기가 실패하면 --json이어도 stderr에 한 줄씩 남긴다.
 */
export async function conductorHandoffCommand(opts: ConductorHandoffOptions): Promise<void> {
  try {
    emit(await handoffSession(runContext(open(opts)), opts));
  } catch (e) {
    exitWithError(e);
  }
}

export interface ConductorWorkerReportOptions extends ConductorCommonOptions, WorkerReportOptions {}

export function conductorWorkerReportCommand(opts: ConductorWorkerReportOptions): void {
  run(() => {
    // 저장소를 열기(디렉토리 생성) 전에 거절한다. 패키지 함수도 같은 확인을 한 번 더 한다
    assertOwnWorkerId(processScope(), opts.worker);
    emit(workerReport(runContext(open(opts)), opts));
  });
}

export function conductorGateListCommand(opts: ConductorCommonOptions): void {
  run(() => emit(gateList(open(opts), opts)));
}

export interface ConductorGateResolveOptions extends ConductorCommonOptions, GateResolveOptions {}

export async function conductorWorkerDecisionCommand(
  opts: ConductorCommonOptions & WorkerDecisionOptions,
): Promise<void> {
  try {
    // 저장소를 열기(디렉토리 생성) 전에 거절한다. 패키지 함수도 같은 확인을 한 번 더 한다
    assertOwnWorkerId(processScope(), opts.worker);
    emit(await workerDecision(runContext(open(opts)), opts));
  } catch (error) {
    exitWithError(error);
  }
}

export async function conductorGateResolveCommand(
  gateId: string,
  opts: ConductorGateResolveOptions,
): Promise<void> {
  try {
    // 플래그 조합이 틀리면 저장소를 열기 전에 거절한다. 패키지 함수도 같은 확인을 한 번 더 한다
    assertGateResolveChoice(opts);
    emit(await gateResolve(runContext(open(opts)), gateId, opts));
  } catch (e) {
    exitWithError(e);
  }
}

/** 사람이 주문을 넘겨받는다. 확인 자리가 없어도 쓴다 */
export async function conductorOrderTakeOverCommand(
  id: string,
  opts: ConductorCommonOptions,
): Promise<void> {
  try {
    emit(await orderTakeOver(runContext(open(opts)), id, opts));
  } catch (e) {
    exitWithError(e);
  }
}

export interface ConductorOrderCancelOptions extends ConductorCommonOptions, OrderCancelOptions {}

export async function conductorOrderCancelCommand(
  id: string,
  opts: ConductorOrderCancelOptions,
): Promise<void> {
  try {
    emit(await orderCancel(runContext(open(opts)), id, opts));
  } catch (e) {
    exitWithError(e);
  }
}

/** 사람이 머지했다고 알린다. gh로 MERGED를 확인한 뒤에만 merged로 넘긴다 */
export async function conductorOrderMarkMergedCommand(
  id: string,
  opts: ConductorCommonOptions,
): Promise<void> {
  try {
    emit(await orderMarkMerged(runContext(open(opts)), id, opts));
  } catch (e) {
    exitWithError(e);
  }
}

export interface ConductorCheckpointSaveOptions
  extends ConductorCommonOptions, CheckpointSaveOptions {}

export function conductorCheckpointSaveCommand(opts: ConductorCheckpointSaveOptions): void {
  run(() => {
    // 저장소를 열기(디렉토리 생성) 전에 거절한다. 패키지 함수도 같은 확인을 한 번 더 한다
    assertOwnWorkerId(processScope(), opts.worker);
    emit(checkpointSave(runContext(open(opts)), opts, shipReader));
  });
}

export interface ConductorDeployReportOptions extends ConductorCommonOptions {
  order: string;
  status: string;
  ref?: string;
}

export function conductorDeployReportCommand(opts: ConductorDeployReportOptions): void {
  run(() => {
    const ctx = open(opts);
    assertConductorSession(ctx, 'deploy report');
    const { store } = ctx;
    if (!store.order(opts.order)) throw new Error(`모르는 주문이에요: ${opts.order}`);
    const signal = {
      status: oneOf<DeploySignal['status']>(opts.status, DEPLOY_STATUSES, '--status'),
      ...(opts.ref ? { ref: opts.ref } : {}),
    };
    writeDeploySignal(join(store.dir, 'deploy'), opts.order, signal);
    if (opts.json) return print({ orderId: opts.order, ...signal });
    console.log('배포 결과를 남겼어요. 다음 tick에 반영돼요');
  });
}

export interface ConductorQueueAddOptions extends ConductorCommonOptions, QueueAddOptions {}

/** 외부 큐에 메시지를 넣는다. 웹훅 수신기 같은 바깥 프로세스가 부른다. `-`면 stdin에서 읽는다 */
export function conductorQueueAddCommand(opts: ConductorQueueAddOptions): void {
  run(() => emit(queueAdd(runContext(open(opts)), opts)));
}

export interface ConductorSlackDraftOptions extends ConductorCommonOptions {
  channel: string;
  textFile: string;
  order?: string;
  thread?: string;
}

export function conductorSlackDraftCommand(opts: ConductorSlackDraftOptions): void {
  run(() => {
    const ctx = open(opts);
    const { store } = ctx;
    if (!isSlackChannelId(opts.channel)) throw new Error('Slack 채널 이름 대신 채널 ID를 주세요');
    const text = readFileSync(opts.textFile, 'utf-8').trim();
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
      if (opts.json) return print({ gateId: gate.id, reused });
      console.log(
        `승인을 기다려요: ${gate.id}${reused ? ' (같은 초안이 이미 올라가 있어요)' : ''}`,
      );
    } finally {
      lock.release();
    }
  });
}

export async function conductorSlackDeliveryCommand(
  gateId: string,
  opts: ConductorCommonOptions,
): Promise<void> {
  try {
    const ctx = open(opts);
    assertConductorSession(ctx, 'slack delivery');
    assertBotOwner(ctx.store.dir, await tickBotCaller(ctx));
    ctx.store.reload();
    print(pendingSlackDelivery(ctx.store, gateId));
  } catch (error) {
    exitWithError(error);
  }
}

export async function conductorSlackPostedCommand(
  gateId: string,
  opts: ConductorCommonOptions & { resultFile: string },
): Promise<void> {
  try {
    const ctx = open(opts);
    assertConductorSession(ctx, 'slack posted');
    const caller = await tickBotCaller(ctx);
    const resultData: unknown = JSON.parse(readFileSync(opts.resultFile, 'utf8'));
    const lock = acquireDecisionLock(ctx);
    try {
      assertBotOwner(ctx.store.dir, caller);
      const result = confirmSlackDelivery(ctx.store, gateId, resultData);
      ctx.store.flushSnapshot();
      if (opts.json) return print({ gateId, ...result });
      console.log(
        result.recorded ? 'Slack 게시 결과를 남겼어요' : '같은 Slack 게시 결과가 이미 있어요',
      );
    } finally {
      lock.release();
    }
  } catch (error) {
    exitWithError(error);
  }
}

export interface ConductorMetricsOptions {
  since: string;
  root?: string;
  json?: boolean;
}

export function conductorMetricsCommand(opts: ConductorMetricsOptions): void {
  run(() => {
    const since = Date.parse(opts.since);
    if (Number.isNaN(since)) throw new Error(`--since 날짜를 못 읽었어요: ${opts.since}`);
    const root = opts.root ?? join(homedir(), '.claude', 'projects');
    const r = measure({ root, since });
    if (opts.json) return print(r);
    const c = r.comparison;
    const pct = (v: number | null) => (v === null ? '-' : `${Math.round(v * 100)}%`);
    console.log(`기준 세션 ${c.baseline.sessions}개, 컨덕터 세션 ${c.current.sessions}개`);
    console.log(
      `끼어든 발화 감소 ${pct(c.interventionReduction)} (목표 40%), 토큰 변화 ${pct(c.tokenDelta)} (목표 +10% 이내)`,
    );
    console.log(`판정: ${c.passed ? '통과' : '미달'}`);
    for (const n of c.notes) console.log(`- ${n}`);
  });
}

const DEPLOY_STATUSES = ['success', 'failed', 'pending', 'unknown'] as const;

export function print(v: unknown): void {
  console.log(JSON.stringify(v, null, 2));
}

function run(body: () => void): void {
  try {
    body();
  } catch (e) {
    exitWithError(e);
  }
}

export function exitWithError(e: unknown): never {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}

export async function conductorBotBindCommand(
  opts: ConductorCommonOptions & { bot: string; chat: string; fromChat?: string },
): Promise<void> {
  try {
    const ctx = open(opts);
    assertConductorSession(ctx, 'bot bind');
    if (await tickBotCaller(ctx)) throw new Error('운영권은 운영자 터미널에서 등록해 주세요');
    const next = await targetBotOwner(opts.bot, opts.chat, runContext(ctx).env);
    changeBotOwner(ctx.store.dir, opts.fromChat, next);
    if (opts.json) return print(next);
    console.log(`운영권을 ${next.name}의 채팅 ${next.chatId}에 등록했어요`);
  } catch (error) {
    exitWithError(error);
  }
}

export async function conductorBotReleaseCommand(
  opts: ConductorCommonOptions & { fromChat: string },
): Promise<void> {
  try {
    const ctx = open(opts);
    assertConductorSession(ctx, 'bot release');
    if (await tickBotCaller(ctx)) throw new Error('운영권은 운영자 터미널에서 종료해 주세요');
    changeBotOwner(ctx.store.dir, opts.fromChat);
    if (opts.json) return print({ released: opts.fromChat });
    console.log('봇의 운영권을 종료했어요');
  } catch (error) {
    exitWithError(error);
  }
}

export async function conductorBotHandoffCommand(
  opts: ConductorCommonOptions & BotHandoffOptions,
): Promise<void> {
  try {
    const ctx = open(opts);
    assertConductorSession(ctx, 'bot handoff');
    if (await tickBotCaller(ctx)) throw new Error('인계는 운영자 터미널에서 실행해 주세요');
    const result = await handoffBot(ctx.store.dir, opts, handoffDeps(runContext(ctx).env));
    if (opts.json) print(result);
    else {
      const labels = {
        ready: '승인 가능',
        blocked: '인계 보류',
        partial: '인계 진행 중',
        completed: '인계 완료',
        cancelled: '로컬 인계 요청 취소',
      };
      console.log(`${labels[result.status]} · 요청 ${result.requestId}`);
      console.log(`인계 채팅 ${result.fromChatId} → ${result.toChatId}`);
      console.log(
        `현재 책임 채팅: ${result.responsibleChatId ?? '등록 없음'} (리비전 ${result.ownerRevision})`,
      );
      const automationLabel = result.replayed ? '종료 당시 자동화' : '자동화';
      console.log(
        `${automationLabel} ${result.automationId}: ${result.automationChatId ?? '현재 대상 미확인'}`,
      );
      if (result.schedule) console.log(`주기: ${result.schedule}`);
      if (result.orcaVerification === 'observed')
        console.log('Orca의 채팅과 일정은 별도로 조회했어요');
      if (result.verifiedNextRunAt !== undefined)
        console.log(
          `조회 당시 다음 정기 실행: ${new Date(result.verifiedNextRunAt).toISOString()}`,
        );
      if (result.approval) console.log(`인계 승인: 같은 명령에 --approve ${result.approval}`);
      if (result.retryStage) console.log(`재개 단계: ${result.retryStage}`);
      if (result.editAttemptId) console.log(`Orca 편집 시도 ID ${result.editAttemptId}`);
      if (result.editDispatchedAt) console.log(`Orca 편집 요청 시각 ${result.editDispatchedAt}`);
      if (result.detail) console.log(result.detail);
    }
    if (result.status === 'blocked' || result.status === 'partial') process.exitCode = 1;
  } catch (error) {
    exitWithError(error);
  }
}

export async function conductorBotGateCommand(
  gateId: string,
  opts: ConductorCommonOptions,
): Promise<void> {
  try {
    const ctx = runContext(open(opts));
    const caller = await requireBotOperator(ctx);
    print(await botGateView(ctx, caller, gateId));
  } catch (error) {
    exitWithError(error);
  }
}

export async function conductorBotApprovalPolicyCommand(
  repo: string | undefined,
  opts: ConductorCommonOptions & { mode: string; default?: boolean },
): Promise<void> {
  try {
    const ctx = runContext(open(opts));
    const caller = await requireBotOperator(ctx);
    const key = approvalPolicyKey(repo, opts.default);
    const mode = oneOf<ApprovalPolicy>(opts.mode, ['signed', 'trusted-chat'], '--mode');
    print(await setApprovalPolicy(ctx, caller, key, mode));
  } catch (error) {
    exitWithError(error);
  }
}

export async function conductorBotChatOfferCommand(
  gateId: string,
  opts: ConductorCommonOptions & { item?: string; refresh?: boolean },
): Promise<void> {
  try {
    const ctx = runContext(open(opts));
    const caller = await requireBotOperator(ctx);
    print(await chatOffer(ctx, caller, gateId, opts));
  } catch (error) {
    exitWithError(error);
  }
}

export async function conductorBotChatDecideCommand(
  opts: ConductorCommonOptions & { message: string },
): Promise<void> {
  try {
    const ctx = runContext(open(opts));
    const caller = await requireBotOperator(ctx);
    print(await chatDecide(ctx, caller, opts.message));
  } catch (error) {
    exitWithError(error);
  }
}

export async function conductorBotDecideCommand(
  gateId: string,
  opts: ConductorCommonOptions & { decision: string; signer: string; signature: string },
): Promise<void> {
  try {
    const ctx = runContext(open(opts));
    const caller = await requireBotOperator(ctx);
    const decision = oneOf<'approved' | 'rejected'>(
      opts.decision,
      ['approved', 'rejected'],
      '--decision',
    );
    print(
      await botDecide(ctx, caller, gateId, {
        decision,
        signer: opts.signer,
        signature: opts.signature,
      }),
    );
  } catch (error) {
    exitWithError(error);
  }
}

/**
 * Orca가 저장한 항목의 답을 확인하고 승인자 서명이나 공식 증빙으로 게이트를 닫는다.
 */
export async function conductorBotItemDecideCommand(
  gateId: string,
  opts: ConductorCommonOptions & { item: string; question: string; answer: string },
): Promise<void> {
  try {
    const ctx = runContext(open(opts));
    const caller = await requireBotOperator(ctx);
    print(
      await botItemDecide(ctx, caller, gateId, {
        item: opts.item,
        question: opts.question,
        answer: opts.answer,
      }),
    );
  } catch (error) {
    exitWithError(error);
  }
}

export async function conductorBotGithubCommand(
  link: string,
  opts: ConductorCommonOptions,
): Promise<void> {
  try {
    const ctx = open(opts);
    assertConductorSession(ctx, 'bot github');
    const caller = await currentBotOwner(runContext(ctx).env);
    const policy = readBotPolicy(ctx.store.dir);
    if (
      !caller ||
      caller.botId !== policy['githubIntakeBotId'] ||
      caller.botId === readBotOwnership(ctx.store.dir).active?.botId
    )
      throw new Error('등록된 팀 주문 접수 봇 채팅에서 실행해 주세요');
    const request = await readGithubOrder(link, policy, new GhAccounts(ctx.config.accounts));
    print(handleGithubOrder(ctx.store, request));
  } catch (error) {
    exitWithError(error);
  }
}

export async function conductorCheckBotMutation(
  command: string,
  opts: ConductorCommonOptions & Partial<ConductorOrderAddOptions>,
): Promise<void> {
  try {
    const ctx = open(opts);
    const caller = await tickBotCaller(ctx);
    if (!caller) return;
    if (command === 'order add') {
      assertBotOwner(ctx.store.dir, caller);
      if (
        !opts.deploys?.length &&
        (opts.scope === undefined || opts.scope === 'approval') &&
        (opts.skills === undefined || opts.skills === 'solve,ship')
      ) {
        opts.scope = 'approval';
        opts.skills = 'solve,ship';
        return;
      }
    }
    throw new Error('이 변경은 운영자 터미널에서 실행해 주세요');
  } catch (error) {
    exitWithError(error);
  }
}
