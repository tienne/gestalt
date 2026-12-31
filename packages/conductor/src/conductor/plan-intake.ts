import { intakeOrder, type IntakeInput, type IntakeResult } from './intake.js';
import { decidePlanSplit, type PlanSplitDecision } from './plan-split.js';
import type { PreparedPlan } from './prepared-plan.js';
import type { ConductorConfig } from './scheduler.js';
import type { ConductorStore } from './store.js';
import { planUnitSourceRef, sharedBranchName, type Order } from './types.js';

export interface PlanIntakeResult {
  decision: PlanSplitDecision;
  /** single이면 지금 단일 주문 접수 결과 그대로다 */
  parent: IntakeResult;
  /** 이번 호출까지 만들어진 자식 주문. 단위 순서다 */
  children: Order[];
  /**
   * 쪼갰는데 저장소에 자식 주문이 없는 단위 번호. 이 함수가 끊긴 접수의 자식을 먼저 채우므로 여기에는 사람이
   * 지우거나 보관한 자식과 그 자식을 기다리던 뒤 단위만 남는다
   */
  missing: number[];
}

/**
 * 쪼갠 부모의 단위 가운데 저장소에 자식 주문이 없는 단위 번호. 오름차순이다. 사람이 지우거나 보관한 단위에
 * 더해 접수가 끊겼거나 아직 자식을 넣는 중이면 안 만든 단위도 들어간다
 */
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

/**
 * 준비된 계획을 주문으로 받는다. 쪼갤 이득이 없거나 버그 수정 스펙이면 지금 단일 주문 접수와 같다. 쪼개면 부모 하나와
 * 단위마다 자식 하나를 만들고 게이트는 열지 않는다. 승인은 운영 채팅이 계획을 넘길 때 받았다.
 * 같은 계획을 다시 넣으면 sourceRef로 걸러 주문을 더 만들지 않고 중간에 끊겨 빠진 자식만 채운다.
 * 이 함수를 부르는 건 운영 채팅의 접수뿐이다. 이미 받은 계획을 `plan submit`으로 다시 내면 접수 결과만 읽고
 * 이 함수를 안 부르므로 끊겨 빠진 자식은 운영 채팅이 `order add --prepared-plan`으로 다시 접수해야 채워진다
 */
export function intakePreparedPlan(
  store: ConductorStore,
  input: IntakeInput & { preparedPlan: PreparedPlan },
  config: Pick<ConductorConfig, 'defaultScope'> & Partial<Pick<ConductorConfig, 'repoPaths'>>,
  opts: { trusted?: boolean } = {},
): PlanIntakeResult {
  const prepared = input.preparedPlan;
  const decision: PlanSplitDecision = prepared.spec?.bugfix
    ? {
        unit: 'single',
        units: [],
        reason: '버그 수정 스펙은 재현과 수정을 한 워커가 이어서 해야 해서 쪼개지 않는다',
      }
    : decidePlanSplit(prepared.plan);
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
