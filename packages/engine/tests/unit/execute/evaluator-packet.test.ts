import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { normalizeAcceptanceCriteria } from '#core/core/acceptance-criteria.js';
import type { ExecuteSession } from '#core/core/types.js';
import { MAX_CHANGED_FILES, buildEvaluatorPacket } from '#engine/execute/evaluator-packet.js';
import {
  EXECUTE_EVALUATION_SYSTEM_PROMPT,
  buildContextualEvaluationPrompt,
} from '#engine/execute/prompts.js';

const REPORT = '구현한 쪽만 아는 보고 문장';
// 토큰 꼴의 문자열을 소스에 그대로 두면 비밀 값 검사에 걸린다
const TOKEN = `ghp_${'a'.repeat(36)}`;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: 'pipe' }).trim();
}

// git을 여러 번 띄우므로 부하가 걸린 머신에서는 기본 5초를 넘긴다
describe('buildEvaluatorPacket', { timeout: 30_000 }, () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'gestalt-packet-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function commit(message: string, files: Record<string, string>): string {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', message);
    return git(dir, 'rev-parse', 'HEAD');
  }

  function initRepo(): string {
    git(dir, 'init', '-q');
    git(dir, 'config', 'user.email', 'test@example.com');
    git(dir, 'config', 'user.name', 'test');
    git(dir, 'config', 'commit.gpgsign', 'false');
    return commit('init', { 'README.md': 'init\n' });
  }

  function session(head?: string | null, over: Partial<ExecuteSession> = {}): ExecuteSession {
    return {
      sessionId: 's',
      spec: {
        version: '1.0',
        goal: '인증 시스템',
        constraints: ['JWT만 쓴다'],
        acceptanceCriteria: normalizeAcceptanceCriteria([
          { criterion: '로그인한다', verifyBy: 'test', check: `T=${TOKEN} tests/login.test.ts` },
          { criterion: '빌드가 통과한다', verifyBy: 'command', check: `T=${TOKEN} pnpm build` },
          { criterion: '색이 맞다', verifyBy: 'manual', humanEye: true },
        ]),
        ontologySchema: { entities: [], relations: [] },
        gestaltAnalysis: [],
        metadata: { specId: 'x', interviewSessionId: 'i', resolutionScore: 0.9, generatedAt: '' },
      },
      executionPlan: {
        classifiedACs: [
          {
            acIndex: 0,
            acId: 'AC-1',
            acText: '로그인한다',
            classification: 'figure',
            priority: 'critical',
            reasoning: '',
          },
        ],
      },
      taskResults: [{ taskId: 't', status: 'completed', output: REPORT, artifacts: [REPORT] }],
      structuralResult: {
        commands: [
          { name: 'test', command: `T=${TOKEN} pnpm run test`, exitCode: 0, output: '빌드 로그' },
        ],
        allPassed: true,
      },
      acCheckRuns: [
        {
          acId: 'AC-2',
          run: `T=${TOKEN} pnpm build`,
          effectiveVerifyBy: 'command',
          judgedBy: 'exit-code',
          exitCode: 1,
          output: '빌드 로그',
          result: 'failed',
        },
      ],
      ...(head === undefined
        ? {}
        : { workingTreeBaseline: { repoRoot: dir, cwd: dir, head, dirty: {}, capturedAt: '' } }),
      ...over,
    } as unknown as ExecuteSession;
  }

  it('스펙과 레포 루트, 바뀐 파일, diff 명령, 구조 검사 결과를 싣는다', () => {
    const since = initRepo();
    commit('work', { 'src/로그인.ts': 'export const a = 1;\n' });
    writeFileSync(join(dir, 'new.ts'), 'export const b = 1;\n');

    const packet = buildEvaluatorPacket(session(since), dir);

    expect(packet).toMatchObject({
      goal: '인증 시스템',
      constraints: ['JWT만 쓴다'],
      repoRoot: dir,
      diffCommands: ['git status --short', `git diff ${since}`],
    });
    expect(packet.changedFiles.sort()).toEqual(['new.ts', 'src/로그인.ts']);
    expect(packet).not.toHaveProperty('omittedCount');
    expect(packet).not.toHaveProperty('changedFilesError');
    expect(packet.acceptanceCriteria).toEqual([
      {
        acIndex: 0,
        acId: 'AC-1',
        criterion: '로그인한다',
        verifyBy: 'test',
        check: 'T=ghp_*** tests/login.test.ts',
        classification: 'figure',
        priority: 'critical',
      },
      {
        acIndex: 1,
        acId: 'AC-2',
        criterion: '빌드가 통과한다',
        verifyBy: 'command',
        check: { run: 'T=ghp_*** pnpm build', judge: 'exit-code' },
      },
      { acIndex: 2, acId: 'AC-3', criterion: '색이 맞다', verifyBy: 'manual', humanEye: true },
    ]);
    expect(packet.structuralChecks).toEqual([
      { name: 'test', command: 'T=ghp_*** pnpm run test', exitCode: 0, passed: true },
    ]);
    expect(packet.acCheckRuns).toEqual([
      { acId: 'AC-2', run: 'T=ghp_*** pnpm build', exitCode: 1, status: 'FAIL (exit 1)' },
    ]);
  });

  it('구현한 쪽의 보고와 명령 출력, 파일 내용, 토큰은 싣지 않는다', () => {
    const since = initRepo();
    commit('work', { 'src/a.ts': 'export const onlyInFile = 1;\n' });

    const text = JSON.stringify(buildEvaluatorPacket(session(since), dir));

    for (const hidden of [REPORT, '빌드 로그', 'onlyInFile', TOKEN]) {
      expect(text).not.toContain(hidden);
    }
  });

  it('채점 지시는 평가 프롬프트와 같은 근거 규칙과 JSON 모양을 싣는다', () => {
    initRepo();
    const target = session();
    const { instructions } = buildEvaluatorPacket(target, dir);
    const prompt = buildContextualEvaluationPrompt(
      target.spec,
      [],
      target.structuralResult!,
      target.acCheckRuns,
      dir,
    );

    expect(instructions).toContain(EXECUTE_EVALUATION_SYSTEM_PROMPT);
    const shared = prompt.slice(prompt.indexOf('Respond with ONLY a JSON object'));
    expect(shared).toContain('- evidence: an array of items');
    expect(instructions).toContain(shared);
    for (const kind of ['code', 'test', 'command', 'note']) {
      expect(instructions).toContain(`"kind": "${kind}"`);
    }
    expect(instructions).toContain('confirmed on screen by a person');
    expect(instructions).toContain('FAIL means the AC is not satisfied');
    const waiting = 'do not set satisfied=false only because the answer is missing';
    expect(instructions).toContain(waiting);
    expect(prompt).toContain(waiting);
  });

  it('바뀐 파일이 상한을 넘으면 상한까지만 싣고 빠진 개수를 알린다', () => {
    const since = initRepo();
    const files = Object.fromEntries(
      Array.from({ length: MAX_CHANGED_FILES + 3 }, (_, i) => [`src/f${i}.ts`, `${i}\n`]),
    );
    commit('work', files);

    const packet = buildEvaluatorPacket(session(since), dir);

    expect(packet.changedFiles).toHaveLength(MAX_CHANGED_FILES);
    expect(packet.omittedCount).toBe(3);
  });

  it('기준 커밋이 없으면 HEAD와 비교하는 명령을 알린다', () => {
    initRepo();
    for (const head of [undefined, null]) {
      expect(buildEvaluatorPacket(session(head), dir).diffCommands).toEqual([
        'git status --short',
        'git diff HEAD',
      ]);
    }
  });

  it('시작 커밋 기록이 없으면 뽑힌 파일은 싣고 일부만 담겼다고 알린다', () => {
    initRepo();
    commit('work 1', { 'src/a.ts': '1\n' });
    commit('work 2', { 'src/b.ts': '1\n' });
    writeFileSync(join(dir, 'new.ts'), '1\n');

    for (const head of [undefined, null]) {
      const packet = buildEvaluatorPacket(session(head), dir);
      expect(packet.changedFiles.sort()).toEqual(['new.ts', 'src/b.ts']);
      expect(packet.changedFilesError).toContain('시작한 커밋 기록이 없어');
    }
  });

  it('토큰을 가린 명령은 command 근거로 인용하지 말라고 알린다', () => {
    const since = initRepo();
    const packet = buildEvaluatorPacket(session(since), dir);
    expect(packet.structuralChecks[0]!.command).toContain('***');
    expect(packet.instructions).toContain('*** in a command is a masked token');
  });

  it('git 레포가 아니면 목록을 비우고 사유를 싣는다', () => {
    const packet = buildEvaluatorPacket(session(), dir);
    expect(packet.changedFiles).toEqual([]);
    expect(packet.changedFilesError).toContain('not a git repository');
    expect(packet.repoRoot).toBe(dir);
  });

  it.each([
    ['그 폴더에 없는 커밋', 'a'.repeat(40), 'fatal'],
    ['커밋 해시가 아닌 값', '--output=x; rm', '커밋 해시가 아니에요'],
    ['git이 풀 수 있지만 해시가 아닌 값', 'HEAD^{/work}', '커밋 해시가 아니에요'],
  ])('기준이 %s이면 목록을 비우고 사유를 싣고 그 값을 명령에 넣지 않는다', (_, head, why) => {
    initRepo();
    commit('work', { 'src/a.ts': '1\n' });
    const packet = buildEvaluatorPacket(session(head), dir);
    expect(packet.changedFiles).toEqual([]);
    expect(packet.changedFilesError).toContain(why);
    expect(packet.diffCommands).toEqual(['git status --short', 'git diff HEAD']);
  });

  it('기준 커밋이 HEAD의 조상이 아니면 일부만 뽑지 않고 목록을 비운다', () => {
    initRepo();
    git(dir, 'checkout', '-q', '-b', 'other');
    const elsewhere = commit('other', { 'other.ts': '1\n' });
    git(dir, 'checkout', '-q', '-');
    commit('work', { 'src/a.ts': '1\n' });

    const packet = buildEvaluatorPacket(session(elsewhere), dir);

    expect(packet.changedFiles).toEqual([]);
    expect(packet.changedFilesError).toContain('조상');
  });

  it('레포 폴더를 못 정했으면 repoRoot 없이 사유를 싣는다', () => {
    const packet = buildEvaluatorPacket(session(), undefined);
    expect(packet).not.toHaveProperty('repoRoot');
    expect(packet.changedFiles).toEqual([]);
    expect(packet.changedFilesError).toContain('cwd');
  });
});
