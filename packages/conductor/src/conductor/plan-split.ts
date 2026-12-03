import type { ExecutionPlan } from '#core/core/types.js';
import { buildDepMap } from '#engine/execute/parallel-groups.js';
import type { PlanSplitUnit } from './types.js';

/** 계획 하나를 쪼개 받는 자식 주문 상한. spawnRequest 하위 주문 상한과 따로 센다 */
export const MAX_PLAN_CHILDREN = 6;

export interface PlannedUnit {
  /** 0부터 센다. 자식 주문의 planUnit.index가 된다 */
  index: number;
  /** 계획 순서(parallelGroups를 펼친 순서) 그대로 */
  taskIds: string[];
  /** 먼저 끝나야 하는 단위의 index */
  dependsOn: number[];
}

export interface PlanSplitDecision {
  unit: PlanSplitUnit | 'single';
  /** single이면 비어 있다 */
  units: PlannedUnit[];
  reason: string;
}

type PlanShape = Pick<ExecutionPlan, 'atomicTasks' | 'parallelGroups'>;

/**
 * 확정 계획을 자식 주문 단위로 나눈다. 서로 의존이 없는 줄기가 2개 이상이면 줄기 단위,
 * 줄기가 하나인데 태스크가 여럿인 층이 있으면 층 안 태스크 단위다. 단위가 2개 미만이면
 * 쪼갤 이득이 없으니 single을 돌려주고 단일 주문 경로가 그대로 돈다.
 */
export function decidePlanSplit(plan: PlanShape): PlanSplitDecision {
  const layers = planLayers(plan);
  const order = layers.flat();
  if (order.length === 0) return single('계획에 태스크가 없다');

  const position = new Map(order.map((id, i) => [id, i]));
  const streams = connectedStreams(plan, order);
  if (streams.length >= 2) {
    const bins = packStreams(streams, MAX_PLAN_CHILDREN).map((ids) =>
      [...ids].sort((a, b) => position.get(a)! - position.get(b)!),
    );
    bins.sort((a, b) => position.get(a[0]!)! - position.get(b[0]!)!);
    const units = bins.map((taskIds, index) => ({ index, taskIds, dependsOn: [] }));
    const packed =
      streams.length > MAX_PLAN_CHILDREN
        ? ` (${streams.length}개를 ${MAX_PLAN_CHILDREN}개로 묶음)`
        : '';
    return {
      unit: 'stream',
      units,
      reason: `서로 의존이 없는 줄기 단위 ${units.length}개${packed}`,
    };
  }

  if (!layers.some((layer) => layer.length >= 2)) {
    return single('줄기가 하나고 모든 층이 태스크 1개라 쪼갤 이득이 없다');
  }
  const blocks = fitBlocks(layerBlocks(layers), MAX_PLAN_CHILDREN);
  const units: PlannedUnit[] = [];
  let previous: number[] = [];
  for (const block of blocks) {
    const current: number[] = [];
    for (const taskIds of block) {
      const index = units.length;
      units.push({ index, taskIds, dependsOn: previous });
      current.push(index);
    }
    previous = current;
  }
  if (units.length < 2) return single('합치고 나니 단위가 하나라 쪼갤 이득이 없다');
  return {
    unit: 'layer-task',
    units,
    reason: `층 안 태스크 단위 ${units.length}개, 층 ${blocks.length}개를 차례로 돈다`,
  };
}

function single(reason: string): PlanSplitDecision {
  return { unit: 'single', units: [], reason };
}

/** parallelGroups에서 계획에 없는 id를 걷어낸다. parallelGroups에 빠진 태스크는 마지막 층으로 붙인다 */
function planLayers(plan: PlanShape): string[][] {
  const known = new Set(plan.atomicTasks.map((t) => t.taskId));
  const seen = new Set<string>();
  const layers: string[][] = [];
  for (const group of plan.parallelGroups) {
    const layer = group.filter((id) => known.has(id) && !seen.has(id));
    layer.forEach((id) => seen.add(id));
    if (layer.length > 0) layers.push(layer);
  }
  const rest = plan.atomicTasks.map((t) => t.taskId).filter((id) => !seen.has(id));
  if (rest.length > 0) layers.push(rest);
  return layers;
}

/** dependsOn을 방향 없이 이어 본 연결 덩어리. 계획 순서에서 먼저 나온 덩어리가 앞에 온다 */
function connectedStreams(plan: PlanShape, order: string[]): string[][] {
  const links = new Map<string, Set<string>>(order.map((id) => [id, new Set<string>()]));
  for (const [id, deps] of buildDepMap(plan.atomicTasks)) {
    for (const dep of deps) {
      links.get(id)?.add(dep);
      links.get(dep)?.add(id);
    }
  }
  const visited = new Set<string>();
  const streams: string[][] = [];
  for (const start of order) {
    if (visited.has(start)) continue;
    const stream: string[] = [];
    const stack = [start];
    visited.add(start);
    while (stack.length > 0) {
      const id = stack.pop()!;
      stream.push(id);
      for (const next of links.get(id) ?? []) {
        if (visited.has(next)) continue;
        visited.add(next);
        stack.push(next);
      }
    }
    streams.push(stream);
  }
  return streams;
}

/** 줄기가 상한보다 많으면 큰 줄기부터 지금 가장 가벼운 통에 담는다 */
function packStreams(streams: string[][], max: number): string[][] {
  if (streams.length <= max) return streams;
  const bins: string[][] = Array.from({ length: max }, () => []);
  const bySize = streams
    .map((s, i) => ({ s, i }))
    .sort((a, b) => b.s.length - a.s.length || a.i - b.i);
  for (const { s } of bySize) {
    let lightest = 0;
    for (let b = 1; b < bins.length; b++) {
      if (bins[b]!.length < bins[lightest]!.length) lightest = b;
    }
    bins[lightest]!.push(...s);
  }
  return bins;
}

/** 층 하나가 블록 하나다. 블록 안 단위는 동시에 돌고 블록끼리는 차례로 돈다 */
type Block = string[][];

/** 너비 2 이상 층은 태스크마다 한 단위, 너비 1 층이 이어지면 한 단위로 묶는다 */
function layerBlocks(layers: string[][]): Block[] {
  const blocks: Block[] = layers.map((layer) => layer.map((id) => [id]));
  return mergeSingleRuns(blocks);
}

/** 단위가 하나뿐인 블록이 이어지면 합친다. 어차피 차례로 도니 워커 하나가 이어서 하는 편이 빠르다 */
function mergeSingleRuns(blocks: Block[]): Block[] {
  const merged: Block[] = [];
  for (const block of blocks) {
    const last = merged[merged.length - 1];
    if (block.length === 1 && last?.length === 1) {
      last[0] = [...last[0]!, ...block[0]!];
    } else {
      merged.push(block.map((unit) => [...unit]));
    }
  }
  return merged;
}

interface FitState {
  previousSingle: boolean;
  /** 넓은 층을 단위 2개까지 줄였을 때 단위 수 */
  min: number;
  /** 넓은 층을 그대로 뒀을 때 단위 수 */
  max: number;
  /** 층마다 단위 하나로 접었는지 */
  collapsed: boolean[];
}

/**
 * 단위가 상한을 넘으면 같은 층 작은 단위끼리 합친다. 층이 단위 하나로 접히면 이웃한 단위
 * 하나짜리 층과 합쳐져 한 번에 여럿이 줄어든다. 어느 층을 접을지 앞에서부터 차례로 고르면
 * 상한보다 훨씬 적게 남을 수 있어서 접을 층 조합 중 상한에 가장 가깝게 남는 쪽을 고른다.
 */
function fitBlocks(blocks: Block[], limit: number): Block[] {
  if (unitCount(blocks) <= limit) return blocks;

  // 접을 층 조합을 다 늘어놓으면 층 하나마다 경우가 두 배로 는다. 남는 단위 수는 앞 층이 단위 하나인지만
  // 알면 이어서 셀 수 있어서 앞 층 상태와 최소 단위 수가 같은 조합은 가장 나은 하나만 남긴다
  let states = new Map<string, FitState>([
    ['start', { previousSingle: false, min: 0, max: 0, collapsed: [] }],
  ]);
  for (const block of blocks) {
    const next = new Map<string, FitState>();
    for (const s of states.values()) {
      for (const single of block.length >= 2 ? [false, true] : [true]) {
        const added = single ? (s.previousSingle ? 0 : 1) : null;
        const candidate: FitState = {
          previousSingle: single,
          min: s.min + (added ?? 2),
          max: s.max + (added ?? block.length),
          collapsed: [...s.collapsed, single && block.length >= 2],
        };
        const key = `${single}:${candidate.min}`;
        const kept = next.get(key);
        if (!kept || isBetterFit(candidate, kept)) next.set(key, candidate);
      }
    }
    states = next;
  }

  let best: FitState | undefined;
  for (const s of states.values()) {
    if (s.min > limit) continue;
    const score = Math.min(limit, s.max);
    const bestScore = best ? Math.min(limit, best.max) : -1;
    if (score > bestScore || (score === bestScore && preferCollapse(s, best!))) best = s;
  }
  // 전부 접으면 단위 하나라 상한 안에 드는 조합은 늘 있다
  const chosen = best!;

  let fitted = mergeSingleRuns(blocks.map((b, i) => (chosen.collapsed[i] ? [b.flat()] : b)));
  while (unitCount(fitted) > limit) {
    let target = -1;
    fitted.forEach((b, i) => {
      if (b.length > 2 && (target < 0 || b.length > fitted[target]!.length)) target = i;
    });
    // 고른 조합은 넓은 층을 단위 2개로 줄이면 상한 안에 들어서 여기 오면 판정 쪽 버그다
    if (target < 0)
      throw new Error(
        `계획을 자식 ${limit}개 안으로 나누지 못했어요. 지금 단위 ${unitCount(fitted)}개에서 더 합칠 층이 없어요`,
      );
    fitted = fitted.map((b, i) => (i === target ? mergeSmallestPair(b) : b));
  }
  return fitted;
}

function isBetterFit(a: FitState, b: FitState): boolean {
  return a.max > b.max || (a.max === b.max && preferCollapse(a, b));
}

/** 같은 수가 남으면 덜 접은 쪽, 그래도 같으면 앞 층을 접은 쪽을 고른다. 결과가 매번 같게 하려는 순서다 */
function preferCollapse(a: FitState, b: FitState): boolean {
  const count = (s: FitState) => s.collapsed.filter(Boolean).length;
  if (count(a) !== count(b)) return count(a) < count(b);
  const differ = a.collapsed.findIndex((c, i) => c !== b.collapsed[i]);
  return differ >= 0 && a.collapsed[differ]!;
}

function unitCount(blocks: Block[]): number {
  return blocks.reduce((n, b) => n + b.length, 0);
}

/** 태스크가 가장 적은 두 단위를 앞 단위 자리에 합친다. 층 안 순서는 그대로다 */
function mergeSmallestPair(block: Block): Block {
  const bySize = block
    .map((unit, i) => ({ unit, i }))
    .sort((a, b) => a.unit.length - b.unit.length || a.i - b.i);
  const [first, second] = [bySize[0]!.i, bySize[1]!.i].sort((a, b) => a - b) as [number, number];
  const merged = block.filter((_, i) => i !== first && i !== second);
  merged.splice(first, 0, [...block[first]!, ...block[second]!]);
  return merged;
}
