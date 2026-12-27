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

/** 답에 든 고르는 말. 둘 이상이면 무엇을 골랐는지 알 수 없어 다시 묻는다 */
const CHOICE_WORDS: Record<PostDeployDecision, RegExp> = {
  revert: /\(1\)|되돌[리려립]|롤백|리버트|(?<![a-z])revert(?![a-z])/,
  fix: /\(2\)|고[치쳐칩]|수정|픽스|(?<![a-z])(?:hot)?fix(?![a-z])/,
  skip: /\(3\)|넘어(?:가|갈게|갑)|무시|스킵|(?<![a-z])skip(?![a-z])/,
};

const REQUEST = String.raw`\s*(?:해|하자|합시다|해\s*줘요?|해\s*주세요|부탁해요?|부탁드려요)`;
const GIVE = String.raw`\s*(?:줘요?|주세요)`;

const wholeAnswer = (words: string) => new RegExp(`^(?:${words})$`);
const answerEnd = (...phrases: string[]) => new RegExp(`(?:^|\\s)(?:${phrases.join('|')})$`);

/**
 * 결정으로 받는 답. 고르는 말만 적었거나 고르는 말에 시키는 말을 붙여 끝낸 답이다.
 * 여기서는 답의 끝만 본다. 끝은 맞지만 앞말이 뜻을 바꾸는 답은 UNSURE_PATTERNS에 든 말만 거르고
 * 거기 없는 앞말은 결정으로 읽는다
 */
const DECISION_FORMS: Record<PostDeployDecision, readonly RegExp[]> = {
  revert: [
    wholeAnswer(String.raw`\(1\)|롤백|리버트|revert`),
    answerEnd(
      String.raw`되돌리기(?:${REQUEST})?`,
      '되돌리자',
      `되돌려${GIVE}`,
      `(?:롤백|리버트|revert)${REQUEST}`,
    ),
  ],
  fix: [
    wholeAnswer(String.raw`\(2\)|수정|핫?픽스|(?:hot)?fix`),
    answerEnd(
      String.raw`고치기(?:${REQUEST})?`,
      '고치자',
      `고쳐${GIVE}`,
      String.raw`(?:수정|핫?픽스|(?:hot)?fix)(?:${REQUEST}|로\s*가자)`,
    ),
  ],
  // 주문을 안 만드는 답이라 `할게`처럼 직접 하겠다는 말도 받는다
  skip: [
    wholeAnswer(String.raw`\(3\)|무시|스킵|skip`),
    answerEnd(
      String.raw`넘어가(?:기(?:${REQUEST})?|자|요|도\s*돼요?|${GIVE})?`,
      String.raw`넘어갈게요?`,
      String.raw`(?:무시|스킵|skip)(?:${REQUEST}|\s*(?:해도\s*돼요?|할게요?))`,
    ),
  ],
};
const NUMBER_ONLY = /^([123])번?$/;
const DECISION_BY_NUMBER: Record<string, PostDeployDecision> = { 1: 'revert', 2: 'fix', 3: 'skip' };

const CHOICE = '(?:되돌|롤백|리버트|revert|고[치쳐]|수정|핫?픽스|(?:hot)?fix|넘어|무시|스킵|skip)';
const ADVERBS = '바로|다시|직접|같이';
/** 바로 뒤에 고르는 말이 오는지. `금요일 배포 되돌려줘`처럼 대상을 가리키는 말은 거르지 않는다 */
const BEFORE_CHOICE = String.raw`,?\s+(?:(?:${ADVERBS})\s+)?${CHOICE}`;
/** 때나 순서를 나타내는 말과 고르는 말 사이에 끼는 말. `금요일에 배포를 전부 롤백해줘` */
const FILLERS = String.raw`(?:(?:(?:배포|전부|전체|모두|이거|그거|이걸|그걸)(?:를|는|도|만)?|다|${ADVERBS})\s+)*`;
const WHEN = String.raw`(?:요일|주말|오전|오후|저녁|아침|새벽|밤|\d\s*시(?:\s*(?:반|\d{1,2}\s*분))?|(?:잠시|조금|좀)\s*(?:뒤|후)|끝나고|먹고|때)(?:에|만|쯤|는)*`;
/**
 * 때를 나타내는 말과 고르는 말 사이에 `배포`, `전부` 같은 말이 끼면 때를 나타내는 말이 `에`, `고`, `때` 등으로
 * 끝나야 때로 본다. `금요일 배포 되돌려줘`의 `금요일`은 대상을 가리킨다
 */
const WHEN_END = '(?<=에|에만|에는|고|때|때만|때는)';
/**
 * 어느 배포인지 가리키는 말. `점심때 배포`, `직후 배포`처럼 답의 맨 앞에 와야 한다. `필요할 때 배포 롤백해줘`는
 * 조건을, `확인 이후 배포 롤백해줘`는 순서를 말해서 다시 묻는다. `확인 이후 배포 고쳐줘`는 고치기로 읽는다
 */
const NAMED_DEPLOY = String.raw`(?<=^(?:(?:점심|저녁|아침|[그이])\s*때|(?:그\s*)?[이직]후)\s+)배포`;
/** 뒤에 `~니`, `~니까`로 이유를 댔으면 미루는 말이 아니다. `내일 예약이 안 보이니 롤백해줘` */
const NO_REASON = String.raw`(?!.*니까?[\s,])`;
/** 이유를 댔거나 무엇을 고칠지 설명한 답은 뺀다. `왜 깨졌는지 찾아서 고쳐줘`, `누르면 깨지는 거 고쳐줘` */
const NO_DETAIL = String.raw`(?!.*(?:니까?[\s,]|[는은인런한된]지[\s,]|[지기나되하리오뜨]는\s))`;

/**
 * 하나라도 있으면 시키는 말로 끝난 답도 결정으로 읽지 않는다. 부정, 고민, 묻는 말, 미루는 말, 조건, 직접
 * 하겠다는 말이 답의 앞부분에 든 경우다. 낱말로 거르므로 빠진 말이 있을 수 있다
 */
const UNSURE_PATTERNS: readonly RegExp[] = [
  // `되돌리지 마`, `고치지는 말고`, `되돌리진 않아도`
  /(?:지|진)(?:는|도)?\s*(?:말|않|못|마(?:$|[^가-힣]|[세시라요]))/,
  /말고|아니|(?<!잘)못|필요\s*없|나중/,
  // `안 고쳐도 돼`, `되돌리면 안 돼`
  /면\s*안/,
  /(?:^|\s)안\s*(?:되|돼|된|됩|고[치쳐]|넘어|무시|롤백|수정)/,
  /(?<![a-z])(?:not|don['’]?t|no|never|without)(?![a-z])/,
  // `롤백해야 할까요`, `고쳐야 할지 모르겠어요`
  /[을할갈될]까|[을할될]지|모르/,
  // `롤백했어요`, `수정해 뒀어요`, `수정은 완료`
  /(?:롤백|리버트|수정|픽스)[을를은는도]?\s*(?:했|됐|해\s*[뒀놨]|완료|끝)/,
  // `내일 롤백해줘`, `보류하고 고쳐줘`
  new RegExp(
    String.raw`(?:내일|모레|이따(?!금)|다음\s*(?:주|달|번|배포)|있다가|보류|미루|미뤄|기다[렸려]|지켜보|\d\s*(?:분|시간|일)\s*(?:뒤|후))${NO_REASON}`,
  ),
  // `월요일에 롤백해줘`, `회의 끝나고 수정해줘`, `필요할 때 롤백해줘`
  new RegExp(
    String.raw`${WHEN}(?:${BEFORE_CHOICE}|${WHEN_END},?\s+(?!${NAMED_DEPLOY})${FILLERS}${CHOICE})`,
  ),
  // `확인 후 전체 롤백해줘`, `상황 봐서 롤백해줘`, `점심 지나서 롤백해줘`. `원인 확인하고 고쳐줘`는 일을 시키는
  // 말이라 되돌리기만 보고 `에러가 나서 되돌려줘`는 이유를 댄 말이라 뺀다
  new RegExp(
    String.raw`(?:(?<!오)후|뒤|다음|(?:고\s*|지|만|일어\s*)나서|보고|봐서|(?:확인|검토|논의|상의)하고)에?,?\s+(?!${NAMED_DEPLOY})${FILLERS}(?:되돌|롤백|리버트|revert)`,
  ),
  // `누가 롤백해`, `왜 되돌려줘`
  new RegExp(
    String.raw`(?:누가|누구(?!나)|언제(?!든)|어디|무엇|뭘|어느|어떤|무슨|(?:^|\s)왜요?(?![가-힣])|어떻게(?!든|\s*좀))${NO_DETAIL}`,
  ),
  // `영향 있으면 롤백해줘`. `화면`, `전면` 같은 명사는 뺀다
  new RegExp(
    String.raw`(?:(?<!화|전|측|장|정|반|단|표|대|정도|가능하)면[\s,]|만약|만일|[할될을는한된]\s*경우)${NO_DETAIL}`,
  ),
  // `내가 롤백해`
  new RegExp(String.raw`(?:내가|제가|우리가|저희가)${BEFORE_CHOICE}`),
];

/**
 * 닫힌 알림 게이트의 답을 읽는다. 고르는 말만 적었거나 시키는 말로 끝난 답만 결정으로 읽고(길이는 보지
 * 않는다) 나머지는 undefined로 줘서 다시 묻게 한다. 잘못 만든 주문보다 한 번 더 묻는 쪽이 낫다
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
  const number = NUMBER_ONLY.exec(text)?.[1];
  if (number !== undefined) return DECISION_BY_NUMBER[number];
  if (UNSURE_PATTERNS.some((p) => p.test(text))) return undefined;
  const hits = (Object.keys(CHOICE_WORDS) as PostDeployDecision[]).filter((d) =>
    CHOICE_WORDS[d].test(text),
  );
  const [hit] = hits;
  if (hit === undefined || hits.length > 1) return undefined;
  return DECISION_FORMS[hit].some((form) => form.test(text)) ? hit : undefined;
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
