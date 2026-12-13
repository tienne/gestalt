import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { InterviewEngine } from '#engine/interview/engine.js';
import { SpecGenerator } from '#engine/spec/generator.js';
import { TEXT_INPUT_SESSION_ID } from '#engine/spec/finalize.js';
import { ProjectMemoryStore } from '#core/memory/project-memory-store.js';
import { EventStore } from '#core/events/store.js';
import type { LLMAdapter, LLMRequest, LLMResponse } from '#core/llm/types.js';
import { handleInterview } from '../../../src/mcp/tools/interview.js';
import { handleSpec } from '../../../src/mcp/tools/spec.js';
import { handleStatus } from '../../../src/mcp/tools/status.js';

// normal 모드는 서버가 LLM을 직접 부른다. passthrough와 흐름을 합치면서 normal에 새로 붙은
// 메모리 주입, compress, 스펙의 프로젝트 메모리 기록, 텍스트 스펙을 MCP 핸들러 단에서 본다.

class ScriptedLLM implements LLMAdapter {
  readonly requests: LLMRequest[] = [];
  private readonly queue: Array<string | Promise<string>> = [];

  push(...contents: string[]): void {
    this.queue.push(...contents);
  }

  /** 다음 응답을 붙잡아 두고 돌려준 함수를 부를 때 내보낸다 */
  hold(): (content: string) => void {
    let release!: (content: string) => void;
    this.queue.push(new Promise<string>((resolve) => (release = resolve)));
    return release;
  }

  async chat(request: LLMRequest): Promise<LLMResponse> {
    this.requests.push(request);
    const next = this.queue.shift();
    if (next === undefined) throw new Error('ScriptedLLM: 준비한 응답보다 많이 불렸어요');
    const content = await next;
    return { content, usage: { inputTokens: 10, outputTokens: 10 } };
  }

  get pending(): number {
    return this.queue.length;
  }
}

const LOW_SCORE = JSON.stringify({
  goalClarity: 0.5,
  constraintClarity: 0.5,
  successCriteria: 0.5,
  priorityClarity: 0.5,
  contextClarity: 0.5,
  contradictions: [],
});

function question(text: string): string {
  return JSON.stringify({ question: text, reasoning: 'mock' });
}

function specJson(goal: string): string {
  return JSON.stringify({
    goal,
    constraints: ['TypeScript'],
    acceptanceCriteria: ['결제가 끝나면 영수증을 보여준다'],
    ontologySchema: {
      entities: [{ name: 'Payment', description: '결제', attributes: ['amount'] }],
      relations: [],
    },
    gestaltAnalysis: [{ principle: 'closure', finding: '목표가 분명하다', confidence: 0.9 }],
  });
}

describe('normal 모드 인터뷰에서 스펙까지', () => {
  let store: EventStore;
  let dbPath: string;
  let projectDir: string;
  let originalCwd: string;
  let llm: ScriptedLLM;
  let engine: InterviewEngine;
  let generator: SpecGenerator;

  beforeEach(() => {
    dbPath = `.gestalt-test/normal-flow-${randomUUID()}.db`;
    store = new EventStore(dbPath);
    // chdir 없이 핸들러에 넘긴 cwd만으로 임시 프로젝트의 메모리를 쓰는지 본다
    originalCwd = process.cwd();
    projectDir = mkdtempSync(join(tmpdir(), 'gestalt-normal-flow-'));
    writeFileSync(join(projectDir, 'package.json'), '{"name":"normal-flow"}');
    llm = new ScriptedLLM();
    engine = new InterviewEngine(llm, store);
    generator = new SpecGenerator(llm, store);
  });

  afterEach(() => {
    store.close();
    rmSync(projectDir, { recursive: true, force: true });
    for (const suffix of ['', '-wal', '-shm']) {
      const path = join(originalCwd, dbPath + suffix);
      if (existsSync(path)) rmSync(path);
    }
  });

  function readMemory() {
    return JSON.parse(readFileSync(join(projectDir, '.gestalt/memory.json'), 'utf8')) as {
      specHistory: Array<{ specId: string; interviewSessionId?: string; sourceType: string }>;
      compressedContexts?: Array<{ sessionId: string; summary: string }>;
    };
  }

  it('메모리를 주입해 시작하고 compress와 스펙 기록까지 이어진다', async () => {
    new ProjectMemoryStore(projectDir).addSpec({
      specId: 'prior-spec',
      goal: '지난번에 만든 정기 결제 모듈',
      createdAt: '2026-12-01T00:00:00.000Z',
      sourceType: 'interview',
    });

    llm.push(question('결제 수단은 무엇인가요?'));
    const started = JSON.parse(
      await handleInterview(engine, { action: 'start', topic: '결제 모듈', cwd: projectDir }),
    );
    expect(started.status).toBe('started');
    expect(started.memoryInjected).toBe(true);
    expect(started.priorContext.recentSpecs[0].goal).toBe('지난번에 만든 정기 결제 모듈');
    expect(llm.requests[0]!.system).toContain('## Prior Project Context');
    expect(llm.requests[0]!.system).toContain('지난번에 만든 정기 결제 모듈');

    const sessionId: string = started.sessionId;
    let last: Record<string, unknown> = {};
    // 답한 라운드가 다섯을 넘으면 앞 라운드를 압축할 차례가 된다
    for (let i = 1; i <= 6; i++) {
      llm.push(LOW_SCORE, question(`다음 질문 ${i}`));
      last = JSON.parse(
        await handleInterview(engine, {
          action: 'respond',
          sessionId,
          response: `답변 ${i}`,
        }),
      );
      expect(last.status).toBe('in_progress');
      if (i < 6) expect(last.needsCompression).toBeUndefined();
    }
    expect(last.needsCompression).toBe(true);

    llm.push(JSON.stringify({ summary: '카드 결제만 지원하고 환불은 범위 밖이다' }));
    const compressed = JSON.parse(
      await handleInterview(engine, { action: 'compress', sessionId, cwd: projectDir }),
    );
    expect(compressed).toMatchObject({ status: 'compressed', sessionId, roundsCompressed: 3 });
    expect(engine.getSession(sessionId).compressedContext?.summary).toBe(
      '카드 결제만 지원하고 환불은 범위 밖이다',
    );
    expect(readMemory().compressedContexts).toEqual([
      expect.objectContaining({ sessionId, summary: '카드 결제만 지원하고 환불은 범위 밖이다' }),
    ]);

    // 다시 압축할 때는 앞서 남긴 요약을 이어받아 요약한다
    llm.push(LOW_SCORE, question('다음 질문 7'));
    await handleInterview(engine, { action: 'respond', sessionId, response: '답변 7' });
    llm.push(JSON.stringify({ summary: '카드 결제만, 환불 제외, 영수증 필수' }));
    const again = JSON.parse(
      await handleInterview(engine, { action: 'compress', sessionId, cwd: projectDir }),
    );
    expect(again.roundsCompressed).toBe(4);
    expect(JSON.stringify(llm.requests.at(-1)!.messages)).toContain(
      '카드 결제만 지원하고 환불은 범위 밖이다',
    );

    const completed = JSON.parse(
      await handleInterview(engine, { action: 'complete', sessionId, force: true }),
    );
    expect(completed.status).toBe('completed');

    // normal 진입점의 ges_status도 spec 스킬이 읽는 forcedComplete를 싣는다
    const status = JSON.parse(handleStatus(engine, { sessionId }, store));
    expect(status.session).toMatchObject({ sessionId, status: 'completed', forcedComplete: true });

    llm.push(specJson('카드 결제 모듈'));
    const spec = JSON.parse(
      await handleSpec(engine, generator, { sessionId, force: true, cwd: projectDir }, store),
    );
    expect(spec.status).toBe('generated');
    expect(spec.spec.goal).toBe('카드 결제 모듈');

    const history = readMemory().specHistory;
    expect(history.map((h) => h.specId)).toEqual(['prior-spec', spec.spec.metadata.specId]);
    expect(history[1]).toMatchObject({ interviewSessionId: sessionId, sourceType: 'interview' });
    expect(llm.pending).toBe(0);
  });

  it('요약을 기다리는 사이 들어온 응답은 압축 라운드 수에 넣지 않는다', async () => {
    llm.push(question('첫 질문'));
    const started = await engine.start('결제 모듈');
    if (!started.ok) throw started.error;
    const sessionId = started.value.session.sessionId;
    for (let i = 1; i <= 6; i++) {
      llm.push(LOW_SCORE, question(`다음 질문 ${i}`));
      const res = await engine.respond(sessionId, `답변 ${i}`);
      if (!res.ok) throw res.error;
    }

    const release = llm.hold();
    const compressing = engine.compress(sessionId);
    // 요약 프롬프트에는 답한 라운드 여섯 가운데 앞의 셋만 들어갔다
    llm.push(LOW_SCORE, question('다음 질문 7'));
    const seventh = await engine.respond(sessionId, '답변 7');
    if (!seventh.ok) throw seventh.error;
    release(JSON.stringify({ summary: '1~3라운드 요약' }));

    const compressed = await compressing;
    if (!compressed.ok) throw compressed.error;
    expect(compressed.value.roundsCompressed).toBe(3);
    expect(engine.getSession(sessionId).compressedContext?.roundsCompressed).toBe(3);
  });

  it('compress에 요약을 넘기면 LLM을 부르지 않고 그대로 남긴다', async () => {
    llm.push(question('첫 질문'));
    const started = JSON.parse(
      await handleInterview(engine, { action: 'start', topic: '알림', cwd: projectDir }),
    );
    expect(started.memoryInjected).toBe(false);
    expect(started.priorContext).toBeUndefined();

    const calls = llm.requests.length;
    const compressed = JSON.parse(
      await handleInterview(engine, {
        action: 'compress',
        sessionId: started.sessionId,
        compressedSummary: '직접 쓴 요약',
        cwd: projectDir,
      }),
    );
    expect(compressed).toMatchObject({ status: 'compressed', roundsCompressed: 0 });
    expect(llm.requests.length).toBe(calls);
    expect(engine.getSession(started.sessionId).compressedContext?.summary).toBe('직접 쓴 요약');
  });

  it('compress에 넘긴 요약이 공백뿐이면 LLM이 요약한다', async () => {
    llm.push(question('첫 질문'));
    const started = JSON.parse(
      await handleInterview(engine, { action: 'start', topic: '알림', cwd: projectDir }),
    );

    llm.push(JSON.stringify({ summary: 'LLM이 만든 요약' }));
    const compressed = JSON.parse(
      await handleInterview(engine, {
        action: 'compress',
        sessionId: started.sessionId,
        compressedSummary: '   ',
        cwd: projectDir,
      }),
    );
    expect(compressed.status).toBe('compressed');
    expect(engine.getSession(started.sessionId).compressedContext?.summary).toBe('LLM이 만든 요약');
    expect(llm.pending).toBe(0);
  });

  it('LLM 요약이 비면 compress가 에러를 돌려준다', async () => {
    llm.push(question('첫 질문'));
    const started = JSON.parse(
      await handleInterview(engine, { action: 'start', topic: '알림', cwd: projectDir }),
    );

    llm.push('   ');
    const result = JSON.parse(
      await handleInterview(engine, { action: 'compress', sessionId: started.sessionId }),
    );
    expect(result.error).toContain('empty summary');
    expect(engine.getSession(started.sessionId).compressedContext).toBeUndefined();
  });

  it('text만 넘기면 인터뷰 없이 스펙을 만들고 프로젝트 메모리에 남긴다', async () => {
    llm.push(specJson('JWT 로그인'));
    const result = JSON.parse(
      await handleSpec(
        engine,
        generator,
        { text: 'JWT로 로그인하는 인증 서버', template: 'rest-api', force: false, cwd: projectDir },
        store,
      ),
    );

    expect(result.status).toBe('generated');
    expect(result.spec.goal).toBe('JWT 로그인');
    expect(result.spec.metadata.interviewSessionId).toBe(TEXT_INPUT_SESSION_ID);
    expect(llm.requests[0]!.messages[0]!.content).toContain('JWT로 로그인하는 인증 서버');

    expect(readMemory().specHistory).toEqual([
      expect.objectContaining({ specId: result.spec.metadata.specId, sourceType: 'text' }),
    ]);
  });

  it('sessionId도 text도 없으면 에러를 돌려준다', async () => {
    const result = JSON.parse(await handleSpec(engine, generator, { force: false }, store));
    expect(result.error).toBe('sessionId or text is required');
  });
});
