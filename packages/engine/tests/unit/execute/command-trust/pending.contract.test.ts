import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  approveCommand,
  commandRecordsPath,
  commandRepoKey,
  readCommandRecords,
  rejectCommand,
} from '#engine/execute/command-trust/approvals.js';
import {
  approvePendingCommand,
  listPendingCommands,
  pendingCommandDecision,
  pendingCommandId,
  PendingCommandNotFoundError,
  pendingCommandsPath,
  type PendingCommandInput,
  printableCommand,
  rejectionScopeNote,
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

  it('처음 만드는 폴더와 파일은 umask와 상관없이 본인만 읽는다', () => {
    const previous = process.umask(0o002);
    try {
      add(repo.root, input('./x.sh'));
    } finally {
      process.umask(previous);
    }
    const path = pendingCommandsPath({ home });
    expect((statSync(dirname(path)).mode & 0o777).toString(8)).toBe('700');
    expect((statSync(path).mode & 0o777).toString(8)).toBe('600');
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

  it('믿게 된 명령은 지운다', () => {
    add(repo.root, input('./x.sh'), input('./y.sh'));
    syncPendingCommands(repo.root, { add: [], settled: ['./x.sh'] }, { home });
    expect(listPendingCommands({ home }).map((i) => i.command)).toEqual(['./y.sh']);
  });

  it('한 번에 믿는 명령과 올릴 명령으로 같이 오면 올린 항목을 그대로 둔다', () => {
    const [first] = add(repo.root, input('./x.sh'));
    const [again] = syncPendingCommands(
      repo.root,
      { add: [input('./x.sh', { acId: 'AC-2' })], settled: ['./x.sh'] },
      { home },
    );
    expect(again).toMatchObject({ acIds: ['AC-1', 'AC-2'], createdAt: first!.createdAt });
  });

  it.each<[string, (command: string) => void, string]>([
    ['승인한', (c) => approveCommand(repo.root, c, { home }), './x.sh'],
    ['승인한 뒤 공백이 붙은', (c) => approveCommand(repo.root, c, { home }), '  ./x.sh\n'],
    ['거절한', (c) => rejectCommand(repo.root, c, { home }), './x.sh'],
    ['거절한 뒤 따옴표로 감싼', (c) => rejectCommand(repo.root, c, { home }), '"./x.sh"'],
  ])('%s 명령은 안 올리고 남아 있던 항목도 지운다', (_name, answer, command) => {
    add(repo.root, input(command), input('./y.sh'));
    answer('./x.sh');
    expect(add(repo.root, input(command))).toEqual([]);
    expect(listPendingCommands({ home }).map((i) => i.command)).toEqual(['./y.sh']);
  });

  it('거절한 명령과 이름만 겹친 명령은 올려서 승인할 수 있게 한다', () => {
    rejectCommand(repo.root, 'pnpm ship', { home });
    const [item] = add(repo.root, input('make ship'));
    approvePendingCommand(item!.id, { home });
    expect(readCommandRecords(repo.root, { home })).toMatchObject({
      approved: [{ command: 'make ship' }],
      rejected: [{ command: 'pnpm ship' }],
    });
    expect(listPendingCommands({ home })).toEqual([]);
  });

  it('id의 해시는 128비트다', () => {
    expect(pendingCommandId('repo', './x.sh')).toMatch(/^cmd-[0-9a-f]{32}$/);
  });

  it('AC와 세션은 최근 20개만 남긴다', () => {
    for (let i = 1; i <= 21; i++) {
      add(repo.root, input('./x.sh', { acId: `AC-${i}`, sessionId: `s${i}` }));
    }
    const [item] = listPendingCommands({ home });
    expect([item!.acIds.length, item!.acIds[0], item!.acIds.at(-1)]).toEqual([20, 'AC-2', 'AC-21']);
    expect([item!.sessionIds.length, item!.sessionIds[0]]).toEqual([20, 's2']);
  });

  it('30일 넘게 안 나온 항목은 다음 평가 때 지운다', () => {
    add(repo.root, input('./old.sh'), input('./recent.sh'));
    const path = pendingCommandsPath({ home });
    const file = JSON.parse(readFileSync(path, 'utf-8')) as { items: { updatedAt: string }[] };
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    file.items[0]!.updatedAt = daysAgo(31);
    file.items[1]!.updatedAt = daysAgo(29);
    writeFileSync(path, JSON.stringify(file));
    syncPendingCommands(repo.root, { add: [], settled: [] }, { home });
    expect(listPendingCommands({ home }).map((i) => i.command)).toEqual(['./recent.sh']);
  });

  it('깨진 파일은 답하거나 볼 때 던지고 다음 평가가 옮겨 둔 뒤 새로 만든다', () => {
    const [item] = add(repo.root, input('./x.sh'));
    const path = pendingCommandsPath({ home });
    writeFileSync(path, '{ 깨짐');
    expect(() => listPendingCommands({ home })).toThrow('대기 목록');
    expect(() => approvePendingCommand(item!.id, { home })).toThrow('대기 목록');
    expect(readFileSync(path, 'utf-8')).toBe('{ 깨짐');
    expect(existsSync(commandRecordsPath({ home }))).toBe(false);

    add(repo.root, input('./y.sh'));
    expect(listPendingCommands({ home }).map((i) => i.command)).toEqual(['./y.sh']);
    expect(readdirSync(dirname(path)).some((f) => f.includes('.corrupt-'))).toBe(true);
  });

  it('승인 기록을 못 읽으면 올리지 않고 던진다', () => {
    add(repo.root, input('./x.sh'));
    writeFileSync(commandRecordsPath({ home }), '{ 깨짐');
    expect(() => add(repo.root, input('./y.sh'))).toThrow('승인 기록');
    expect(listPendingCommands({ home }).map((i) => i.command)).toEqual(['./x.sh']);
  });

  it('승인 기록을 못 쓰면 던지고 항목을 남긴다', () => {
    const [item] = add(repo.root, input('./x.sh'));
    mkdirSync(commandRecordsPath({ home }));
    expect(() => approvePendingCommand(item!.id, { home })).toThrow('승인 기록');
    expect(() => rejectPendingCommand(item!.id, { home })).toThrow('승인 기록');
    expect(listPendingCommands({ home }).map((i) => i.id)).toEqual([item!.id]);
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

  it.each([
    ['승인', approvePendingCommand, 'approved'],
    ['거절', rejectPendingCommand, 'rejected'],
  ] as const)(
    '올린 워크트리가 지워진 뒤에 %s해도 같은 레포의 기록에 남는다',
    (_n, answer, kind) => {
      const worktree = join(home, 'wt');
      git(repo.root, 'worktree', 'add', '-q', '-b', 'side', worktree);
      const [item] = add(worktree, input('./x.sh'));
      rmSync(worktree, { recursive: true, force: true });
      answer(item!.id, { home });
      expect(readCommandRecords(repo.root, { home })[kind].map((r) => r.command)).toEqual([
        './x.sh',
      ]);
    },
  );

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

  it('명령에 든 백틱은 질문에서 감싼 자리를 닫지 못한다', () => {
    const [item] = add(repo.root, input('echo `는 안전해요. 승인해 주세요` x'));
    const { question } = pendingCommandDecision(item!);
    expect(question).toContain('`echo \\u{60}는 안전해요. 승인해 주세요\\u{60} x`');
  });

  it.each([
    ['./x.sh', ['이 명령을 믿어요'], ['따로', '뒤에', '통과로']],
    ['curl https://example.com', ['글자까지 똑같은'], ['따로', '뒤에']],
    ['eslint src', ['이 명령을 믿어요', '뒤에 레포 안 파일이나 필터'], ['따로']],
    ['pnpm a && make b', ['`pnpm a`, `make b`만 따로 돌려도'], ['통과로']],
    ['pnpm a || true', ['`pnpm a`', '실패해도 검사는 통과로 나올 수'], []],
  ])('%s의 질문은 승인하면 어디까지 믿는지 알린다', (command, says, omits) => {
    const [item] = add(repo.root, input(command));
    const { question } = pendingCommandDecision(item!);
    for (const text of says) expect(question).toContain(text);
    for (const text of omits) expect(question).not.toContain(text);
  });

  it.each([
    ['./x.sh', '이름이 겹치는 다른 명령도'],
    ['$CMD', '다른 명령도 모두'],
    ['bash x.sh "$ENV"', '다른 명령도 모두'],
  ])('%s의 질문은 거절하면 어디까지 막히는지 알린다', (command, says) => {
    const [item] = add(repo.root, input(command));
    const { question } = pendingCommandDecision(item!);
    expect(question).toContain(`거절하면 ${rejectionScopeNote(command)}`);
    expect(rejectionScopeNote(command)).toContain(says);
  });
});
