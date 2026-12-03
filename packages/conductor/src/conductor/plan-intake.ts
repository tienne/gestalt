import { intakeOrder, type IntakeInput, type IntakeResult } from './intake.js';
import { decidePlanSplit, type PlanSplitDecision } from './plan-split.js';
import type { PreparedPlan } from './prepared-plan.js';
import type { ConductorConfig } from './scheduler.js';
import type { ConductorStore } from './store.js';
import { planUnitSourceRef, type Order } from './types.js';

export interface PlanIntakeResult {
  decision: PlanSplitDecision;
  /** single이면 지금 단일 주문 접수 결과 그대로다 */
  parent: IntakeResult;
  /** 이번 호출까지 만들어진 자식 주문. 단위 순서다 */
  children: Order[];
  /**
   * 쪼갰는데 주문이 없는 단위 번호. 사람이 지우거나 보관한 자식과 그 자식을 기다리던 뒤 단위라
   * 다시 넣어도 채워지지 않는다
   */
  missing: number[];
}

/** 쪼갠 부모의 단위 가운데 저장소에 자식 주문이 없는 단위 번호. 오름차순이다 */
export function missingPlanUnits(store: ConductorStore, parent: Order): number[] {
  if (!parent.planSplit) return [];
  const have = new Set(
    store
      .orders()
      .filter((c) => c.parentOrderId === parent.id)
      .map((c) => c.planUnit?.index),
  );
  return Array.from({ length: parent.planSplit.children }, (_, i) => i).filter((i) => !have.has(i));
}

/** 쪼갠 자식이 결과를 모으는 원격 브랜치. 계획 id 앞 8자로 짓는다 */
export function sharedBranchName(planId: string): string {
  return `feat/plan-${planId.replace(/[^A-Za-z0-9-]/g, '').slice(0, 8)}`;
}

/** sharedBranchName이 만드는 꼴인지. 저장소에서 읽은 값을 지시서의 셸 명령에 넣기 전에 본다 */
export function isSharedBranchName(branch: string): boolean {
  return /^feat\/plan-[A-Za-z0-9-]{1,8}$/.test(branch);
}

/**
 * 준비된 계획을 주문으로 받는다. 쪼갤 이득이 없으면 지금 단일 주문 접수와 같다. 쪼개면 부모 하나와
 * 단위마다 자식 하나를 만들고 게이트는 열지 않는다. 승인은 운영 채팅이 계획을 넘길 때 받았다.
 * 같은 계획을 다시 넣으면 sourceRef로 걸러 주문을 더 만들지 않고 중간에 끊겨 빠진 자식만 채운다
 */
export function intakePreparedPlan(
  store: ConductorStore,
  input: IntakeInput & { preparedPlan: PreparedPlan },
  config: Pick<ConductorConfig, 'defaultScope'> & Partial<Pick<ConductorConfig, 'repoPaths'>>,
  opts: { trusted?: boolean } = {},
): PlanIntakeResult {
  const prepared = input.preparedPlan;
  const decision = decidePlanSplit(prepared.plan);
  if (decision.unit === 'single') {
    return { decision, parent: intakeOrder(store, input, config, opts), children: [], missing: [] };
  }

  const sharedBranch = sharedBranchName(prepared.plan.planId);
  const parent = intakeOrder(
    store,
    { ...input, planSplit: { unit: decision.unit, sharedBranch, children: decision.units.length } },
    config,
    opts,
  );
  if (!('order' in parent)) return { decision, parent, children: [], missing: [] };
  // 이미 단일 주문으로 받은 계획이면 그대로 둔다. 도중에 쪼개면 같은 일을 두 번 하게 된다
  if (!parent.order.planSplit) return { decision, parent, children: [], missing: [] };

  const idOf = new Map<number, string>();
  const children: Order[] = [];
  for (const unit of decision.units) {
    // 단위 의존은 늘 앞 단위를 가리키므로 앞에서 만든 자식 id로 바꿀 수 있다. 앞 자식을 사람이 지웠으면
    // 기다릴 대상이 없으니 뒤 자식도 만들지 않는다
    const dependsOn = unit.dependsOn.map((i) => idOf.get(i));
    if (dependsOn.some((id) => id === undefined)) continue;
    const out = intakeOrder(
      store,
      {
        source: 'spoken',
        sourceRef: planUnitSourceRef(prepared.plan.planId, unit.index),
        repo: input.repo,
        title: `${input.title} (단위 ${unit.index + 1}/${decision.units.length})`,
        description: `확정 계획의 단위 ${unit.index + 1}: ${unit.taskIds.join(', ')}. 맡은 태스크만 구현해 공용 브랜치 ${sharedBranch}에 올린다.`,
        scope: parent.order.scope,
        skillChain: ['execute'],
        workClass: 'work',
        workerKind: 'orca-worktree',
        parentOrderId: parent.order.id,
        planUnit: {
          index: unit.index,
          taskIds: unit.taskIds,
          sharedBranch,
          dependsOn: dependsOn as string[],
          retries: 0,
        },
      },
      config,
      { trusted: true },
    );
    if (!('order' in out)) continue;
    idOf.set(unit.index, out.order.id);
    children.push(out.order);
  }
  return { decision, parent, children, missing: missingPlanUnits(store, parent.order) };
}
