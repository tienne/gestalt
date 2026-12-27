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
/** bot-answer.ts의 answerChoices가 버튼으로 뽑는다. 마지막 항목이 사유 끝까지라 뒤에 다른 글을 두지 않는다 */
const CHOICES = '(1) 되돌리기 (2) 고치기 (3) 넘어가기';
const ANSWERED = '사람이 알림에 답함';
const FOLLOW_UP_GONE = '후속 주문을 지웠거나 보관함';
/** 다시 물은 게이트의 payload에서 앞 게이트 id를 담는 칸 */
const ASKED_AGAIN_FROM = 'askedAgainFrom';

export type PostDeployDecision = 'revert' | 'fix' | 'skip';

/**
 * 답에서 찾는 말. `되돌릴지`나 `고칠까`처럼 아직 정하지 않은 말과 `되돌렸어`, `고쳤어`, `reverted`처럼
 * 이미 한 일을 적은 말에는 안 걸리게 활용형을 하나씩 적는다
 */
const CHOICE_WORDS: Record<PostDeployDecision, RegExp> = {
  revert: /\(1\)|되돌[리려립]|롤백|리버트|(?<![a-z])revert(?![a-z])/,
  fix: /\(2\)|고[치쳐칩]|수정|픽스|(?<![a-z])(?:hot)?fix(?![a-z])/,
  skip: /\(3\)|넘어(?:가|갈게|갑)|무시|스킵|(?<![a-z])skip(?![a-z])/,
};
const NUMBER_ONLY = /^([123])번?$/;
const DECISION_BY_NUMBER: Record<string, PostDeployDecision> = { 1: 'revert', 2: 'fix', 3: 'skip' };

/** 하나라도 있으면 고른 말이 있어도 결정으로 읽지 않는다. 잘못 만든 주문보다 한 번 더 묻는 쪽이 낫다 */
const UNSURE_PATTERNS: readonly RegExp[] = [
  // `되돌리지 마`, `고치지는 말고`, `되돌리진 않아도`
  /(?:지|진)(?:는|도)?\s*(?:말|않|못|마(?:$|[^가-힣]|[세시라요]))/,
  /말고|아니|(?<!잘)못|필요\s*없/,
  // `안 고쳐도 돼`, `되돌리면 안 돼`
  /면\s*안/,
  /(?:^|\s)안\s*(?:되|돼|된|됩|고[치쳐]|넘어|무시|롤백|수정)/,
  /(?<![a-z])(?:not|don['’]?t|no|never|without)(?![a-z])/,
  // `롤백해야 할까요`, `고쳐야 할지 모르겠어요`
  /[을할갈될]까|[을할될]지|모르/,
  // `롤백했어요`, `수정해 뒀어요`, `수정은 완료`
  /(?:롤백|리버트|수정|픽스)[을를은는도]?\s*(?:했|됐|해\s*[뒀놨]|완료|끝)/,
];

/** 닫힌 알림 게이트의 답을 읽는다. 둘 이상에 걸리거나 아무 데도 안 걸리거나 부정하는 답이면 undefined다 */
export function readPostDeployDecision(
  decision: GateDecision | undefined,
  answer: string | undefined,
): PostDeployDecision | undefined {
  if (decision !== 'approved') return 'skip';
  const text = (answer ?? '').normalize('NFC').toLowerCase().trim();
  const number = NUMBER_ONLY.exec(text)?.[1];
  if (number !== undefined) return DECISION_BY_NUMBER[number];
  if (UNSURE_PATTERNS.some((p) => p.test(text))) return undefined;
  const hits = (Object.keys(CHOICE_WORDS) as PostDeployDecision[]).filter((d) =>
    CHOICE_WORDS[d].test(text),
  );
  return hits.length === 1 ? hits[0] : undefined;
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

/** 묶음에 게이트 하나를 연다. 주문에 매달면 정산이 주문을 escalated로 올리므로 주문 없이 연다 */
export function openAlert(
  ctx: PostDeployContext,
  group: PostDeployGroup,
  lead: PostDeployRecord,
  answered?: Gate,
): void {
  const { store, report } = ctx;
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
    reason: `${withoutChoiceNumbers(facts)} ${CHOICES}`,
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

/** 알림을 연 뒤 일부 주문에만 적고 끊겼으면 나머지에도 같은 게이트를 적는다 */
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

/**
 * 닫힌 알림 게이트의 답을 확인 기록에 반영한다. 주문을 붙잡던 확인이 끝나면 merged 주문은 done이 된다.
 * 묶음 하나가 실패하면 그 기록을 alerted로 두고 다음 tick에 다시 한다
 */
export function applyPostDeployDecisions(ctx: PostDeployContext): void {
  const { store, report } = ctx;
  const each = (run: (group: PostDeployGroup) => void) => {
    for (const group of postDeployGroups(store.orders())) {
      try {
        run(group);
      } catch (err) {
        report.errors.push(
          `${groupLabel(group)} 알림의 답을 반영하지 못했어요: ${errorMessage(err)}`,
        );
      }
    }
  };
  each((group) => attachUnalerted(ctx, group));
  each((group) => {
    for (const [gateId, alert] of alertsByGate(store, group)) applyAnswer(ctx, alert, gateId);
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
    task: '이 PR들을 되돌리는 PR 하나를 만든다.',
  },
  fix: {
    state: 'fixing',
    reason: '사람이 고치기를 고름',
    title: '배포 뒤 확인 실패 고치기',
    task: '확인이 실패한 원인을 찾아 고치는 PR을 만든다.',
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
        ...mergedPrLines(members),
        task,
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

function mergedPrLines(members: readonly PostDeployMember[]): string[] {
  const prs = new Set<string>();
  const unknown: string[] = [];
  for (const { order } of members) {
    const prRef = order.prRef ? normalizePrRef(order.prRef) : null;
    if (prRef) prs.add(prUrlOfRef(prRef));
    else unknown.push(order.id);
  }
  return [
    ...(prs.size > 0 ? [`이 배포에 들어간 머지 PR: ${[...prs].join(', ')}.`] : []),
    ...(unknown.length > 0 ? [`머지 PR 기록이 없는 주문: ${unknown.join(', ')}.`] : []),
  ];
}
