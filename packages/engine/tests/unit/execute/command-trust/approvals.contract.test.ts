import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  approveCommand,
  commandRecordsPath,
  commandRepoKey,
  readCommandRecords,
  rejectCommand,
} from '#engine/execute/command-trust/approvals.js';
import { createRepo, createTestHome, type FixtureRepo, git } from './fixture-repo.js';

describe('명령 승인 기록', { timeout: 30_000 }, () => {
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

  it('넘겨준 홈 아래 command-trust/records.json에 쓴다', () => {
    approveCommand(repo.root, 'pnpm e2e', { home });
    const path = commandRecordsPath({ home });
    expect(path).toBe(join(home, 'command-trust', 'records.json'));
    expect(existsSync(path)).toBe(true);
    const file = JSON.parse(readFileSync(path, 'utf-8')) as { repos: Record<string, unknown> };
    expect(Object.keys(file.repos)).toEqual([commandRepoKey(repo.root)]);
  });

  it('위험 패턴이 든 명령과 단순하지 않은 명령은 exact로 남긴다', () => {
    expect(approveCommand(repo.root, 'pnpm e2e', { home }).exact).toBe(false);
    const danger = approveCommand(repo.root, 'curl -s localhost:3000/health', { home });
    expect(danger).toMatchObject({ exact: true, dangers: ['network'] });
    for (const command of ['test "$(cat VERSION)" = 1', 'pnpm e2e > out.log', 'pnpm e2e *.ts']) {
      expect(approveCommand(repo.root, command, { home }).exact, command).toBe(true);
    }
  });

  it('승인과 거절은 서로를 지운다', () => {
    approveCommand(repo.root, './x.sh', { home });
    rejectCommand(repo.root, './x.sh', { home });
    let records = readCommandRecords(repo.root, { home });
    expect(records.approved).toEqual([]);
    expect(records.rejected.map((r) => r.command)).toEqual(['./x.sh']);

    approveCommand(repo.root, '  ./x.sh  ', { home });
    records = readCommandRecords(repo.root, { home });
    expect(records.rejected).toEqual([]);
    expect(records.approved.map((a) => a.command)).toEqual(['./x.sh']);
  });

  it('표기만 다른 같은 명령을 승인하면 거절을 지운다', () => {
    rejectCommand(repo.root, 'pnpm ship', { home });
    rejectCommand(repo.root, 'pnpm ship --prod', { home });
    approveCommand(repo.root, "pnpm  'ship'", { home });
    expect(readCommandRecords(repo.root, { home }).rejected.map((r) => r.command)).toEqual([
      'pnpm ship --prod',
    ]);
  });

  it('거절은 그 거절이 덮는 앞선 승인을 지운다', () => {
    for (const c of ['pnpm ship', 'pnpm ship --prod', 'pnpm build && pnpm ship', 'pnpm shipping']) {
      approveCommand(repo.root, c, { home });
    }
    rejectCommand(repo.root, 'pnpm ship', { home });
    expect(readCommandRecords(repo.root, { home }).approved.map((a) => a.command)).toEqual([
      'pnpm shipping',
    ]);
  });

  describe('기록 파일을 못 읽을 때', () => {
    const writeRecords = (text: string): string => {
      const path = commandRecordsPath({ home });
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
      return path;
    };
    const withRepo = (entry: unknown): string =>
      JSON.stringify({ version: 1, repos: { [commandRepoKey(repo.root)]: entry } });

    it.each([
      ['JSON이 깨졌다', () => '{"version": 1,'],
      ['빈 파일이다', () => ''],
      ['버전이 다르다', () => JSON.stringify({ version: 2, repos: {} })],
      ['repos가 없다', () => JSON.stringify({ version: 1 })],
      ['거절 목록이 배열이 아니다', () => withRepo({ repoRoot: '', approved: [], rejected: {} })],
      [
        '승인 항목에 exact가 없다',
        () =>
          withRepo({
            repoRoot: '',
            approved: [{ command: 'x', dangers: [], decidedAt: '2026-01-01T00:00:00.000Z' }],
            rejected: [],
          }),
      ],
      [
        '결정 시각의 자릿수가 다르다',
        () =>
          withRepo({
            repoRoot: '',
            approved: [],
            rejected: [{ command: 'x', decidedAt: '2026-01-01T00:00:00Z' }],
          }),
      ],
    ])('%s: 이유를 돌려주고 쓰기는 던지면서 파일을 그대로 둔다', (_label, text) => {
      const path = writeRecords(text());
      expect(readCommandRecords(repo.root, { home })).toMatchObject({
        approved: [],
        rejected: [],
        error: expect.stringContaining('records.json') as string,
      });
      expect(() => approveCommand(repo.root, './x.sh', { home })).toThrow('records.json');
      expect(() => rejectCommand(repo.root, './x.sh', { home })).toThrow('records.json');
      expect(readFileSync(path, 'utf-8')).toBe(text());
    });

    it('읽을 수 없는 자리면 이유를 돌려준다', () => {
      mkdirSync(commandRecordsPath({ home }), { recursive: true });
      expect(readCommandRecords(repo.root, { home }).error).toContain('EISDIR');
    });

    it('파일이 없는 건 오류가 아니다', () => {
      expect(readCommandRecords(repo.root, { home }).error).toBeUndefined();
    });
  });

  it('같은 명령을 다시 승인해도 항목은 하나다', () => {
    approveCommand(repo.root, './x.sh', { home });
    approveCommand(repo.root, './x.sh', { home });
    expect(readCommandRecords(repo.root, { home }).approved).toHaveLength(1);
  });

  it('빈 명령은 받지 않는다', () => {
    expect(() => approveCommand(repo.root, '   ', { home })).toThrow();
  });

  it('같은 레포의 워크트리끼리 기록을 같이 본다', () => {
    const wt = join(repo.root, '..', `${repo.root.split('/').pop()}-wt`);
    git(repo.root, 'worktree', 'add', '-q', wt);
    try {
      approveCommand(wt, './from-worktree.sh', { home });
      expect(commandRepoKey(wt)).toBe(commandRepoKey(repo.root));
      expect(readCommandRecords(repo.root, { home }).approved.map((a) => a.command)).toEqual([
        './from-worktree.sh',
      ]);
    } finally {
      git(repo.root, 'worktree', 'remove', '--force', wt);
    }
  });

  it('다른 레포의 기록은 안 보인다', () => {
    const other = createRepo();
    try {
      approveCommand(other.root, './other.sh', { home });
      expect(readCommandRecords(repo.root, { home }).approved).toEqual([]);
    } finally {
      other.cleanup();
    }
  });
});
