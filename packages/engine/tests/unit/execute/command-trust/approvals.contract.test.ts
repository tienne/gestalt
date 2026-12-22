import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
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

  it('위험 패턴이 든 명령과 조각으로 못 나누는 명령은 exact로 남긴다', () => {
    expect(approveCommand(repo.root, 'pnpm e2e', { home }).exact).toBe(false);
    const danger = approveCommand(repo.root, 'curl -s localhost:3000/health', { home });
    expect(danger).toMatchObject({ exact: true, dangers: ['network'] });
    expect(approveCommand(repo.root, 'test "$(cat VERSION)" = 1', { home }).exact).toBe(true);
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
