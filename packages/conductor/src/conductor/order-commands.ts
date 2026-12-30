import { readFileSync } from 'node:fs';
import { resolveParentWorktree } from '#core/utils/parent-worktree.js';
import { GhAccounts, GhPrStateSource, hostJiraClient, writeQueueMessage } from './adapters.js';
import { archiveAndCompress, DEFAULT_ARCHIVE_DAYS, pruneArchive } from './archive.js';
import { acquireDecisionLock, botDecisionStatus } from './bot-decision.js';
import {
  issueKey,
  list,
  nonNegativeInt,
  oneOf,
  prRef,
  inputPath,
  readDescriptionFile,
  skillList,
} from './command-options.js';
import { assertConductorSession, assertOwnWorkerId } from './conductor-session.js';
import { acquireLock, afterHumanMerge, resolveWorkerAgent } from './engine.js';
import { DEFAULT_SKILL_CHAIN, intakeOrder, oneLine } from './intake.js';
import { chooseWorkerKind, detectOrca, type HostAction } from './launcher.js';
import { launchersFor } from './launcher-set.js';
import { assertModelAgent, modelRequestLine, toModelRequest } from './model-request.js';
import { cancelOrder, confirmHumanMerge, takeOver } from './ownership.js';
import { removeOrderRefCopies } from './ref-copy.js';
import { saveSkillCheckpoint, type ShipReader } from './resume.js';
import type { CommandOutput, Ctx } from './run-context.js';
import { terminalText } from './terminal-text.js';
import { queueDirOf } from './tick.js';
import {
  CI_STATES,
  INTAKE_KINDS,
  ISSUE_TYPES,
  JIRA_STATUSES,
  ORDER_SCOPES,
  WORKER_KINDS,
  isCiState,
  type IntakeKind,
  type IssueType,
  type JiraStatus,
  type ModelRequest,
  type OrderScope,
  type WorkerKind,
} from './types.js';
import { orderWorkClass, WORK_CLASS_LABEL, WORK_CLASSES, type WorkClass } from './work-class.js';
import { errorMessage } from '#core/core/errors.js';

/** 주문 명령이 공통으로 받는 출력 옵션 */
export interface JsonOption {
  json?: boolean;
}

export interface OrderAddOptions extends JsonOption {
  repo: string;
  title: string;
  description?: string;
  /** 긴 설명은 셸 인용이 깨지기 쉬워 파일로 받는다. `-`면 stdin */
  descriptionFile?: string;
  scope?: string;
  skills?: string;
  workerKind?: string;
  workClass?: string;
  agent?: string;
  model?: string;
  effort?: string;
  /** user면 사용자가 정한 값, recommended면 컨덕터 세션이 추천한 값 */
  modelSource?: string;
  modelReason?: string;
  parentWorktree?: string;
  baseBranch?: string;
  source?: string;
  sourceRef?: string;
  issueKey?: string;
  issueType?: string;
  jiraStatus?: string;
  pr?: string;
  commentOnly?: boolean;
  /** 이 배포 주문이 배포할 주문 id. 쉼표로 이어 적어도 받는다 */
  deploys?: string[];
  /** 먼저 머지되거나 done으로 끝나야 하는 앞 주문 id. 쉼표로 이어 적어도 받는다 */
  after?: string[];
}

/** 여러 번 받거나 쉼표로 이어 적은 주문 id를 펼친다 */
function orderIds(values: readonly string[]): string[] {
  return values
    .flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter(Boolean);
}

function resolveParent(
  input: string | undefined,
  repo: string,
  repoPaths: Record<string, string>,
  ctx: Pick<Ctx, 'env' | 'cwd'>,
): string | undefined {
  if (input === undefined) return undefined;
  const orca = detectOrca(ctx.env);
  return resolveParentWorktree(input, repo, {
    repoPaths,
    cwd: ctx.cwd,
    ...(orca ? { orcaCommand: orca } : {}),
  });
}

/** 오르카 워커로 뜰 주문이면 설정의 기본 에이전트까지 보고 모델을 넘길 수 있는지 확인한다 */
function orderModelRequest(
  ctx: Ctx,
  opts: OrderAddOptions,
  route: { skillChain: string[]; workerKind?: WorkerKind },
): ModelRequest | undefined {
  const req = toModelRequest({
    model: opts.model,
    effort: opts.effort,
    source: opts.modelSource,
    reason: opts.modelReason,
  });
  if (!req) return undefined;
  if (opts.agent !== undefined) assertModelAgent(opts.agent);
  else if (chooseWorkerKind(route, { orcaAvailable: true }) === 'orca-worktree')
    assertModelAgent(resolveWorkerAgent({ repo: opts.repo }, [], ctx.config));
  return req;
}

/** `order add` — 신뢰 경로(컨덕터 세션)로 주문을 받는다 */
export function orderAdd(ctx: Ctx, opts: OrderAddOptions): CommandOutput {
  assertConductorSession(ctx, 'order add');
  const skills = opts.skills ? skillList(opts.skills, '--skills') : undefined;
  if (opts.commentOnly && (skills?.length !== 1 || skills[0] !== 'review' || !opts.pr))
    throw new Error('--comment-only는 --skills review와 --pr을 함께 쓸 때 받을 수 있어요');
  const source = oneOf<IntakeKind>(opts.source ?? 'spoken', INTAKE_KINDS, '--source');
  if (opts.description !== undefined && opts.descriptionFile !== undefined)
    throw new Error('--description과 --description-file은 하나만 써 주세요');
  const description =
    opts.descriptionFile !== undefined
      ? readDescriptionFile(opts.descriptionFile, ctx.cwd)
      : opts.description;
  const parentWorktree = resolveParent(opts.parentWorktree, opts.repo, ctx.config.repoPaths, ctx);
  const workerKind = opts.workerKind
    ? oneOf<WorkerKind>(opts.workerKind, WORKER_KINDS, '--worker-kind')
    : undefined;
  const modelRequest = orderModelRequest(ctx, opts, {
    skillChain: skills ?? [...DEFAULT_SKILL_CHAIN],
    ...(workerKind ? { workerKind } : {}),
  });
  const out = intakeOrder(
    ctx.store,
    {
      source,
      ...(opts.agent !== undefined ? { agent: opts.agent } : {}),
      ...(modelRequest ? { modelRequest } : {}),
      repo: opts.repo,
      title: opts.title,
      ...(opts.sourceRef ? { sourceRef: opts.sourceRef } : {}),
      ...(description ? { description } : {}),
      ...(opts.scope ? { scope: oneOf<OrderScope>(opts.scope, ORDER_SCOPES, '--scope') } : {}),
      ...(skills ? { skillChain: skills } : {}),
      ...(opts.commentOnly ? { reviewCommentOnly: true } : {}),
      ...(workerKind ? { workerKind } : {}),
      ...(opts.workClass
        ? { workClass: oneOf<WorkClass>(opts.workClass, WORK_CLASSES, '--work-class') }
        : {}),
      ...(parentWorktree ? { parentWorktree } : {}),
      ...(opts.baseBranch !== undefined ? { baseBranch: opts.baseBranch } : {}),
      ...(opts.issueKey ? { issueKey: issueKey(opts.issueKey) } : {}),
      ...(opts.issueType
        ? { issueType: oneOf<IssueType>(opts.issueType, ISSUE_TYPES, '--issue-type') }
        : {}),
      ...(opts.jiraStatus
        ? {
            explicitJiraStatus: oneOf<JiraStatus>(opts.jiraStatus, JIRA_STATUSES, '--jira-status'),
          }
        : {}),
      ...(opts.pr ? { prRef: prRef(opts.pr) } : {}),
      ...(opts.deploys?.length ? { deploys: orderIds(opts.deploys) } : {}),
      ...(opts.after?.length ? { after: orderIds(opts.after) } : {}),
    },
    { defaultScope: ctx.config.defaultScope, repoPaths: ctx.config.repoPaths },
    { trusted: true },
  );
  if ('removedAt' in out) {
    if (opts.json) return { json: { created: false, removedAt: out.removedAt } };
    return { lines: [`이 출처의 주문은 ${out.removedAt}에 지웠어요. 다시 받지 않아요`] };
  }
  if ('archivedAt' in out) {
    if (opts.json) return { json: { created: false, archivedAt: out.archivedAt } };
    return { lines: [`이 출처의 주문은 ${out.archivedAt}에 보관소로 옮겼어요. 다시 받지 않아요`] };
  }
  if (opts.json) return { json: { created: out.created, order: out.order } };
  return {
    lines: [
      `${out.created ? '주문을 받았어요' : '이미 받은 주문이에요'}: ${out.order.id} (${out.order.scope}, ${WORK_CLASS_LABEL[orderWorkClass(out.order)]})`,
      ...(out.order.modelRequest ? [modelRequestLine(out.order.modelRequest)] : []),
      ...(!out.created && modelRequest
        ? ['이미 받은 주문이라 이번에 준 모델과 effort는 반영하지 않았어요']
        : []),
    ],
  };
}

export interface OrderRemoveResult {
  output: CommandOutput;
  /** 하나도 못 지웠을 때만 채운다. CLI가 출력 뒤 stderr에 한 번 쓰고 1로 끝낸다 */
  failure?: string;
}

/**
 * 끝난 주문을 저장소에서 지운다. 로그 줄을 지우지 않고 order-removed를 덧붙이니 컨덕터 tick이나
 * 워커가 동시에 써도 안전하다. 지운 주문의 출처는 남겨 지라나 PR 감시가 같은 주문을 다시 만들지 않는다.
 * 하나가 거절돼도 나머지는 지운다.
 */
export async function orderRemove(
  ctx: Ctx,
  orderIds: string[],
  opts: JsonOption,
): Promise<OrderRemoveResult> {
  assertConductorSession(ctx, 'order remove');
  // tick이 게이트를 열거나 워커를 띄우는 사이에 지우지 않게 같은 잠금을 잡고 다시 읽는다
  const lock = acquireLock(ctx.store.dir);
  if (!lock.ok)
    throw new Error(
      `컨덕터 tick이 도는 중이라 못 지웠어요${lock.holder ? ` (pid ${lock.holder})` : ''}. 잠시 뒤 다시 불러 주세요`,
    );
  const removed: string[] = [];
  const skipped: { id: string; reason: string }[] = [];
  const warnings: string[] = [];
  try {
    ctx.store.reload();
    await ctx.store.deferSnapshot(async () => {
      for (const id of new Set(orderIds)) {
        try {
          ctx.store.removeOrder(id);
          removed.push(id);
        } catch (e) {
          skipped.push({ id, reason: errorMessage(e) });
        }
      }
    });
    // 사본을 못 지워도 주문 삭제는 되돌리지 않는다. 남은 사본은 경고로만 알린다
    for (const id of removed) {
      const warning = removeOrderRefCopies(ctx.store.dir, id);
      if (warning) warnings.push(warning);
    }
  } finally {
    lock.release();
  }
  const lines: string[] = [];
  if (!opts.json && removed.length > 0) {
    lines.push(`주문 ${removed.length}개를 지웠어요: ${removed.join(', ')}`);
    for (const s of skipped) lines.push(`못 지웠어요: ${s.reason}`);
    for (const w of warnings) lines.push(`경고: ${w}`);
  }
  return {
    output: opts.json
      ? { json: { removed, skipped, ...(warnings.length > 0 ? { warnings } : {}) } }
      : { lines },
    // 플러그인처럼 실패하면 stderr만 보는 호출자도 이유를 받는다
    ...(removed.length === 0 && skipped.length > 0
      ? { failure: skipped.map((s) => s.reason).join('\n') }
      : {}),
  };
}

export interface ArchiveOptions extends JsonOption {
  olderThan?: string;
  before?: string;
  dryRun?: boolean;
}

function lockedError(holder: number | undefined): Error {
  return new Error(
    `다른 프로세스(${holder ?? '알 수 없음'})가 저장소를 쓰는 중이에요. 잠시 뒤 다시 불러 주세요`,
  );
}

/**
 * 끝나고 기간이 지난 주문을 `archive/<YYYY-MM>/<주문 id>/`로 옮긴다. `events.jsonl`을 떼어 base.json에 반영하는
 * 일도 같이 한다. tick과 같은 잠금을 잡고 못 잡으면 던진다
 */
export async function archiveOrders(ctx: Ctx, opts: ArchiveOptions): Promise<CommandOutput> {
  assertConductorSession(ctx, 'archive');
  if (opts.before !== undefined) throw new Error('--before는 archive prune에서만 받아요');
  // Number('')가 0이라 빈 값이 끝난 주문을 전부 옮기지 않게 숫자만 받는다
  if (opts.olderThan !== undefined && !/^\d+$/.test(opts.olderThan))
    throw new Error(`--older-than은 0 이상의 정수(일)로 주세요: ${opts.olderThan}`);
  const days = opts.olderThan === undefined ? DEFAULT_ARCHIVE_DAYS : Number(opts.olderThan);
  if (!Number.isSafeInteger(days))
    throw new Error(`--older-than은 0 이상의 정수(일)로 주세요: ${opts.olderThan}`);
  // 묶기는 보관을 마쳐 잠금을 놓은 뒤 다시 잡는다. 그사이 tick이 잡았으면 다음 보관 때 묶는다
  const result = await archiveAndCompress(ctx.store.dir, {
    days,
    dryRun: opts.dryRun === true,
    now: () => new Date(),
  });
  if (result.status === 'locked') throw lockedError(result.holder);
  if (opts.json) return { json: result };
  const months = result.status === 'archived' ? result.compressed : [];
  const warnings = result.status === 'archived' ? result.warnings : [];
  const verb = result.status === 'dry-run' ? '옮길' : '옮긴';
  const lines = [
    `${verb} 주문 ${result.orders.length}개, 지운 주문의 이벤트 ${result.removed.length}개, 버린 컨덕터 게이트 ${result.gates.length}개 (${days}일 기준)`,
  ];
  for (const o of result.orders) lines.push(`  ${o.id}  ${o.status}  archive/${o.month}/${o.id}`);
  for (const r of result.removed) lines.push(`  ${r.id}  removed  archive/${r.month}/${r.id}`);
  for (const b of result.blocked) lines.push(`못 옮겨요: ${b.reason}`);
  if (result.status === 'archived') {
    const { prompts, activity, handoffs } = result.swept;
    if (prompts + activity + handoffs > 0)
      lines.push(
        `지운 운영 파일: prompts ${prompts}개, activity ${activity}개, handoffs ${handoffs}개`,
      );
  }
  for (const m of months) lines.push(`묶었어요: archive/${m}.tar.gz`);
  for (const w of warnings) lines.push(`경고: ${w}`);
  return { lines };
}

/** `before`보다 앞선 달의 보관소를 지운다. 자동으로는 안 돌고 사람이 부른다 */
export function pruneArchiveMonths(ctx: Ctx, opts: ArchiveOptions): CommandOutput {
  assertConductorSession(ctx, 'archive prune');
  if (opts.before === undefined) throw new Error('archive prune은 --before <YYYY-MM>이 필요해요');
  if (opts.olderThan !== undefined) throw new Error('--older-than은 archive prune에서 안 받아요');
  const before = opts.before;
  const result = pruneArchive(ctx.store.dir, before, { dryRun: opts.dryRun === true });
  if (result.status === 'locked') throw lockedError(result.holder);
  if (opts.json) return { json: result };
  const verb = result.status === 'dry-run' ? '지울' : '지운';
  return {
    lines: [
      `${verb} 달 ${result.months.length}개 (${before}보다 앞선 달)`,
      ...result.paths.map((p) => `  ${p}`),
    ],
  };
}

/** `order show` — 주문 하나의 워커, 보고 이력, 게이트, bypass를 모아 보여 준다 */
export function orderShow(ctx: Pick<Ctx, 'store'>, id: string, opts: JsonOption): CommandOutput {
  const { store } = ctx;
  const order = store.order(id);
  if (!order) throw new Error(`모르는 주문이에요: ${id}`);
  const workers = store.workersOf(id);
  const reports = store.snapshot.reports[id] ?? [];
  const gates = Object.values(store.snapshot.gates).filter((g) => g.orderId === id);
  const bypasses = store.snapshot.bypasses.filter((b) => b.orderId === id);
  const refs = [...new Set(reports.flatMap((r) => r.refs))];
  if (opts.json)
    return { json: { order, workers, reports, refs, gates, bypasses, stateDir: store.dir } };
  const lines: string[] = [];
  lines.push(`${order.id}  ${terminalText(order.title)}`);
  lines.push(`레포: ${order.repo}  범위: ${order.scope}  상태: ${order.status}`);
  lines.push(`설명: ${order.description ? terminalText(order.description) : '없음'}`);
  lines.push(`체인: ${order.skillChain.join(' → ')}`);
  lines.push(`PR: ${order.prRef ? terminalText(order.prRef) : '없음'}`);
  if (order.deploys?.length) {
    const recorded = order.deploysRecordedAt
      ? ` (${order.deploysRecordedAt}에 배포 성공 기록)`
      : '';
    lines.push(`배포 대상: ${order.deploys.join(', ')}${recorded}`);
  }
  for (const [environment, r] of Object.entries(order.postDeploy ?? {})) {
    const reason = r.reason ? `, ${r.reason}` : '';
    lines.push(
      terminalText(
        `배포 뒤 확인 ${environment}: ${r.state} (${r.checks}번 확인, 연속 실패 ${r.consecutiveFailures}번${reason})`,
      ),
    );
  }
  if (order.after?.length) {
    const state = (id: string) => {
      const prev = store.order(id);
      if (!prev) return '저장소에 없음';
      return prev.mergedAt !== undefined ? '머지됨' : prev.status;
    };
    lines.push(`앞 주문: ${order.after.map((id) => `${id}(${state(id)})`).join(', ')}`);
  }
  if (order.humanOwnedAt) lines.push(`사람이 넘겨받은 시각: ${order.humanOwnedAt}`);
  if (order.cancelReason) lines.push(`취소 이유: ${terminalText(order.cancelReason)}`);
  if (order.agent) lines.push(`주문 에이전트: ${order.agent}`);
  if (order.modelRequest) lines.push(modelRequestLine(order.modelRequest));
  lines.push('워커:');
  for (const w of workers)
    lines.push(
      `  ${w.id}  ${w.kind}  에이전트: ${w.agent ?? (w.kind === 'orca-worktree' ? 'claude (기존 기록)' : '호스트에서 결정')}  ${w.status}`,
    );
  lines.push('보고 이력:');
  for (const r of reports) {
    lines.push(`  ${r.at}  ${r.workerId}  ${r.status}  ${terminalText(r.summary)}`);
    if (r.skill) lines.push(`    스킬: ${terminalText(r.skill)}`);
    if (r.prRef) lines.push(`    PR: ${terminalText(r.prRef)}`);
    if (r.merged !== undefined) lines.push(`    머지: ${r.merged}`);
    if (r.stopReason) lines.push(`    중단: ${r.stopReason}`);
    if (r.need) lines.push(`    요청: ${r.need.kind}  ${terminalText(r.need.detail)}`);
    for (const c of r.refCopies ?? [])
      lines.push(
        `    사본: ${terminalText(c.ref)} → ${c.path ? `${c.path}${c.truncated ? ' (앞부분만)' : ''}` : `건너뜀(${c.skipped})`}`,
      );
  }
  lines.push(`refs: ${refs.map(terminalText).join(', ') || '없음'}`);
  lines.push('gate:');
  for (const g of gates) {
    lines.push(
      `  ${g.id}  ${g.type}  ${g.status}  ${g.decision ?? '-'}  ${terminalText(g.reason)}${g.answer ? `  답: ${terminalText(g.answer)}` : ''}`,
    );
    if (g.receipt) {
      for (const line of botDecisionStatus(g).itemReport?.split('\n') ?? [])
        lines.push(`    ${terminalText(line)}`);
    }
  }
  lines.push('bypass:');
  for (const b of bypasses)
    lines.push(`  ${b.at}  ${terminalText(b.need)}  ${terminalText(b.action)}`);
  return { lines };
}

export interface OwnershipOutput {
  order: { id: string; status: string };
  closedGates: { id: string }[];
  hostActions: HostAction[];
  errors: string[];
  warnings?: string[];
}

/** 넘겨받기와 취소 결과를 같은 꼴로 보여 준다 */
export function ownershipOutput(
  opts: JsonOption,
  r: OwnershipOutput,
  headline: string,
): CommandOutput {
  if (opts.json) return { json: r };
  const lines = [headline];
  if (r.closedGates.length > 0)
    lines.push(`같이 닫은 게이트: ${r.closedGates.map((g) => g.id).join(', ')}`);
  for (const a of r.hostActions) lines.push(`할 일: ${JSON.stringify(a)}`);
  for (const w of r.warnings ?? []) lines.push(`경고: ${w}`);
  for (const e of r.errors) lines.push(`오류: ${e}`);
  return { lines };
}

/** 사람이 주문을 넘겨받는다. 확인 자리가 없어도 쓴다 */
export async function orderTakeOver(
  ctx: Ctx,
  id: string,
  opts: JsonOption,
): Promise<CommandOutput> {
  assertConductorSession(ctx, 'order take-over');
  const lock = acquireDecisionLock(ctx);
  try {
    ctx.store.reload();
    const r = await takeOver(ctx.store, id, launchersFor(ctx, ctx.env).launchers);
    return ownershipOutput(opts, r, `${id}를 사람이 넘겨받았어요. tick이 PR 머지를 지켜봐요`);
  } finally {
    lock.release();
  }
}

export interface OrderCancelOptions extends JsonOption {
  reason?: string;
}

export async function orderCancel(
  ctx: Ctx,
  id: string,
  opts: OrderCancelOptions,
): Promise<CommandOutput> {
  assertConductorSession(ctx, 'order cancel');
  const lock = acquireDecisionLock(ctx);
  try {
    ctx.store.reload();
    const reason = opts.reason ? oneLine(opts.reason, 300) : undefined;
    const r = await cancelOrder(ctx.store, id, launchersFor(ctx, ctx.env).launchers, reason);
    return ownershipOutput(opts, r, `${id}를 취소했어요`);
  } finally {
    lock.release();
  }
}

/** 사람이 머지했다고 알린다. gh로 MERGED를 확인한 뒤에만 merged로 넘긴다 */
export async function orderMarkMerged(
  ctx: Ctx,
  id: string,
  opts: JsonOption,
): Promise<CommandOutput> {
  assertConductorSession(ctx, 'order mark-merged');
  const gh = new GhAccounts(ctx.config.accounts);
  const confirmed = await confirmHumanMerge(
    ctx.store,
    id,
    new GhPrStateSource({ accounts: gh }),
    launchersFor(ctx, ctx.env).launchers,
  );
  const deferred: HostAction[] = [];
  const after = await afterHumanMerge(ctx.store, id, { jira: hostJiraClient(deferred) });
  const hostActions = [...confirmed.hostActions, ...deferred];
  const errors = [...confirmed.errors, ...after.errors];
  if (opts.json)
    return {
      json: {
        order: confirmed.order,
        closedGates: confirmed.closedGates,
        hostActions,
        jira: after.jira,
        errors,
      },
    };
  const lines = [`${id}를 merged로 넘겼어요. 다음 tick이 머지 뒤 처리를 이어요`];
  if (confirmed.closedGates.length > 0)
    lines.push(`같이 닫은 게이트: ${confirmed.closedGates.map((g) => g.id).join(', ')}`);
  for (const a of hostActions) lines.push(`할 일: ${JSON.stringify(a)}`);
  for (const e of errors) lines.push(`오류: ${e}`);
  return { lines };
}

export interface CheckpointSaveOptions extends JsonOption {
  worker: string;
  skill: string;
  next: string;
  phase?: string;
  round?: string;
  done?: string;
  shipDir?: string;
  ref?: string[];
  ci?: string;
}

/** 워커가 스킬 체크포인트를 남긴다. ship 체크포인트는 readShip으로 대조한다 */
export function checkpointSave(
  ctx: Ctx,
  opts: CheckpointSaveOptions,
  readShip: ShipReader,
): CommandOutput {
  assertOwnWorkerId(ctx, opts.worker);
  const ci = opts.ci;
  if (ci !== undefined && !isCiState(ci)) {
    throw new Error(`--ci는 ${CI_STATES.join(', ')} 중 하나예요: ${ci.slice(0, 40)}`);
  }
  const cp = saveSkillCheckpoint(
    ctx.store,
    {
      workerId: opts.worker,
      skill: opts.skill,
      next: opts.next,
      ...(opts.phase ? { phase: opts.phase } : {}),
      ...(opts.round !== undefined ? { round: nonNegativeInt(opts.round, '--round') } : {}),
      ...(opts.done ? { completedSkills: list(opts.done) } : {}),
      ...(opts.shipDir ? { shipDir: opts.shipDir } : {}),
      ...(opts.ref?.length ? { refs: opts.ref } : {}),
      ...(ci ? { ci } : {}),
    },
    readShip,
  );
  if (opts.json) return { json: cp };
  return { lines: [`체크포인트를 남겼어요: ${cp.skill}${cp.phase ? ` ${cp.phase}` : ''}`] };
}

export interface QueueAddOptions extends JsonOption {
  bodyFile: string;
  id?: string;
}

/** 외부 큐에 메시지를 넣는다. 웹훅 수신기 같은 바깥 프로세스가 부른다. `-`면 stdin에서 읽는다 */
export function queueAdd(ctx: Ctx, opts: QueueAddOptions): CommandOutput {
  // 워커가 큐로 주문을 만들면 하위 워커를 컨덕터 몰래 띄우는 길이 된다
  assertConductorSession(ctx, 'queue add');
  const raw = readFileSync(inputPath(opts.bodyFile, ctx.cwd), 'utf-8');
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch (err) {
    throw new Error(`JSON이 아니에요: ${String(err)}`, { cause: err });
  }
  const id = writeQueueMessage(queueDirOf(ctx), body, opts.id);
  if (opts.json) return { json: { id, sourceRef: `queue:${id}` } };
  return { lines: [`큐에 넣었어요: ${id}. 다음 tick에 주문으로 받아요`] };
}
