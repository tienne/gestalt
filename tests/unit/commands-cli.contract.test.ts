import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
    process.exitCode = undefined;
    [stdout, stderr] = [[], []];
    vi.spyOn(console, 'log').mockImplementation((line) => void stdout.push(String(line)));
    vi.spyOn(console, 'error').mockImplementation((line) => void stderr.push(String(line)));
    repo = createRepo({ 'a.txt': 'a' });
    repo.commit('init');
  });

  afterEach(() => {
    vi.restoreAllMocks();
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

  function addPending(command: string, acIds: string[]): string {
    const items = syncPendingCommands(repo.root, {
      add: acIds.map((acId) => ({
        command,
        acId,
        sessionId: 's1',
        segments: [command],
        riskPatterns: [],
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
});
