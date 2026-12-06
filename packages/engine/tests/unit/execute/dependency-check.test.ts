import { describe, it, expect, vi } from 'vitest';
import {
  checkDependencies,
  LINEAR_PLAN_MIN_TASKS,
  type DependencyWarning,
} from '#engine/execute/dependency-check.js';
import { validateDAG } from '#engine/execute/dag-validator.js';
import { computeParallelGroups } from '#engine/execute/parallel-groups.js';
import type { ExecuteCodeGraph } from '#engine/execute/code-graph-port.js';
import type { AtomicTask, DependencyEvidence } from '#core/core/types.js';

function task(
  taskId: string,
  dependsOn: string[] = [],
  extra: { files?: string[]; dependencyEvidence?: DependencyEvidence[] } = {},
): AtomicTask {
  return {
    taskId,
    title: `Task ${taskId}`,
    description: `Implement ${taskId}`,
    sourceAC: [0],
    isImplicit: false,
    estimatedComplexity: 'medium',
    dependsOn,
    ...extra,
  };
}

function chain(count: number, extra?: (i: number) => Parameters<typeof task>[2]): AtomicTask[] {
  return Array.from({ length: count }, (_, i) =>
    task(`t-${i}`, i === 0 ? [] : [`t-${i - 1}`], extra?.(i)),
  );
}

function kinds(warnings: DependencyWarning[]): string[] {
  return warnings.map((w) => w.kind);
}

const PRS = ['1', '1.5', '2', '3', '3.5', '4', '5'] as const;
type Pr = (typeof PRS)[number];

function implFile(pr: Pr, i: number): string {
  return `packages/viewer/src/blick/pr-${pr}/piece-${i}.ts`;
}

/** PR 첫 태스크가 걸 앞 태스크. files가 있으면 그 파일을 근거로 단다 */
interface Upstream {
  taskId: string;
  files: string[];
}

/**
 * Blick UI 일곱 PR을 PR마다 구현 넷과 ship 하나로 나눈 계획.
 * 구현끼리는 앞 파일을 실제로 써서 이어진다. ship은 그 PR 구현 파일을 근거로 단다.
 */
function blickPlan(upstreamOf: (pr: Pr, index: number) => Upstream | undefined): AtomicTask[] {
  return PRS.flatMap((pr, index) => {
    const impl = Array.from({ length: 4 }, (_, i) => {
      const before: Upstream | undefined =
        i > 0
          ? { taskId: `pr-${pr}-impl-${i - 1}`, files: [implFile(pr, i - 1)] }
          : upstreamOf(pr, index);
      if (!before) return task(`pr-${pr}-impl-${i}`, [], { files: [implFile(pr, i)] });
      return task(`pr-${pr}-impl-${i}`, [before.taskId], {
        files: [implFile(pr, i)],
        ...(before.files.length > 0
          ? {
              dependencyEvidence: [{ taskId: before.taskId, uses: before.files, reason: 'import' }],
            }
          : {}),
      });
    });
    const ship = task(`pr-${pr}-ship`, [`pr-${pr}-impl-3`], {
      files: [],
      dependencyEvidence: [
        { taskId: `pr-${pr}-impl-3`, uses: [implFile(pr, 3)], reason: 'PR에 싣는다' },
      ],
    });
    return [...impl, ship];
  });
}

/** 각 PR 첫 태스크를 앞 PR의 ship에 건 계획. 2026-12 Blick 실행에서 나온 모양이다 */
function chainedByShip(): AtomicTask[] {
  return blickPlan((_pr, index) =>
    index === 0 ? undefined : { taskId: `pr-${PRS[index - 1]}-ship`, files: [] },
  );
}

/** 실제 의존 1 → {1.5, 2}, 2 → 3 → {3.5, 4, 5}만 남긴 계획 */
function realDependencies(): AtomicTask[] {
  const upstreamPr: Partial<Record<Pr, Pr>> = {
    '1.5': '1',
    '2': '1',
    '3': '2',
    '3.5': '3',
    '4': '3',
    '5': '3',
  };
  return blickPlan((pr) => {
    const up = upstreamPr[pr];
    return up ? { taskId: `pr-${up}-impl-3`, files: [implFile(up, 3)] } : undefined;
  });
}

describe('checkDependencies', () => {
  describe('Blick 사례', () => {
    it('PR마다 앞 PR ship에 걸린 계획은 일렬 경고와 근거 없는 의존 경고를 받는다', () => {
      const tasks = chainedByShip();
      const warnings = checkDependencies(tasks);

      const linear = warnings.find((w) => w.kind === 'linear_plan');
      expect(linear).toMatchObject({ totalTasks: 35 });
      expect(linear && 'criticalPath' in linear && linear.criticalPath).toHaveLength(35);

      const unsupported = warnings.filter((w) => w.kind === 'unsupported_dependency');
      expect(unsupported.map((w) => 'dependsOn' in w && w.dependsOn)).toEqual([
        'pr-1-ship',
        'pr-1.5-ship',
        'pr-2-ship',
        'pr-3-ship',
        'pr-3.5-ship',
        'pr-4-ship',
      ]);
    });

    it('진짜 의존만 남긴 계획은 경고 없이 서로 안 걸린 PR이 같은 병렬 그룹에 들어간다', () => {
      const tasks = realDependencies();
      expect(checkDependencies(tasks)).toEqual([]);

      const dag = validateDAG(tasks, [
        {
          groupId: 'g',
          name: 'all',
          domain: 'ui',
          taskIds: tasks.map((t) => t.taskId),
          reasoning: '',
        },
      ]);
      expect(dag.isValid).toBe(true);
      const groups = computeParallelGroups(tasks, dag.topologicalOrder);
      expect(groups.some((g) => g.includes('pr-1.5-impl-0') && g.includes('pr-2-impl-0'))).toBe(
        true,
      );
      expect(
        groups.some(
          (g) =>
            g.includes('pr-3.5-impl-0') && g.includes('pr-4-impl-0') && g.includes('pr-5-impl-0'),
        ),
      ).toBe(true);
      expect(dag.criticalPath.length / tasks.length).toBeLessThan(0.8);
    });
  });

  describe('일렬 계획 경고', () => {
    it(`태스크가 ${LINEAR_PLAN_MIN_TASKS}개 미만이면 한 줄이어도 경고하지 않는다`, () => {
      expect(checkDependencies(chain(LINEAR_PLAN_MIN_TASKS - 1))).toEqual([]);
    });

    it(`태스크 ${LINEAR_PLAN_MIN_TASKS}개가 한 줄이면 경고한다`, () => {
      expect(kinds(checkDependencies(chain(LINEAR_PLAN_MIN_TASKS)))).toEqual(['linear_plan']);
    });

    it('크리티컬 패스가 정확히 80%면 경고하지 않는다', () => {
      const tasks = [...chain(8), task('side-0'), task('side-1')];
      expect(checkDependencies(tasks)).toEqual([]);
    });

    it('순환이 있으면 일렬 판정을 건너뛴다', () => {
      const tasks = chain(LINEAR_PLAN_MIN_TASKS);
      tasks[0] = task('t-0', [`t-${LINEAR_PLAN_MIN_TASKS - 1}`]);
      expect(checkDependencies(tasks)).toEqual([]);
    });
  });

  describe('근거 없는 의존', () => {
    it('근거 필드가 없는 옛 계획은 의존을 판단하지 않는다', () => {
      expect(checkDependencies([task('a'), task('b', ['a'])])).toEqual([]);
    });

    it('한쪽만 files를 밝혔으면 판단하지 않는다', () => {
      const tasks = [task('a'), task('b', ['a'], { files: ['src/b.ts'] })];
      expect(checkDependencies(tasks)).toEqual([]);
    });

    it('같은 파일을 고치는 의존은 근거가 있는 것으로 본다', () => {
      const tasks = [
        task('a', [], { files: ['src/shared.ts'] }),
        task('b', ['a'], { files: ['./src/shared.ts', 'src/b.ts'] }),
      ];
      expect(checkDependencies(tasks)).toEqual([]);
    });

    it('uses에 앞 태스크 파일을 경로#심볼로 적으면 근거가 있는 것으로 본다', () => {
      const tasks = [
        task('a', [], { files: ['src/types.ts'] }),
        task('b', ['a'], {
          files: ['src/b.ts'],
          dependencyEvidence: [{ taskId: 'a', uses: ['src/types.ts#Config'], reason: 'import' }],
        }),
      ];
      expect(checkDependencies(tasks)).toEqual([]);
    });

    it('uses가 앞 태스크가 안 만드는 파일을 가리키면 경고한다', () => {
      const tasks = [
        task('a', [], { files: ['src/types.ts'] }),
        task('b', ['a'], {
          files: ['src/b.ts'],
          dependencyEvidence: [{ taskId: 'a', uses: ['src/other.ts'], reason: 'import' }],
        }),
      ];
      const warnings = checkDependencies(tasks);
      expect(warnings).toEqual([
        expect.objectContaining({ kind: 'unsupported_dependency', taskId: 'b', dependsOn: 'a' }),
      ]);
      expect(warnings[0]!.message).toContain('dependencyEvidence.uses');
    });

    it('파일을 안 바꾸는 앞 태스크는 근거가 적혀 있으면 믿는다', () => {
      const research = task('research', [], { files: [] });
      const withReason = task('impl', ['research'], {
        files: ['src/impl.ts'],
        dependencyEvidence: [
          { taskId: 'research', uses: [], reason: '조사로 고른 라이브러리를 쓴다' },
        ],
      });
      const withoutReason = task('impl-2', ['research'], { files: ['src/impl-2.ts'] });
      const warnings = checkDependencies([research, withReason, withoutReason]);
      expect(warnings.map((w) => 'taskId' in w && w.taskId)).toEqual(['impl-2']);
      expect(warnings[0]!.message).toContain('dependencyEvidence.reason');
      expect(warnings[0]!.message).not.toContain('dependencyEvidence.uses');
    });
  });

  describe('코드 그래프', () => {
    function graph(overrides: Partial<ExecuteCodeGraph> = {}): ExecuteCodeGraph {
      return {
        dbExists: () => true,
        blastRadius: (_root, { changedFiles }) => ({
          impactedFiles: changedFiles.includes('src/a.ts')
            ? ['/repo/src/a.ts', '/repo/src/b.ts']
            : [],
        }),
        searchByKeywords: () => [],
        searchByHybrid: async () => [],
        ...overrides,
      };
    }

    const tasks = [
      task('a', [], { files: ['src/a.ts'] }),
      task('b', ['a'], { files: ['src/b.ts'] }),
    ];

    it('앞 태스크 파일의 영향 범위에 이 태스크 파일이 있으면 근거가 있는 것으로 본다', () => {
      expect(checkDependencies(tasks, { codeGraph: graph(), repoRoot: '/repo' })).toEqual([]);
    });

    it('그래프 DB가 없으면 그래프 확인만 건너뛰고 파일로 판단한다', () => {
      const blastRadius = vi.fn();
      const warnings = checkDependencies(tasks, {
        codeGraph: graph({ dbExists: () => false, blastRadius }),
        repoRoot: '/repo',
      });
      expect(blastRadius).not.toHaveBeenCalled();
      expect(kinds(warnings)).toEqual(['unsupported_dependency']);
    });

    it('레포 루트가 없으면 그래프를 부르지 않는다', () => {
      const blastRadius = vi.fn();
      checkDependencies(tasks, { codeGraph: graph({ blastRadius }) });
      expect(blastRadius).not.toHaveBeenCalled();
    });

    it('그래프 조회가 실패해도 던지지 않고 파일로 판단한다', () => {
      const warnings = checkDependencies(tasks, {
        codeGraph: graph({
          blastRadius: () => {
            throw new Error('db locked');
          },
        }),
        repoRoot: '/repo',
      });
      expect(kinds(warnings)).toEqual(['unsupported_dependency']);
    });

    it('앞 태스크 files가 비어 있으면 그래프에 빈 목록을 넘기지 않는다', () => {
      const blastRadius = vi.fn(() => ({ impactedFiles: [] }));
      checkDependencies([task('a', [], { files: [] }), task('b', ['a'], { files: ['src/b.ts'] })], {
        codeGraph: graph({ blastRadius }),
        repoRoot: '/repo',
      });
      expect(blastRadius).not.toHaveBeenCalled();
    });
  });
});
