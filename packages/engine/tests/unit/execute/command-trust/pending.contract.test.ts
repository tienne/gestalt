import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  commandRecordsPath,
  commandRepoKey,
  readCommandRecords,
  rejectCommand,
} from '#engine/execute/command-trust/approvals.js';
import {
  approvePendingCommand,
  listPendingCommands,
  pendingCommandDecision,
  PendingCommandNotFoundError,
  pendingCommandsPath,
  type PendingCommandInput,
  printableCommand,
  rejectPendingCommand,
  syncPendingCommands,
} from '#engine/execute/command-trust/pending.js';
import { createRepo, createTestHome, type FixtureRepo, git } from './fixture-repo.js';

function input(command: string, over: Partial<PendingCommandInput> = {}): PendingCommandInput {
  return {
    command,
    acId: 'AC-1',
    sessionId: 's1',
    segments: [command],
    riskPatterns: [],
    ...over,
  };
}

describe('명령 대기 목록', { timeout: 30_000 }, () => {
  let repo: FixtureRepo;
  let home: string;
  let cleanupHome: () => void;

  beforeEach(() => {
    ({ home, cleanup: cleanupHome } = createTestHome());
    repo = createRepo({ 'a.txt': 'a' });
    repo.commit('init');
  });

  afterEach(() => {
    repo.cleanup();
    cleanupHome();
  });

  const add = (root: string, ...items: PendingCommandInput[]) =>
    syncPendingCommands(root, { add: items, settled: [] }, { home });

  it('올릴 게 없고 파일도 없으면 아무것도 안 만든다', () => {
    syncPendingCommands(repo.root, { add: [], settled: ['pnpm test'] }, { home });
    expect(existsSync(pendingCommandsPath({ home }))).toBe(false);
    expect(listPendingCommands({ home })).toEqual([]);
  });

  it('같은 레포의 같은 명령은 워크트리에서 올라와도 항목 하나로 모은다', () => {
    const worktree = join(home, 'wt');
    git(repo.root, 'worktree', 'add', '-q', '-b', 'side', worktree);
    const [first] = add(repo.root, input('./x.sh'));
    const [second] = add(worktree, input(' ./x.sh ', { acId: 'AC-2', sessionId: 's2' }));
    expect(second!.id).toBe(first!.id);
    expect(listPendingCommands({ home })).toEqual([
      expect.objectContaining({
        repo: first!.repo,
        repoKey: commandRepoKey(repo.root),
        acIds: ['AC-1', 'AC-2'],
        sessionIds: ['s1', 's2'],
        createdAt: first!.createdAt,
      }),
    ]);
  });

  it('다른 레포의 같은 명령은 따로 두고 레포로 거른다', () => {
    const other = createRepo({ 'a.txt': 'a' });
    try {
      add(repo.root, input('./x.sh'));
      add(other.root, input('./x.sh'));
      expect(listPendingCommands({ home })).toHaveLength(2);
      expect(listPendingCommands({ home, repoRoot: other.root }).map((i) => i.repoKey)).toEqual([
        commandRepoKey(other.root),
      ]);
    } finally {
      other.cleanup();
    }
  });

  it('믿게 된 명령은 그 레포 것만 지우고 거절한 명령은 안 올린다', () => {
    add(repo.root, input('./x.sh'), input('./y.sh'));
    syncPendingCommands(repo.root, { add: [], settled: ['./x.sh'] }, { home });
    expect(listPendingCommands({ home }).map((i) => i.command)).toEqual(['./y.sh']);

    rejectCommand(repo.root, './z.sh', { home });
    expect(add(repo.root, input('./z.sh'))).toEqual([]);
    expect(listPendingCommands({ home }).map((i) => i.command)).toEqual(['./y.sh']);
  });

  it('승인하면 목록에서 빠지고 승인 기록에 들어간다', () => {
    const [item] = add(repo.root, input('./x.sh'), input('./y.sh'));
    const { pending, record } = approvePendingCommand(item!.id, { home });
    expect([pending.command, record.command]).toEqual(['./x.sh', './x.sh']);
    expect(listPendingCommands({ home }).map((i) => i.command)).toEqual(['./y.sh']);
    expect(readCommandRecords(repo.root, { home }).approved.map((a) => a.command)).toEqual([
      './x.sh',
    ]);
  });

  it('올린 워크트리가 지워진 뒤에 승인해도 같은 레포의 기록에 남는다', () => {
    const worktree = join(home, 'wt');
    git(repo.root, 'worktree', 'add', '-q', '-b', 'side', worktree);
    const [item] = add(worktree, input('./x.sh'));
    rmSync(worktree, { recursive: true, force: true });
    approvePendingCommand(item!.id, { home });
    expect(readCommandRecords(repo.root, { home }).approved.map((a) => a.command)).toEqual([
      './x.sh',
    ]);
  });

  it('없는 id면 던지고 목록과 기록을 안 바꾼다', () => {
    const [item] = add(repo.root, input('./x.sh'), input('./y.sh'));
    rejectPendingCommand(item!.id, { home });
    const files = [pendingCommandsPath({ home }), commandRecordsPath({ home })];
    const before = files.map((f) => readFileSync(f, 'utf-8'));
    // 이미 답한 id도 목록에 없는 id다
    for (const id of ['cmd-none', item!.id]) {
      expect(() => approvePendingCommand(id, { home })).toThrow(PendingCommandNotFoundError);
      expect(() => rejectPendingCommand(id, { home })).toThrow(PendingCommandNotFoundError);
    }
    expect(files.map((f) => readFileSync(f, 'utf-8'))).toEqual(before);
  });

  it('제어 문자와 방향을 뒤집는 문자는 코드 값으로 보여 준다', () => {
    const command = 'echo ok\u001b[2K\u202Ehs.x/.';
    expect(printableCommand(command)).toBe('echo ok\\u{1b}[2K\\u{202e}hs.x/.');
    const [item] = add(repo.root, input(command, { riskPatterns: ['network'] }));
    const { question } = pendingCommandDecision(item!);
    expect(question).toContain('\\u{202e}');
    expect(question).toContain('network');
    expect(listPendingCommands({ home })[0]!.command).toBe(command);
  });
});
