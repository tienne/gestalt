import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConductorStore } from '#conductor/conductor/store.js';
import { commandRecordsPath, readCommandRecords } from '#engine/execute/command-trust/approvals.js';
import {
  listPendingCommands,
  pendingCommandsPath,
  syncPendingCommands,
} from '#engine/execute/command-trust/pending.js';
import {
  createRepo,
  type FixtureRepo,
} from '../../packages/engine/tests/unit/execute/command-trust/fixture-repo.js';
import { fakeOrca } from '../../packages/conductor/tests/unit/conductor/fake-orca.js';
import { order, worker } from '../../packages/conductor/tests/unit/conductor/fixtures.js';
import { createCli } from '../../src/cli/index.js';

describe('gestalt commands', { timeout: 30_000 }, () => {
  let repo: FixtureRepo;
  let home: string;
  let previousHome: string | undefined;
  let stdout: string[];
  let stderr: string[];

  beforeEach(() => {
    previousHome = process.env['GESTALT_HOME'];
    home = resolve('.gestalt-test', `commands-cli-${randomUUID()}`);
    mkdirSync(home, { recursive: true });
    process.env['GESTALT_HOME'] = home;
    // 이 테스트를 워커 세션이나 Orca 채팅에서 돌려도 결과가 같아야 한다
    for (const name of [
      'GESTALT_CONDUCTOR_WORKER_ID',
      'ORCA_AGENT_SESSION_ID',
      'ORCA_AGENT_SESSION_TOOL_TOKEN',
      'ORCA_STRUCTURED_SESSION',
      'ORCA_CLI_COMMAND',
    ])
      vi.stubEnv(name, undefined);
    vi.stubEnv('GESTALT_CONDUCTOR_STATE_DIR', join(home, 'conductor'));
    process.exitCode = undefined;
    [stdout, stderr] = [[], []];
    vi.spyOn(console, 'log').mockImplementation((line) => void stdout.push(String(line)));
    vi.spyOn(console, 'error').mockImplementation((line) => void stderr.push(String(line)));
    repo = createRepo({ 'a.txt': 'a' });
    repo.commit('init');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    process.exitCode = undefined;
    repo.cleanup();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = previousHome;
  });

  async function cli(...args: string[]): Promise<string> {
    stdout = [];
    await createCli().parseAsync(['node', 'gestalt', 'commands', ...args]);
    return stdout.join('\n');
  }

  function addPending(command: string, acIds: string[], riskPatterns: string[] = []): string {
    const items = syncPendingCommands(repo.root, {
      add: acIds.map((acId) => ({
        command,
        acId,
        sessionId: 's1',
        segments: [command],
        riskPatterns,
      })),
      settled: [],
    });
    return items[0]!.id;
  }

  it('pending은 항목마다 id, 레포, 명령, AC id를 내고 --json은 같은 내용을 배열로 낸다', async () => {
    const ids = [addPending('./x.sh', ['AC-1', 'AC-3']), addPending('./y.sh', ['AC-2'])];
    const text = await cli('pending');
    const json = JSON.parse(await cli('pending', '--json')) as Record<string, unknown>[];
    expect(json.map((i) => [i['id'], i['command'], i['acIds']])).toEqual([
      [ids[0], './x.sh', ['AC-1', 'AC-3']],
      [ids[1], './y.sh', ['AC-2']],
    ]);
    for (const item of json) {
      expect(text).toContain(item['id']);
      expect(text).toContain(item['repo']);
      expect(text).toContain(item['command']);
      expect(text).toContain((item['acIds'] as string[]).join(', '));
    }
  });

  it('기다리는 게 없으면 --json은 빈 배열이다', async () => {
    expect(JSON.parse(await cli('pending', '--json'))).toEqual([]);
    expect(await cli('pending')).toContain('없어요');
  });

  it('명령에 든 제어 문자와 방향 문자는 풀어서 찍고 위험 패턴을 같이 낸다', async () => {
    const printed: string[] = [];
    for (const sub of ['approve', 'reject']) {
      const id = addPending(`${sub}\u001b[2K\u202Ehs.x/.`, ['AC-1'], ['network']);
      printed.push(await cli('pending'), await cli(sub, id));
    }
    expect(process.exitCode).toBeUndefined();
    expect(printed[0]).toContain('위험: network');
    for (const text of printed) {
      expect(text).toContain('\\u{1b}[2K\\u{202e}hs.x/.');
      expect(text).not.toContain('\u001b');
      expect(text).not.toContain('\u202e');
    }
  });

  it.each([
    ['./x.sh a && ./y.sh', '`./x.sh a`, `./y.sh`만 따로 돌려도 믿어요.'],
    ['./x.sh $(cat a)', '글자까지 똑같은 명령만 믿어요.'],
  ])('%s의 승인 범위를 답하기 전과 승인한 뒤에 같은 말로 알린다', async (command, scope) => {
    const id = addPending(command, ['AC-1']);
    const before = await cli('pending');
    const after = await cli('approve', id);
    expect(before).toContain('범위: 이 레포에서');
    for (const text of [before, after]) expect(text).toContain(scope);
  });

  it('대기 목록을 못 읽으면 비었다고 하지 않고 실패한다', async () => {
    addPending('./x.sh', ['AC-1']);
    writeFileSync(pendingCommandsPath(), '{ 깨짐');
    expect(await cli('pending')).toBe('');
    expect(process.exitCode).toBe(1);
    expect(stderr.join('\n')).toContain('명령 대기 목록(command-trust/pending');
  });

  it('approve와 reject는 목록에서 빼고 기록에 남긴다', async () => {
    const [x, y] = [addPending('./x.sh', ['AC-1']), addPending('./y.sh', ['AC-2'])];
    await cli('approve', x);
    await cli('reject', y);
    expect(process.exitCode).toBeUndefined();
    expect(listPendingCommands()).toEqual([]);
    const records = readCommandRecords(repo.root);
    expect(records.approved.map((r) => r.command)).toEqual(['./x.sh']);
    expect(records.rejected.map((r) => r.command)).toEqual(['./y.sh']);
  });

  it.each(['approve', 'reject'])('%s에 없는 id를 주면 실패하고 아무것도 안 바꾼다', async (sub) => {
    addPending('./x.sh', ['AC-1']);
    const before = readFileSync(pendingCommandsPath(), 'utf-8');
    await cli(sub, 'cmd-none');
    expect(process.exitCode).toBe(1);
    expect(stderr.join('\n')).toContain('cmd-none');
    expect(readFileSync(pendingCommandsPath(), 'utf-8')).toBe(before);
    expect(existsSync(commandRecordsPath())).toBe(false);
  });

  describe.each(['approve', 'reject'])('사람이 아닌 자리의 %s', (sub) => {
    const stateDir = () => join(home, 'conductor');

    async function expectRefused(reason: string) {
      const id = addPending('./x.sh', ['AC-1']);
      const before = readFileSync(pendingCommandsPath(), 'utf-8');
      await cli(sub, id);
      expect(process.exitCode).toBe(1);
      expect(stderr.join('\n')).toContain(reason);
      expect(readFileSync(pendingCommandsPath(), 'utf-8')).toBe(before);
      expect(existsSync(commandRecordsPath())).toBe(false);
      return id;
    }

    async function expectAnswered() {
      await cli(sub, addPending('./x.sh', ['AC-1']));
      expect(stderr).toEqual([]);
      expect(process.exitCode).toBeUndefined();
      expect(listPendingCommands()).toEqual([]);
    }

    /** 워커가 도는 워크트리 경로를 돌려준다 */
    function startWorker(dir = stateDir()): string {
      const worktree = join(home, 'wt', 'ord-1');
      mkdirSync(join(worktree, 'src'), { recursive: true });
      const store = ConductorStore.open(dir);
      store.addOrder(order({ id: 'ord-1' }));
      store.startWorker(worker('ord-1', { id: 'wrk-g', kind: 'git-worktree', handle: worktree }));
      return worktree;
    }

    it('워커 환경 변수가 있으면 거절하고 사람이 답할 자리를 알려 준다. pending은 된다', async () => {
      vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', 'wrk-1');
      const id = await expectRefused('wrk-1');
      expect(stderr.join('\n')).toContain(`gestalt commands ${sub} ${id}`);
      process.exitCode = undefined;
      expect(await cli('pending')).toContain(id);
      expect(process.exitCode).toBeUndefined();
    });

    it('봇 채팅이면 거절하고 운영자 터미널로 안내한다', async () => {
      const chatId = randomUUID();
      const orca = fakeOrca(home, 'orca', {
        'bot chats': {
          ok: true,
          result: { bot: 'Conductor', chats: [{ id: chatId, closed: false, self: true }] },
        },
        'bot list': {
          ok: true,
          result: { bots: [{ id: 'ops-bot', name: 'Conductor', paused: false }] },
        },
      });
      vi.stubEnv('ORCA_AGENT_SESSION_ID', chatId);
      vi.stubEnv('ORCA_CLI_COMMAND', orca.path);
      await expectRefused('봇 채팅에서는 명령 승인을 못 받아요');
    });

    it('살아 있는 워커의 워크트리 안이면 거절한다', async () => {
      const worktree = startWorker();
      vi.spyOn(process, 'cwd').mockReturnValue(join(worktree, 'src'));
      await expectRefused('wrk-g');
    });

    it('레포의 .env가 상태 저장소를 다른 자리로 돌려도 거절한다', async () => {
      vi.stubEnv('GESTALT_CONDUCTOR_STATE_DIR', undefined);
      const worktree = startWorker(join(home, '.gestalt', 'conductor'));
      writeFileSync(join(worktree, '.env'), `GESTALT_CONDUCTOR_STATE_DIR=${home}/none\n`);
      vi.spyOn(process, 'cwd').mockReturnValue(worktree);
      await expectRefused('wrk-g');
    });

    it('워커가 있어도 그 워크트리 밖이면 받는다', async () => {
      startWorker();
      await expectAnswered();
    });

    it('상태 저장소가 없으면 받고 저장소를 만들지 않는다', async () => {
      await expectAnswered();
      expect(existsSync(stateDir())).toBe(false);
    });

    it.each<[string, () => void]>([
      ['저장소 자리가 파일이면', () => writeFileSync(stateDir(), '')],
      [
        'base.json이 깨졌으면',
        () => {
          mkdirSync(stateDir());
          writeFileSync(join(stateDir(), 'base.json'), '{');
        },
      ],
      [
        'segments를 못 읽으면',
        () => {
          mkdirSync(stateDir());
          writeFileSync(join(stateDir(), 'segments'), '');
        },
      ],
    ])('%s 이유를 알리고 거절한다', async (_name, breakStore) => {
      breakStore();
      await expectRefused('컨덕터 상태 저장소를 못 읽어서');
    });
  });
});
