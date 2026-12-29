import { PlanRepositoryError, errorMessage } from '#core/core/errors.js';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { loadConfig } from '#core/core/config.js';
import { gestaltPath } from '#core/core/home.js';
import { isPlainObject } from '#core/core/json-file.js';
import { EventStore } from '#core/events/store.js';
import {
  claimPlanDestination,
  readLegacyPlanDestination,
  readPlanDestination,
} from '#engine/execute/plan-destination.js';
import { ExecuteSessionManager } from '#engine/execute/session.js';
import { githubRepositoryName } from '#engine/harness-review/related-repos.js';
import { readBotOwnership, targetBotOwner, type BotOwner } from '#conductor/conductor/bot-owner.js';
import { issueKey, oneOf } from '#conductor/conductor/command-options.js';
import { acquireLock } from '#conductor/conductor/engine.js';
import { intakePreparedPlan, missingPlanUnits } from '#conductor/conductor/plan-intake.js';
import { detectOrca, execRunner, OrcaLauncher, workerAt } from '#conductor/conductor/launcher.js';
import {
  prepareOrderPlan,
  preparedPlanSourceRef,
  readPreparedPlan,
  type PreparedPlan,
} from '#conductor/conductor/prepared-plan.js';
import { resolveStateDir } from '#conductor/conductor/state-dir.js';
import { real } from '#core/utils/parent-worktree.js';
import type { Ctx as RunCtx } from '#conductor/conductor/run-context.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import {
  ACTIVE_WORKER_STATUSES,
  ISSUE_TYPES,
  type IssueType,
  type Order,
} from '#conductor/conductor/types.js';
import {
  assertConductorSession,
  exitWithError,
  open,
  print,
  processScope,
  tickBotCaller,
  type ConductorCommonOptions,
  type Ctx,
} from './conductor.js';
import { runGit } from '#core/utils/git.js';

const PLAN_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

function stagedPath(planId: string): string {
  if (!PLAN_ID.test(planId)) throw new Error('실행 계획 ID를 UUID로 주세요');
  return gestaltPath('prepared-plans', `${planId}.json`);
}

interface StagedPlan {
  prepared: PreparedPlan;
  dbPath: string;
}

function stage(staged: StagedPlan): void {
  const { prepared } = staged;
  const file = stagedPath(prepared.plan.planId);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify(staged), { mode: 0o600, flag: 'wx' });
    linkSync(temp, file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const existing = readStagedPlan(prepared.plan.planId);
    if (!isDeepStrictEqual(existing, staged))
      throw new Error('같은 계획 ID로 다른 내용이나 레포를 보낼 수 없어요', { cause: error });
  } finally {
    rmSync(temp, { force: true });
  }
}

function readStagedPlan(planId: string): StagedPlan {
  const stored: unknown = JSON.parse(readFileSync(stagedPath(planId), 'utf8'));
  if (
    !isPlainObject(stored) ||
    typeof stored['dbPath'] !== 'string' ||
    !isAbsolute(stored['dbPath'])
  )
    throw new Error('원본 실행 세션 저장소를 찾지 못했어요. 같은 계획을 다시 제출해 주세요');
  const prepared = readPreparedPlan(stored['prepared']);
  if (prepared.plan.planId !== planId) throw new Error('저장된 실행 계획의 ID가 달라요');
  return { prepared, dbPath: stored['dbPath'] };
}

function confirmOrderDestination(dir: string, planId: string, orderId: string): void {
  const destination = claimPlanDestination(planId, {
    kind: 'conductor',
    stateDir: real(dir),
    orderId,
  });
  if (destination.orderId !== orderId)
    throw new Error('접수 기록의 주문 ID가 이 계획에 배정된 주문과 달라요');
}

function verifySource({ prepared, dbPath }: StagedPlan, cwd?: string): void {
  const events = new EventStore(dbPath);
  try {
    const sessions = new ExecuteSessionManager(events);
    const current = prepareOrderPlan(sessions.get(prepared.sessionId), prepared.repo);
    if (!isDeepStrictEqual(current, prepared))
      throw new Error('원본 실행 계획이 바뀌었어요. 현재 계획을 다시 제출해 주세요');
    sessions.selectConductorPlan(prepared.sessionId, cwd, prepared.repo);
  } finally {
    events.close();
  }
}

interface PlanIssueOptions {
  issueKey?: string;
  issueType?: string;
}

interface PlanIssue {
  issueKey: string;
  issueType: IssueType;
}

/** 하나만 있으면 waitsForDeploy가 거짓이라 배포 뒤 확인이 조용히 빠진다. 그래서 둘 다 받거나 둘 다 안 받는다 */
function planIssue(opts: PlanIssueOptions): PlanIssue | undefined {
  if (opts.issueKey === undefined && opts.issueType === undefined) return undefined;
  if (opts.issueKey === undefined || opts.issueType === undefined)
    throw new Error(
      '확정 계획에는 --issue-key와 --issue-type을 함께 주세요. 하나만 있으면 머지한 뒤 배포를 확인하지 못해요',
    );
  return {
    issueKey: issueKey(opts.issueKey),
    issueType: oneOf<IssueType>(opts.issueType, ISSUE_TYPES, '--issue-type'),
  };
}

/**
 * 접수된 주문의 응답. 요청한 지라 키나 유형이 주문에 저장된 값과 다르면 status가 issue_mismatch다.
 * 운영 채팅의 CLI가 옛 버전이면 두 옵션을 버리고 접수해서 여기서 드러난다.
 *
 * 쪼갠 계획이면 단위와 공용 브랜치, 기대 자식 수, 자식 주문 id를 단위 순서로 싣는다. 저장소에 자식 주문이 없는
 * 단위는 missing에 단위 번호로 싣는다. 사람이 지우거나 보관한 단위와 접수가 끊겨 아직 안 만든 단위가 여기 든다
 */
function accepted(store: ConductorStore, order: Order, requested?: PlanIssue) {
  const split = order.planSplit;
  const children = split
    ? store
        .orders()
        .filter((c) => c.parentOrderId === order.id && c.planUnit)
        .sort((a, b) => a.planUnit!.index - b.planUnit!.index)
    : [];
  const mismatch =
    requested !== undefined &&
    (order.issueKey !== requested.issueKey || order.issueType !== requested.issueType);
  return {
    status: mismatch ? 'issue_mismatch' : 'accepted',
    orderId: order.id,
    scope: order.scope,
    ...(order.issueKey ? { issueKey: order.issueKey } : {}),
    ...(order.issueType ? { issueType: order.issueType } : {}),
    ...(mismatch
      ? {
          requested,
          message: `주문 ${order.id}는 이미 접수됐는데 저장된 지라 키(${order.issueKey ?? '없음'})와 유형(${order.issueType ?? '없음'})이 요청한 값과 달라요. 이미 있는 주문의 값은 바꾸지 않아요`,
        }
      : {}),
    ...(split
      ? {
          split: {
            unit: split.unit,
            sharedBranch: split.sharedBranch,
            expected: split.children,
            children: children.map((c) => c.id),
            missing: missingPlanUnits(store, order),
          },
        }
      : {}),
  };
}

function receipt(dir: string, prepared: PreparedPlan, requested?: PlanIssue) {
  const store = ConductorStore.open(dir);
  const ref = preparedPlanSourceRef(prepared.plan.planId);
  const order = store.findOrderBySourceRef(ref);
  if (order) {
    // 옛 주문은 AC가 문자열 배열이고 계획에 acId가 없어서 지금 형식으로 읽어서 비교한다
    if (!isDeepStrictEqual(readPreparedPlan(order.preparedPlan), prepared))
      throw new Error('같은 계획 ID가 다른 주문에 이미 연결돼 있어요');
    // 이전 주문의 접수 기록을 되읽을 때도 원본 계획의 실행 목적지를 복구한다.
    confirmOrderDestination(dir, prepared.plan.planId, order.id);
    return accepted(store, order, requested);
  }
  const retired =
    Object.entries(store.snapshot.removedOrders).find(([, order]) => order.sourceRef === ref) ??
    Object.entries(store.snapshot.archivedOrders).find(([, order]) => order.sourceRef === ref);
  if (retired) {
    confirmOrderDestination(dir, prepared.plan.planId, retired[0]);
    return { status: 'retired' };
  }
  return undefined;
}

async function accept(
  ctx: Ctx,
  caller: BotOwner | undefined,
  { prepared, dbPath }: StagedPlan,
  issue: PlanIssue | undefined,
) {
  if (!caller) throw new Error('등록된 Orca 운영 채팅에서 계획을 접수해 주세요');
  let lock = acquireLock(ctx.store.dir);
  for (let retry = 0; !lock.ok && retry < 10; retry++) {
    await delay(100);
    lock = acquireLock(ctx.store.dir);
  }
  if (!lock.ok) throw new Error('컨덕터가 처리 중이에요. 같은 계획으로 접수를 다시 시도해 주세요');
  try {
    const active = readBotOwnership(ctx.store.dir).active;
    if (caller.botId !== active?.botId || caller.chatId !== active.chatId)
      throw new Error('계획을 접수할 운영권이 이 채팅에 없어요');
    const existing = receipt(ctx.store.dir, prepared);
    if (existing?.status === 'retired') return existing;
    if (!existing) verifySource({ prepared, dbPath });
    // 이미 받은 계획도 다시 부른다. 쪼갠 부모만 만들고 끊겼으면 빠진 자식을 여기서 채운다
    const store = ConductorStore.open(ctx.store.dir);
    const out = intakePreparedPlan(
      store,
      {
        source: 'spoken',
        repo: prepared.repo,
        title: prepared.spec.goal,
        description:
          '확정된 Spec과 계획으로 구현하고 수용 기준을 검증한다. PR 리뷰와 CI를 마친 뒤 머지 승인을 받는다.',
        preparedPlan: prepared,
        ...issue,
      },
      ctx.config,
      { trusted: true },
    );
    return 'order' in out.parent ? accepted(store, out.parent.order, issue) : { status: 'retired' };
  } finally {
    lock.release();
  }
}

export async function conductorAcceptPreparedPlan(
  planId: string,
  opts: ConductorCommonOptions & PlanIssueOptions,
): Promise<void> {
  try {
    const issue = planIssue(opts);
    const ctx = open(opts);
    assertConductorSession(ctx, 'order add --prepared-plan');
    const caller = await tickBotCaller(ctx);
    print(await accept(ctx, caller, readStagedPlan(planId), issue));
  } catch (error) {
    exitWithError(error);
  }
}

interface SubmitOptions extends ConductorCommonOptions, PlanIssueOptions {
  repo?: string;
  check?: boolean;
}

/**
 * 확정된 계획을 컨덕터 운영 채팅에 주문으로 넘긴다. 계획을 읽은 뒤 실패하면 unconfirmed 결과를 찍고
 * 종료 코드를 1로 둔다. 계획을 읽기 전 실패는 다른 명령처럼 exitWithError로 끝낸다
 */
export async function conductorPlanSubmitCommand(
  sessionId: string,
  opts: SubmitOptions,
): Promise<void> {
  const scope = processScope();
  let prepared: PreparedPlan | undefined;
  try {
    print(await submitPlan(scope, sessionId, opts, (p) => (prepared = p)));
  } catch (error) {
    if (!prepared) exitWithError(error);
    print({
      status: 'unconfirmed',
      sessionId,
      specId: prepared.plan.specId,
      planId: prepared.plan.planId,
      repo: prepared.repo,
      error: errorMessage(error),
      ...(error instanceof PlanRepositoryError ? { nextStep: error.nextStep } : {}),
    });
    process.exitCode = 1;
  }
}

/** plan submit 본문. 찍을 결과를 돌려주고 계획을 읽으면 onPrepared로 먼저 알린다 */
async function submitPlan(
  scope: Pick<RunCtx, 'env' | 'cwd'>,
  sessionId: string,
  opts: SubmitOptions,
  onPrepared: (prepared: PreparedPlan) => void,
): Promise<unknown> {
  const issue = planIssue(opts);
  const config = loadConfig();
  const requestedStateDir = resolveStateDir(opts.stateDir, config.conductor, scope.env);
  const origin = githubRepositoryName(scope.cwd);
  const dbPath = resolve(config.dbPath);
  const events = new EventStore(dbPath);
  let prepared: PreparedPlan;
  try {
    const session = new ExecuteSessionManager(events).get(sessionId);
    const repo = opts.repo?.toLowerCase() ?? session.targetRepository?.name ?? origin;
    if (!repo) throw new Error('계획의 대상 레포를 확인하지 못했어요');
    prepared = prepareOrderPlan(session, repo);
    onPrepared(prepared);
  } finally {
    events.close();
  }

  const staged = { prepared, dbPath };
  const ids = {
    sessionId,
    specId: prepared.plan.specId,
    planId: prepared.plan.planId,
    repo: prepared.repo,
  };
  const destination = readLegacyPlanDestination(ids.planId) ?? readPlanDestination(ids.planId);
  const stateDir = destination?.kind === 'conductor' ? destination.stateDir : requestedStateDir;
  if (!existsSync(stateDir)) throw new Error('등록된 Orca 컨덕터 운영 채팅이 없어요');
  const ctx: Ctx = { store: ConductorStore.open(stateDir), config: config.conductor };
  assertConductorSession(ctx, 'plan submit');
  const existing = receipt(stateDir, prepared, issue);
  if (existing) return { ...ids, ...existing };
  if (destination?.kind === 'local') throw new Error('이 계획은 이미 로컬 실행에 사용됐어요');
  verifySource(staged, origin || !opts.repo ? scope.cwd : undefined);
  if (opts.check) return { ...ids, status: 'unconfirmed' };

  const owner = readBotOwnership(stateDir).active;
  if (!owner) throw new Error('등록된 Orca 컨덕터 운영 채팅이 없어요');
  const caller = await tickBotCaller(ctx);
  if (caller && readBotOwnership(stateDir).retired.includes(caller.chatId))
    throw new Error('이미 운영권을 인계한 봇 채팅이에요');
  if (caller?.botId === owner.botId && caller.chatId === owner.chatId)
    return { ...ids, ...(await accept(ctx, caller, staged, issue)) };

  const { env } = scope;
  const orca = detectOrca(env);
  if (!orca) throw new Error('Orca CLI로 등록된 운영 채팅을 확인해야 해요');
  const target = await targetBotOwner(owner.name, owner.chatId, env);
  if (target.botId !== owner.botId) throw new Error('등록된 Orca 봇과 조회한 봇이 달라요');

  stage(staged);
  const issueFlags = issue ? ` --issue-key ${issue.issueKey} --issue-type ${issue.issueType}` : '';
  const command = `gestalt conductor order add --prepared-plan ${ids.planId}${issueFlags} --state-dir ${quote(stateDir)} --json`;
  const sent = await execRunner(
    orca,
    [
      'orchestration',
      'send',
      '--environment',
      'local',
      '--to',
      `bot:${owner.botId}`,
      '--chat',
      owner.chatId,
      '--type',
      'handoff',
      '--subject',
      '확정된 Gestalt 계획 주문 접수',
      '--body',
      `이 채팅의 운영권을 확인하고 일반 승인 주문 경로로 접수해 주세요.\n\n${command}\n\n주문 ID와 접수 결과를 보고해 주세요. 기존 정기 점검은 그대로 둡니다.`,
      '--json',
    ],
    { timeoutMs: 10000 },
  );
  const envelope: unknown = sent.stdout ? JSON.parse(sent.stdout) : undefined;
  if (sent.code !== 0 || !isPlainObject(envelope) || envelope['ok'] !== true) {
    const confirmed = receipt(stateDir, prepared, issue);
    if (confirmed) return { ...ids, ...confirmed };
    throw new Error('Orca가 운영 채팅으로의 전달을 확인하지 못했어요');
  }

  for (let attempt = 0; attempt < 12; attempt++) {
    const confirmed = receipt(stateDir, prepared, issue);
    if (confirmed) return { ...ids, ...confirmed };
    await delay(1000);
  }
  return {
    ...ids,
    status: 'unconfirmed',
    message: '운영 채팅으로 전달했어요. 주문 ID 확인에는 같은 명령에 --check를 붙여 주세요',
  };
}

function quote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export async function conductorPlanLoadCommand(
  orderId: string,
  opts: ConductorCommonOptions,
): Promise<void> {
  const scope = processScope();
  try {
    const ctx = open(opts);
    const order = ctx.store.order(orderId);
    // 계획 자식은 계획을 따로 들고 있지 않고 부모 주문의 계획을 같이 쓴다
    const holder =
      order?.planUnit && order.parentOrderId ? ctx.store.order(order.parentOrderId) : order;
    if (!order || !holder?.preparedPlan || (order.planUnit && !holder.planSplit))
      throw new Error('이 주문에는 확정된 실행 계획이 없어요');
    const cwd = runGit(undefined, ['rev-parse', '--show-toplevel']).trim();
    const worker = workerAt(cwd, ctx.store.workers());
    if (!worker || worker.id !== order.workerId || !ACTIVE_WORKER_STATUSES.has(worker.status))
      throw new Error('이 주문에 배정된 워커의 워크트리에서 계획을 복원해 주세요');
    if (worker.kind === 'orca-worktree') {
      const orca = detectOrca(scope.env);
      const assigned = orca
        ? await new OrcaLauncher({
            orcaCommand: orca,
            promptDir: ctx.store.dir,
            runner: execRunner,
          }).worktreePath(worker)
        : undefined;
      if (!assigned || real(assigned) !== real(cwd))
        throw new Error('Orca에서 이 주문의 워크트리 배정을 확인하지 못했어요');
    }
    const prepared = readPreparedPlan(holder.preparedPlan);
    if (prepared.repo !== order.repo) throw new Error('보관된 계획의 레포가 주문과 달라요');
    confirmOrderDestination(ctx.store.dir, prepared.plan.planId, holder.id);
    const config = loadConfig();
    const events = new EventStore(config.dbPath);
    try {
      const session = new ExecuteSessionManager(
        events,
        config.execute.taskBreakerThreshold,
        config.execute.taskBaseline,
      ).restorePreparedPlan(
        `conductor-${worker.id}`,
        prepared.spec,
        prepared.plan,
        cwd,
        order.repo,
      );
      print({
        sessionId: session.sessionId,
        status: session.status,
        cwd,
        specId: session.specId,
        planId: prepared.plan.planId,
        ...(order.planUnit
          ? { taskIds: order.planUnit.taskIds, sharedBranch: order.planUnit.sharedBranch }
          : {}),
      });
    } finally {
      events.close();
    }
  } catch (error) {
    exitWithError(error);
  }
}
