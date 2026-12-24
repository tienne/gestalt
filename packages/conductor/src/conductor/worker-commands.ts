import { readFileSync } from 'node:fs';
import { GhAccounts } from './adapters.js';
import { readMergeEvidence } from './bot-approval.js';
import { closeAndDeliver, waitForDecisionLock } from './bot-decision.js';
import { prRef, readDescriptionFile, resolveInput } from './command-options.js';
import { assertConductorSession, assertOwnWorkerId } from './conductor-session.js';
import { assertHumanEyeClear } from './decisions.js';
import { approveDeployment } from './deployment-evidence.js';
import {
  acquireLock,
  decisionMessage,
  inboxDirOf,
  recheckSignedDecision,
  writeReport,
} from './engine.js';
import { resolveGate } from './gates.js';
import {
  currentSessionId,
  isSessionId,
  launchHandoff,
  recordHandoff,
  resolveHandoffModel,
  writeHandoffFile,
} from './handoff.js';
import { clearCloseClaim } from './handoff-close.js';
import { detectOrca } from './launcher.js';
import { launchersFor } from './launcher-set.js';
import { ownershipOutput, type JsonOption } from './order-commands.js';
import { takeOver } from './ownership.js';
import type { CommandOutput, Ctx } from './run-context.js';
import {
  currentSessionTab,
  renameHandoffTabs,
  type LaunchedTab,
  type SessionTab,
} from './tab-title.js';
import { assertStillConductor, sessionHandoff, tickBotCaller } from './tick.js';
import type { Gate } from './types.js';

export interface HandoffOptions extends JsonOption {
  notesFile: string;
  loopPrompt?: string;
  session?: string;
  launch?: boolean;
}

/** 새로 띄운 탭이 지금 탭과 같으면 previousTab을 적지 않는다. 그 탭을 닫으면 지휘자가 다 사라진다 */
function sameTab(previous: SessionTab, launched: LaunchedTab | undefined): boolean {
  return (
    previous.kind === 'terminal' &&
    launched?.kind === 'terminal' &&
    launched.handle === previous.handle
  );
}

/**
 * 컨덕터 세션을 새 세션으로 넘긴다. 인계 파일을 쓰고 오르카가 있으면 새 세션을 띄워 첫 지시로 넘긴다.
 * 오르카가 없거나 띄우기가 실패하면 파일만 남기고 사람에게 전할 문장을 돌려준다.
 * 띄우기 전에 이 세션을 인계한 것으로 적어 두고 이후 tick을 거절한다. 띄운 뒤 결과를 못 덮어써도
 * 거절은 이미 걸려 있어 컨덕터가 둘 돌지 않는다. 그때는 warn 한 줄과 결과의 recordError로 알린다.
 * 오르카로 띄웠으면 두 탭 이름도 바꾼다. 실패해도 인계는 성공으로 두고 결과의 renameErrors와 warn으로 알린다.
 */
export async function handoffSession(ctx: Ctx, opts: HandoffOptions): Promise<CommandOutput> {
  assertConductorSession(ctx, 'handoff');
  const sessionId = opts.session ?? currentSessionId(ctx.env);
  if (!isSessionId(sessionId)) throw new Error('이 세션의 id를 몰라요. --session <id>로 주세요');
  assertStillConductor(ctx, sessionId);
  const notes = readDescriptionFile(opts.notesFile, ctx.cwd);
  const now = new Date();
  const status = sessionHandoff(ctx, sessionId);
  const file = writeHandoffFile(
    ctx.store.dir,
    sessionId,
    { ...(opts.loopPrompt ? { loopPrompt: opts.loopPrompt } : {}), notes },
    status,
    now,
  );
  clearCloseClaim(ctx.store.dir, sessionId);
  recordHandoff(ctx.store.dir, sessionId, {
    at: now.toISOString(),
    file,
    launched: false,
    detail: '띄우는 중',
  });
  const orca = opts.launch === false ? undefined : detectOrca(ctx.env);
  const previousTab = currentSessionTab(ctx.env);
  const model = resolveHandoffModel(status, ctx.config.handoffModel);
  const outcome = await launchHandoff(file, {
    cwd: ctx.cwd,
    effort: ctx.config.handoffEffort,
    ...(model ? { model } : {}),
    ...(orca ? { orcaCommand: orca } : {}),
  });
  let recordError: string | undefined;
  try {
    recordHandoff(ctx.store.dir, sessionId, {
      at: now.toISOString(),
      file,
      launched: outcome.launched,
      detail: outcome.detail,
      ...(outcome.launched && orca && previousTab && !sameTab(previousTab, outcome.tab)
        ? { previousTab }
        : {}),
    });
  } catch (e) {
    // 거절은 위의 기록으로 이미 걸려 있다. handoff.json에 '띄우는 중'이 남는다는 것만 알리고 문장은 그대로 낸다
    recordError = (e as Error).message;
    ctx.warn(`인계 기록 갱신 실패: ${recordError}`);
  }
  const renameErrors =
    outcome.launched && orca
      ? await renameHandoffTabs({
          env: ctx.env,
          orcaCommand: orca,
          now,
          cwd: ctx.cwd,
          ...(outcome.tab ? { launched: outcome.tab } : {}),
        })
      : [];
  const result = {
    sessionId,
    file,
    ...outcome,
    ...(recordError ? { recordError } : {}),
    ...(renameErrors.length > 0 ? { renameErrors } : {}),
  };
  // recordError처럼 --json이어도 warn으로 남긴다
  for (const e of renameErrors) ctx.warn(`탭 이름 바꾸기: ${e}`);
  if (opts.json) return { json: result };
  return { lines: [`인계 파일: ${file}`, outcome.detail] };
}

export interface WorkerReportOptions extends JsonOption {
  worker: string;
  status?: string;
  summary?: string;
  ref?: string[];
  skill?: string;
  pr?: string;
  merged?: boolean;
  stopReason?: string;
  need?: string;
  needDetail?: string;
  needStep?: string;
  waitFor?: string;
  waitUntil?: string;
  spawnTitle?: string;
  spawnDetail?: string;
  deployRef?: string;
  file?: string;
}

/** 워커 결과를 받은 편지함에 넣는다. 저장소 반영은 다음 tick이 한다 */
export function workerReport(ctx: Ctx, opts: WorkerReportOptions): CommandOutput {
  assertOwnWorkerId(ctx, opts.worker);
  const reportFile = opts.file ? resolveInput(opts.file, ctx.cwd) : undefined;
  const fromFile = reportFile
    ? (JSON.parse(readFileSync(reportFile, 'utf-8')) as Record<string, unknown>)
    : {};
  const raw: Record<string, unknown> = {
    ...fromFile,
    workerId: opts.worker,
    ...(opts.status ? { status: opts.status } : {}),
    ...(opts.summary ? { summary: opts.summary } : {}),
    ...(opts.ref?.length ? { refs: opts.ref } : { refs: fromFile['refs'] ?? [] }),
    ...(opts.skill ? { skill: opts.skill } : {}),
    ...(opts.pr ? { prRef: prRef(opts.pr) } : {}),
    ...(opts.merged ? { merged: true } : {}),
    ...(opts.stopReason ? { stopReason: opts.stopReason } : {}),
    ...(opts.need
      ? {
          need: {
            kind: opts.need,
            detail: opts.needDetail ?? '',
            ...(opts.needStep ? { step: opts.needStep } : {}),
          },
        }
      : {}),
    ...(opts.waitFor
      ? {
          wait: {
            reason: opts.waitFor,
            ...(opts.waitUntil ? { until: opts.waitUntil } : {}),
          },
        }
      : {}),
    ...(opts.spawnTitle
      ? { spawnRequest: { title: opts.spawnTitle, detail: opts.spawnDetail ?? '' } }
      : {}),
    ...(opts.deployRef ? { deployRef: opts.deployRef } : {}),
  };
  const name = writeReport(inboxDirOf(ctx.store, {}), raw, ctx.config.resultMaxChars);
  if (opts.json) return { json: { queued: name } };
  return { lines: ['결과를 넘겼어요. 다음 tick에 반영돼요'] };
}

export function gateList(ctx: Pick<Ctx, 'store'>, opts: JsonOption): CommandOutput {
  const gates = ctx.store.openGates();
  if (opts.json) return { json: gates };
  const lines: string[] = [];
  if (gates.length === 0) lines.push('열린 게이트가 없어요');
  for (const g of gates) {
    lines.push(`${g.id}  ${g.type}  ${g.orderId ?? '-'}  ${g.reason}`);
    for (const r of g.refs) lines.push(`    ${r}`);
  }
  return { lines };
}

export interface WorkerDecisionOptions {
  worker: string;
  delivery: string;
  report?: string;
}

/**
 * 워커가 전달 ID로 게이트 결정을 받아 가거나 처리 결과 참조를 남긴다. 출력은 늘 JSON이다.
 * 결정을 처음 넘길 때는 서명한 결정이 아직 유효한지 다시 확인한다.
 */
export async function workerDecision(
  ctx: Ctx,
  opts: WorkerDecisionOptions,
): Promise<{ json: unknown }> {
  assertOwnWorkerId(ctx, opts.worker);
  const lock = await waitForDecisionLock(ctx);
  try {
    ctx.store.reload();
    const gate = Object.values(ctx.store.snapshot.gates).find(
      (g) => g.receipt?.deliveryId === opts.delivery,
    );
    const order = gate?.orderId ? ctx.store.order(gate.orderId) : undefined;
    const worker = ctx.store.worker(opts.worker);
    if (
      !gate ||
      (gate.receipt?.workerId ?? order?.workerId) !== opts.worker ||
      !worker ||
      worker.kind === 'orca-worktree' ||
      worker.orderId !== gate.orderId
    )
      throw new Error('이 워커가 받을 수 있는 전달 ID가 아니에요');
    const received = (alreadyReceived: boolean, report?: Gate['workerReport']) => ({
      deliveryId: opts.delivery,
      alreadyReceived,
      processing: report ? 'reported' : 'pending',
      ...(report ? { workerReport: report } : {}),
    });
    if (gate.workerReport) return { json: received(true, gate.workerReport) };

    if (opts.report !== undefined) {
      const ref = opts.report.trim();
      if (!gate.hostOfferedAt || !ref || ref.length > 500)
        throw new Error('결정을 조회한 뒤 처리 결과를 확인할 참조를 500자 이내로 주세요');
      const at = ctx.store.timestamp();
      const workerReport = { at, workerId: worker.id, ref };
      ctx.store.append({
        type: 'gate-delivery',
        at,
        gateId: gate.id,
        pending: false,
        outcome: gate.deliveryOutcome === 'superseded' ? 'superseded' : 'delivered',
        ...(gate.deliveryDetail && gate.deliveryOutcome === 'superseded'
          ? { detail: gate.deliveryDetail }
          : {}),
        workerReport,
      });
      return { json: received(true, workerReport) };
    }

    if (
      order?.workerId !== opts.worker ||
      (order.status !== 'running' &&
        order.status !== 'waiting-gate' &&
        order.status !== 'escalated') ||
      (worker.status !== 'running' && worker.status !== 'starting') ||
      (!gate.deliveryPending && gate.deliveryOutcome !== 'delivered')
    )
      throw new Error('이 결정은 지금 받을 수 없어요. 컨덕터에서 전달 상태를 확인해 주세요');
    const gh = new GhAccounts(ctx.config.accounts);
    const changed = await recheckSignedDecision(ctx.store, gate, {
      ...launchersFor(ctx, ctx.env),
      readApprovalEvidence: (ref) => readMergeEvidence(ref, gh),
    });
    if (changed) throw new Error(changed.detail);
    if (!gate.hostOfferedAt) {
      const at = ctx.store.timestamp();
      ctx.store.append({
        type: 'gate-delivery',
        at,
        gateId: gate.id,
        pending: true,
        outcome: 'host-action',
        hostOfferedAt: at,
      });
    }
    return {
      json: {
        ...received(Boolean(gate.hostOfferedAt) || gate.deliveryOutcome === 'delivered'),
        decision: gate.decision,
        message: decisionMessage(gate),
        nextAction:
          '같은 전달 ID의 기존 처리 결과를 먼저 대조하세요. 처리 후 --report로 결과 참조를 남겨 주세요.',
      },
    };
  } finally {
    lock.release();
  }
}

export interface GateResolveOptions extends JsonOption {
  approve?: boolean;
  reject?: boolean;
  /** 사람이 PR을 넘겨받는다. 승인, 거절과 나란히 두는 세 번째 답이다 */
  takeOver?: boolean;
  answer?: string;
  deferDelivery?: boolean;
  completedDeploy?: string;
}

/** 저장소를 보기 전에 답 플래그 조합을 확인한다 */
export function assertGateResolveChoice(opts: GateResolveOptions): void {
  const picked = [opts.approve, opts.reject, opts.takeOver].filter(Boolean).length;
  if (picked !== 1) throw new Error('--approve, --reject, --take-over 중 하나만 주세요');
  if (opts.completedDeploy !== undefined && (!opts.approve || opts.deferDelivery))
    throw new Error('--completed-deploy는 이미 끝난 배포 주문의 --approve에만 쓸 수 있어요');
}

/** 컨덕터 세션에서 게이트를 승인, 거절하거나 사람이 넘겨받는다. 봇 채팅에서는 거절한다 */
export async function gateResolve(
  ctx: Ctx,
  gateId: string,
  opts: GateResolveOptions,
): Promise<CommandOutput> {
  assertGateResolveChoice(opts);
  assertConductorSession(ctx, 'gate resolve');
  if (await tickBotCaller(ctx))
    throw new Error('봇 채팅에서는 서명한 결정만 bot decide로 접수해요');
  const lock = acquireLock(ctx.store.dir);
  if (!lock.ok)
    throw new Error('컨덕터가 상태를 갱신 중이에요. 잠시 뒤 게이트를 다시 확인해 주세요');
  try {
    ctx.store.reload();
    const gate = ctx.store.snapshot.gates[gateId];
    if (!gate) throw new Error(`모르는 게이트예요: ${gateId}`);
    if (gate.status !== 'open') throw new Error(`이미 종료된 게이트예요: ${gateId}`);
    if (opts.completedDeploy !== undefined) {
      const order = gate.orderId ? ctx.store.order(gate.orderId) : undefined;
      if (order?.scope !== 'approval' || order.status !== 'done')
        throw new Error('끝난 승인 주문의 배포 게이트만 완료 대조를 예약할 수 있어요');
      const approvedDeployment = approveDeployment(gate, order.repo, opts.completedDeploy);
      const closed = resolveGate(ctx.store, gateId, 'approved', opts.answer, {
        approvedDeployment,
      });
      if (opts.json) return { json: { gate: closed } };
      return { lines: [`${gateId} 배포 범위를 승인했어요. 다음 tick에서 성공 증빙을 대조해요`] };
    }
    if (opts.takeOver) {
      if (!gate.orderId) throw new Error(`${gateId}는 주문이 없는 게이트라 넘겨받을 주문이 없어요`);
      const r = await takeOver(ctx.store, gate.orderId, launchersFor(ctx, ctx.env).launchers, {
        gateId,
        ...(opts.answer ? { answer: opts.answer } : {}),
      });
      return ownershipOutput(opts, r, `${gateId}를 닫고 ${r.order.id}를 사람이 넘겨받았어요`);
    }
    assertHumanEyeClear(ctx, gate, opts.approve ? 'approved' : 'rejected');
    const { closed, delivered } = await closeAndDeliver(
      ctx,
      gateId,
      opts.approve ? 'approved' : 'rejected',
      {
        ...(opts.answer !== undefined ? { answer: opts.answer } : {}),
        defer: opts.deferDelivery === true,
      },
    );
    if (opts.json)
      return { json: { gate: ctx.store.snapshot.gates[gateId] ?? closed, ...delivered } };
    const lines = [`${gateId}를 ${closed.decision === 'approved' ? '승인' : '거절'}했어요`];
    if (delivered.deferred) lines.push('결정은 다음 tick이 워커에 전해요');
    for (const a of delivered.hostActions) lines.push(`할 일: ${JSON.stringify(a)}`);
    for (const e of delivered.errors) lines.push(`오류: ${e}`);
    return { lines };
  } finally {
    lock.release();
  }
}
