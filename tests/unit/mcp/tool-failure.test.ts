import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PlanRepositoryError } from '#core/core/errors.js';
import { EventStore } from '#core/events/store.js';
import { fail, failEach, flatFail, formatError } from '../../../src/mcp/tools/tool-failure.js';
import * as executeUtils from '../../../src/mcp/tools/execute/utils.js';
import { handlePeer } from '../../../src/mcp/tools/peer.js';
import { handleReviewPassthrough } from '../../../src/mcp/tools/review-passthrough.js';
import { handleBenchmarkPassthrough } from '../../../src/mcp/tools/benchmark-passthrough.js';
import { handleAgentPassthrough } from '../../../src/mcp/tools/agent-passthrough.js';
import { handleSyncKb } from '../../../src/mcp/tools/sync-kb.js';
import { handleSearchKb } from '../../../src/mcp/tools/search-kb.js';
import { handleGenerateKb } from '../../../src/mcp/tools/generate-kb.js';
import { handlePr } from '../../../src/mcp/tools/pr.js';
import { storedSpecReply } from '../../../src/mcp/tools/spec-common.js';

// 임베딩 없이 검색 실패 경로를 타게 한다
vi.mock('#code-graph/knowledge-base/search.js', () => ({
  SemanticSearchEngine: class {
    search() {
      return Promise.reject(new Error('embeddings.json not found'));
    }
  },
}));

describe('fail', () => {
  it('errors 배열에 code와 message 하나를 담는다', () => {
    expect(JSON.stringify(fail('IR_NOT_FOUND', '없다'))).toBe(
      '{"ok":false,"errors":[{"code":"IR_NOT_FOUND","message":"없다"}]}',
    );
  });

  it('extra 칸을 errors 뒤에 넣은 순서대로 붙인다', () => {
    const out = fail('SHARE_BLOCKED', '막혔다', { captureIds: ['c1'], htmlPath: '/a.html' });
    expect(JSON.stringify(out)).toBe(
      '{"ok":false,"errors":[{"code":"SHARE_BLOCKED","message":"막혔다"}],"captureIds":["c1"],"htmlPath":"/a.html"}',
    );
  });

  it('타입 검사를 피한 extra가 ok와 errors를 덮어도 앞 칸 값을 지킨다', () => {
    const out = fail('X', 'm', { ok: true, errors: 1, note: 'n' } as never);
    expect(JSON.stringify(out)).toBe(
      '{"ok":false,"errors":[{"code":"X","message":"m"}],"note":"n"}',
    );
  });
});

describe('failEach', () => {
  it('메시지마다 같은 code로 하나씩 담는다', () => {
    expect(JSON.stringify(failEach('INVALID_DIGEST', ['a', 'b']))).toBe(
      '{"ok":false,"errors":[{"code":"INVALID_DIGEST","message":"a"},{"code":"INVALID_DIGEST","message":"b"}]}',
    );
  });

  it('메시지가 없으면 빈 errors 배열을 낸다', () => {
    expect(JSON.stringify(failEach('X', []))).toBe('{"ok":false,"errors":[]}');
  });
});

describe('flatFail', () => {
  it('errors 배열 없이 code와 message를 바로 싣는다', () => {
    expect(JSON.stringify(flatFail('NOT_FOUND', '없다'))).toBe(
      '{"ok":false,"code":"NOT_FOUND","message":"없다"}',
    );
  });
});

describe('formatError', () => {
  it('기본은 두 칸 들여쓰기다', () => {
    expect(formatError('boom')).toBe('{\n  "error": "boom"\n}');
  });

  it('compact면 한 줄로 낸다', () => {
    expect(formatError('boom', { compact: true })).toBe('{"error":"boom"}');
  });

  it('extra를 error 뒤에 넣은 순서대로 붙이고 undefined 칸은 뺀다', () => {
    expect(
      formatError('boom', { compact: true, extra: { sessionId: undefined, nextStep: 'x' } }),
    ).toBe('{"error":"boom","nextStep":"x"}');
    expect(formatError('boom', { extra: { sourcePath: 's', targetPath: 't' } })).toBe(
      '{\n  "error": "boom",\n  "sourcePath": "s",\n  "targetPath": "t"\n}',
    );
  });

  it('타입 검사를 피한 extra가 error를 덮어도 message를 지킨다', () => {
    expect(formatError('m', { compact: true, extra: { error: 'z', a: 1 } as never })).toBe(
      '{"error":"m","a":1}',
    );
  });
});

describe('formatError를 다시 내보내는 자리', () => {
  it('formatPlanError는 error, sessionId, nextStep 순서의 한 줄을 낸다', () => {
    const err = new PlanRepositoryError('계획이 없다', 'plan_step');
    expect(executeUtils.formatPlanError(err, 's1')).toBe(
      JSON.stringify({ error: '계획이 없다', sessionId: 's1', nextStep: 'plan_step' }),
    );
    expect(executeUtils.formatPlanError(err)).toBe(
      JSON.stringify({ error: '계획이 없다', sessionId: undefined, nextStep: 'plan_step' }),
    );
    expect(executeUtils.formatPlanError(new Error('boom'))).toBe(
      JSON.stringify({ error: 'boom' }, null, 2),
    );
  });
});

// 인라인 JSON.stringify({ error })를 formatError로 바꾼 파일마다 한 자리씩, 바꾸기 전 리터럴과 바이트를 맞춘다
describe('formatError로 바꾼 자리의 출력', () => {
  const missing = join(tmpdir(), `gestalt-missing-${randomUUID()}`);
  const cleanup: string[] = [];
  afterEach(() => {
    for (const p of cleanup.splice(0)) rmSync(p, { recursive: true, force: true });
  });

  it('peer', async () => {
    const out = await handlePeer({ action: 'ask_user' } as Parameters<typeof handlePeer>[0]);
    expect(out).toBe(JSON.stringify({ error: 'ask_user는 question이 필요해요' }));
  });

  it('review-passthrough', () => {
    type Args = Parameters<typeof handleReviewPassthrough>;
    const out = handleReviewPassthrough(
      {} as Args[0],
      { listSessions: () => [] } as unknown as Args[1],
      undefined,
      { action: 'review_submit', prId: 'pr-1' } as Args[3],
    );
    expect(out).toBe(JSON.stringify({ error: 'reviewSessionId is required for review_submit' }));
  });

  it('benchmark-passthrough', async () => {
    const out = await handleBenchmarkPassthrough({ action: 'respond' } as Parameters<
      typeof handleBenchmarkPassthrough
    >[0]);
    expect(out).toBe(
      JSON.stringify({ error: 'benchmarkSessionId is required for respond action' }),
    );
  });

  it('benchmark-passthrough는 availableScenarios를 error 뒤 한 줄로 싣는다', async () => {
    const out = await handleBenchmarkPassthrough({ action: 'start' } as Parameters<
      typeof handleBenchmarkPassthrough
    >[0]);
    expect(out).toBe(
      '{"error":"scenario is required for start action","availableScenarios":["auth-system","dashboard","api-gateway"]}',
    );
  });

  it('agent-passthrough', () => {
    const out = handleAgentPassthrough(undefined, { action: 'list' } as Parameters<
      typeof handleAgentPassthrough
    >[1]);
    expect(out).toBe(JSON.stringify({ error: 'Agent registry not available' }));
  });

  it('agent-passthrough는 available을 error 뒤 한 줄로 싣는다', () => {
    type Args = Parameters<typeof handleAgentPassthrough>;
    const registry = { getByName: () => undefined, getAll: () => [] } as unknown as Args[0];
    const out = handleAgentPassthrough(registry, { action: 'get', name: 'x' } as Args[1]);
    expect(out).toBe('{"error":"Agent \'x\' not found","available":[]}');
  });

  it('sync-kb는 sourcePath, targetPath를 error 뒤에 두 칸 들여쓰기로 싣는다', async () => {
    const targetPath = join(tmpdir(), `gestalt-sync-${randomUUID()}`);
    cleanup.push(targetPath);
    const out = await handleSyncKb({ sourcePath: missing, targetPath }, tmpdir());
    const { error } = JSON.parse(out) as { error: string };
    expect(error).toMatch(/^ENOENT: no such file or directory/);
    expect(out).toBe(JSON.stringify({ error, sourcePath: missing, targetPath }, null, 2));
  });

  it('search-kb', async () => {
    const out = await handleSearchKb({ query: 'x', kbPath: missing }, tmpdir());
    const { error } = JSON.parse(out) as { error: string };
    expect(error).toBe('embeddings.json not found');
    expect(out).toBe(JSON.stringify({ error }, null, 2));
  });

  it('generate-kb', async () => {
    // 파일 아래 디렉터리를 만들 수 없어서 쓰기에서 실패한다
    const blocker = join(tmpdir(), `gestalt-kb-${randomUUID()}`);
    writeFileSync(blocker, '');
    cleanup.push(blocker);
    const out = await handleGenerateKb(
      { repoRoot: missing, outputPath: join(blocker, 'kb') },
      tmpdir(),
    );
    const { error } = JSON.parse(out) as { error: string };
    expect(error).toMatch(/ENOTDIR|EEXIST/);
    expect(out).toBe(JSON.stringify({ error }, null, 2));
  });

  it('pr은 kind를 error 뒤에 두 칸 들여쓰기로 싣는다', async () => {
    const other = join(tmpdir(), `gestalt-pr-${randomUUID()}`);
    mkdirSync(other, { recursive: true });
    cleanup.push(other);
    const out = await handlePr(
      { action: 'list', repoRoot: other } as Parameters<typeof handlePr>[0],
      process.cwd(),
    );
    const error =
      `repoRoot가 지금 자리와 다른 레포를 가리킨다: ${other}. ` +
      '로컬 PR 도구는 이 레포 안에서만 돈다. 워크트리와 하위 디렉토리는 그대로 쓸 수 있다';
    expect(out).toBe(JSON.stringify({ error, kind: 'invalid' }, null, 2));
  });

  it('spec-common', () => {
    const dbPath = `.gestalt-test/tool-failure-${randomUUID()}.db`;
    const store = new EventStore(dbPath);
    try {
      expect(storedSpecReply(store, 'no-such-spec')).toBe(
        JSON.stringify({
          error: '저장된 Spec을 찾지 못했어요. 보관한 Spec JSON을 사용해 주세요',
        }),
      );
    } finally {
      store.close();
      rmSync(dbPath, { force: true });
    }
  });
});
