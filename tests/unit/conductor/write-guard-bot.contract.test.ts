/**
 * Orca 봇 채팅의 파일 편집 차단 — Codex apply_patch와 Claude Code 편집 도구, 봇 채팅의 allow-edits와 tick.
 * 등록된 Claude 세션의 차단은 write-guard.contract.test.ts가 본다.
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
import {
  changeBotOwner,
  writeBotOwnership,
  type BotOwner,
} from '#conductor/conductor/bot-owner.js';
import { registerSession } from '#conductor/conductor/handoff.js';

const SCRIPT = resolve('plugin/write-guard/write-guard.sh');
const PASS = { status: 0, stdout: '' };

let base: string;
let home: string;
let repo: string;
let tmp: string;
let state: string;
let chat: string;
let sid: string;
let fakeBin: string;
let nodeMarker: string;

const owner = (chatId = chat, name = 'ops'): BotOwner => ({ botId: 'bot-1', name, chatId });

/** /tmp와 TMPDIR은 허용 자리라 거기서는 거절을 못 본다. 경로에 공백과 한글을 섞는다 */
beforeEach(() => {
  base = mkdtempSync('/var/tmp/gestalt bot guard 편집-');
  home = join(base, 'home');
  repo = join(base, 'repo');
  tmp = join(base, 'tmp');
  state = join(home, '.gestalt', 'conductor');
  chat = randomUUID();
  sid = randomUUID();
  fakeBin = join(base, 'bin');
  nodeMarker = join(base, 'node-ran');
  for (const d of [fakeBin, state, tmp, join(repo, '.git'), join(repo, 'src')])
    mkdirSync(d, { recursive: true });
  writeFileSync(join(fakeBin, 'node'), `#!/bin/sh\ntouch "${nodeMarker}"\n`, { mode: 0o755 });
  writeFileSync(join(repo, 'src', 'a.ts'), '');
  changeBotOwner(state, undefined, owner(), join(base, 'coordination'));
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
      TMPDIR: tmp,
      ORCA_AGENT_SESSION_ID: chat,
      ...env,
    },
  });
  return { status: r.status, stdout: r.stdout };
}

/** Codex 0.180.0이 apply_patch에 보낸 PreToolUse 입력과 키, 순서, 공백이 같다 */
function codexInput(command: string, extra: Record<string, unknown> = {}): string {
  const { agent_id, agent_type, ...rest } = extra;
  return JSON.stringify({
    session_id: sid,
    turn_id: randomUUID(),
    ...(agent_id ? { agent_id, agent_type } : {}),
    transcript_path: join(home, '.codex', 'sessions', 'rollout.jsonl'),
    cwd: repo,
    hook_event_name: 'PreToolUse',
    model: 'gpt-6.2-sol',
    permission_mode: 'bypassPermissions',
    tool_name: 'apply_patch',
    tool_input: { command },
    tool_use_id: `exec-${randomUUID()}`,
    tool_target_is_remote: false,
    ...rest,
  });
}

function claudeInput(file: string, extra: Record<string, unknown> = {}, tool = 'Edit'): string {
  const key = tool === 'NotebookEdit' ? 'notebook_path' : 'file_path';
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

const wrap = (...lines: string[]) => ['*** Begin Patch', ...lines, '*** End Patch', ''].join('\n');
const add = (file: string, ...body: string[]) => [
  `*** Add File: ${file}`,
  ...(body.length > 0 ? body : ['+x']),
];
const update = (file: string, ...body: string[]) => [
  `*** Update File: ${file}`,
  ...(body.length > 0 ? body : ['@@', '-a', '+b']),
];
const patch = (lines: string[], extra: Record<string, unknown> = {}, env = {}) =>
  runHook(codexInput(wrap(...lines), extra), env);

function expectDenied(r: { status: number | null; stdout: string }, label?: string): void {
  expect(r.status, label).toBe(0);
  expect(r.stdout, label).not.toBe('');
  const out = JSON.parse(r.stdout) as { hookSpecificOutput: Record<string, string> };
  expect(out.hookSpecificOutput).toMatchObject({
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
  });
  const reason = out.hookSpecificOutput['permissionDecisionReason']!;
  expect(reason).toContain('Orca 봇의 채팅');
  expect(reason).toContain('gestalt conductor order add');
  expect(reason).toContain('사용자가 이 채팅에서 직접 고치라고 말했을 때만');
  expect(reason).toContain('gestalt conductor allow-edits');
}

describe('봇 채팅 판정', () => {
  it('운영 중인 봇 채팅의 편집을 Codex와 Claude Code에서 거절한다. sessions 폴더가 없어도 되고 Node는 안 띄운다', () => {
    expect(existsSync(join(state, 'sessions'))).toBe(false);
    const file = join(repo, 'src', 'a.ts');
    expectDenied(patch(add('src/new.ts')));
    for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
      expectDenied(runHook(claudeInput(file, {}, tool)), tool);
    expect(patch(add(join(tmp, 'order.md')))).toEqual(PASS);
    expect(runHook(claudeInput(join(tmp, 'order.md')))).toEqual(PASS);
    expect(runHook(claudeInput(file, {}, 'Read'))).toEqual(PASS);
    expect(existsSync(nodeMarker)).toBe(false);
  });

  it('등록 안 된 채팅과 Orca 밖의 세션은 안 막고 stdin도 안 읽는다', () => {
    const file = join(repo, 'src', 'a.ts');
    for (const id of [randomUUID(), '', `${chat}x`, chat.slice(0, -1), '.*']) {
      expect(patch(add('src/new.ts'), {}, { ORCA_AGENT_SESSION_ID: id }), id).toEqual(PASS);
      expect(runHook(claudeInput(file), { ORCA_AGENT_SESSION_ID: id }), id).toEqual(PASS);
    }
    const r = spawnSync('/bin/bash', ['-c', `{ "${SCRIPT}"; cat; } <<<rest`], {
      encoding: 'utf-8',
      env: { PATH: process.env['PATH'] ?? '', HOME: home, ORCA_AGENT_SESSION_ID: randomUUID() },
    });
    expect(r.stdout).toBe('rest\n');
  });

  it('운영권을 넘긴 옛 채팅은 안 막고 새 채팅만 막는다. retired와 handoffs의 id는 active가 아니다', () => {
    const old = chat;
    const next = randomUUID();
    changeBotOwner(state, old, owner(next), join(base, 'coordination'));
    expect(patch(add('src/new.ts'))).toEqual(PASS);
    expectDenied(patch(add('src/new.ts'), {}, { ORCA_AGENT_SESSION_ID: next }));

    const record = {
      id: 'h1',
      approval: 'a',
      automationId: 'auto',
      from: old,
      to: old,
      botId: 'bot-1',
      settings: '{"active":{"chatId":"x"}}',
      revision: 1,
    };
    writeBotOwnership(state, { retired: [old], revision: 3, handoffs: [record] });
    expect(patch(add('src/new.ts'))).toEqual(PASS);
    // 키 순서와 줄바꿈이 달라도 같은 결과다
    const file = join(state, 'bot-owner.json');
    const active = { ...owner(next), name: `}"active":{"chatId":"${old}"}` };
    for (const text of [
      JSON.stringify({ retired: [old], handoffs: [record], revision: 3, active }),
      JSON.stringify({ active, retired: [old], handoffs: [record] }, null, 2),
    ]) {
      writeFileSync(file, text);
      expect(patch(add('src/new.ts')), text).toEqual(PASS);
      expectDenied(patch(add('src/new.ts'), {}, { ORCA_AGENT_SESSION_ID: next }), text);
    }
  });

  it('운영권 파일이 없거나 깨졌으면 통과시킨다', () => {
    const file = join(state, 'bot-owner.json');
    const whole = readFileSync(file, 'utf-8');
    for (const text of ['', 'not json', whole.slice(0, -2), '{"active":null,"retired":[]}']) {
      writeFileSync(file, text);
      expect(patch(add('src/new.ts')), text).toEqual(PASS);
    }
    rmSync(file);
    expect(patch(add('src/new.ts'))).toEqual(PASS);
  });

  it('서브에이전트와 봇이 셸로 따로 띄운 에이전트는 안 막는다', () => {
    const file = join(repo, 'src', 'a.ts');
    const agent = { agent_id: randomUUID(), agent_type: 'worker' };
    expect(patch(add('src/new.ts'), agent)).toEqual(PASS);
    expect(runHook(claudeInput(file, agent))).toEqual(PASS);
    // 파일 내용에 적힌 agent_id는 서브에이전트 표시가 아니다
    expectDenied(patch(add('src/new.ts', '+{"agent_id": "a1"}')));

    // 셸 도구가 자식에게 넣어 주는 변수. codex exec의 훅에는 부모 스레드 id가 온다
    const codexShell = { CODEX_THREAD_ID: randomUUID(), CODEX_CI: '1' };
    const claudeShell = {
      CLAUDECODE: '1',
      CLAUDE_CODE_SESSION_ID: randomUUID(),
      CLAUDE_CODE_EXECPATH: '/opt/claude',
    };
    for (const env of [codexShell, claudeShell]) {
      expect(patch(add('src/new.ts'), {}, env)).toEqual(PASS);
      expect(runHook(claudeInput(file), env)).toEqual(PASS);
    }
    // 봇 본인이 Claude Code면 훅 환경에 이 값들이 늘 있다
    const own = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: sid, CLAUDE_CODE_CHILD_SESSION: '1' };
    expectDenied(runHook(claudeInput(file), own));
    expectDenied(patch(add('src/new.ts'), {}, { CODEX_THREAD_ID: sid }));
  });

  it('등록된 Claude 컨덕터 세션은 봇이 셸로 띄웠어도 그대로 막는다', () => {
    registerSession(state, sid, repo, new Date());
    // 봇의 채팅 id를 물려받은 채 돈다
    for (const env of [{ CLAUDE_CODE_EXECPATH: '/opt/claude' }, { CODEX_THREAD_ID: randomUUID() }])
      expect(runHook(claudeInput(join(repo, 'src', 'a.ts')), env).stdout).toContain(
        '컨덕터 세션이라',
      );
  });

  it('환경변수나 conductor.json으로 끄고 stateDir 설정도 따라간다', () => {
    const conf = join(home, '.gestalt', 'conductor.json');
    expect(patch(add('src/n.ts'), {}, { GESTALT_CONDUCTOR_WRITE_GUARD: '0' })).toEqual(PASS);
    writeFileSync(conf, '{ "writeGuard": false }');
    expect(patch(add('src/n.ts'))).toEqual(PASS);
    expectDenied(patch(add('src/n.ts'), {}, { GESTALT_CONDUCTOR_WRITE_GUARD: '1' }));

    const custom = join(base, '다른 저장소');
    mkdirSync(custom);
    changeBotOwner(custom, undefined, owner(randomUUID()), join(base, 'coordination'));
    writeFileSync(conf, JSON.stringify({ stateDir: custom }));
    expect(patch(add('src/n.ts'))).toEqual(PASS);
    expectDenied(patch(add('src/n.ts'), {}, { GESTALT_CONDUCTOR_STATE_DIR: state }));
  });
});

describe('봇 폴더', () => {
  /** 폴더 이름은 봇 id와 다르다. members 안에도 id가 있다 */
  function bot(name: string, id: string, members: string[] = [], tail: string[] = []): string {
    const dir = join(home, '.orca', 'bots', name);
    mkdirSync(join(dir, 'memory', 'journal'), { recursive: true });
    const json = {
      members: members.map((m) => ({ id: m, name: `"id": "${id}` })),
      id,
      name: '가짜 봇 {[',
      settings: { id: 'x', list: tail.map((m) => ({ id: m })) },
    };
    writeFileSync(join(dir, 'bot.json'), JSON.stringify(json, null, 2));
    return dir;
  }
  const edit = (file: string, tool = 'Edit') => runHook(claudeInput(file, {}, tool));

  it('bot.json의 최상위 id가 운영 봇과 같은 폴더에는 쓸 수 있다', () => {
    bot('ops', 'bot-2', ['bot-1'], ['bot-1']);
    const mine = bot('ops-7', 'bot-1', ['bot-2']);
    for (const file of ['MEMORY.md', 'memory/journal/새 글.md', '새 폴더/보고서.md']) {
      expect(edit(join(mine, file)), file).toEqual(PASS);
      expect(edit(join(mine, file), 'Write'), file).toEqual(PASS);
      expect(patch(update(file), { cwd: mine }), file).toEqual(PASS);
      expect(patch(add(join(mine, file)), {}, {}), file).toEqual(PASS);
      const other = join(home, '.orca', 'bots', 'ops', file);
      expectDenied(edit(other), file);
      expectDenied(patch(add(`../ops/${file}`), { cwd: mine }), file);
    }
    expectDenied(edit(join(home, '.orca', 'bots', 'x.md')));
    expectDenied(patch([...add(join(mine, 'MEMORY.md')), ...add('src/n.ts')]));
    expect(existsSync(nodeMarker)).toBe(false);
  });

  it('맞는 폴더가 없거나 둘 이상이거나 bot.json이 깨졌으면 안 연다', () => {
    const named = bot('bot-1', 'bot-9', ['bot-1'], ['bot-1']);
    expectDenied(edit(join(named, 'MEMORY.md')));
    const mine = bot('ops', 'bot-1');
    expect(edit(join(mine, 'MEMORY.md'))).toEqual(PASS);
    const twin = bot('ops-2', 'bot-1');
    for (const dir of [mine, twin]) expectDenied(edit(join(dir, 'MEMORY.md')), dir);
    writeFileSync(join(twin, 'bot.json'), '{"id": "bot-1", "name": "');
    expect(edit(join(mine, 'MEMORY.md'))).toEqual(PASS);
    expectDenied(edit(join(twin, 'MEMORY.md')));
  });

  it('봇 폴더 안의 레포 체크아웃과 밖을 가리키는 심링크는 막는다', () => {
    const mine = bot('ops', 'bot-1');
    mkdirSync(join(mine, 'clone', '.git'), { recursive: true });
    mkdirSync(join(mine, 'worktree', 'src'), { recursive: true });
    writeFileSync(join(mine, 'worktree', '.git'), 'gitdir: /x\n');
    symlinkSync(join(repo, 'src'), join(mine, 'link'));
    symlinkSync(join(repo, 'src', 'a.ts'), join(mine, 'link.ts'));
    for (const file of ['clone/a.ts', 'worktree/src/a.ts', 'link/a.ts', 'link.ts']) {
      expectDenied(edit(join(mine, file)), file);
      expectDenied(patch(update(file), { cwd: mine }), file);
    }
    // 봇 폴더 자리에 심링크를 둬도 그 대상은 안 열린다
    const fake = join(base, 'fake');
    mkdirSync(fake);
    writeFileSync(join(fake, 'bot.json'), '{"id":"bot-1"}');
    rmSync(mine, { recursive: true });
    symlinkSync(fake, join(home, '.orca', 'bots', 'ops'));
    expectDenied(edit(join(fake, 'a.md')));
  });

  it('등록된 컨덕터 세션의 허용 자리에는 봇 폴더가 없다', () => {
    const mine = bot('ops', 'bot-1');
    registerSession(state, sid, repo, new Date());
    // 봇이 셸로 띄운 세션은 채팅 id를 물려받아서 봇 폴더를 찾을 수 있는 상태가 된다
    for (const env of [
      { ORCA_AGENT_SESSION_ID: '' },
      { CLAUDE_CODE_EXECPATH: '/opt/claude' },
      { CODEX_THREAD_ID: randomUUID() },
    ]) {
      const r = runHook(claudeInput(join(mine, 'MEMORY.md')), env);
      expect(r.stdout, JSON.stringify(env)).toContain('컨덕터 세션이라');
    }
  });
});

describe('Codex 패치의 경로', () => {
  it('파일이 여럿이면 모두 허용 자리일 때만 통과시킨다', () => {
    const ok = join(tmp, 'a b 한글.md');
    const gh = join(home, '.gestalt', 'handoffs', '새 폴더', 'brief.md');
    const bad = join(repo, 'src', 'a.ts');
    for (const lines of [
      [...add(ok), ...update(gh), `*** Delete File: ${join(tmp, 'old.md')}`],
      update(ok, `*** Move to: ${gh}`, '@@', '-a', '+b'),
      [...update(ok), ...update(ok, '@@ 함수', '-a', '+b', '*** End of File')],
    ])
      expect(patch(lines), lines.join('\n')).toEqual(PASS);
    for (const lines of [
      [...add(ok), ...update(bad)],
      [...update(bad), ...add(ok)],
      [...add(ok), `*** Delete File: ${bad}`, ...add(gh)],
      update(ok, `*** Move to: ${join(repo, 'moved.ts')}`, '@@', '-a', '+b'),
      update(bad, `*** Move to: ${ok}`, '@@', '-a', '+b'),
    ])
      expectDenied(patch(lines), lines.join('\n'));
  });

  it('상대 경로는 입력의 cwd에서 풀고 ..과 심링크로 허용 폴더를 빌리면 거절한다', () => {
    mkdirSync(join(tmp, 'w'));
    symlinkSync(join(repo, 'src'), join(tmp, 'link'));
    symlinkSync(join(repo, 'src', 'a.ts'), join(tmp, 'link.ts'));
    // 셸에서 부른 apply_patch는 cd한 자리가 cwd로 온다
    const shell = { cwd: join(tmp, 'w'), workspace_cwd: repo, parent_tool_use_id: 'exec-1' };
    expect(patch(add('order.md'), shell)).toEqual(PASS);
    expect(patch(add('새 폴더/order.md'), shell)).toEqual(PASS);
    expect(patch(update('./order.md'), shell)).toEqual(PASS);
    expectDenied(patch(add('order.md')));
    for (const file of [
      '../../repo/src/a.ts',
      join(tmp, '..', 'repo', 'src', 'a.ts'),
      `${tmp}/../repo/src/a.ts`,
      join(tmp, 'link', 'b.ts'),
      join(tmp, 'link.ts'),
    ])
      expectDenied(patch(update(file), shell), file);
    expectDenied(patch(add('order.md'), { ...shell, cwd: undefined }));
  });

  it('본문에 적힌 헤더 모양의 글은 경로로 안 읽는다', () => {
    const ok = join(tmp, 'a.md');
    const fake = `*** Update File: ${join(repo, 'src', 'a.ts')}`;
    for (const lines of [
      add(ok, `+${fake}`, '+*** End Patch', `+  ${fake}`, '+줄 끝 \\n*** Add File: /etc/x'),
      update(ok, '@@', ` ${fake}`, `-${fake}`, `+${fake}`, `   ${fake}`, `+\\\\n${fake}`),
      update(ok, `@@ ${fake}`, '-a', '+b'),
      add(ok, `+"command":"${fake}"`, `+{"tool_input":{"command":"${fake}"}}`),
    ])
      expect(patch(lines), lines.join('\n')).toEqual(PASS);
    // 허용 자리의 경로를 본문에 적어도 진짜 헤더만 본다
    expectDenied(patch(add(join(repo, 'b.ts'), `+*** Add File: ${ok}`)));
  });

  it('Codex가 헤더로 읽는 느슨한 모양도 읽는다', () => {
    const ok = join(tmp, 'a.md');
    const bad = join(repo, 'src', 'a.ts');
    for (const command of [
      wrap(...add(ok), `  *** Delete File: ${bad}  `),
      wrap(...add(ok), `\t*** Delete File: ${bad}`),
      wrap(...add(ok), `*** Update File: ${bad}`, '@@', '-a', '+b').replaceAll('\n', '\r\n'),
      `<<'EOF'\n${wrap(...add(bad))}EOF`,
      wrap(...add(bad)).trimEnd(),
      wrap('*** Environment ID: local', ...add(bad)),
    ])
      expectDenied(runHook(codexInput(command)), command);
    // Update 뒤에 다른 헤더가 오면 앞 공백이 있는 줄을 다시 헤더로 읽는다
    for (const middle of [add(join(tmp, 'b.md')), [`*** Delete File: ${join(tmp, 'c.md')}`]])
      expectDenied(patch([...update(ok), ...middle, `  *** Delete File: ${bad}`]));
    for (const space of ['\u00a0', '\u3000', ' \u2003']) {
      for (const lines of [
        [...add(ok), `${space}*** Delete File: ${bad}`],
        [`${space}*** Add File: ${bad}`, '+x', ...add(ok)],
      ])
        expectDenied(patch(lines), lines.join('\n'));
      const fake = `${space}*** Delete File: ${bad}`;
      expect(patch(update(ok, '@@', ` ${fake}`, `+${fake}`))).toEqual(PASS);
      expect(patch(add(ok, `+${fake}`))).toEqual(PASS);
    }
    // JSON 이스케이프로 와도 같다
    const escaped = codexInput(wrap(...add(ok), `@@*** Delete File: ${bad}`));
    expectDenied(runHook(escaped.replace('@@', '\\u00a0')));
    expect(
      runHook(codexInput(wrap(...add(ok), `  *** Delete File: ${ok}  `).replaceAll('\n', '\r\n'))),
    ).toEqual(PASS);
  });

  it('경로를 못 읽거나 다른 기기를 고치면 거절하고 깨진 입력은 통과시킨다', () => {
    const ok = add(join(tmp, 'a.md'));
    for (const file of [join(tmp, 'a"b.md'), join(tmp, 'a\\b.md'), join(tmp, 'a\u0001b.md')])
      expectDenied(patch(add(file)), file);
    expectDenied(runHook(codexInput('')));
    expectDenied(runHook(codexInput('*** Begin Patch\n*** End Patch')));
    expectDenied(patch(ok, { tool_input: {} }));
    expectDenied(patch(ok, { tool_target_is_remote: true }));

    const whole = codexInput(wrap(...add('src/n.ts')));
    for (const input of [
      '',
      'not json',
      whole.slice(0, -3),
      codexInput(wrap(...add('src/n.ts')), { session_id: undefined }),
      codexInput(wrap(...add('src/n.ts')), { tool_name: undefined }),
      codexInput(wrap(...add('src/n.ts')), { tool_name: 'Bash' }),
    ])
      expect(runHook(input), input).toEqual(PASS);
  });

  it('macOS 기본 bash와 C 로캘에서 큰 패치를 가린다', () => {
    const body = Array.from({ length: 20_000 }, (_, i) => `+줄 ${i} "따옴표" \\ \t끝`);
    for (const env of [{ LC_ALL: 'C' }, {}] as Record<string, string>[]) {
      const run = (...tail: string[]) =>
        runHook(
          codexInput(wrap(...add(join(tmp, '새 파일.md'), ...body), ...tail)),
          env,
          '/bin/bash',
        );
      expect(run()).toEqual(PASS);
      expectDenied(run(...add('새 파일.md')));
    }
  });
});

describe('봇 채팅의 allow-edits', () => {
  function stub(): string[] {
    vi.stubEnv('HOME', home);
    vi.stubEnv('GESTALT_HOME', '');
    vi.stubEnv('GESTALT_CONDUCTOR_STATE_DIR', '');
    vi.stubEnv('CLAUDE_CODE_SESSION_ID', undefined);
    vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', '');
    vi.stubEnv('ORCA_AGENT_SESSION_ID', chat);
    const reply = (result: unknown) => JSON.stringify({ ok: true, result });
    writeFileSync(
      join(fakeBin, 'orca'),
      `#!/bin/sh
case "$1 $2" in
  "bot chats") echo '${reply({ bot: 'ops', chats: [{ id: chat, self: true, closed: false }] })}' ;;
  "bot list") echo '${reply({ bots: [{ id: 'bot-1', name: 'ops', paused: false }] })}' ;;
  *) exit 1 ;;
esac
`,
      { mode: 0o755 },
    );
    vi.stubEnv('ORCA_CLI_COMMAND', join(fakeBin, 'orca'));
    const out: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((l: string) => void out.push(l));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    return out;
  }
  const guarded = (id = chat) => patch(add('src/n.ts'), {}, { ORCA_AGENT_SESSION_ID: id });
  const allow = () => conductorAllowEditsCommand({ stateDir: state, json: true });

  it('이 채팅의 차단을 풀고 이 채팅이 tick을 새로 부르면 다시 막힌다', async () => {
    const out = stub();
    expectDenied(guarded());
    allow();
    expect(JSON.parse(out.at(-1)!)).toEqual({ chatId: chat, wasGuarded: true });
    expect(guarded()).toEqual(PASS);
    expect(runHook(claudeInput(join(repo, 'src', 'a.ts')))).toEqual(PASS);

    await conductorTickCommand({
      stateDir: state,
      json: true,
      force: true,
      queue: false,
      prWatch: false,
    });
    expectDenied(guarded());
  });

  it('wait를 새로 부르면 되살리고 그 안에서 도는 tick은 안 되살린다', async () => {
    stub();
    allow();
    let sleeps = 0;
    let clock = Date.now();
    await conductorWaitCommand(
      { stateDir: state, json: true, maxWaitSec: 1500, queue: false, prWatch: false },
      {
        archiveSettleMs: 5,
        now: () => clock,
        sleep: async (ms) => {
          if (++sleeps === 1) {
            expectDenied(guarded());
            allow();
          } else expect(guarded()).toEqual(PASS);
          clock += ms;
        },
      },
    );
    expect(sleeps).toBeGreaterThan(1);
    expect(guarded()).toEqual(PASS);
  });

  it('풀어 둔 표시는 운영권을 넘겨받은 채팅에 안 옮겨 간다', () => {
    stub();
    allow();
    const next = randomUUID();
    changeBotOwner(state, chat, undefined, join(base, 'coordination'));
    expect(guarded()).toEqual(PASS);
    changeBotOwner(state, undefined, owner(next), join(base, 'coordination'));
    expectDenied(guarded(next));
  });

  it('운영 채팅이 아니면 표시를 안 쓰고 막혀 있지 않다고 알린다', () => {
    const out = stub();
    vi.stubEnv('ORCA_AGENT_SESSION_ID', randomUUID());
    allow();
    expect(JSON.parse(out.at(-1)!)).toEqual({ wasGuarded: false });
    expect(existsSync(join(state, 'bot-edits-allowed'))).toBe(false);
    expectDenied(guarded());

    conductorAllowEditsCommand({ stateDir: state });
    expect(out.at(-1)).toContain('이 채팅은');
    expect(out.at(-1)).toContain('운영 채팅이 아니어서');
    expect(out.join('\n')).not.toContain('이 세션은');
  });

  it('운영권 파일이 깨졌으면 세션만 풀고 어느 파일을 못 읽었는지 알린다', () => {
    const out = stub();
    const file = join(state, 'bot-owner.json');
    writeFileSync(file, '{');
    const err: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((s) => (err.push(String(s)), true));
    vi.spyOn(console, 'error').mockImplementation((s) => void err.push(String(s)));
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    allow();
    expect(exit).toHaveBeenCalledWith(1);
    expect(err.join('')).toContain(file);
    exit.mockRestore();

    registerSession(state, sid, repo, new Date());
    vi.stubEnv('CLAUDE_CODE_SESSION_ID', sid);
    allow();
    const json = JSON.parse(out.at(-1)!) as Record<string, unknown>;
    expect(json).toMatchObject({ sessionId: sid, wasGuarded: true });
    expect(json['warning']).toContain(file);
    expect(runHook(claudeInput(join(repo, 'src', 'a.ts')))).toEqual(PASS);
    conductorAllowEditsCommand({ stateDir: state });
    expect(out.join('\n')).toContain('이 세션의 파일 편집 차단을 풀었어요');
    expect(out.at(-1)).toContain('확인하지 못했어요');
  });

  it('Claude Code로 도는 봇이 세션으로도 등록돼 있으면 둘 다 푼다', () => {
    const out = stub();
    registerSession(state, sid, repo, new Date());
    vi.stubEnv('CLAUDE_CODE_SESSION_ID', sid);
    allow();
    expect(JSON.parse(out.at(-1)!)).toEqual({ sessionId: sid, chatId: chat, wasGuarded: true });
    expect(runHook(claudeInput(join(repo, 'src', 'a.ts')))).toEqual(PASS);
  });
});
