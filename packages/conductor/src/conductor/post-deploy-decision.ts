import { errorMessage } from '#core/core/errors.js';
import { oneLine } from './bot-needs-you.js';
import { approvedFollowUpRef, openOrReuse } from './gates.js';
import { intakeOrder } from './intake.js';
import {
  finishRecord,
  groupLabel,
  groupLead,
  logPath,
  postDeployGroups,
  saveGroup,
  type PostDeployContext,
  type PostDeployGroup,
  type PostDeployMember,
} from './post-deploy-record.js';
import { normalizePrRef, prUrlOfRef } from './pr-ref.js';
import type { ConductorStore } from './store.js';
import {
  POST_DEPLOY_HEALTH,
  type Gate,
  type GateDecision,
  type Order,
  type PostDeployRecord,
} from './types.js';

/**
 * 배포 뒤 확인의 알림 게이트를 열고 사람 답을 반영한다.
 *
 * 되돌리기와 고치기는 후속 주문 하나를 만들고 알아듣지 못한 답은 받은 답과 함께 다시 묻는다. 답은 워커에
 * 전하지 않고 tick이 게이트에서 읽는다. 처리했는지는 확인 기록의 state로만 가린다. 게이트의 전달 결과는
 * gate resolve가 no-worker로 채워서 근거로 못 쓴다.
 */

const REF_MAX = 200;
const ANSWER_MAX = 100;
const ANSWERED = '사람이 알림에 답함';
const FOLLOW_UP_GONE = '후속 주문을 지웠거나 보관함';
/** 다시 물은 게이트의 payload에서 앞 게이트 id를 담는 칸 */
const ASKED_AGAIN_FROM = 'askedAgainFrom';

export type PostDeployDecision = 'revert' | 'fix' | 'skip';

/** 버튼 문구와 결정으로 받는 답을 여기서 함께 뽑는다. 순서가 번호다 */
const CHOICES: readonly (readonly [PostDeployDecision, string])[] = [
  ['revert', '되돌리기'],
  ['fix', '고치기'],
  ['skip', '넘어가기'],
];
/** bot-answer.ts의 answerChoices가 버튼으로 뽑는다. 마지막 항목이 사유 끝까지라 뒤에 다른 글을 두지 않는다 */
const CHOICE_LIST = CHOICES.map(([, name], i) => `(${i + 1}) ${name}`).join(' ');
const DECISION_BY_ANSWER = new Map(
  CHOICES.flatMap(([decision, name], i) => {
    const n = i + 1;
    const answers = [`${n}`, `(${n})`, `${n}번`, name, `(${n}) ${name}`];
    return answers.map((answer) => [answer, decision] as const);
  }),
);

/**
 * 닫힌 알림 게이트의 답을 읽는다. 번호, 선택지 이름, 버튼 문구 전체만 결정으로 읽고 나머지는 undefined로 줘서
 * 다시 묻게 한다. 문장의 뜻을 짐작해 잘못 만든 주문보다 한 번 더 묻는 쪽이 낫다
 */
export function readPostDeployDecision(
  decision: GateDecision | undefined,
  answer: string | undefined,
): PostDeployDecision | undefined {
  if (decision !== 'approved') return 'skip';
  const text = (answer ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s.!~]+$/, '')
    .trimStart();
  return DECISION_BY_ANSWER.get(text);
}

/** 사유에 싣는 바깥 값의 (1) 꼴 번호를 대괄호로 바꾼다. 그대로 두면 선택지로 뽑힌다 */
function withoutChoiceNumbers(text: string): string {
  return text.replace(/\((\d{1,2})\)/g, '[$1]');
}

function quoteAnswer(answer: string | undefined): string {
  const text = oneLine((answer ?? '').replaceAll('"', "'"), ANSWER_MAX);
  if (!text) return '답 없이 승인돼서 무엇을 할지 정하지 못했어요. 하나만 골라 주세요.';
  return `받은 답 "${text}"만으로는 무엇을 할지 정하지 못했어요. 하나만 골라 주세요.`;
}

/**
 * 첫 알림 게이트를 연 뒤 어느 주문에도 적지 못하고 끊겼으면 그 게이트를 찾는다. 그사이 묶음에 주문이 늘어
 * 사유가 달라졌거나 이미 답이 달렸으면 openOrReuse가 못 알아본다
 */
function unrecordedGate(
  store: ConductorStore,
  { repo, environment, ref, members }: PostDeployGroup,
  { startedAt }: PostDeployRecord,
): Gate | undefined {
  const recorded = new Set(
    store.orders().flatMap((o) => Object.values(o.postDeploy ?? {}).map((r) => r.gateId)),
  );
  const orders = members.map((m) => m.order.id).join(',');
  return Object.values(store.snapshot.gates).find(
    ({ id, payload, openedAt }) =>
      payload?.kind === POST_DEPLOY_HEALTH &&
      payload.repo === repo &&
      payload.environment === environment &&
      payload.ref === ref &&
      (ref !== undefined || payload.orders === orders) &&
      payload[ASKED_AGAIN_FROM] === undefined &&
      !recorded.has(id) &&
      Date.parse(openedAt) >= Date.parse(startedAt),
  );
}

/** 묶음에 게이트 하나를 연다. 주문에 매달면 정산이 주문을 escalated로 올리므로 주문 없이 연다 */
export function openAlert(
  ctx: PostDeployContext,
  group: PostDeployGroup,
  lead: PostDeployRecord,
  answered?: Gate,
): void {
  const { store, report } = ctx;
  const unrecorded = answered ? undefined : unrecordedGate(store, group, lead);
  if (unrecorded) {
    if (unrecorded.status === 'open') report.escalated.push(unrecorded.id);
    saveGroup(ctx, group, { ...lead, state: 'alerted', gateId: unrecorded.id });
    return;
  }
  const { repo, environment, ref } = group;
  const ids = group.members.map((m) => m.order.id);
  const target = ref === undefined ? '배포 주소 없음' : oneLine(ref, REF_MAX);
  const facts = [
    `${repo} 배포 뒤 ${environment} 확인 명령이 ${lead.consecutiveFailures}번 연달아 실패했어요.`,
    `배포: ${target}. 주문: ${ids.join(', ')}.`,
    `마지막 출력: ${logPath(store, ids[0]!, environment)}`,
    ...(answered ? [quoteAnswer(answered.answer)] : []),
  ].join(' ');
  const { gate } = openOrReuse(store, {
    type: 'no-procedure',
    reason: `${withoutChoiceNumbers(facts)} ${CHOICE_LIST}`,
    refs: ref === undefined ? [] : [ref],
    payload: {
      kind: POST_DEPLOY_HEALTH,
      repo,
      environment,
      ...(ref === undefined ? {} : { ref }),
      orders: ids.join(','),
      ...(answered ? { [ASKED_AGAIN_FROM]: answered.id } : {}),
    },
    ...(answered ? { replaces: answered.id } : {}),
  });
  report.escalated.push(gate.id);
  saveGroup(ctx, group, { ...lead, state: 'alerted', gateId: gate.id });
}

/** 다시 물은 게이트가 있으면 그중 마지막 게이트의 id. 새 게이트를 열고 기록을 다 못 바꾼 채 끊겼을 때 쓴다 */
function latestGateId(store: ConductorStore, gateId: string): string {
  const next = Object.values(store.snapshot.gates).find(
    (g) => g.payload?.[ASKED_AGAIN_FROM] === gateId,
  );
  return next ? latestGateId(store, next.id) : gateId;
}

function attachUnalerted(ctx: PostDeployContext, group: PostDeployGroup): void {
  const lead = groupLead(group).record;
  if (lead.state !== 'alerted') return;
  const rest = group.members.filter((m) => m.record.state === 'watching');
  saveGroup(ctx, { ...group, members: rest }, lead);
}

/** 알린 기록을 답이 달릴 게이트별로 모은다. 늦게 들어온 주문이 있어 게이트 payload의 orders는 보지 않는다 */
function alertsByGate(store: ConductorStore, group: PostDeployGroup): Map<string, PostDeployGroup> {
  const alerts = new Map<string, PostDeployGroup>();
  for (const member of group.members) {
    if (member.record.state !== 'alerted') continue;
    const gateId = latestGateId(store, member.record.gateId ?? '');
    const alert = alerts.get(gateId) ?? { ...group, members: [] };
    alert.members.push(member);
    alerts.set(gateId, alert);
  }
  return alerts;
}

function eachGroup({ store, report }: PostDeployContext, run: (group: PostDeployGroup) => void) {
  for (const group of postDeployGroups(store.orders())) {
    try {
      run(group);
    } catch (err) {
      report.errors.push(
        `${groupLabel(group)} 알림의 답을 반영하지 못했어요: ${errorMessage(err)}`,
      );
    }
  }
}

/** 알림을 연 뒤 일부 주문에만 적고 끊긴 묶음을 마저 적는다. 새 배포 신호가 그 주문의 확인을 끝내기 전에 부른다 */
export function attachUnalertedOrders(ctx: PostDeployContext): void {
  eachGroup(ctx, (group) => attachUnalerted(ctx, group));
}

/**
 * 닫힌 알림 게이트의 답을 확인 기록에 반영한다. 주문을 붙잡던 확인이 끝나면 merged 주문은 done이 된다.
 * 묶음 하나가 실패하면 그 기록을 alerted로 두고 다음 tick에 다시 한다
 */
export function applyPostDeployDecisions(ctx: PostDeployContext): void {
  eachGroup(ctx, (group) => {
    for (const [gateId, alert] of alertsByGate(ctx.store, group)) applyAnswer(ctx, alert, gateId);
  });
}

function applyAnswer(ctx: PostDeployContext, alert: PostDeployGroup, gateId: string): void {
  const gate = ctx.store.snapshot.gates[gateId];
  const lead = groupLead(alert).record;
  if (gate?.status === 'open') {
    const members = alert.members.filter((m) => m.record.gateId !== gateId);
    saveGroup(ctx, { ...alert, members }, { ...lead, gateId });
    return;
  }
  // 저장소에 없는 게이트는 답한 뒤 보관된 것이라 답을 알 수 없다. 후속 주문 없이 끝낸다
  const decision = gate ? readPostDeployDecision(gate.decision, gate.answer) : 'skip';
  if (!gate || decision === 'skip') {
    const answered = finishRecord(lead, 'skipped', ANSWERED);
    saveGroup(ctx, alert, { ...answered, ...(gate ? { gateId } : {}) });
    return;
  }
  if (decision === undefined) {
    openAlert(ctx, alert, lead, gate);
    return;
  }
  const followUp = followUpOrder(ctx, alert, gate, decision);
  if (!followUp) {
    ctx.report.warnings.push(
      `${groupLabel(alert)} 알림의 후속 주문을 지웠거나 보관해서 다시 만들지 않아요`,
    );
    saveGroup(ctx, alert, { ...finishRecord(lead, 'skipped', FOLLOW_UP_GONE), gateId });
    return;
  }
  const { state, reason } = FOLLOW_UPS[decision];
  saveGroup(ctx, alert, {
    ...finishRecord(lead, state, reason),
    gateId,
    followUpOrderId: followUp.id,
  });
}

const FOLLOW_UPS = {
  revert: {
    state: 'reverting',
    reason: '사람이 되돌리기를 고름',
    title: '배포 되돌리기',
    task: (hasPrs: boolean) =>
      `${hasPrs ? '이 PR들을' : '이 배포에 들어간 PR을 찾아'} 되돌리는 PR 하나를 만든다.`,
  },
  fix: {
    state: 'fixing',
    reason: '사람이 고치기를 고름',
    title: '배포 뒤 확인 실패 고치기',
    task: () => '확인이 실패한 원인을 찾아 고치는 PR을 만든다.',
  },
} as const;

/**
 * 후속 주문을 만든다. 앞 tick이 만들고 기록을 못 남겼으면 그 주문을 돌려준다.
 * 지라 키를 이어받으므로 이슈가 가 있는 상태도 접수와 함께 적는다. 비워 두면 다음 접수가 이슈를 TODO로 되돌린다
 */
function followUpOrder(
  { store, deps, report }: PostDeployContext,
  { repo, environment, members }: PostDeployGroup,
  gate: Gate,
  decision: Exclude<PostDeployDecision, 'skip'>,
): Order | undefined {
  const { order: first } = members[0]!;
  const { title, task } = FOLLOW_UPS[decision];
  const { urls, unknown } = mergedPrs(members);
  const { issueKey, issueType, workerKind, jiraStatus = 'In-QA', explicitJiraStatus } = first;
  const out = intakeOrder(
    store,
    {
      source: 'spoken',
      sourceRef: approvedFollowUpRef(gate),
      repo,
      title: `${issueKey ? `[${issueKey}] ` : ''}${environment} ${title}`,
      description: [
        `배포 뒤 운영 상태 확인의 알림(${gate.id})에 사람이 답해서 만든 주문이다.`,
        `${environment} 확인 명령이 ${describeFailure(groupLead({ repo, environment, members }).record)}.`,
        ...(urls.length > 0 ? [`이 배포에 들어간 머지 PR: ${urls.join(', ')}.`] : []),
        ...(unknown.length > 0 ? [`머지 PR 기록이 없는 주문: ${unknown.join(', ')}.`] : []),
        task(urls.length > 0),
        '머지와 배포는 이 답으로 승인된 것이 아니라 따로 승인을 받는다.',
      ].join(' '),
      scope: 'approval',
      ...(issueKey ? { issueKey, jiraStatus } : {}),
      ...(issueType ? { issueType } : {}),
      ...(workerKind ? { workerKind } : {}),
      ...(explicitJiraStatus === jiraStatus ? { explicitJiraStatus } : {}),
    },
    deps.config,
    { trusted: true },
  );
  if (!('order' in out)) return undefined;
  if (out.created) report.created.push(out.order.id);
  return out.order;
}

function describeFailure(record: PostDeployRecord): string {
  const times = `${record.consecutiveFailures}번 연달아 실패했다`;
  if (record.lastTimedOut) return `${times}(마지막 실행은 시간 초과)`;
  if (record.lastExitCode === undefined) return `${times}(마지막 실행은 종료 코드 없음)`;
  return `${times}(마지막 종료 코드 ${record.lastExitCode})`;
}

/** 묶음의 머지 PR 주소와 PR 기록이 없는 주문의 id */
function mergedPrs(members: readonly PostDeployMember[]): { urls: string[]; unknown: string[] } {
  const urls = new Set<string>();
  const unknown: string[] = [];
  for (const { order } of members) {
    const prRef = order.prRef ? normalizePrRef(order.prRef) : null;
    if (prRef) urls.add(prUrlOfRef(prRef));
    else unknown.push(order.id);
  }
  return { urls: [...urls], unknown };
}
