import { existsSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventStore } from '#core/events/store.js';
import type { ContinuityResult, PlannedStructure } from '#core/core/types.js';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { reviewMergeBase, structureRisk } from '#code-graph/structure/index.js';
import { structureRulesCommand } from '../../../src/cli/commands/structure.js';
import { executeCodeGraph } from '../../../src/mcp/execute-engine.js';
import { handleEvaluate } from '../../../src/mcp/tools/execute/evaluate.js';
import { prepareReviewStructure } from '../../../src/mcp/tools/review-passthrough.js';
import type { ExecuteInput, PrInput } from '../../../src/mcp/schemas.js';
import { handlePr } from '../../../src/mcp/tools/pr.js';
import type { IHostAdapter } from '../../../src/mcp/host-adapter.js';
import type { StructureVerdict } from '#engine/execute/structure-verdict.js';
import { handleExecutePassthrough } from '../../../src/mcp/tools/execute-passthrough.js';
import {
  linearTasks,
  makeSpec,
  planningSteps,
  RecordingAdapter,
} from '../../helpers/execute-fixture.js';
import { asRequested } from '../../helpers/structural.js';
import {
  cleanupTempRepos,
  commitAll,
  initGitRepo,
  makeTempRepo,
  writeFiles,
} from '../../../packages/code-graph/tests/helpers/structure-repo.js';

const pkg = (name: string, deps: string[] = []) =>
  JSON.stringify({
    name,
    dependencies: Object.fromEntries(deps.map((d) => [d, 'workspace:*'])),
  });

/** core <- app 두 패키지 워크스페이스 */
function workspaceRepo(): string {
  const root = makeTempRepo({
    'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['packages/*'] }),
    'packages/core/package.json': pkg('@acme/core'),
    'packages/app/package.json': pkg('@acme/app', ['@acme/core']),
  });
  initGitRepo(root);
  return root;
}

function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf-8' }).trim();
}

const FORBID_CORE_ON_APP = `forbidden:
  - name: core-stays-leaf
    from: "@acme/core"
    to: "@acme/app"
    message: core는 app을 모른다
`;

let store: EventStore | undefined;
let dbPath = '';

afterEach(() => {
  cleanupTempRepos();
  vi.restoreAllMocks();
  store?.close();
  store = undefined;
  for (const suffix of ['', '-wal', '-shm'])
    if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix);
});

function newEngine(): PassthroughExecuteEngine {
  dbPath = `.gestalt-test/structure-wiring-${randomUUID()}.db`;
  store = new EventStore(dbPath);
  return new PassthroughExecuteEngine(store, undefined, undefined, undefined, executeCodeGraph);
}

describe('gestalt structure rules', () => {
  it('위반마다 의존 경로를 내고 종료 코드 1이다', async () => {
    const root = workspaceRepo();
    writeFiles(root, {
      '.gestalt-structure/rules.yaml': FORBID_CORE_ON_APP,
      'packages/core/package.json': pkg('@acme/core', ['@acme/app']),
    });

    const { output, exitCode } = await structureRulesCommand({ repoRoot: root });

    expect(exitCode).toBe(1);
    expect(output).toContain('의존 금지 규칙 1개');
    expect(output).toContain('core-stays-leaf [workspace-deps]: @acme/core -> @acme/app (직접)');
    expect(output).toContain('core는 app을 모른다');
  });

  it('--base를 주면 그 시점에 이미 있던 위반은 빼고 낸다', async () => {
    const root = workspaceRepo();
    writeFiles(root, {
      '.gestalt-structure/rules.yaml': FORBID_CORE_ON_APP,
      'packages/core/package.json': pkg('@acme/core', ['@acme/app']),
    });
    const base = commitAll(root, 'violate');

    const { output, exitCode } = await structureRulesCommand({ repoRoot: root, base });

    expect(exitCode).toBe(0);
    expect(output).toContain('새로 생긴 위반 0개');
  });

  it('규칙 파일이 없으면 통과로 끝내고 그 사실을 적는다', async () => {
    const root = workspaceRepo();
    const { output, exitCode } = await structureRulesCommand({ repoRoot: root });
    expect(exitCode).toBe(0);
    expect(output).toContain('규칙 파일이 없다');
  });
});

describe('review_start 구조 요약 준비', () => {
  it('직접 리뷰는 기본 브랜치와의 merge-base부터 작업 트리까지 비교한다', async () => {
    const root = workspaceRepo();
    const forkPoint = git(root, ['rev-parse', 'HEAD']);
    git(root, ['checkout', '-q', '-b', 'feature']);
    writeFiles(root, { 'packages/util/package.json': pkg('@acme/util') });
    commitAll(root, 'util');
    // 브랜치를 딴 뒤 main에 들어온 변경은 이 브랜치가 지운 것처럼 보이면 안 된다
    git(root, ['checkout', '-q', 'main']);
    writeFiles(root, { 'packages/late/package.json': pkg('@acme/late') });
    commitAll(root, 'late');
    git(root, ['checkout', '-q', 'feature']);
    writeFiles(root, {
      'packages/app/package.json': pkg('@acme/app', ['@acme/core', '@acme/util']),
    });

    expect(reviewMergeBase(root)).toBe(forkPoint);

    const { structureSummary: summary, risk } = await prepareReviewStructure(
      newEngine(),
      {
        action: 'review_start',
        changedFiles: ['packages/app/package.json'],
        repoRoot: root,
      } as ExecuteInput,
      structureRisk,
    );

    expect(summary?.base).toBe(forkPoint);
    expect(risk).toMatchObject({ level: 'none', baseSha: forkPoint, headSha: 'worktree' });
    const names = [...summary!.dependency, ...summary!.other].map((e) => e.name);
    expect(names).toContain('@acme/app -> @acme/util');
    expect(names.some((n) => n.includes('@acme/late'))).toBe(false);
  });

  it('review_start가 아니면 비교하지 않는다', async () => {
    const assess = vi.fn();
    const input = { action: 'review_submit', repoRoot: workspaceRepo() } as ExecuteInput;
    expect(await prepareReviewStructure(newEngine(), input, assess)).toEqual({});
    expect(assess).not.toHaveBeenCalled();
  });

  it('비교가 실패하면 요약 없이 가되 등급을 못 구한 원인을 남긴다', async () => {
    const failing = vi.fn().mockRejectedValue(new Error('boom'));
    const input = {
      action: 'review_start',
      changedFiles: ['a.ts'],
      repoRoot: workspaceRepo(),
    } as ExecuteInput;

    const prepared = await prepareReviewStructure(newEngine(), input, failing);

    expect(failing).toHaveBeenCalledOnce();
    expect(prepared.structureSummary).toBeUndefined();
    expect(prepared.risk).toMatchObject({ level: 'unknown' });
    expect(prepared.risk?.unknownCause).toContain('boom');
  });
});

describe('Evaluate의 계획 대비 구조 판정', () => {
  async function evaluatedStructure(
    root: string,
    plannedStructure: PlannedStructure = {
      modules: ['@acme/util'],
      dependencies: [{ from: '@acme/app', to: '@acme/util' }],
    },
  ) {
    const engine = newEngine();
    const spec = makeSpec();
    const start = engine.start(spec, { codeGraphRepoRoot: root });
    if (!start.ok) throw start.error;
    const { sessionId } = start.value.session;
    const [fg, closure, proximity, continuity] = planningSteps(spec, linearTasks);
    const planned: ContinuityResult = { ...continuity, plannedStructure };
    for (const step of [fg, closure, proximity, planned]) {
      const r = engine.planStep(sessionId, step);
      if (!r.ok) throw r.error;
    }
    const done = engine.planComplete(sessionId);
    if (!done.ok) throw done.error;
    const started = engine.startExecution(sessionId, await engine.captureBaseline(sessionId, root));
    if (!started.ok) throw started.error;
    return { engine, sessionId };
  }

  async function submitStructural(
    engine: PassthroughExecuteEngine,
    sessionId: string,
    root: string,
  ) {
    const evalStart = engine.startEvaluation(sessionId, root);
    const structuralResult = asRequested(evalStart, { commands: [], allPassed: true });
    return JSON.parse(
      await handleEvaluate(
        engine,
        { action: 'evaluate', sessionId, cwd: root, structuralResult } as ExecuteInput,
        {} as IHostAdapter,
      ),
    ) as Record<string, unknown> & {
      structureVerdict?: {
        passed: boolean;
        mismatches: Array<{ kind: string; name: string }>;
        outsideArtifacts?: number;
        signatureTypes?: string[];
        outsideEntrypoints?: Array<{ name: string; path: string }>;
      };
    };
  }

  async function completeTasks(
    engine: PassthroughExecuteEngine,
    sessionId: string,
    artifacts = ['packages/util/package.json'],
  ) {
    for (const task of linearTasks) {
      const r = await engine.submitTaskResult(sessionId, {
        taskId: task.taskId,
        status: 'completed',
        output: 'done',
        artifacts,
      });
      if (!r.ok) throw r.error;
    }
  }

  it('계획대로 만들면 판정이 통과하고 구조 단계를 막지 않는다', async () => {
    const root = workspaceRepo();
    const { engine, sessionId } = await evaluatedStructure(root);
    writeFiles(root, {
      'packages/util/package.json': pkg('@acme/util'),
      'packages/app/package.json': pkg('@acme/app', ['@acme/core', '@acme/util']),
    });
    await completeTasks(engine, sessionId);

    const res = await submitStructural(engine, sessionId, root);

    expect(res.structureVerdict?.passed).toBe(true);
    expect(res.structureVerdict?.mismatches).toEqual([]);
  });

  it('계획에 없던 패키지와 의존을 만들면 불일치를 싣고 구조 단계에서 끊는다', async () => {
    const root = workspaceRepo();
    const { engine, sessionId } = await evaluatedStructure(root);
    writeFiles(root, {
      'packages/util/package.json': pkg('@acme/util'),
      'packages/extra/package.json': pkg('@acme/extra'),
      'packages/app/package.json': pkg('@acme/app', ['@acme/core', '@acme/util', '@acme/extra']),
    });
    await completeTasks(engine, sessionId);

    const res = await submitStructural(engine, sessionId, root);

    expect(res.structureVerdict?.passed).toBe(false);
    expect(res.structureVerdict?.mismatches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'unplanned-module', name: '@acme/extra' }),
        expect.objectContaining({ kind: 'unplanned-dependency', name: '@acme/app -> @acme/extra' }),
      ]),
    );
    expect(JSON.stringify(res)).toContain('structure-verdict');
  });

  /** 실행 시작 커밋에 greet이 이미 들어 있는 TS 패키지. 세션 PR이 머지된 뒤 evaluate를 돌린 상황이다 */
  function mergedTsRepo(): string {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'solo', main: './dist/index.js' }),
      'src/index.ts': 'export function greet(): string {\n  return "hi";\n}\n',
    });
    initGitRepo(root);
    return root;
  }

  it('계획한 공개 API가 실행 시작 커밋에 이미 있으면 작업 트리에서 찾아 통과한다', async () => {
    const root = mergedTsRepo();
    const itemsAt = vi.spyOn(executeCodeGraph, 'structureItemsAt');
    const { engine, sessionId } = await evaluatedStructure(root, { publicApi: ['greet'] });
    await completeTasks(engine, sessionId);

    const res = await submitStructural(engine, sessionId, root);

    expect(res.structureVerdict?.mismatches).toEqual([]);
    expect(res.structureVerdict?.passed).toBe(true);
    expect(itemsAt).toHaveBeenCalledTimes(1);
  });

  it('작업 트리에도 없는 계획 이름은 안 생긴 공개 API로 남긴다', async () => {
    const root = mergedTsRepo();
    const { engine, sessionId } = await evaluatedStructure(root, {
      publicApi: ['greet', 'farewell'],
    });
    await completeTasks(engine, sessionId);

    const res = await submitStructural(engine, sessionId, root);

    expect(res.structureVerdict?.mismatches).toEqual([
      { kind: 'missing-public-api', name: 'farewell' },
    ]);
  });

  it('작업 트리를 다시 추출하다 실패하면 새로 생긴 항목만으로 낸 판정을 그대로 쓴다', async () => {
    const root = mergedTsRepo();
    vi.spyOn(executeCodeGraph, 'structureItemsAt').mockRejectedValue(new Error('extract failed'));
    const { engine, sessionId } = await evaluatedStructure(root, { publicApi: ['greet'] });
    await completeTasks(engine, sessionId);

    const res = await submitStructural(engine, sessionId, root);

    expect(res.structureVerdict?.mismatches).toEqual([
      { kind: 'missing-public-api', name: 'greet' },
    ]);
  });

  it('계획한 공개 API가 다 새로 생겼으면 작업 트리를 다시 추출하지 않는다', async () => {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'solo', main: './dist/index.js' }),
      'src/index.ts': 'export const version = 1;\n',
    });
    initGitRepo(root);
    const itemsAt = vi.spyOn(executeCodeGraph, 'structureItemsAt');
    const { engine, sessionId } = await evaluatedStructure(root, { publicApi: ['greet'] });
    writeFiles(root, {
      'src/index.ts':
        'export const version = 1;\nexport function greet(): string {\n  return "hi";\n}\n',
    });
    await completeTasks(engine, sessionId);

    const res = await submitStructural(engine, sessionId, root);

    expect(res.structureVerdict?.passed).toBe(true);
    expect(itemsAt).not.toHaveBeenCalled();
  });

  /** 진입점이 두 파일을 다시 내보내는 TS 패키지. b.ts는 같은 기간에 다른 세션이 고친 파일이다 */
  function twoFileTsRepo(): string {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'solo', main: './dist/index.js' }),
      'src/index.ts': "export * from './a';\nexport * from './b';\n",
      'src/a.ts': 'export const a = 1;\n',
      'src/b.ts': 'export const b = 1;\n',
    });
    initGitRepo(root);
    return root;
  }

  it('세션 산출물 파일 밖에서 생긴 공개 API는 계획에 없던 것으로 안 세고 뺀 수를 싣는다', async () => {
    const root = twoFileTsRepo();
    const { engine, sessionId } = await evaluatedStructure(root, { publicApi: ['greet'] });
    writeFiles(root, {
      'src/a.ts':
        'export const a = 1;\nexport function greet(): void {}\nexport const extraA = 1;\n',
      'src/b.ts': 'export const b = 1;\nexport const extraB = 1;\n',
    });
    await completeTasks(engine, sessionId, ['src/a.ts']);

    const res = await submitStructural(engine, sessionId, root);

    expect(res.structureVerdict?.mismatches).toEqual([
      expect.objectContaining({ kind: 'unplanned-public-api', name: 'solo#extraA' }),
    ]);
    expect(res.structureVerdict?.outsideArtifacts).toBe(1);
  });

  it('산출물이 하나도 없는 세션은 좁히지 않고 추가분을 다 센다', async () => {
    const root = twoFileTsRepo();
    const { engine, sessionId } = await evaluatedStructure(root, { publicApi: ['greet'] });
    writeFiles(root, {
      'src/a.ts':
        'export const a = 1;\nexport function greet(): void {}\nexport const extraA = 1;\n',
      'src/b.ts': 'export const b = 1;\nexport const extraB = 1;\n',
    });
    for (const task of linearTasks) {
      const r = await engine.submitTaskResult(sessionId, {
        taskId: task.taskId,
        status: 'completed',
        output: 'done',
        artifacts: [],
        noCodeChange: true,
      });
      if (!r.ok) throw r.error;
    }

    const res = await submitStructural(engine, sessionId, root);

    expect(res.structureVerdict?.mismatches.map((m) => m.name).sort()).toEqual([
      'solo#extraA',
      'solo#extraB',
    ]);
    expect(res.structureVerdict?.outsideArtifacts).toBeUndefined();
  });

  it('evolve_fix로 낸 fixTasks 산출물도 세션 산출물로 쳐서 재평가 때 좁히고 이어 받은 엔진도 같다', async () => {
    const root = twoFileTsRepo();
    const { engine, sessionId } = await evaluatedStructure(root, { publicApi: ['greet'] });
    writeFiles(root, {
      'src/a.ts':
        'export const a = 1;\nexport function greet(): void {}\nexport const extraA = 1;\n',
      'src/b.ts': 'export const b = 1;\nexport const extraB = 1;\n',
    });
    for (const task of linearTasks) {
      const r = await engine.submitTaskResult(sessionId, {
        taskId: task.taskId,
        status: 'completed',
        output: 'PR로 냈다',
        artifacts: [],
        noCodeChange: true,
      });
      if (!r.ok) throw r.error;
    }
    const first = await submitStructural(engine, sessionId, root);
    expect(first.structureVerdict?.mismatches).toHaveLength(2);

    const fixContext = engine.startStructuralFix(sessionId);
    if (!fixContext.ok) throw fixContext.error;
    const fixed = engine.startStructuralFix(sessionId, [
      {
        taskId: 'fix-1',
        failedCommand: 'structure-verdict',
        errorOutput: '',
        fixDescription: 'PR 변경 파일을 산출물로 낸다',
        artifacts: ['src/a.ts'],
      },
    ]);
    if (!fixed.ok) throw fixed.error;

    const again = await submitStructural(engine, sessionId, root);
    expect(again.structureVerdict?.mismatches).toEqual([
      expect.objectContaining({ kind: 'unplanned-public-api', name: 'solo#extraA' }),
    ]);
    expect(again.structureVerdict?.outsideArtifacts).toBe(1);

    const resumed = new PassthroughExecuteEngine(
      store!,
      undefined,
      undefined,
      undefined,
      executeCodeGraph,
    );
    expect(resumed.getSession(sessionId).fixArtifacts).toEqual(['src/a.ts']);
  });

  describe('plan_amend로 더한 공개 API', () => {
    const REASON = '감시 루프가 밖에서 부른다';
    const evaluationResult = {
      verifications: [0, 1, 2].map((acIndex) => ({
        acIndex,
        satisfied: true,
        evidence: [
          {
            kind: 'code',
            file: 'src/index.ts',
            line: 2,
            excerpt: 'export function greet(): void {}',
          },
        ],
        gaps: [],
      })),
      overallScore: 0.95,
      goalAlignment: 0.95,
      recommendations: [],
      grader: { mode: 'subagent' },
    };

    async function call(engine: PassthroughExecuteEngine, input: Record<string, unknown>) {
      return JSON.parse(
        await handleExecutePassthrough(engine, input as ExecuteInput, new RecordingAdapter()),
      ) as Record<string, never> & {
        error?: string;
        hint?: string;
        message?: string;
        structureVerdict?: StructureVerdict;
        structureCheckOutput?: string;
        publicApiAdditions?: Array<{ name: string; reason: string }>;
      };
    }

    async function withExtraExport() {
      const root = makeTempRepo({
        'package.json': JSON.stringify({ name: 'solo', main: './dist/index.js' }),
        'src/index.ts': 'export const version = 1;\n',
      });
      initGitRepo(root);
      const { engine, sessionId } = await evaluatedStructure(root, { publicApi: ['greet'] });
      writeFiles(root, {
        'src/index.ts':
          'export const version = 1;\nexport function greet(): void {}\nexport function wave(): void {}\n',
      });
      await completeTasks(engine, sessionId, ['src/index.ts']);
      return { root, engine, sessionId };
    }

    it('떨어진 응답이 빠진 이름과 더하는 방법을 알려 주고 더한 뒤 같은 세션에서 끝까지 통과한다', async () => {
      const { root, engine, sessionId } = await withExtraExport();

      const failed = await submitStructural(engine, sessionId, root);

      expect(failed['unplannedPublicApi']).toEqual(['solo#wave']);
      expect(failed['hint']).toContain('"solo#wave"');
      expect(failed['hint']).toContain('실수로 공개했으면 코드를 고치세요');
      expect(failed['hint']).toContain('plan_amend의 publicApiAdditions에 이름마다 이유를');
      expect(failed['nextAction']).toBe('evolve_fix');

      const amended = await call(engine, {
        action: 'plan_amend',
        sessionId,
        publicApiAdditions: [
          { name: 'solo#wave', reason: REASON },
          { name: 'wvae', reason: '오타' },
        ],
      });
      expect(amended.error).toBeUndefined();
      await call(engine, { action: 'evolve_fix', sessionId, fixTasks: [] });

      const passed = await submitStructural(engine, sessionId, root);
      const verdict = passed.structureVerdict as StructureVerdict | undefined;
      expect(verdict?.passed).toBe(true);
      expect(verdict?.publicApiAdditions).toEqual([
        expect.objectContaining({ name: 'solo#wave', reason: REASON, matches: ['solo#wave'] }),
        expect.objectContaining({ name: 'wvae', reason: '오타', matches: [] }),
      ]);
      expect(passed['hint']).toContain('publicApiAdditions');

      const done = await call(engine, {
        action: 'evaluate',
        sessionId,
        cwd: root,
        evaluationResult,
      });
      expect(done.error).toBeUndefined();
      expect(done.publicApiAdditions).toEqual([
        expect.objectContaining({ name: 'solo#wave', reason: REASON }),
        expect.objectContaining({ name: 'wvae', reason: '오타' }),
      ]);
      expect(done.structureCheckOutput).toContain('더했지만 맞는 공개 API 항목이 없는 이름: wvae');
      expect(done.hint).toContain('publicApiAdditions');

      const late = await call(engine, {
        action: 'plan_amend',
        sessionId,
        publicApiAdditions: [{ name: 'late', reason: REASON }],
      });
      expect(late.error).toContain('"completed"');
      expect(engine.getSession(sessionId).publicApiAdditions).toHaveLength(2);
    });

    it('더한 이름이 있어도 다른 계획 밖 이름은 그대로 떨어진다', async () => {
      const { root, engine, sessionId } = await withExtraExport();
      await call(engine, {
        action: 'plan_amend',
        sessionId,
        publicApiAdditions: [{ name: 'solo', reason: REASON }],
      });

      const failed = await submitStructural(engine, sessionId, root);

      expect(failed.structureVerdict?.passed).toBe(false);
      expect(failed['unplannedPublicApi']).toEqual(['solo#wave']);
      expect(failed['publicApiAdditions']).toEqual([expect.objectContaining({ name: 'solo' })]);
    });

    it('공개 API가 어긋난 게 아니면 plan_amend를 안내하지 않는다', async () => {
      const root = workspaceRepo();
      const { engine, sessionId } = await evaluatedStructure(root, { modules: [] });
      writeFiles(root, { 'packages/util/package.json': pkg('@acme/util') });
      await completeTasks(engine, sessionId);

      const failed = await submitStructural(engine, sessionId, root);

      expect(failed.structureVerdict?.passed).toBe(false);
      expect(failed).not.toHaveProperty('unplannedPublicApi');
      expect(failed['hint']).not.toContain('plan_amend');
    });
  });

  it('계획한 함수의 옵션 타입은 계획에 없던 공개 API로 안 세고 뺀 이름을 싣는다', async () => {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'solo', main: './dist/index.js' }),
      'src/index.ts': 'export const version = 1;\n',
    });
    initGitRepo(root);
    const { engine, sessionId } = await evaluatedStructure(root, { publicApi: ['greet'] });
    writeFiles(root, {
      'src/index.ts': [
        'export const version = 1;',
        'export interface GreetOptions {\n  loud?: boolean;\n}',
        'export interface Stray {\n  x: number;\n}',
        'export function greet(opts: GreetOptions = {}): string {\n  return opts.loud ? "HI" : "hi";\n}',
        '',
      ].join('\n'),
    });
    await completeTasks(engine, sessionId, ['src/index.ts']);

    const res = await submitStructural(engine, sessionId, root);

    expect(res.structureVerdict?.mismatches).toEqual([
      expect.objectContaining({ kind: 'unplanned-public-api', name: 'solo#Stray' }),
    ]);
    expect(res.structureVerdict?.signatureTypes).toEqual(['solo#GreetOptions']);
  });

  describe('진입점 밖 내부 모듈에 만든 계획 이름', () => {
    /** 진입점이 안 내보내는 내부 모듈 둘과 테스트 파일이 있는 TS 패키지. other.ts는 다른 세션이 고친 파일이다 */
    function internalModuleRepo(): string {
      const root = makeTempRepo({
        'package.json': JSON.stringify({ name: 'solo', main: './dist/index.js' }),
        'src/index.ts': 'export const version = 1;\n',
      });
      initGitRepo(root);
      return root;
    }
    const INTERNAL_FILES = {
      'src/inner/failure.ts':
        "function local(): void {}\nexport function fail(): void {\n  local();\n}\nexport * from '../other';\n",
      'src/other.ts': 'export const elsewhere = 1;\n',
      'src/inner/failure.test.ts': 'export const onlyInTest = 1;\n',
    };

    async function judge(publicApi: string[], artifacts: string[]) {
      const root = internalModuleRepo();
      const { engine, sessionId } = await evaluatedStructure(root, { publicApi });
      writeFiles(root, INTERNAL_FILES);
      await completeTasks(engine, sessionId, artifacts);
      return (await submitStructural(engine, sessionId, root)).structureVerdict;
    }
    const missing = (...names: string[]) =>
      names.map((name) => ({ kind: 'missing-public-api', name }));

    it('산출물 파일이 내보내면 통과하고 이름과 경로를 싣는다', async () => {
      const verdict = await judge(['fail'], ['src/inner/failure.ts']);

      expect(verdict?.passed).toBe(true);
      expect(verdict?.outsideEntrypoints).toEqual([{ name: 'fail', path: 'src/inner/failure.ts' }]);
    });

    it('산출물이 없으면 파일을 안 읽는다. fixTasks로 디렉토리를 내면 그 아래 export를 보되 테스트 파일은 뺀다', async () => {
      const exportsAt = vi.spyOn(executeCodeGraph, 'moduleExportsAt');
      const root = internalModuleRepo();
      const publicApi = ['fail', 'onlyInTest'];
      const { engine, sessionId } = await evaluatedStructure(root, { publicApi });
      writeFiles(root, INTERNAL_FILES);
      for (const task of linearTasks) {
        const r = await engine.submitTaskResult(sessionId, {
          taskId: task.taskId,
          status: 'completed',
          output: 'PR로 냈다',
          artifacts: [],
          noCodeChange: true,
        });
        if (!r.ok) throw r.error;
      }
      const first = await submitStructural(engine, sessionId, root);
      expect(first.structureVerdict?.mismatches).toEqual(missing('fail', 'onlyInTest'));
      expect(exportsAt).not.toHaveBeenCalled();

      const fixContext = engine.startStructuralFix(sessionId);
      if (!fixContext.ok) throw fixContext.error;
      const fixed = engine.startStructuralFix(sessionId, [
        {
          taskId: 'fix-1',
          failedCommand: 'structure-verdict',
          errorOutput: '',
          fixDescription: 'PR 변경 디렉토리를 산출물로 낸다',
          artifacts: ['src/inner'],
        },
      ]);
      if (!fixed.ok) throw fixed.error;

      const again = await submitStructural(engine, sessionId, root);
      expect(again.structureVerdict?.mismatches).toEqual(missing('onlyInTest'));
      expect(again.structureVerdict?.outsideEntrypoints).toEqual([
        { name: 'fail', path: 'src/inner/failure.ts' },
      ]);
    });

    it('산출물 밖 파일의 이름과 내보내지 않은 선언, 진입점까지 적은 이름은 안 생긴 것으로 남긴다', async () => {
      const verdict = await judge(['elsewhere', 'local', 'solo#fail'], ['src/inner/failure.ts']);

      expect(verdict?.mismatches).toEqual(missing('elsewhere', 'local', 'solo#fail'));
      expect(verdict?.outsideEntrypoints).toBeUndefined();
    });

    it('포트가 없거나 읽다 실패하면 안 생긴 것으로 남긴다', async () => {
      const exportsAt = vi.spyOn(executeCodeGraph, 'moduleExportsAt');
      exportsAt.mockRejectedValue(new Error('read failed'));
      const failed = await judge(['fail'], ['src/inner/failure.ts']);
      expect(exportsAt).toHaveBeenCalledOnce();
      expect(failed?.mismatches).toEqual(missing('fail'));
      store?.close();

      vi.spyOn(executeCodeGraph, 'moduleExportsAt', 'get').mockReturnValue(undefined as never);
      const absent = await judge(['fail'], ['src/inner/failure.ts']);
      expect(absent?.mismatches).toEqual(missing('fail'));
    });

    it('계획한 이름이 다 공개 API에 있으면 산출물 파일을 안 읽는다', async () => {
      const exportsAt = vi.spyOn(executeCodeGraph, 'moduleExportsAt');
      const verdict = await judge(['version'], ['src/inner/failure.ts']);

      expect(verdict?.passed).toBe(true);
      expect(verdict?.outsideEntrypoints).toBeUndefined();
      expect(exportsAt).not.toHaveBeenCalled();
    });
  });
});

describe('로컬 PR 구조 요약 연결', () => {
  it('ges_pr create가 base와 head를 비교한 요약을 PR에 싣고 get이 같은 요약을 돌려준다', async () => {
    const root = workspaceRepo();
    git(root, ['checkout', '-q', '-b', 'feature']);
    writeFiles(root, {
      'packages/util/package.json': pkg('@acme/util'),
      'packages/app/package.json': pkg('@acme/app', ['@acme/core', '@acme/util']),
    });
    const head = commitAll(root, 'util');

    const created = JSON.parse(
      await handlePr({ action: 'create', title: 'util', base: 'main' } as PrInput, root),
    ) as { id: string; structureSummary?: { head: string; dependency: Array<{ name: string }> } };

    expect(created.structureSummary?.head).toBe(head);
    expect(created.structureSummary?.dependency.map((e) => e.name)).toContain(
      '@acme/app -> @acme/util',
    );
    const fetched = JSON.parse(
      await handlePr({ action: 'get', id: created.id } as PrInput, root),
    ) as { structureSummary?: unknown };
    expect(fetched.structureSummary).toEqual(created.structureSummary);
  });
});
