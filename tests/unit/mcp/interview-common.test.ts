import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { EventStore } from '#core/events/store.js';
import { AgentRegistry } from '#engine/agent/registry.js';
import { PassthroughEngine } from '#engine/interview/passthrough-engine.js';

const { log } = vi.hoisted(() => ({ log: vi.fn() }));
vi.mock('#core/core/log.js', () => ({ log }));

const { rememberCompression } = await import('../../../src/mcp/tools/interview-common.js');
const { handleInterviewPassthrough } =
  await import('../../../src/mcp/tools/interview-passthrough.js');

describe('rememberCompression', () => {
  it('메모리 기록이 던져도 예외 없이 끝나고 로그를 남긴다', () => {
    const addCompressedContext = vi.fn(() => {
      throw new Error('disk full');
    });

    expect(() => rememberCompression('session-1', '요약', { addCompressedContext })).not.toThrow();
    expect(addCompressedContext).toHaveBeenCalledWith('session-1', '요약');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('disk full'));
  });
});

describe('passthrough compress', () => {
  let store: EventStore;
  let engine: PassthroughEngine;
  let dbPath: string;
  let cwd: string;

  beforeEach(() => {
    dbPath = `.gestalt-test/interview-common-${randomUUID()}.db`;
    store = new EventStore(dbPath);
    const registry = new AgentRegistry('plugin/agents');
    registry.loadAll();
    engine = new PassthroughEngine(store, registry);
    // package.json을 두면 ProjectMemoryStore가 레포 루트를 여기서 찾는다
    cwd = `.gestalt-test/interview-common-cwd-${randomUUID()}`;
    mkdirSync(cwd, { recursive: true });
    writeFileSync(`${cwd}/package.json`, '{}');
  });

  afterEach(() => {
    store.close();
    rmSync(cwd, { recursive: true, force: true });
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix);
    }
  });

  async function startSession(): Promise<string> {
    const started = JSON.parse(
      await handleInterviewPassthrough(engine, { action: 'start', topic: '알림', cwd }),
    );
    return started.sessionId;
  }

  it('공백뿐인 요약은 요약이 없는 것으로 보고 프롬프트를 돌려준다', async () => {
    const sessionId = await startSession();
    const result = JSON.parse(
      await handleInterviewPassthrough(engine, {
        action: 'compress',
        sessionId,
        compressedSummary: '   ',
        cwd,
      }),
    );
    expect(result.status).toBe('compressing');
    expect(engine.getSession(sessionId).compressedContext).toBeUndefined();
  });

  it('요약을 넘긴 cwd의 프로젝트 메모리에 남긴다', async () => {
    const sessionId = await startSession();
    const result = JSON.parse(
      await handleInterviewPassthrough(engine, {
        action: 'compress',
        sessionId,
        compressedSummary: '  직접 쓴 요약  ',
        cwd,
      }),
    );
    expect(result.status).toBe('compressed');
    expect(engine.getSession(sessionId).compressedContext?.summary).toBe('직접 쓴 요약');
    const memory = JSON.parse(readFileSync(join(cwd, '.gestalt/memory.json'), 'utf8'));
    expect(memory.compressedContexts).toEqual([
      expect.objectContaining({ sessionId, summary: '직접 쓴 요약' }),
    ]);
  });
});
