import { afterEach, describe, expect, it, vi } from 'vitest';
import { readLocalPrForShip } from '#local-pr/local-pr/ship-lookup.js';
import { readLocalPrsForOutcome } from '#local-pr/local-pr/outcome-lookup.js';
import { openCoChangeReader } from '#code-graph/code-graph/co-change-reader.js';
import { codeGraphEngine } from '#code-graph/code-graph/index.js';

// 아래 층의 포트는 대부분 선택 인자라 구현을 안 넣어도 타입이 안 막고 그 기능만 조용히 빠진다.
// 그래서 apps가 구현을 넣는 자리마다 실제로 넘기는지 여기서 본다. 표는 docs/module-boundaries.md에 있다

const engineCtor = vi.hoisted(() => vi.fn());
vi.mock('#engine/execute/passthrough-engine.js', () => ({
  PassthroughExecuteEngine: engineCtor,
}));

const collect = vi.hoisted(() => vi.fn());
vi.mock('#engine/harness-review/collect.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#engine/harness-review/collect.js')>()),
  collectReferenceCandidates: collect,
}));

const observe = vi.hoisted(() => vi.fn());
vi.mock('#engine/ship/checkpoint.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#engine/ship/checkpoint.js')>();
  return {
    ...actual,
    defaultObserveDeps: (...args: Parameters<typeof actual.defaultObserveDeps>) => {
      observe(...args);
      return actual.defaultObserveDeps(...args);
    },
    checkCheckpoint: () => ({ status: 'none' }),
  };
});

const collectOutcomes = vi.hoisted(() => vi.fn());
vi.mock('#core/memory/outcome/collect.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#core/memory/outcome/collect.js')>()),
  collectOutcomes,
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('apps가 아래 층 포트에 구현을 넣는 자리', () => {
  it('MCP 서버의 실행 엔진은 코드 그래프 엔진과 구조 비교를 받는다', async () => {
    const { createExecuteEngine, executeCodeGraph } =
      await import('../../../src/mcp/execute-engine.js');
    createExecuteEngine({} as never, {} as never, {} as never, {} as never);
    expect(engineCtor).toHaveBeenCalledTimes(1);
    expect(engineCtor.mock.calls[0]![4]).toBe(executeCodeGraph);
    const dbExists = vi.spyOn(codeGraphEngine, 'dbExists').mockReturnValue(true);
    expect(executeCodeGraph.dbExists('/repo')).toBe(true);
    expect(dbExists).toHaveBeenCalledWith('/repo');
    expect(executeCodeGraph.structureSummary).toBeTypeOf('function');
  });

  it('harness-refs collect는 co-change reader를 넘긴다', async () => {
    collect.mockResolvedValue({});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const { harnessRefsCollectCommand } = await import('../../../src/cli/commands/harness-refs.js');
    await harnessRefsCollectCommand({
      base: 'main',
      head: 'HEAD',
      backend: 'local',
      repoDir: [],
      json: true,
    });
    expect(collect).toHaveBeenCalledTimes(1);
    expect(collect.mock.calls[0]![0]).toMatchObject({ openCoChange: openCoChangeReader });
  });

  it('ship checkpoint check는 로컬 PR 조회를 넣어 체크포인트를 읽는다', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const { shipCheckpointCheckCommand } = await import('../../../src/cli/commands/ship.js');
    shipCheckpointCheckCommand({ dir: process.cwd() });
    expect(observe).toHaveBeenCalledWith(readLocalPrForShip);
  });

  it('컨덕터의 ship reader는 로컬 PR 조회를 넣어 체크포인트를 읽는다', async () => {
    const { shipReader } = await import('../../../src/cli/commands/conductor.js');
    shipReader('.');
    expect(observe).toHaveBeenCalledWith(readLocalPrForShip);
  });

  it('outcome collect와 자동 수집은 로컬 PR 조회를 넣어 결과를 모은다', async () => {
    collectOutcomes.mockResolvedValue({ branch: null, outcomes: [] });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const { outcomeCollectCommand } = await import('../../../src/cli/commands/outcome.js');
    const { autoCollectOutcomes } =
      await import('../../../src/mcp/tools/execute/outcome-auto-collect.js');

    await outcomeCollectCommand({ json: true });
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    await autoCollectOutcomes({ sessionId: 's' } as never, { path: 'p', repoRoot: '.' });

    expect(collectOutcomes).toHaveBeenCalledTimes(2);
    for (const [options] of collectOutcomes.mock.calls) {
      expect(options).toMatchObject({ localPrs: readLocalPrsForOutcome });
    }
    expect(collectOutcomes.mock.calls[1]![0]).toMatchObject({
      lockWaitMs: 200,
      count: 'ended',
      deadline: Date.now() + 2_500,
    });
  });
});
