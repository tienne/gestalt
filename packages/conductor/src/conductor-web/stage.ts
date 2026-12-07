import type { ExecuteSession, InterviewSession, Spec } from '#core/core/types.js';
import { TEXT_INPUT_SESSION_ID } from '#engine/spec/passthrough-generator.js';
import {
  completedFiles,
  executeActivity,
  executeStatusKey,
} from '#design-system/ui/blick/execute-facts.js';
import { buildFileTree } from '#design-system/ui/blick/file-tree.js';
import { interviewStage, specStage } from '#design-system/ui/blick/stage.js';
import {
  layoutChain,
  layoutSplit,
  type ChildOrderSummary,
  type ShipRound,
  type StageCanvas,
  type StageCardInput,
  type StageKind,
} from '#design-system/ui/blick/stage-canvas.js';
import { stateOf, type BlickState } from '#design-system/ui/blick/status.js';
import type { BlickOrigin, DetailActivity, FileNode } from '#design-system/ui/blick/view.js';
import {
  findExecuteSession,
  findInterview,
  findSpec,
  type StageSessions,
  type WorkerPlace,
} from '../conductor/stage-sources.js';
import { ciBelongsTo, isCiState, type Checkpoint, type Order } from '../conductor/types.js';

/**
 * 주문을 단계 캔버스가 그릴 값으로 바꾼다. 값은 전부 로컬에서 읽은 것만 쓰고 못 찾은 값은 null로 넘겨 '모름'으로 그린다.
 *
 * 단계 상태는 이 순서로 정한다.
 * 1. 주문이 done이나 merged면 모든 단계가 끝난 것이다
 * 2. 그 단계의 세션(interview, spec, execute)을 찾았으면 세션 상태를 쓴다. 세션은 도는 중인데 주문이 돌지 않으면
 *    워커가 죽었거나 사람에게 넘어간 것이라 주문 상태를 쓴다
 * 3. 못 찾았으면 워커 체크포인트를 쓴다. completedSkills는 끝, 지금 스킬은 진행 중, 나머지는 시작 전이다
 */

export interface OrderStageView {
  canvas: StageCanvas;
  /** 이어진 실행 세션을 못 찾았으면 null이다 */
  files: string[] | null;
  tree: FileNode[];
  activity: DetailActivity | null;
  origin: BlickOrigin;
}

export interface StageOrderInput {
  order: Order;
  /** 이 주문 워커들이 세션을 남겼을 자리. 최신 워커가 앞이다 */
  places: WorkerPlace[];
  checkpoint: Checkpoint | undefined;
}

export interface StageInput extends StageOrderInput {
  /** events.db를 못 읽었으면 null이다 */
  sessions: StageSessions | null;
  /** 이 주문 PR 브랜치의 리뷰 라운드. 리뷰 기록을 못 찾았으면 null이다 */
  rounds: ShipRound[] | null;
  /** 분할 부모의 자식 주문. 계획 순서대로 넘긴다 */
  children: StageOrderInput[];
  /** 주문 레포의 로컬 경로. repoPaths에 없으면 비어 있다 */
  repoRoot?: string;
  /**
   * 실행 카드의 세션 링크가 갈 세션 탭 주소. 빈 문자열이면 같은 페이지 안의 `#s/<id>`로 걸고
   * 안 넘기면 링크 없이 세션 id만 적는다
   */
  blickBase?: string;
}

const DONE_ORDER = new Set(['done', 'merged']);

const STAGE_NAME: Record<string, string> = {
  interview: '요구사항 인터뷰',
  spec: '스펙 작성',
  execute: '계획 실행',
  ship: 'PR 출하',
};

const KIND_OF: Record<string, StageKind> = {
  interview: 'interview',
  spec: 'spec',
  execute: 'execute',
  ship: 'ship',
};

interface ChainStep {
  kind: StageKind;
  /** 체크포인트가 이 단계를 부르는 스킬 이름. solve를 펼친 세 카드는 셋 다 solve다 */
  skill: string;
  name: string;
  /** 스킬 체인에는 없지만 계획을 먼저 확정한 주문이라 이미 지난 단계 */
  passed?: boolean;
}

interface Found {
  execute: ExecuteSession | undefined;
  interview: InterviewSession | undefined;
  spec: Spec | undefined;
  /** 텍스트로 바로 만든 스펙이라 인터뷰 단계가 없다 */
  textInput: boolean;
}

function chainSteps(order: Order, textInput: boolean): ChainStep[] {
  const steps: ChainStep[] = [];
  const front = (skill: string, passed?: boolean) => {
    if (!textInput)
      steps.push({
        kind: 'interview',
        skill,
        name: STAGE_NAME.interview!,
        ...(passed ? { passed } : {}),
      });
    steps.push({ kind: 'spec', skill, name: STAGE_NAME.spec!, ...(passed ? { passed } : {}) });
  };
  for (const skill of order.skillChain) {
    if (skill === 'solve') {
      front('solve');
      steps.push({ kind: 'execute', skill, name: STAGE_NAME.execute! });
      continue;
    }
    // 계획을 확정해 넘긴 주문은 인터뷰와 스펙을 컨덕터 밖에서 끝냈다. 실행 카드 앞에 지난 단계로 붙인다
    if (skill === 'execute' && order.preparedPlan) front('execute', true);
    const kind = KIND_OF[skill] ?? 'skill';
    steps.push({ kind, skill, name: STAGE_NAME[skill] ?? skill });
  }
  return steps;
}

function findSessions(input: StageOrderInput, sessions: StageSessions | null): Found {
  const prepared = input.order.preparedPlan?.spec;
  const execute = sessions ? findExecuteSession(sessions, input.places) : undefined;
  const spec =
    execute?.spec ?? prepared ?? (sessions ? findSpec(sessions, input.places)?.spec : undefined);
  const interviewId = spec?.metadata.interviewSessionId;
  const textInput = interviewId === TEXT_INPUT_SESSION_ID;
  let interview: InterviewSession | undefined;
  if (sessions && !textInput) {
    // Blick과 같게 스펙이 가리키는 인터뷰를 먼저 쓰고 스펙이 없을 때만 워크트리로 찾는다
    interview = interviewId
      ? sessions.interviews.find((i) => i.sessionId === interviewId)
      : findInterview(sessions, input.places);
  }
  return { execute, interview, spec, textInput };
}

/** 체크포인트로 본 스킬 하나의 상태 */
function skillState(input: StageOrderInput, skill: string, index: number): BlickState {
  const { order, checkpoint } = input;
  if (DONE_ORDER.has(order.status)) return 'done';
  if (checkpoint?.completedSkills.includes(skill)) return 'done';
  const current = checkpoint
    ? checkpoint.skill === skill
    : index === 0 && order.status !== 'queued';
  if (!current) return 'idle';
  return orderState(order);
}

/** 세션이 남긴 상태. 도는 중이라는 값은 주문도 돌 때만 믿는다 */
function sessionState(order: Order, state: BlickState): BlickState {
  return state === 'running' && order.status !== 'running' ? orderState(order) : state;
}

function stepState(
  input: StageOrderInput,
  step: ChainStep,
  found: Found,
  skillIndex: number,
  firstOfSkill: boolean,
): BlickState {
  if (DONE_ORDER.has(input.order.status) || step.passed) return 'done';
  const bySkill = skillState(input, step.skill, skillIndex);
  const { order } = input;
  if (step.kind === 'execute' && found.execute)
    return sessionState(order, stateOf(executeStatusKey(found.execute)));
  if (step.kind === 'interview' && found.interview)
    return sessionState(order, stateOf(found.interview.status));
  // 스펙이나 실행 세션이 있으면 그 앞 단계는 지났다
  if (step.kind === 'interview' && (found.spec || found.execute)) return 'done';
  if (step.kind === 'spec' && (found.spec || found.execute)) return 'done';
  if (step.skill !== 'solve' || bySkill === 'idle' || bySkill === 'done') return bySkill;
  // 체크포인트는 solve 하나의 상태만 적는다. 그대로 두면 펼친 세 카드가 다 같은 상태가 되니
  // 세션으로 가린 다음 단계 하나에만 붙이고 세션이 하나도 없으면 체인 순서상 처음 단계에 붙인다
  const next = found.spec ? 'execute' : found.interview?.status === 'completed' ? 'spec' : null;
  if (next) return step.kind === next ? bySkill : 'idle';
  return firstOfSkill && !found.interview ? bySkill : 'idle';
}

function steps(input: StageOrderInput, found: Found): { step: ChainStep; state: BlickState }[] {
  const chain = chainSteps(input.order, found.textInput);
  const skillIndex = new Map<string, number>();
  input.order.skillChain.forEach((s, i) => {
    if (!skillIndex.has(s)) skillIndex.set(s, i);
  });
  const seen = new Set<string>();
  return chain.map((step) => {
    const first = !seen.has(step.skill);
    seen.add(step.skill);
    return {
      step,
      state: stepState(input, step, found, skillIndex.get(step.skill) ?? -1, first),
    };
  });
}

/** 세션 탭에서 그 세션 상세를 여는 주소. 주소가 잘못됐으면 링크를 달지 않는다 */
function sessionHref(base: string | undefined, sessionId: string): string | undefined {
  if (base === undefined) return undefined;
  if (base === '') return `#s/${encodeURIComponent(sessionId)}`;
  try {
    return new URL(`#s/${encodeURIComponent(sessionId)}`, base).href;
  } catch {
    return undefined;
  }
}

function executeSummary(
  e: ExecuteSession | undefined,
  blickBase: string | undefined,
): StageCardInput['execute'] {
  if (!e) return { sessionId: null, done: null, total: null };
  const href = sessionHref(blickBase, e.sessionId);
  return {
    sessionId: e.sessionId,
    ...(href ? { href } : {}),
    done: e.completedTaskIds.length,
    total: e.executionPlan ? e.executionPlan.atomicTasks.length : null,
    ...(e.evaluationResult ? { score: e.evaluationResult.overallScore.toFixed(2) } : {}),
  };
}

function shipSummary(input: StageInput): StageCardInput['ship'] {
  const saved = input.checkpoint?.ci;
  // 저장소를 손으로 고쳤거나 다른 버전이 쓴 값, 다른 PR 때 남긴 값은 믿지 않고 '모름'으로 둔다.
  // PR이 없을 때 남긴 값도 주문에 PR이 붙고 나면 그 PR의 결과가 아니라서 버린다
  const ci = ciBelongsTo(saved, input.order.prRef) && isCiState(saved.state) ? saved : undefined;
  return {
    rounds: input.rounds,
    ci: ci?.state ?? null,
    ...(ci ? { ciAt: ci.at } : {}),
    ...(input.order.prRef ? { prRef: input.order.prRef } : {}),
  };
}

function cardsOf(
  input: StageOrderInput,
  found: Found,
  ship: (card: StageCardInput) => StageCardInput,
  blickBase?: string,
): StageCardInput[] {
  return steps(input, found).map(({ step, state }, i) => {
    const card: StageCardInput = {
      id: `${input.order.id}:${i}`,
      kind: step.kind,
      name: step.name,
      state,
      active: state === 'running',
    };
    if (step.kind === 'interview') return { ...card, qa: interviewStage(found.interview) };
    if (step.kind === 'spec') return { ...card, qa: specStage(found.spec) };
    if (step.kind === 'execute')
      return { ...card, execute: executeSummary(found.execute, blickBase) };
    if (step.kind === 'ship') return ship(card);
    return card;
  });
}

function orderState(order: Order): BlickState {
  if (DONE_ORDER.has(order.status)) return 'done';
  if (order.status === 'running') return 'running';
  if (
    order.status === 'waiting-gate' ||
    order.status === 'escalated' ||
    order.status === 'human-owned'
  )
    return 'gate';
  if (order.status === 'failed') return 'failed';
  return 'idle';
}

function childCard(child: StageOrderInput, found: Found): StageCardInput {
  const o = child.order;
  const summary: ChildOrderSummary = {
    id: o.id,
    status: o.status,
    href: `#order/${encodeURIComponent(o.id)}`,
    steps: steps(child, found).map(({ step, state }) => ({ name: step.name, state })),
    ...(o.prRef ? { prRef: o.prRef } : {}),
  };
  const state = orderState(o);
  return {
    id: o.id,
    kind: 'order',
    name: o.title,
    state,
    active: state === 'running',
    order: summary,
  };
}

function originOf(input: StageInput, execute: ExecuteSession | undefined): BlickOrigin {
  const o = execute?.origin;
  if (o?.worktreePath || o?.branch) {
    return {
      ...(o.repoRoot ? { repoRoot: o.repoRoot } : {}),
      ...(o.worktreePath ? { worktreePath: o.worktreePath } : {}),
      ...(o.branch ? { branch: o.branch } : {}),
    };
  }
  const place = input.places[0];
  const worktree = place ? [...place.paths][0] : undefined;
  const branch = input.order.planSplit?.sharedBranch ?? place?.worker.branch;
  return {
    ...(input.repoRoot ? { repoRoot: input.repoRoot } : {}),
    ...(worktree ? { worktreePath: worktree } : {}),
    ...(branch ? { branch } : {}),
  };
}

/** 실행 세션에서 화면 오른쪽과 왼쪽 칸에 실을 값. Blick 상세와 같은 계산을 쓴다 */
function sessionFacts(
  e: ExecuteSession | undefined,
  sessions: StageSessions | null,
): Pick<OrderStageView, 'files' | 'activity'> {
  if (!e) return { files: null, activity: null };
  return {
    files: completedFiles(e),
    activity: executeActivity(e, sessions?.lastEvent.get(e.sessionId)),
  };
}

/**
 * 이 주문의 캔버스가 쓰는 세션만 골라 만든 값. 다른 주문의 세션이 바뀌어도 그대로라 열어 둔 상세를 다시 받지 않는다.
 * 실행 세션은 마지막 이벤트 시각까지 본다. 활동 패널이 그 값을 그린다
 */
export function stageSessionKey(
  own: StageOrderInput,
  children: readonly StageOrderInput[],
  sessions: StageSessions | null,
): string {
  if (!sessions) return '-';
  const keyOf = (o: StageOrderInput): string => {
    const f = findSessions(o, sessions);
    const e = f.execute;
    const last = e ? (sessions.lastEvent.get(e.sessionId)?.lastEventAt ?? '') : '';
    return [
      e ? `${e.sessionId}@${e.updatedAt}@${last}` : '-',
      f.interview ? `${f.interview.sessionId}@${f.interview.updatedAt}` : '-',
      f.spec?.metadata.specId ?? '-',
    ].join(',');
  };
  return [own, ...children].map(keyOf).join('|');
}

export function buildOrderStage(input: StageInput): OrderStageView {
  const found = findSessions(input, input.sessions);
  const ship = (card: StageCardInput): StageCardInput => ({ ...card, ship: shipSummary(input) });

  if (!input.order.planSplit) {
    const facts = sessionFacts(found.execute, input.sessions);
    return {
      canvas: layoutChain(cardsOf(input, found, ship, input.blickBase)),
      ...facts,
      tree: buildFileTree(facts.files ?? []),
      origin: originOf(input, found.execute),
    };
  }

  // 분할 부모는 자식 주문을 의존 순으로 놓고 부모 체인의 ship 카드를 오른쪽 끝에 하나만 둔다
  // 자식마다 세션을 한 번만 찾아 카드와 파일 목록이 같은 결과를 쓰게 한다
  const childFound = input.children.map((c) => findSessions(c, input.sessions));
  const children = input.children.map((c, i) => ({
    card: childCard(c, childFound[i]!),
    dependsOn: c.order.planUnit?.dependsOn ?? [],
  }));
  const own = cardsOf(input, found, ship);
  const shipCard =
    own.find((c) => c.kind === 'ship') ??
    ship({
      id: `${input.order.id}:ship`,
      kind: 'ship',
      name: STAGE_NAME.ship!,
      state: DONE_ORDER.has(input.order.status) ? 'done' : 'idle',
      active: false,
    });

  // 부모는 실행을 안 하니 파일과 활동은 자식 세션에서 모은다. 하나도 못 찾았으면 '모름'이다
  const childSessions = childFound.map((f) => f.execute).filter((e): e is ExecuteSession => !!e);
  const files =
    childSessions.length > 0
      ? [...new Set(childSessions.flatMap((e) => completedFiles(e)))].sort()
      : null;
  const latest = childSessions.reduce<ExecuteSession | undefined>(
    (a, e) => (!a || e.updatedAt > a.updatedAt ? e : a),
    undefined,
  );
  return {
    canvas: layoutSplit(children, shipCard),
    files,
    tree: buildFileTree(files ?? []),
    activity: sessionFacts(latest, input.sessions).activity,
    origin: originOf(input, undefined),
  };
}
