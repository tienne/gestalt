/**
 * 컨덕터 세션의 파일 편집 차단 — PreToolUse 훅(scripts/conductor-write-guard-hook.sh), allow-edits 명령,
 * tick이 차단을 되살리는 연결.
 */
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  conductorAllowEditsCommand,
  conductorTickCommand,
  conductorWaitCommand,
} from '../../../src/cli/commands/conductor.js';
import { recordHandoff, registerSession } from '#conductor/conductor/handoff.js';
import { supersedeOthers } from '#conductor/conductor/session-owner.js';

const SCRIPT = resolve('scripts/conductor-write-guard-hook.sh');
const PASS = { status: 0, stdout: '' };

let base: string;
let home: string;
let repo: string;
let state: string;
let sid: string;
let fakeBin: string;
let nodeMarker: string;

/**
 * /tmp와 TMPDIR은 허용 자리라 거기서는 거절을 못 본다. 이 레포 안에서는 심링크가 가리키는 자리도 레포
 * 안이라 통과를 못 본다. 둘 다 아닌 /var/tmp에 만들고 경로에 공백과 한글을 섞는다
 */
beforeEach(() => {
  base = mkdtempSync('/var/tmp/gestalt write guard 편집-');
  home = join(base, 'home');
  repo = join(base, 'repo');
  state = join(home, '.gestalt', 'conductor');
  sid = randomUUID();
  fakeBin = join(base, 'bin');
  nodeMarker = join(base, 'node-ran');
  for (const d of [fakeBin, join(repo, '.git'), join(repo, 'src'), join(base, 'tmp')])
    mkdirSync(d, { recursive: true });
  writeFileSync(join(fakeBin, 'node'), `#!/bin/sh\ntouch "${nodeMarker}"\n`, { mode: 0o755 });
  writeFileSync(join(repo, 'src', 'a.ts'), '');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(base, { recursive: true, force: true });
});

function runHook(input: string, env: Record<string, string> = {}, shell?: string) {
  const r = spawnSync(shell ?? SCRIPT, shell ? [SCRIPT] : [], {
    input,
    encoding: 'utf-8',
    timeout: 10_000,
    env: {
      PATH: `${fakeBin}:${process.env['PATH'] ?? ''}`,
      HOME: home,
      TMPDIR: join(base, 'tmp'),
      ...env,
    },
  });
  return { status: r.status, stdout: r.stdout };
}

function payload(
  file: string,
  extra: Record<string, unknown> = {},
  tool = 'Edit',
  key = 'file_path',
): string {
  return JSON.stringify({
    session_id: sid,
    transcript_path: '/t.jsonl',
    cwd: repo,
    hook_event_name: 'PreToolUse',
    tool_name: tool,
    tool_input: { [key]: file },
    ...extra,
  });
}

const edit = (file: string, env: Record<string, string> = {}) => runHook(payload(file), env);
const register = (id = sid, dir = state) => registerSession(dir, id, repo, new Date());

function expectDenied(r: { status: number | null; stdout: string }): void {
  expect(r.status).toBe(0);
  const out = JSON.parse(r.stdout) as {
    hookSpecificOutput: Record<string, string>;
  };
  expect(out.hookSpecificOutput).toMatchObject({
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
  });
  const reason = out.hookSpecificOutput['permissionDecisionReason']!;
  expect(reason).toContain('gestalt conductor order add');
  expect(reason).toContain('gestalt conductor allow-edits');
  expect(reason).toContain('사용자가 이 세션에서 직접 고치라고 말했을 때만');
}

describe('conductor-write-guard-hook.sh', () => {
  it('등록된 세션의 편집 도구를 거절하고 등록 안 된 세션은 통과시킨다. Node는 안 띄운다', () => {
    const file = join(repo, 'src', 'a.ts');
    // 컨덕터를 안 돌린 사용자: sessions 디렉토리가 없다
    expect(edit(file)).toEqual(PASS);
    register(randomUUID());
    expect(edit(file)).toEqual(PASS);

    register();
    for (const tool of ['Edit', 'Write', 'MultiEdit'])
      expectDenied(runHook(payload(file, {}, tool)));
    expectDenied(runHook(payload(join(repo, 'n.ipynb'), {}, 'NotebookEdit', 'notebook_path')));
    expect(runHook(payload(file, {}, 'Read'))).toEqual(PASS);
    expect(existsSync(nodeMarker)).toBe(false);
  });

  it('상태가 없으면 stdin을 안 읽고 끝난다', () => {
    const r = spawnSync('/bin/bash', ['-c', `{ "${SCRIPT}"; cat; } <<<rest`], {
      encoding: 'utf-8',
      env: { PATH: process.env['PATH'] ?? '', HOME: home },
    });
    expect(r.stdout).toBe('rest\n');
  });

  it('gestalt 홈, 상태 저장소, 임시 폴더, 스크래치 폴더, 자동 메모리에는 쓸 수 있다', () => {
    register();
    const claude = join(base, 'claude 설정');
    mkdirSync(claude, { recursive: true });
    writeFileSync(
      join(claude, 'settings.json'),
      JSON.stringify({ autoMemoryDirectory: join(base, 'my-memory') }),
    );
    const env = {
      CLAUDE_CONFIG_DIR: claude,
      ORCA_CHAT_SCRATCH_DIR: join(base, 'scratch'),
      CLAUDE_CODE_TMPDIR: join(base, 'cc-tmp'),
      CLAUDE_JOB_DIR: join(base, 'job'),
    };
    mkdirSync(join(claude, 'projects'), { recursive: true });
    mkdirSync(join(home, '.claude', 'projects'), { recursive: true });
    writeFileSync(
      join(home, '.claude', 'settings.json'),
      JSON.stringify({ autoMemoryDirectory: '~/mem' }),
    );
    for (const file of [
      join(home, '.gestalt', 'handoffs', '새 폴더', 'brief.md'),
      join(state, 'context', 'acme', 'app.md'),
      join(base, 'tmp', 'x', 'order.md'),
      '/tmp/gestalt-write-guard/order.md',
      join(base, 'scratch', 'a.html'),
      join(base, 'cc-tmp', 'a.md'),
      join(base, 'job', 'tmp', 'a.md'),
      join(claude, 'projects', '-work-app', 'memory', 'MEMORY.md'),
      join(home, '.claude', 'projects', '-work-app', 'memory', 'MEMORY.md'),
      join(base, 'my-memory', 'a.md'),
      join(home, 'mem', 'a.md'),
    ])
      expect(edit(file, env), file).toEqual(PASS);
    expect(
      runHook(payload(join(base, 'tmp', 'n.ipynb'), {}, 'NotebookEdit', 'notebook_path')),
    ).toEqual(PASS);
    const scratchpad = { scratchpad_dir: join(base, 'pad') };
    expect(runHook(payload(join(base, 'pad', 'a.md'), scratchpad))).toEqual(PASS);

    for (const file of [
      join(claude, 'settings.json'),
      join(claude, 'projects', '-work-app', 'a.md'),
      join(claude, 'projects', '-work-app', 'sessions', 'a.md'),
      join(repo, 'memory', 'a.md'),
      join(home, '.gestalt-other', 'a.md'),
      join(base, 'job', 'a.md'),
      home,
    ])
      expectDenied(edit(file, env));
  });

  it('Claude 설정 디렉토리에서는 계획 폴더만 열고 나머지 설정 파일은 거절한다', () => {
    register();
    const claude = join(base, 'claude 설정');
    const homeClaude = join(home, '.claude');
    const dirs: [string, Record<string, string>][] = [
      [homeClaude, {}],
      [claude, { CLAUDE_CONFIG_DIR: claude }],
    ];
    for (const [dir, env] of dirs) {
      expect(edit(join(dir, 'plans', 'a.md'), env), dir).toEqual(PASS);
      mkdirSync(join(dir, 'plans'), { recursive: true });
      expect(edit(join(dir, 'plans', 'a.md'), env), dir).toEqual(PASS);
      symlinkSync(join(repo, 'src'), join(dir, 'plans', 'lk'));
      for (const file of [
        'settings.json',
        'CLAUDE.md',
        join('skills', 'x', 'SKILL.md'),
        join('plans', 'lk', 'a.ts'),
      ])
        expectDenied(edit(join(dir, file), env));
    }
    // CLAUDE_CONFIG_DIR이 없으면 그 폴더는 설정 디렉토리가 아니다
    expectDenied(edit(join(claude, 'plans', 'a.md')));
    expectDenied(edit(join(repo, 'plans', 'a.md')));

    const env = { CLAUDE_CONFIG_DIR: claude };
    rmSync(join(claude, 'plans'), { recursive: true });
    symlinkSync(join(homeClaude, 'plans'), join(claude, 'plans'));
    expect(edit(join(claude, 'plans', 'a.md'), env)).toEqual(PASS);
    // 다른 규칙으로는 안 열리는 폴더를 가리켜야 링크를 따라간 결과인지 알 수 있다
    rmSync(join(claude, 'plans'));
    mkdirSync(join(base, 'shared-plans'));
    symlinkSync(join(base, 'shared-plans'), join(claude, 'plans'));
    expect(edit(join(claude, 'plans', 'a.md'), env)).toEqual(PASS);
    for (const target of [repo, join(repo, 'src')]) {
      rmSync(join(claude, 'plans'));
      symlinkSync(target, join(claude, 'plans'));
      expectDenied(edit(join(claude, 'plans', 'a.ts'), env));
    }
  });

  it('메모리와 스크래치 폴더 자체가 심링크면 쓸 수 있고 레포를 가리키거나 그 안의 심링크를 거치면 거절한다', () => {
    register();
    const project = join(home, '.claude', 'projects', 'p');
    const memory = join(project, 'memory');
    mkdirSync(project, { recursive: true });
    mkdirSync(join(base, 'shared'));
    symlinkSync(join(repo, 'src'), join(base, 'shared', 'lk'));
    symlinkSync(join(base, 'shared'), memory);
    expect(edit(join(memory, 'a.md'))).toEqual(PASS);
    expect(edit(join(memory, '새 폴더', 'a.md'))).toEqual(PASS);
    expectDenied(edit(join(memory, 'lk', 'a.ts')));
    for (const target of [repo, join(repo, 'src')]) {
      rmSync(memory);
      symlinkSync(target, memory);
      expectDenied(edit(join(memory, 'a.ts')));
    }
    rmSync(memory);
    mkdirSync(memory);
    symlinkSync(join(repo, 'src'), join(memory, 'lk'));
    expectDenied(edit(join(memory, 'lk', 'a.ts')));

    // 아직 안 만든 스크래치 폴더의 앞쪽 경로에 심링크가 있는 경우
    mkdirSync(join(base, 'real'));
    symlinkSync(join(base, 'real'), join(base, 'sym'));
    const env = {
      ORCA_CHAT_SCRATCH_DIR: join(base, 'sym', 'scratch'),
      CLAUDE_JOB_DIR: join(base, 'sym', 'job'),
    };
    expect(edit(join(base, 'sym', 'scratch', 'a.md'), env)).toEqual(PASS);
    expect(edit(join(base, 'sym', 'job', 'tmp', 'a.md'), env)).toEqual(PASS);
    expectDenied(edit(join(base, 'sym', 'a.md'), env));
    symlinkSync(join(base, 'shared'), join(base, 'pad'));
    const pad = { ORCA_CHAT_SCRATCH_DIR: join(base, 'pad') };
    expect(edit(join(base, 'pad', 'a.md'), pad)).toEqual(PASS);
    expectDenied(edit(join(base, 'pad', 'lk', 'a.ts'), pad));
  });

  it('autoMemoryDirectory가 심링크면 레포 밖을 가리킬 때만 쓸 수 있다', () => {
    register();
    const link = join(base, 'my-memory');
    mkdirSync(join(home, '.claude'), { recursive: true });
    mkdirSync(join(base, 'shared'));
    symlinkSync(join(base, 'shared'), link);
    for (const setting of [link, `${link}/`, `${link}//`, `${link}/.`]) {
      writeFileSync(
        join(home, '.claude', 'settings.json'),
        JSON.stringify({ autoMemoryDirectory: setting }),
      );
      rmSync(link);
      symlinkSync(join(base, 'shared'), link);
      expect(edit(join(link, 'a.md')), setting).toEqual(PASS);
      for (const target of [repo, join(repo, 'src')]) {
        rmSync(link);
        symlinkSync(target, link);
        expectDenied(edit(join(link, 'a.ts')));
        expectDenied(edit(join(repo, 'src', 'a.ts')));
      }
    }
  });

  it('GESTALT_HOME 아래 상태 저장소에 등록한 세션도 막는다', () => {
    register(sid, join(base, 'gh', '.gestalt', 'conductor'));
    expectDenied(edit(join(repo, 'src', 'a.ts'), { GESTALT_HOME: join(base, 'gh') }));
  });

  it('..이나 심링크로 허용 폴더를 빌려도, 허용 폴더 안의 레포 체크아웃이어도 거절한다', () => {
    register();
    const gh = join(home, '.gestalt');
    symlinkSync(repo, join(gh, 'link-dir'));
    symlinkSync(join(repo, 'src'), join(gh, 'link-src'));
    symlinkSync(join(repo, 'src', 'a.ts'), join(gh, 'link-file.ts'));
    symlinkSync(join(repo, 'missing'), join(gh, 'dangling'));
    const worktree = join(state, 'worktrees', 'o-1');
    mkdirSync(join(worktree, 'src'), { recursive: true });
    writeFileSync(join(worktree, '.git'), 'gitdir: /x\n');
    for (const file of [
      `${gh}/../../repo/src/a.ts`,
      `${gh}/none/../../../repo/src/a.ts`,
      join(gh, 'link-dir', 'src', 'a.ts'),
      join(gh, 'link-dir', 'new', 'b.ts'),
      join(gh, 'link-src', 'a.ts'),
      join(gh, 'link-src', 'new', 'b.ts'),
      join(gh, 'link-file.ts'),
      join(gh, 'dangling', 'b.ts'),
      join(worktree, 'src', 'new', 'b.ts'),
      join(worktree, '.git'),
    ])
      expectDenied(edit(file));
    // 레포 쪽에서 허용 폴더를 가리키는 심링크는 실제로 고쳐지는 자리가 허용 폴더다
    symlinkSync(join(base, 'tmp'), join(repo, 'tmp-link'));
    expect(edit(join(repo, 'tmp-link', 'a.md'))).toEqual(PASS);
  });

  it('없는 폴더의 새 파일도 레포 안이면 거절한다', () => {
    register();
    expectDenied(edit(join(repo, '새 폴더', '깊은 곳', 'b.ts')));
    expectDenied(edit('/no-such-root-gestalt/b.ts'));
  });

  it('인계했거나 넘겨받힌 세션과 서브에이전트는 안 막는다', () => {
    const file = join(repo, 'src', 'a.ts');
    register();
    expectDenied(edit(file));
    expect(runHook(payload(file, { agent_id: 'a1', agent_type: 'Explore' }))).toEqual(PASS);
    // `claude --agent`로 연 메인 세션에는 agent_type만 있다
    expectDenied(runHook(payload(file, { agent_type: 'reviewer' })));
    // 파일 내용에 적힌 agent_id는 서브에이전트 표시가 아니다
    expectDenied(
      runHook(payload(file, { tool_input: { content: '{"agent_id": "a1"}', file_path: file } })),
    );

    recordHandoff(state, sid, { at: 'x', file: 'f', launched: false, detail: '' });
    expect(edit(file)).toEqual(PASS);

    sid = randomUUID();
    register();
    expectDenied(edit(file));
    supersedeOthers(state, randomUUID(), new Date());
    expect(edit(file)).toEqual(PASS);
  });

  it('깨진 입력은 통과시키고 등록된 세션의 경로만 못 읽으면 거절한다', () => {
    register();
    const file = join(repo, 'src', 'a.ts');
    for (const input of [
      '',
      'not json',
      payload(file).slice(0, -3),
      payload(file, { session_id: '../x' }),
      payload(file, { session_id: undefined }),
      payload(file, { tool_name: undefined }),
    ])
      expect(runHook(input), input).toEqual(PASS);

    expectDenied(edit(join(base, 'tmp', 'a"b.md')));
    expectDenied(edit('src/a.ts'));
    expectDenied(runHook(payload(file, { tool_input: {} })));
  });

  it('conductor.json의 stateDir에 등록한 세션도 막고 그 자리에는 쓸 수 있다', () => {
    const custom = join(base, '상태 저장소');
    mkdirSync(join(home, '.gestalt'), { recursive: true });
    writeFileSync(
      join(home, '.gestalt', 'conductor.json'),
      JSON.stringify({ stateDir: custom }, null, 2),
    );
    register(sid, custom);
    expectDenied(edit(join(repo, 'src', 'a.ts')));
    expect(edit(join(custom, 'context', 'a.md'))).toEqual(PASS);
  });

  it('환경변수나 conductor.json으로 끄고 환경변수가 우선한다', () => {
    register();
    const file = join(repo, 'src', 'a.ts');
    for (const v of ['0', ' False ']) {
      expect(edit(file, { GESTALT_CONDUCTOR_WRITE_GUARD: v })).toEqual(PASS);
    }
    writeFileSync(join(home, '.gestalt', 'conductor.json'), '{ "writeGuard" : false }');
    expect(edit(file)).toEqual(PASS);
    expect(edit(file, { GESTALT_CONDUCTOR_STATE_DIR: state })).toEqual(PASS);
    expectDenied(edit(file, { GESTALT_CONDUCTOR_WRITE_GUARD: '1' }));
    writeFileSync(join(home, '.gestalt', 'conductor.json'), '{ "writeGuard": true }');
    expectDenied(edit(file));
  });

  it('macOS 기본 bash와 C 로캘에서도 큰 입력과 한글 경로를 가린다', () => {
    register();
    const content = '한글 "따옴표"\n\\ '.repeat(10_000);
    for (const env of [{ LC_ALL: 'C' }, {}] as Record<string, string>[]) {
      const write = (file: string) =>
        runHook(
          payload(file, { tool_input: { content, file_path: file } }, 'Write'),
          env,
          '/bin/bash',
        );
      expectDenied(write(join(repo, '새 파일.md')));
      expect(write(join(base, 'tmp', '새 파일.md'))).toEqual(PASS);
    }
  });

  it('hooks.json이 편집 도구에 이 훅을 건다', () => {
    const hooks = JSON.parse(readFileSync('hooks/hooks.json', 'utf-8')) as {
      hooks: { PreToolUse: { matcher: string; hooks: { command: string }[] }[] };
    };
    const entry = hooks.hooks.PreToolUse.find((h) =>
      h.hooks.some((x) => x.command.endsWith('/scripts/conductor-write-guard-hook.sh')),
    );
    expect(entry?.matcher).toBe('Edit|Write|MultiEdit|NotebookEdit');
  });
});

describe('conductor allow-edits', () => {
  function stub(): string[] {
    vi.stubEnv('HOME', home);
    vi.stubEnv('GESTALT_HOME', '');
    vi.stubEnv('GESTALT_CONDUCTOR_STATE_DIR', '');
    vi.stubEnv('CLAUDE_CONFIG_DIR', join(base, 'claude'));
    vi.stubEnv('CLAUDE_CODE_SESSION_ID', sid);
    vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', '');
    // tick이 실제 오르카 탭 이름을 바꾸지 않게 실패하는 가짜로 돌린다
    writeFileSync(join(fakeBin, 'orca'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    vi.stubEnv('ORCA_CLI_COMMAND', join(fakeBin, 'orca'));
    vi.stubEnv('ORCA_AGENT_SESSION_ID', undefined);
    vi.stubEnv('ORCA_AGENT_SESSION_TOOL_TOKEN', undefined);
    vi.stubEnv('ORCA_TERMINAL_HANDLE', '');
    const out: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((l: string) => void out.push(l));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    return out;
  }
  const guarded = () => edit(join(repo, 'src', 'a.ts'));

  it('지금 세션의 차단만 풀고 등록은 남긴다. tick을 새로 부르면 다시 막힌다', async () => {
    const other = randomUUID();
    register();
    register(other);
    const out = stub();
    expectDenied(guarded());
    conductorAllowEditsCommand({ stateDir: state, json: true });
    expect(JSON.parse(out.at(-1)!)).toEqual({ sessionId: sid, wasGuarded: true });
    expect(guarded()).toEqual(PASS);
    expect(existsSync(join(state, 'sessions', sid, 'session.json'))).toBe(true);
    expectDenied(runHook(payload(join(repo, 'src', 'a.ts'), { session_id: other })));

    await conductorTickCommand({
      stateDir: state,
      json: true,
      force: true,
      queue: false,
      prWatch: false,
    });
    expectDenied(guarded());
  });

  it('등록 안 된 세션이면 아무것도 안 쓰고 막혀 있지 않다고 알린다', () => {
    const out = stub();
    conductorAllowEditsCommand({ stateDir: state, json: true });
    expect(JSON.parse(out.at(-1)!)).toEqual({ sessionId: sid, wasGuarded: false });
    expect(existsSync(join(state, 'sessions', sid))).toBe(false);
  });

  it.each([
    [
      '인계를 마친',
      () => recordHandoff(state, sid, { at: 'x', file: 'f', launched: false, detail: '' }),
    ],
    ['다른 세션이 넘겨받은', () => supersedeOthers(state, randomUUID(), new Date())],
  ])('%s 세션이면 표시 파일을 안 쓴다', (_name, release) => {
    const out = stub();
    register();
    release();
    conductorAllowEditsCommand({ stateDir: state, json: true });
    expect(JSON.parse(out.at(-1)!)).toEqual({ sessionId: sid, wasGuarded: false });
    expect(existsSync(join(state, 'sessions', sid, 'edits-allowed'))).toBe(false);
  });

  it('떠 있는 wait가 안에서 돌리는 tick은 풀어 둔 차단을 되살리지 않는다', async () => {
    register();
    stub();
    let clock = Date.now();
    let sleeps = 0;
    const seen: boolean[] = [];
    await conductorWaitCommand(
      { stateDir: state, json: true, maxWaitSec: 1500, queue: false, prWatch: false },
      {
        archiveSettleMs: 5,
        now: () => clock,
        sleep: async (ms) => {
          if (++sleeps === 1) conductorAllowEditsCommand({ stateDir: state, json: true });
          else seen.push(existsSync(join(state, 'sessions', sid, 'edits-allowed')));
          clock += ms;
        },
      },
    );
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).not.toContain(false);
    expect(guarded()).toEqual(PASS);
  });
});
