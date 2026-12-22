import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Decision } from '#core/core/decision.js';
import { EventStore } from '#core/events/store.js';
import type { LLMAdapter } from '#core/llm/types.js';
import { pendingCommandsPath, syncPendingCommands } from '#engine/execute/command-trust/pending.js';
import { InterviewEngine } from '#engine/interview/engine.js';
import { PassthroughEngine } from '#engine/interview/passthrough-engine.js';
import { SpecGenerator } from '#engine/spec/generator.js';
import { PassthroughSpecGenerator } from '#engine/spec/passthrough-generator.js';
import {
  createRepo,
  type FixtureRepo,
  git,
} from '../../../packages/engine/tests/unit/execute/command-trust/fixture-repo.js';
import { handleInterview } from '../../../src/mcp/tools/interview.js';
import { handleInterviewPassthrough } from '../../../src/mcp/tools/interview-passthrough.js';
import { handleSpec } from '../../../src/mcp/tools/spec.js';
import { handleSpecPassthrough } from '../../../src/mcp/tools/spec-passthrough.js';
import {
  createExecuteFixture,
  type ExecuteFixture,
  makeSpec,
} from '../../helpers/execute-fixture.js';

interface Reply {
  status?: string;
  error?: string;
  decisions?: Decision[];
}

describe('시작 응답에 실리는 결정', { timeout: 30_000 }, () => {
  let repo: FixtureRepo;
  let other: FixtureRepo;
  let fx: ExecuteFixture;
  let store: EventStore;
  let home: string;
  let previousHome: string | undefined;

  beforeEach(() => {
    previousHome = process.env['GESTALT_HOME'];
    home = resolve('.gestalt-test', `pending-decisions-${randomUUID()}`);
    mkdirSync(home, { recursive: true });
    process.env['GESTALT_HOME'] = home;
    store = new EventStore(`${home}/events.db`);
    fx = createExecuteFixture('pending-decisions');
    [repo, other] = [createRepo({ 'a.txt': 'a' }), createRepo({ 'a.txt': 'a' })];
    git(repo.root, 'remote', 'add', 'origin', 'https://github.com/acme/fixture.git');
    repo.commit('init');
    other.commit('init');
  });

  afterEach(() => {
    store.close();
    fx.close();
    repo.cleanup();
    other.cleanup();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = previousHome;
  });

  function addPending(root: string): string {
    const [item] = syncPendingCommands(root, {
      add: [
        {
          command: './smoke.sh',
          acId: 'AC-1',
          sessionId: 's1',
          segments: ['./smoke.sh'],
          riskPatterns: [],
        },
      ],
      settled: [],
    });
    return item!.id;
  }

  const llm: LLMAdapter = {
    chat: async () => ({
      content: JSON.stringify({
        question: '무엇을 만드나요?',
        reasoning: 'r',
        goal: '목표',
        constraints: ['제약'],
        acceptanceCriteria: ['가'],
        ontologySchema: {
          entities: [{ name: 'A', description: 'a', attributes: [] }],
          relations: [],
        },
        gestaltAnalysis: [{ principle: 'closure', finding: 'f', confidence: 0.9 }],
      }),
      usage: { inputTokens: 0, outputTokens: 0 },
    }),
  };

  const starts: [string, () => Promise<string> | string][] = [
    [
      '인터뷰 시작',
      () =>
        handleInterviewPassthrough(
          new PassthroughEngine(store),
          { action: 'start', topic: '주제', cwd: repo.root },
          { search: async () => [] },
        ),
    ],
    [
      '인터뷰 시작(normal)',
      () =>
        handleInterview(
          new InterviewEngine(llm, store),
          { action: 'start', topic: '주제', cwd: repo.root },
          { search: async () => [] },
        ),
    ],
    [
      '스펙 생성 시작',
      () =>
        handleSpecPassthrough(new PassthroughEngine(store), new PassthroughSpecGenerator(store), {
          text: '설명',
          cwd: repo.root,
        }),
    ],
    [
      '스펙 생성(normal)',
      () =>
        handleSpec(new InterviewEngine(llm, store), new SpecGenerator(llm, store), {
          text: '설명',
          cwd: repo.root,
        }),
    ],
    [
      '플랜 시작',
      async () =>
        JSON.stringify(
          await fx.call({ action: 'start', spec: makeSpec(), codeGraphRepoRoot: repo.root }),
        ),
    ],
    [
      '컨덕터에 넘길 플랜 시작',
      async () =>
        JSON.stringify(
          await fx.call({
            action: 'prepare_conductor',
            spec: makeSpec(),
            codeGraphRepoRoot: repo.root,
          }),
        ),
    ],
  ];

  it.each(starts)('%s 응답은 기다리는 명령이 있을 때만 그 레포 것을 싣는다', async (_name, run) => {
    addPending(other.root);
    const empty = JSON.parse(await run()) as Reply;
    expect(empty.error).toBeUndefined();
    expect(empty).not.toHaveProperty('decisions');

    const id = addPending(repo.root);
    const res = JSON.parse(await run()) as Reply;
    expect(res.decisions).toHaveLength(1);
    expect(res.decisions![0]).toMatchObject({ id, kind: 'command-approval', owner: null });
    expect(res.decisions![0]!.onAnswer['approve']).toEqual({
      name: 'approve-command',
      args: { id },
    });
  });

  it('대기 목록 파일이 깨져 있어도 시작 응답은 나간다', async () => {
    addPending(repo.root);
    writeFileSync(pendingCommandsPath(), '{ 깨짐');
    const res = JSON.parse(await starts[0]![1]()) as Reply;
    expect(res.error).toBeUndefined();
    expect(res).not.toHaveProperty('decisions');
  });
});
