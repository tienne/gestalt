import { describe, expect, it } from 'vitest';
import type { AtomicTask } from '#core/core/types.js';
import { validateDAG } from '#engine/execute/dag-validator.js';
import { computeParallelGroups } from '#engine/execute/parallel-groups.js';
import { decidePlanSplit, MAX_PLAN_CHILDREN } from '#conductor/conductor/plan-split.js';

function plan(deps: Record<string, string[]>) {
  const atomicTasks: AtomicTask[] = Object.entries(deps).map(([taskId, dependsOn]) => ({
    taskId,
    title: taskId,
    description: taskId,
    sourceAC: [0],
    isImplicit: false,
    estimatedComplexity: 'low',
    dependsOn,
  }));
  const dag = validateDAG(atomicTasks, [
    {
      groupId: 'g',
      name: 'g',
      domain: 'd',
      taskIds: atomicTasks.map((t) => t.taskId),
      reasoning: '',
    },
  ]);
  return { atomicTasks, parallelGroups: computeParallelGroups(atomicTasks, dag.topologicalOrder) };
}

const shape = (d: ReturnType<typeof decidePlanSplit>) =>
  d.units.map((u) => [u.taskIds, u.dependsOn]);

describe('decidePlanSplit', () => {
  it('태스크가 차례로만 이어지면 쪼개지 않는다', () => {
    const d = decidePlanSplit(plan({ a: [], b: ['a'], c: ['b'] }));
    expect(d.unit).toBe('single');
    expect(d.units).toEqual([]);
  });

  it('태스크가 하나뿐이거나 없으면 쪼개지 않는다', () => {
    expect(decidePlanSplit(plan({ a: [] })).unit).toBe('single');
    expect(decidePlanSplit({ atomicTasks: [], parallelGroups: [] }).unit).toBe('single');
  });

  it('서로 의존이 없는 줄기가 둘 이상이면 줄기 단위로 쪼개고 단위끼리 의존이 없다', () => {
    const d = decidePlanSplit(plan({ a: [], b: ['a'], c: [], d: ['c'], e: ['d'] }));
    expect(d.unit).toBe('stream');
    expect(shape(d)).toEqual([
      [['a', 'b'], []],
      [['c', 'd', 'e'], []],
    ]);
    expect(d.units.map((u) => u.index)).toEqual([0, 1]);
  });

  it('줄기 안 태스크는 계획 순서대로 담는다', () => {
    const d = decidePlanSplit(plan({ a: [], b: [], c: ['a', 'b'], x: [] }));
    expect(d.unit).toBe('stream');
    expect(d.units[0]!.taskIds).toEqual(['a', 'b', 'c']);
    expect(d.units[1]!.taskIds).toEqual(['x']);
  });

  it('줄기가 상한보다 많으면 태스크 수가 고르게 6개로 묶는다', () => {
    const deps: Record<string, string[]> = {};
    for (let i = 0; i < 8; i++) deps[`s${i}`] = [];
    deps['s0b'] = ['s0'];
    deps['s1b'] = ['s1'];
    const d = decidePlanSplit(plan(deps));
    expect(d.unit).toBe('stream');
    expect(d.units).toHaveLength(MAX_PLAN_CHILDREN);
    expect(d.units.flatMap((u) => u.taskIds).sort()).toEqual(Object.keys(deps).sort());
    expect(Math.max(...d.units.map((u) => u.taskIds.length))).toBe(2);
    expect(d.units.every((u) => u.dependsOn.length === 0)).toBe(true);
  });

  it('줄기가 하나고 넓은 층이 있으면 층 안 태스크 단위로 쪼개고 뒤 층은 앞 층 전부에 의존한다', () => {
    const d = decidePlanSplit(plan({ a: [], b: ['a'], c: ['a'], d: ['b', 'c'] }));
    expect(d.unit).toBe('layer-task');
    expect(shape(d)).toEqual([
      [['a'], []],
      [['b'], [0]],
      [['c'], [0]],
      [['d'], [1, 2]],
    ]);
  });

  it('너비 1 층이 이어지면 한 단위로 묶는다', () => {
    const d = decidePlanSplit(
      plan({ a: [], b: ['a'], c: ['b'], d: ['b'], e: ['c', 'd'], f: ['e'] }),
    );
    expect(d.unit).toBe('layer-task');
    expect(shape(d)).toEqual([
      [['a', 'b'], []],
      [['c'], [0]],
      [['d'], [0]],
      [
        ['e', 'f'],
        [1, 2],
      ],
    ]);
  });

  it('층 안 단위가 상한을 넘으면 같은 층 작은 단위끼리 합친다', () => {
    const deps: Record<string, string[]> = { root: [] };
    for (let i = 0; i < 8; i++) deps[`w${i}`] = ['root'];
    const d = decidePlanSplit(plan(deps));
    expect(d.unit).toBe('layer-task');
    expect(d.units).toHaveLength(MAX_PLAN_CHILDREN);
    expect(d.units[0]!.taskIds).toEqual(['root']);
    const wide = d.units.slice(1);
    expect(wide.flatMap((u) => u.taskIds).sort()).toEqual([
      'w0',
      'w1',
      'w2',
      'w3',
      'w4',
      'w5',
      'w6',
      'w7',
    ]);
    expect(wide.every((u) => u.dependsOn.length === 1 && u.dependsOn[0] === 0)).toBe(true);
  });

  it('층을 단위 하나로 접으면 이웃한 단위 하나짜리 층과 합쳐지고 상한에 가장 가깝게 남는 쪽을 고른다', () => {
    // 층: [a] [b,c] [d] [e,f] [g] [h,i] → 단위 9개. 맨 뒤 [h,i]를 접으면 7개라 하나 더 접어 4개가 되고
    // [b,c]나 [e,f]를 접으면 이웃 둘과 합쳐져 딱 6개가 남는다
    const d = decidePlanSplit(
      plan({
        a: [],
        b: ['a'],
        c: ['a'],
        d: ['b', 'c'],
        e: ['d'],
        f: ['d'],
        g: ['e', 'f'],
        h: ['g'],
        i: ['g'],
      }),
    );
    expect(d.unit).toBe('layer-task');
    expect(d.units).toHaveLength(MAX_PLAN_CHILDREN);
    expect(shape(d)).toEqual([
      [['a', 'b', 'c', 'd'], []],
      [['e'], [0]],
      [['f'], [0]],
      [['g'], [1, 2]],
      [['h'], [3]],
      [['i'], [3]],
    ]);
  });

  it('어느 층을 접어도 상한에 딱 못 맞추면 상한 아래에서 가장 많이 남긴다', () => {
    // 층: [a] [b,c] [d] [e,f] [g] [h,i] [j] → 단위 10개. 하나만 접으면 7개, 둘을 접어야 4개
    const d = decidePlanSplit(
      plan({
        a: [],
        b: ['a'],
        c: ['a'],
        d: ['b', 'c'],
        e: ['d'],
        f: ['d'],
        g: ['e', 'f'],
        h: ['g'],
        i: ['g'],
        j: ['h', 'i'],
      }),
    );
    expect(d.unit).toBe('layer-task');
    expect(d.units).toHaveLength(4);
    expect(d.units.flatMap((u) => u.taskIds)).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
      'f',
      'g',
      'h',
      'i',
      'j',
    ]);
    for (const u of d.units) {
      expect(u.dependsOn.length).toBeGreaterThan(0 === u.index ? -1 : 0);
      for (const dep of u.dependsOn) expect(dep).toBeLessThan(u.index);
    }
  });

  it('넓은 층과 좁은 층이 여럿 번갈아도 단위는 상한 안이고 앞 단위에만 의존한다', () => {
    // 층 12개: 너비 1과 너비 3이 번갈아 온다. 접지 않으면 단위 24개다
    const deps: Record<string, string[]> = {};
    let previous: string[] = [];
    for (let layer = 0; layer < 12; layer++) {
      const ids = Array.from({ length: layer % 2 ? 3 : 1 }, (_, i) => `t${layer}-${i}`);
      for (const id of ids) deps[id] = [...previous];
      previous = ids;
    }
    const d = decidePlanSplit(plan(deps));
    expect(d.unit).toBe('layer-task');
    expect(d.units.length).toBeGreaterThanOrEqual(2);
    expect(d.units.length).toBeLessThanOrEqual(MAX_PLAN_CHILDREN);
    expect(d.units.flatMap((u) => u.taskIds).sort()).toEqual(Object.keys(deps).sort());
    for (const u of d.units) for (const dep of u.dependsOn) expect(dep).toBeLessThan(u.index);
  });

  it('계획에 없는 id는 걷어내고 parallelGroups에 빠진 태스크는 마지막 층으로 붙인다', () => {
    const base = plan({ a: [], b: [], c: [] });
    const d = decidePlanSplit({ atomicTasks: base.atomicTasks, parallelGroups: [['a', 'ghost']] });
    expect(d.unit).toBe('stream');
    expect(d.units.flatMap((u) => u.taskIds)).toEqual(['a', 'b', 'c']);
  });

  it('판정 이유를 사람이 읽을 문장으로 돌려준다', () => {
    expect(decidePlanSplit(plan({ a: [], b: [] })).reason).toContain('줄기');
    expect(decidePlanSplit(plan({ a: [], b: ['a'], c: ['a'] })).reason).toContain('층');
    expect(decidePlanSplit(plan({ a: [], b: ['a'] })).reason).toContain('이득이 없다');
  });
});
