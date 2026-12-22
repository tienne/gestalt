import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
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

  it('구분자가 다른 명령을 승인해도 거절을 안 지운다', () => {
    rejectCommand(repo.root, 'pnpm a && pnpm b', { home });
    approveCommand(repo.root, 'pnpm a || pnpm b', { home });
    expect(readCommandRecords(repo.root, { home }).rejected.map((r) => r.command)).toEqual([
      'pnpm a && pnpm b',
    ]);
  });

  it('기록 폴더와 파일은 다른 사용자가 못 읽는다', () => {
    const path = commandRecordsPath({ home });
    approveCommand(repo.root, './x.sh', { home });
    expect(statSync(dirname(path)).mode & 0o777).toBe(0o700);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it('git이 레포를 확인하지 못하면 다른 키로 넘어가지 않고 던진다', () => {
    rejectCommand(repo.root, './x.sh', { home });
    writeFileSync(join(repo.root, '.git', 'config'), '[core\n');
    expect(() => commandRepoKey(repo.root)).toThrow('레포를 확인하지 못했어요');
    const records = readCommandRecords(repo.root, { home });
    expect(records.error).toContain('레포를 확인하지 못했어요');
  });

  it('git 레포가 아니면 루트의 실제 경로로 묶는다', () => {
    rmSync(join(repo.root, '.git'), { recursive: true });
    rejectCommand(repo.root, './x.sh', { home });
    expect(readCommandRecords(repo.root, { home }).rejected).toHaveLength(1);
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

    it('기록 파일이 없는 자리를 가리키는 심링크면 기록 없음으로 안 본다', () => {
      const path = commandRecordsPath({ home });
      mkdirSync(dirname(path), { recursive: true });
      symlinkSync(join(home, 'gone.json'), path);
      expect(readCommandRecords(repo.root, { home }).error).toContain('심링크');
      expect(() => approveCommand(repo.root, './x.sh', { home })).toThrow('심링크');
    });

    it('기록 폴더가 없는 자리를 가리키는 심링크여도 같다', () => {
      symlinkSync(join(home, 'gone'), dirname(commandRecordsPath({ home })));
      expect(readCommandRecords(repo.root, { home }).error).toContain('심링크');
    });

    it('홈이 없는 자리를 가리키는 심링크여도 같다', () => {
      const link = join(home, 'h');
      symlinkSync(join(home, 'gone'), link);
      expect(readCommandRecords(repo.root, { home: link }).error).toContain('심링크');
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

  it('다른 레포의 기록은 안 보이고 이 레포에서 결정해도 그대로 남는다', () => {
    const other = createRepo();
    try {
      approveCommand(other.root, './other.sh', { home });
      rejectCommand(other.root, './o.sh', { home });
      expect(readCommandRecords(repo.root, { home })).toMatchObject({ approved: [], rejected: [] });

      approveCommand(repo.root, './x.sh', { home });
      const kept = readCommandRecords(other.root, { home });
      expect(kept.approved.map((a) => a.command)).toEqual(['./other.sh']);
      expect(kept.rejected.map((r) => r.command)).toEqual(['./o.sh']);
    } finally {
      other.cleanup();
    }
  });
});
