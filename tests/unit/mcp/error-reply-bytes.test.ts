import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventStore } from '#core/events/store.js';
import { PassthroughEngine } from '#engine/interview/passthrough-engine.js';
import { PassthroughSpecGenerator } from '#engine/spec/passthrough-generator.js';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { PassthroughReviewEngine } from '#engine/review/passthrough-engine.js';
import { removeBenchmarkRunner } from '../../../benchmarks/runners/passthrough-benchmark-runner.js';
import { handleAgentPassthrough } from '../../../src/mcp/tools/agent-passthrough.js';
import { handleBenchmarkPassthrough } from '../../../src/mcp/tools/benchmark-passthrough.js';
import { handlePeer, type PeerDeps } from '../../../src/mcp/tools/peer.js';
import { handleReviewPassthrough } from '../../../src/mcp/tools/review-passthrough.js';
import { handleSpecPassthrough } from '../../../src/mcp/tools/spec-passthrough.js';
import { startFakePeerDaemon } from '../../helpers/fake-peer-daemon.js';

// 실패 응답은 스킬이 글자째로 파싱한다. 기대값을 헬퍼나 JSON.stringify로 만들면 헬퍼가 바뀔 때
// 기대값도 같이 바뀌므로 응답 문자열을 그대로 적는다. 핸들러가 돌려준 문자열이 content[0].text다.

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'error-bytes-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('ges_agent 실패 응답', () => {
  type Args = Parameters<typeof handleAgentPassthrough>;
  const registry = { getByName: () => undefined, getAll: () => [] } as unknown as Args[0];

  it.each([
    ['get에 name이 없다', { action: 'get' }, '{"error":"name is required for action=get"}'],
    ['모르는 action', { action: 'nope' }, '{"error":"Unknown action: nope"}'],
  ])('%s', (_case, input, expected) => {
    expect(handleAgentPassthrough(registry, input as Args[1])).toBe(expected);
  });
});

describe('ges_benchmark 실패 응답', () => {
  const call = (input: Record<string, unknown>) =>
    handleBenchmarkPassthrough(input as Parameters<typeof handleBenchmarkPassthrough>[0]);

  it.each([
    ['모르는 action', { action: 'nope' }, '{"error":"Unknown action: nope"}'],
    [
      '모르는 scenario',
      { action: 'start', scenario: 'nope' },
      '{"error":"Unknown scenario: nope","availableScenarios":["auth-system","dashboard","api-gateway"]}',
    ],
    [
      'respond에 response가 없다',
      { action: 'respond', benchmarkSessionId: 's1' },
      '{"error":"response is required for respond action"}',
    ],
    [
      'respond가 모르는 세션을 받는다',
      { action: 'respond', benchmarkSessionId: 's1', response: '{}' },
      '{"error":"No active benchmark session: s1"}',
    ],
    [
      'status가 모르는 세션을 받는다',
      { action: 'status', benchmarkSessionId: 's1' },
      '{"error":"No active benchmark session: s1"}',
    ],
  ])('%s', async (_case, input, expected) => {
    expect(await call(input)).toBe(expected);
  });

  it('진행 중에 던져진 예외', async () => {
    // 러너가 DB를 cwd 아래 .gestalt-bench에 만든다
    const cwd = process.cwd();
    process.chdir(dir);
    let sessionId = '';
    try {
      const started = JSON.parse(await call({ action: 'start', scenario: 'auth-system' })) as {
        benchmarkSessionId: string;
      };
      sessionId = started.benchmarkSessionId;
      expect(
        await call({ action: 'respond', benchmarkSessionId: sessionId, response: 'not json' }),
      ).toBe('{"error":"Failed to parse JSON response: not json"}');
    } finally {
      removeBenchmarkRunner(sessionId);
      process.chdir(cwd);
    }
  });
});

describe('ges_generate_spec 실패 응답', () => {
  it('끝나지 않은 인터뷰를 reuse로 부른다', () => {
    const store = new EventStore(join(dir, 'events.db'));
    try {
      const engine = new PassthroughEngine(store);
      const started = engine.start('주제', dir);
      if (!started.ok) throw started.error;
      const out = handleSpecPassthrough(
        engine,
        new PassthroughSpecGenerator(store),
        { sessionId: started.value.session.sessionId, reuse: true, cwd: dir },
        undefined,
        store,
      );
      expect(out).toBe('{"error":"완료된 인터뷰만 사용할 수 있어요"}');
    } finally {
      store.close();
    }
  });
});

describe('ges_peer 실패 응답', () => {
  const ASK = { action: 'ask_user', question: '이름 바꿔도 돼요?' };
  const PEEK = { action: 'peek', share: 'shAAAAAA' };
  const SEND = { action: 'send', share: 'shAAAAAA', body: '확인했어요' };
  const STATUS = { action: 'status' };
  const LIST = { action: 'list' };

  let deps: PeerDeps & { configDir: string; socket: string };
  let daemon: Awaited<ReturnType<typeof startFakePeerDaemon>> | undefined;

  beforeEach(() => {
    const configDir = join(dir, 'cfg');
    mkdirSync(join(configDir, 'sessions'), { recursive: true });
    writeFileSync(
      join(configDir, 'sessions', '777.json'),
      JSON.stringify({ pid: 777, sessionId: 'sess-abc', cwd: '/proj' }),
    );
    deps = { pids: [777], configDir, socket: join(dir, 'peer.sock') };
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await daemon?.close();
    daemon = undefined;
  });

  const call = (input: Record<string, unknown>, d: PeerDeps = deps) =>
    handlePeer(input as Parameters<typeof handlePeer>[0], d);

  it.each([
    [
      'peek에 share가 없다',
      { action: 'peek' },
      '{"error":"peek은 share가 필요해요. 링크의 공유 id나 사용자가 알려 준 공유 id를 넣어 주세요"}',
    ],
    [
      'send에 body가 없다',
      { action: 'send', share: 'shAAAAAA' },
      '{"error":"send는 share와 body가 필요해요. share는 list나 status의 watches에 있는 공유 id예요"}',
    ],
    [
      'list의 person이 이름 꼴이 아니다',
      { action: 'list', person: 'a b' },
      '{"error":"person은 팀원 이름 꼴이어야 해요"}',
    ],
  ])('%s', async (_case, input, expected) => {
    expect(await call(input)).toBe(expected);
  });

  it('ask_user가 부모 세션을 못 찾으면 configDir을 error 뒤에 싣는다', async () => {
    expect(await call(ASK, { ...deps, pids: [1] })).toBe(
      `{"error":"Claude Code 세션 안에서만 쓸 수 있어요. 이 MCP 서버의 부모 세션을 못 찾았어요","configDir":"${deps.configDir}"}`,
    );
  });

  it.each([
    ['ask_user', ASK],
    ['peek', PEEK],
  ])('%s에서 peer 홈이 상대 경로다', async (_case, input) => {
    vi.stubEnv('GESTALT_PEER_HOME', 'rel');
    expect(await call(input, { pids: deps.pids, configDir: deps.configDir })).toBe(
      '{"error":"GESTALT_PEER_HOME는 절대경로여야 해요: rel"}',
    );
  });

  it.each([
    ['ask_user', ASK],
    ['peek', PEEK],
    ['send', SEND],
    ['status', STATUS],
    ['list', LIST],
  ])('%s에서 데몬이 안 떠 있다', async (_case, input) => {
    expect(await call(input)).toBe(
      `{"error":"peer 데몬이 안 떠 있다 (${deps.socket}). 이 도구는 데몬을 띄우지 않는다. 사용자에게 /gestalt:share daemon start로 띄울 수 있다고 알린다. 사용자가 시키지 않았으면 Bash로 띄우지 않는다."}`,
    );
  });

  it.each([
    ['ask_user', ASK],
    ['peek', PEEK],
    ['send', SEND],
    ['list', LIST],
  ])('%s를 데몬이 거절한다', async (_case, input) => {
    daemon = await startFakePeerDaemon(deps.socket, () => '{"ok":false,"error":"거절했어요"}');
    expect(await call(input)).toBe('{"error":"거절했어요"}');
  });

  it.each([
    ['ask_user', ASK],
    ['peek', PEEK],
  ])('%s에서 데몬 답이 JSON이 아니다', async (_case, input) => {
    daemon = await startFakePeerDaemon(deps.socket, () => 'nope');
    expect(await call(input)).toBe('{"error":"peer 데몬 답이 JSON이 아니에요"}');
  });

  it.each(['status', 'shares', 'watches'])('status의 %s 요청만 실패한다', async (failing) => {
    daemon = await startFakePeerDaemon(deps.socket, ({ op }) =>
      op === failing ? `{"ok":false,"error":"${op} 실패"}` : '{"ok":true,"result":[]}',
    );
    expect(await call(STATUS)).toBe(`{"error":"${failing} 실패"}`);
  });
});

describe('ges_execute review_* 실패 응답', () => {
  type Input = Parameters<typeof handleReviewPassthrough>[3];
  let store: EventStore;
  let reviewEngine: PassthroughReviewEngine;
  let executeEngine: PassthroughExecuteEngine;

  beforeEach(() => {
    store = new EventStore(join(dir, `review-${randomUUID()}.db`));
    reviewEngine = new PassthroughReviewEngine(store);
    executeEngine = new PassthroughExecuteEngine(store);
  });
  afterEach(() => store.close());

  const call = (input: Record<string, unknown>) =>
    handleReviewPassthrough(reviewEngine, executeEngine, undefined, input as Input);

  /** PR 없이 연 리뷰. 합의까지 부르면 게시 단계의 실패 자리에 닿는다 */
  function openReview(): string {
    const out = call({ action: 'review_start', changedFiles: ['a.txt'], repoRoot: dir });
    return (JSON.parse(out) as { reviewSessionId: string }).reviewSessionId;
  }

  function agree(reviewSessionId: string, mergedIssues: unknown[]): void {
    const out = call({
      action: 'review_consensus',
      reviewSessionId,
      // summary가 비면 프로젝트 메모리에 아무것도 안 쓴다
      reviewConsensus: { mergedIssues, summary: '' },
    });
    expect(JSON.parse(out)).toMatchObject({ status: 'review_passed' });
  }

  const RESULT = { issues: [], approved: true, summary: '문제 없음' };

  it.each([
    [
      '실행 세션이 없는데 latest를 고른다',
      { action: 'review_start', sessionId: 'latest' },
      '{"error":"기록된 실행 세션이 없습니다. ges_execute action=start로 실행을 시작하세요."}',
    ],
    ['모르는 action', { action: 'review_nope' }, '{"error":"Unknown review action: review_nope"}'],
    [
      'review_start에 대상이 없다',
      { action: 'review_start' },
      '{"error":"review_start requires prId (local PR), sessionId (execute session), or changedFiles + repoRoot (direct review)"}',
    ],
    [
      'review_start의 sinceSha가 sha 꼴이 아니다',
      { action: 'review_start', changedFiles: ['a.txt'], repoRoot: '/r', sinceSha: 'main' },
      '{"error":"sinceSha must be a 7-64 character hex commit sha, got: \\"main\\""}',
    ],
    [
      'review_submit에 reviewAgentName이 없다',
      { action: 'review_submit', reviewSessionId: 's1' },
      '{"error":"reviewAgentName is required for review_submit"}',
    ],
    [
      'review_submit에 reviewResult가 없다',
      { action: 'review_submit', reviewSessionId: 's1', reviewAgentName: 'a' },
      '{"error":"reviewResult is required for review_submit"}',
    ],
    [
      'review_submit이 모르는 세션을 받는다',
      {
        action: 'review_submit',
        reviewSessionId: 's1',
        reviewAgentName: 'a',
        reviewResult: RESULT,
      },
      '{"error":"Review session not found: s1"}',
    ],
    [
      'review_verify에 reviewSessionId가 없다',
      { action: 'review_verify' },
      '{"error":"reviewSessionId is required for review_verify"}',
    ],
    [
      'review_verify에 verifierOutput이 없다',
      { action: 'review_verify', reviewSessionId: 's1' },
      '{"error":"verifierOutput is required for review_verify. suggestion-verifier 응답을 그대로 넣는다. 서브에이전트가 실패했으면 돌아온 글을 그대로 넣는다."}',
    ],
    [
      'review_verify가 모르는 세션을 받는다',
      { action: 'review_verify', reviewSessionId: 's1', verifierOutput: '{}' },
      '{"error":"Review session not found: s1"}',
    ],
    [
      'review_consensus에 reviewSessionId가 없다',
      { action: 'review_consensus' },
      '{"error":"reviewSessionId is required for review_consensus"}',
    ],
    [
      'review_consensus에 reviewConsensus가 없다',
      { action: 'review_consensus', reviewSessionId: 's1' },
      '{"error":"reviewConsensus is required for review_consensus. mergedIssues와 droppedIssues는 reviewConsensus 객체 안에 넣는다. 최상위에 두면 버려진다."}',
    ],
    [
      'review_consensus가 모르는 세션을 받는다',
      { action: 'review_consensus', reviewSessionId: 's1', reviewConsensus: { mergedIssues: [] } },
      '{"error":"Review session not found: s1"}',
    ],
    [
      'review_fix에 reviewSessionId가 없다',
      { action: 'review_fix' },
      '{"error":"reviewSessionId is required for review_fix"}',
    ],
    [
      'review_fix가 모르는 세션을 받는다',
      { action: 'review_fix', reviewSessionId: 's1' },
      '{"error":"Review session not found: s1"}',
    ],
    [
      'review_publish에 reviewSessionId가 없다',
      { action: 'review_publish' },
      '{"error":"reviewSessionId is required for review_publish"}',
    ],
    [
      'review_publish가 모르는 세션을 받아 예외가 난다',
      { action: 'review_publish', reviewSessionId: 's1' },
      '{"error":"Review session not found: s1"}',
    ],
  ])('%s', (_case, input, expected) => {
    expect(call(input)).toBe(expected);
  });

  it('review_publish를 합의 전에 부른다', () => {
    const reviewSessionId = openReview();
    expect(call({ action: 'review_publish', reviewSessionId })).toBe(
      '{"error":"review_publish는 합의 결과를 옮긴다. review_consensus를 먼저 부른다"}',
    );
  });

  it('review_publish를 제안 검증 없이 부른다', () => {
    const reviewSessionId = openReview();
    const issue = {
      id: 'i1',
      severity: 'warning',
      category: 'quality',
      file: 'a.txt',
      message: 'm',
      suggestion: 's',
    };
    call({
      action: 'review_submit',
      reviewSessionId,
      reviewAgentName: 'a',
      reviewResult: { ...RESULT, issues: [issue] },
    });
    agree(reviewSessionId, [{ ...issue, reportedBy: 'a' }]);
    expect(call({ action: 'review_publish', reviewSessionId })).toBe(
      '{"error":"제안 검증(3.7단계) 기록이 없어 게시하지 않는다. 이슈 1개를 suggestion-verifier로 검증하고 그 응답을 review_verify로 넘긴 뒤 review_consensus를 다시 부른다. 서브에이전트가 실패했으면 돌아온 응답을 그대로 넘긴다. 응답이 비었으면 검증기를 한 번 다시 띄운다."}',
    );
  });

  it('PR 없이 연 리뷰를 prId 없이 게시한다', () => {
    const reviewSessionId = openReview();
    agree(reviewSessionId, []);
    expect(call({ action: 'review_publish', reviewSessionId })).toBe(
      '{"error":"prId is required for review_publish (review_start를 prId로 열었으면 생략 가능)"}',
    );
  });
});
