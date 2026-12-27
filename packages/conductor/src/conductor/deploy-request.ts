import { createHash } from 'node:crypto';
import { errorMessage } from '#core/core/errors.js';
import { heldOrderNext, remainingDeployFailure } from './deploy-failure.js';
import { approvedFollowUpRef } from './gates.js';
import { InputError } from './input-error.js';
import { intakeOrder } from './intake.js';
import type { DeploySource } from './jira.js';
import { normalizePrRef, prUrlOfRef } from './pr-ref.js';
import type { ConductorStore } from './store.js';
import type { DeployApproval, Gate, Order, OrderStatus } from './types.js';

/**
 * 운영 채팅에서 머지된 수정 주문의 dev, stage 배포를 요청받아 배포 주문으로 잇는 계약.
 *
 * 요청은 배포 범위(레포, 대상 주문, 앱, 환경, 머지 PR과 머지 커밋)를 고정한 `deploy-request` 게이트로 연다.
 * 승인은 다른 봇 게이트의 채팅 안내, 결정 영수증, 전달 재시도를 그대로 쓴다. 승인을 전달하는 자리에서
 * tick이 `--deploys`가 붙은 배포 주문을 한 번 만든다. 배포 워커는 같은 범위의 배포를 다시 묻지 않는다.
 * 배포 성공 신호와 지라 In-QA 전환은 기존 배포 주문 정산이 맡는다.
 */

export const DEPLOY_ENVIRONMENTS = ['dev', 'stage'] as const;
export type DeployEnvironment = (typeof DEPLOY_ENVIRONMENTS)[number];
export type EnvironmentSource = 'request' | 'issue' | 'parent-qa-stage';

const ENV_ALIASES: Record<string, DeployEnvironment> = {
  dev: 'dev',
  alpha: 'dev',
  'alpha(dev)': 'dev',
  stage: 'stage',
  staging: 'stage',
  beta: 'stage',
  'beta(stage)': 'stage',
};
const PARENT_QA_STAGES: Record<string, DeployEnvironment> = {
  'alpha(dev)': 'dev',
  'beta(stage)': 'stage',
};
const OUT_OF_SCOPE_ENVS = new Set(['prod', 'production', 'prd', 'real', 'live', '운영']);
const OUT_OF_SCOPE =
  '운영 배포는 채팅 배포 요청으로 받지 않아요. dev나 stage 배포만 요청할 수 있어요';

/** 머지가 확인된 주문. merged는 배포를 기다리고 done은 이미 정산을 끝낸 상태다 */
export const MERGED_STATUSES: ReadonlySet<OrderStatus> = new Set(['merged', 'done']);

const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, '');

export type EnvironmentResolution =
  | { kind: 'resolved'; environment: DeployEnvironment; source: EnvironmentSource }
  | { kind: 'question'; question: string };

/**
 * 요청에 적은 환경이 먼저다. 없으면 지라 하위 버그의 환경 값을 쓴다. 그것도 비었으면 직접 상위 이슈의
 * QA진행단계(ALPHA(DEV), BETA(STAGE))로 정한다. 지라 값은 운영 봇이 읽어 넘긴 자료라 알아볼 수 없으면 묻는다
 */
export function resolveDeployEnvironment(input: {
  env?: string;
  issueEnv?: string;
  parentQaStage?: string;
}): EnvironmentResolution {
  const requested = input.env?.trim() ? normalize(input.env) : undefined;
  if (requested) {
    if (OUT_OF_SCOPE_ENVS.has(requested)) throw new InputError(OUT_OF_SCOPE);
    const environment = ENV_ALIASES[requested];
    if (!environment) throw new InputError('--env는 dev나 stage만 받아요');
    return { kind: 'resolved', environment, source: 'request' };
  }
  const issue = input.issueEnv?.trim() ? normalize(input.issueEnv) : undefined;
  if (issue) {
    if (OUT_OF_SCOPE_ENVS.has(issue)) throw new InputError(OUT_OF_SCOPE);
    const environment = ENV_ALIASES[issue];
    if (environment) return { kind: 'resolved', environment, source: 'issue' };
    return {
      kind: 'question',
      question: `하위 버그의 환경 값(${input.issueEnv!.trim().slice(0, 40)})으로 배포 환경을 정하지 못했어요. dev와 stage 중 어디로 배포할지 알려 주세요`,
    };
  }
  const stage = input.parentQaStage?.trim() ? normalize(input.parentQaStage) : undefined;
  const environment = stage ? PARENT_QA_STAGES[stage] : undefined;
  if (environment) return { kind: 'resolved', environment, source: 'parent-qa-stage' };
  const parent = stage
    ? `상위 QA진행단계가 ${input.parentQaStage!.trim().slice(0, 40)}라`
    : '상위 QA진행단계도 없어';
  return {
    kind: 'question',
    question: `하위 버그의 환경이 비어 있고 ${parent} 배포 환경을 정하지 못했어요. dev와 stage 중 어디로 배포할지 알려 주세요`,
  };
}

/** 같은 범위를 가리키는 요청을 하나로 모으는 열쇠. 승인 대상 해시에도 payload로 들어간다 */
export function deployScopeKey(
  scope: Omit<DeployApproval, 'gateId' | 'decisionId' | 'issueKey'> & {
    baseBranch?: string;
  },
): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        'gestalt/deploy-scope/v1',
        scope.repo.toLowerCase(),
        scope.target,
        scope.app.toLowerCase(),
        scope.environment,
        scope.prRef.toLowerCase(),
        scope.commit,
        scope.baseBranch ?? null,
      ]),
    )
    .digest('hex');
}

/** 게이트 payload에서 배포 범위를 꺼낸다. 칸이 빠졌으면 이 계약으로 연 게이트가 아니다 */
export function deployScopeOf(gate: Gate): DeployApproval | undefined {
  const p = gate.payload;
  if (gate.type !== 'deploy-request' || !p) return undefined;
  const { repo, target, app, environment, prRef, commit } = p;
  if (!repo || !target || !app || !prRef || !commit) return undefined;
  if (environment !== 'dev' && environment !== 'stage') return undefined;
  return {
    gateId: gate.id,
    ...(gate.receipt ? { decisionId: gate.receipt.id } : {}),
    repo,
    target,
    app,
    environment,
    prRef,
    commit,
    ...(p['issueKey'] ? { issueKey: p['issueKey'] } : {}),
  };
}

/** 승인한 배포 요청이 만든 배포 주문. 출처로 찾으므로 tick이 여러 번 돌아도 하나다 */
export function approvedDeployOrder(store: ConductorStore, gate: Gate): Order | undefined {
  return store.findOrderBySourceRef(approvedFollowUpRef(gate));
}

/** 승인 뒤 배포 주문을 만들지 못하게 막는 이유. 없으면 undefined다 */
export function deployRequestProblem(store: ConductorStore, gate: Gate): string | undefined {
  const scope = deployScopeOf(gate);
  if (!scope) return '배포 요청 게이트에 배포 범위가 없어요';
  return deployTargetProblem(store, scope);
}

function deployTargetProblem(store: ConductorStore, scope: DeployApproval): string | undefined {
  const target = store.order(scope.target);
  if (!target) return `배포 대상 ${scope.target}가 저장소에 없어요`;
  if (target.repo.toLowerCase() !== scope.repo.toLowerCase())
    return `배포 대상 ${scope.target}의 레포가 바뀌었어요`;
  if (!target.prRef || normalizePrRef(target.prRef)?.toLowerCase() !== scope.prRef.toLowerCase())
    return `배포 대상 ${scope.target}의 PR이 바뀌었어요`;
  if (!target.mergedAt)
    return `배포 대상 ${scope.target}가 머지된 상태가 아니에요(${target.status})`;
  return undefined;
}

export interface DeployHold {
  code: 'target-status' | 'escalated' | 'deploy-failed' | 'deploy-signal-unreadable';
  problem: string;
  /** 대상을 배포할 수 있게 하려고 사람이 할 일 */
  next: string;
  /** next를 끝낸 뒤 배포를 다시 요청하는 방법. 이 대상으로 이어서 배포할 수 없으면 없다 */
  again?: string;
  /** 어댑터가 던진 오류. 파일 경로가 섞일 수 있어 채팅에는 안 싣는다 */
  detail?: string;
}

/** 배포를 새로 요청해야 하는 자리에서 보이는 안내 */
export const holdRequestGuidance = (hold: DeployHold): string =>
  [hold.problem, hold.next, ...(hold.again ? [hold.again] : [])].join('. ');

/** 승인한 배포 주문이 이미 있어 다시 요청하지 않고 막힌 게이트를 승인해 잇는 자리의 안내 */
export const holdStartGuidance = (hold: DeployHold): string =>
  [
    hold.problem,
    hold.next,
    ...(hold.again ? ['정리한 뒤 이 게이트를 승인하면 배포 워커가 이어서 해요'] : []),
  ].join('. ');

/** 이 상태는 사람이 머지를 표시하면 merged로 돌아온다 */
const MARK_MERGED_STATUSES: ReadonlySet<OrderStatus> = new Set(['human-owned', 'parked']);

const reportCommand = (orderId: string, status: string, environment = '<dev|stage|prod>') =>
  `gestalt conductor deploy report --order ${orderId} --status ${status} --env ${environment} --ref <배포 실행 URL>`;

function deployFailedHold(id: string, environments: string[]): DeployHold {
  const known = environments.filter((e) => e !== 'unknown');
  const names = [
    ...(known.length > 0 ? [`${known.join(', ')} 배포 실패`] : []),
    ...(known.length < environments.length ? ['환경을 모르는 배포 실패'] : []),
  ];
  const next = [
    ...known.map(
      (e) => `${e}에 다시 배포해 성공했으면 ${reportCommand(id, 'success', e)}로 남겨 주세요`,
    ),
    ...(known.length < environments.length
      ? [
          `어느 환경의 실패인지 확인해 ${reportCommand(id, 'failed')}로 환경을 적어 다시 남겨 주세요`,
        ]
      : []),
  ];
  return {
    code: 'deploy-failed',
    problem: `배포 대상 ${id}에 ${names.join('와 ')}가 남아 있어요`,
    next: next.join('. '),
    again:
      '그 뒤 다시 요청해 주세요. 그때도 사람 확인을 기다린다고 막히면 그 안내대로 merged로 돌린 뒤 요청해 주세요',
  };
}

const unreadableHold = (id: string, which: string[], detail?: string): DeployHold => ({
  code: 'deploy-signal-unreadable',
  problem: `배포 대상 ${id}의 배포 신호를 못 읽어 남은 배포 실패를 확인하지 못했어요${which.length > 0 ? ` (${which.join(', ')})` : ''}`,
  next: `배포 결과를 확인해 ${reportCommand(id, '<success|failed>')}로 다시 남겨 주세요`,
  again: '그 뒤 다시 요청해 주세요',
  ...(detail ? { detail } : {}),
});

/**
 * 머지된 대상의 지금 상태가 이 환경의 배포를 막는지. 요청, 승인 뒤 주문 생성, 배포 시작이 같이 쓴다.
 * escalated는 이번 배포보다 앞 환경의 배포 실패만 남았을 때 지나간다. 남은 실패는 recordDeployTargets와
 * 같은 remainingDeployFailure로 가린다. merged와 done은 여기서 신호를 안 본다
 */
export async function deployTargetHold(
  store: ConductorStore,
  deploy: DeploySource | undefined,
  target: Order,
  environment: DeployEnvironment | undefined,
): Promise<DeployHold | undefined> {
  const { id, status } = target;
  if (MERGED_STATUSES.has(status)) return undefined;
  if (status !== 'escalated')
    return {
      code: 'target-status',
      problem: `PR은 머지됐지만 배포 대상 ${id}가 머지된 상태가 아니에요(${status})`,
      ...(MARK_MERGED_STATUSES.has(status)
        ? {
            next: `gestalt conductor order mark-merged ${id}로 머지를 표시해 주세요`,
            again: '그 뒤 다시 요청해 주세요',
          }
        : {
            next: '이 주문으로는 이어서 배포할 수 없어요. 배포가 필요하면 컨덕터 세션에 배포 주문을 따로 요청해 주세요',
          }),
    };
  if (!deploy) return unreadableHold(id, [], '배포 신호를 읽을 자리가 없어요');
  let found: Awaited<ReturnType<typeof remainingDeployFailure>>;
  try {
    found = await remainingDeployFailure(deploy, target, environment);
  } catch (err) {
    return unreadableHold(id, [], errorMessage(err));
  }
  if (found.failure === 'blocking') return deployFailedHold(id, found.blocking);
  const unreadable = [
    ...(found.last.status === 'unknown' ? ['마지막 신호'] : []),
    ...found.unreadable,
    ...(found.failure === 'none' ? found.unreadableEarlier : []),
  ];
  if (unreadable.length > 0) return unreadableHold(id, unreadable);
  if (found.failure === 'earlier') return undefined;
  return {
    code: 'escalated',
    problem: `PR은 머지됐고 배포 대상 ${id}에 남은 배포 실패는 없지만 사람 확인을 기다려요(${status})`,
    next: heldOrderNext(store, id),
    again: '주문이 merged로 돌아온 뒤 다시 요청해 주세요',
  };
}

/** 승인한 범위의 대상이 지금 배포를 막는지. 대상과 범위가 맞는지는 먼저 본 뒤에 부른다 */
export async function deployApprovalHold(
  store: ConductorStore,
  deploy: DeploySource | undefined,
  approval: DeployApproval,
): Promise<DeployHold | undefined> {
  return deployTargetHold(store, deploy, store.order(approval.target)!, approval.environment);
}

/**
 * 승인한 배포 요청으로 배포 주문을 만든다. 출처를 게이트로 정해서 다시 불러도 주문은 하나다.
 * 만들지 못하면 이유를 돌려준다. 배포 신호를 못 읽었으면 승인을 버리지 않게 retry로 나눠 돌려준다.
 * 주문은 컨덕터 세션이 넣는 주문과 같이 믿는다
 */
export async function createApprovedDeployOrder(
  store: ConductorStore,
  gate: Gate,
  deploy: DeploySource | undefined,
  config: Parameters<typeof intakeOrder>[2],
): Promise<{ order: Order; created: boolean } | { problem: string } | { retry: string }> {
  const existing = approvedDeployOrder(store, gate);
  if (existing) return { order: existing, created: false };
  const problem = deployRequestProblem(store, gate);
  if (problem) return { problem };
  const scope = deployScopeOf(gate)!;
  const hold = await deployApprovalHold(store, deploy, scope);
  if (hold?.code === 'deploy-signal-unreadable')
    return { retry: `${hold.problem}${hold.detail ? `: ${hold.detail}` : ''}. ${hold.next}.` };
  if (hold) return { problem: holdRequestGuidance(hold) };
  const target = store.order(scope.target)!;
  const baseBranch = gate.payload?.['baseBranch'];
  const out = intakeOrder(
    store,
    {
      source: 'spoken',
      sourceRef: approvedFollowUpRef(gate),
      repo: scope.repo,
      title: `${scope.issueKey ? `[${scope.issueKey}] ` : ''}${scope.app} ${scope.environment} 배포`,
      description: [
        `운영 채팅에서 승인한 배포 요청(${gate.id})이다.`,
        `대상 주문 ${scope.target}의 머지 PR ${prUrlOfRef(scope.prRef)}, 머지 커밋 ${scope.commit}이 들어간 코드를 ${scope.app} ${scope.environment}에 레포 절차대로 배포한다.`,
        '배포가 성공하면 성공한 배포 실행 URL을 --deploy-ref로 보고한다.',
      ].join(' '),
      scope: 'approval',
      skillChain: ['solve'],
      ...(target.workerKind ? { workerKind: target.workerKind } : {}),
      ...(baseBranch ? { baseBranch } : {}),
      deploys: [scope.target],
    },
    config,
    { trusted: true },
  );
  if (!('order' in out))
    return { problem: '같은 출처의 배포 주문을 지웠거나 보관해서 다시 만들지 않아요' };
  if (out.created) store.updateOrder(out.order.id, { deployApproval: scope });
  return { order: store.order(out.order.id)!, created: out.created };
}

/**
 * 배포 워커가 승인 범위의 배포를 시작한다고 알렸을 때 그 승인이 아직 유효한지 본다.
 * 승인 범위는 주문의 `deployApproval`이 기준이다. 게이트는 배포 주문이 생긴 뒤 보관돼 상태에서 빠질 수 있어서
 * 남아 있을 때만 승인 결정과 범위가 그대로인지 맞춰 본다
 */
export function deployApprovalProblem(
  store: ConductorStore,
  order: Order | undefined,
): string | undefined {
  const approval = order?.deployApproval;
  if (!order || !approval) return '승인한 배포 요청으로 만든 배포 주문이 아니에요';
  const gate = store.snapshot.gates[approval.gateId];
  if (gate) {
    if (gate.decision !== 'approved') return `배포 요청 ${approval.gateId}의 승인을 찾지 못했어요`;
    const scope = deployScopeOf(gate);
    const baseBranch = gate.payload?.['baseBranch'];
    if (
      !scope ||
      deployScopeKey({ ...scope, ...(baseBranch ? { baseBranch } : {}) }) !==
        deployScopeKey({
          ...approval,
          ...(order.baseBranch ? { baseBranch: order.baseBranch } : {}),
        })
    )
      return '승인한 배포 범위가 바뀌었어요';
    // 실패나 취소 뒤 같은 범위를 새로 승인했으면 옛 주문을 되살려도 옛 승인으로는 넘기지 않는다
    const newer = Object.values(store.snapshot.gates).find(
      (g) =>
        g.id !== gate.id &&
        g.type === 'deploy-request' &&
        g.decision === 'approved' &&
        g.deliveryOutcome !== 'superseded' &&
        g.payload?.['scopeKey'] === gate.payload?.['scopeKey'] &&
        g.openedAt > gate.openedAt,
    );
    if (newer) return `같은 범위를 새 요청 ${newer.id}로 다시 승인했어요`;
  }
  return deployTargetProblem(store, approval);
}
