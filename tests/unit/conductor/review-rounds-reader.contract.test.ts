import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as childProcess from 'node:child_process';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { EventStore } from '#core/events/store.js';
import { LocalPrEngine } from '#local-pr/local-pr/engine.js';
import { reviewsDbPath } from '#local-pr/local-pr/git.js';
import { commonGitDir, localPrReviewRounds } from '../../../src/cli/commands/conductor-results.js';

// 화면 서버는 프로세스를 띄우지 않는다. reader가 git을 부르면 바로 드러나게 함수마다 기록을 단다
vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>();
  return {
    ...real,
    execFileSync: vi.fn(real.execFileSync),
    execFile: vi.fn(real.execFile),
    execSync: vi.fn(real.execSync),
    exec: vi.fn(real.exec),
    spawnSync: vi.fn(real.spawnSync),
    spawn: vi.fn(real.spawn),
  };
});

// 같은 reader가 워커 워크트리 판정을 다시 쓰는지 보려고 readFileSync에 기록만 단다
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  return { ...real, readFileSync: vi.fn(real.readFileSync) };
});

function readsOf(file: string): number {
  return vi.mocked(readFileSync).mock.calls.filter(([f]) => String(f) === file).length;
}

function spawnCalls(): number {
  const fns = [
    childProcess.execFileSync,
    childProcess.execFile,
    childProcess.execSync,
    childProcess.exec,
    childProcess.spawnSync,
    childProcess.spawn,
  ] as unknown as { mock: { calls: unknown[] } }[];
  return fns.reduce((n, f) => n + f.mock.calls.length, 0);
}

// 컨덕터 상세의 ship 카드는 레포의 reviews.db를 읽기 전용으로 연다. 실제 git 레포와 로컬 PR
// 엔진이 쓴 db를 그대로 읽어야 라운드 번호와 판정이 화면과 어긋나지 않는다
function run(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim();
}

describe('로컬 PR 리뷰 라운드 reader', () => {
  let repo: string;
  let engine: LocalPrEngine;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'gestalt-rounds-'));
    run(repo, ['init', '-q']);
    run(repo, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    run(repo, ['config', 'user.email', 't@e.st']);
    run(repo, ['config', 'user.name', 'test']);
    writeFileSync(join(repo, 'a.txt'), 'line1\n');
    run(repo, ['add', '-A']);
    run(repo, ['commit', '-q', '-m', 'init']);
    run(repo, ['checkout', '-q', '-b', 'feat/x']);
    writeFileSync(join(repo, 'a.txt'), 'line1\nline2\n');
    run(repo, ['commit', '-q', '-am', '두 번째 줄']);

    const db = reviewsDbPath(repo);
    mkdirSync(join(db, '..'), { recursive: true });
    engine = new LocalPrEngine(repo, new EventStore(db));
  });

  afterEach(() => {
    engine.dispose();
    rmSync(repo, { recursive: true, force: true });
  });

  it('브랜치의 로컬 PR 라운드와 판정, 코멘트 수를 읽는다', () => {
    const pr = engine.create({ title: 't', author: 'codex:worker-1' });
    engine.comment(pr.id, { author: 'gestalt:review', path: 'a.txt', line: 2, body: '확인' });
    engine.comment(pr.id, { author: 'gestalt:review', path: 'a.txt', body: '하나 더' });
    engine.review(pr.id, {
      reviewer: 'gestalt:review',
      verdict: 'request_changes',
      summary: '고칠 게 있어요',
    });

    const reader = localPrReviewRounds([repo]);
    expect(reader.rounds(repo, 'feat/x')).toEqual([
      { round: 1, verdict: 'request_changes', comments: 2 },
      { round: 2, verdict: null, comments: 0 },
    ]);
    expect(reader.rounds(repo, 'feat/other')).toBeNull();
  });

  it('리뷰 이벤트가 쌓이면 스탬프가 바뀐다', () => {
    const pr = engine.create({ title: 't', author: 'codex:worker-1' });
    const reader = localPrReviewRounds([repo]);
    const before = reader.stamp(repo);
    engine.review(pr.id, { reviewer: 'gestalt:review', verdict: 'approve', summary: '좋아요' });
    expect(reader.stamp(repo)).not.toBe(before);
  });

  it('git 레포가 아닌 경로는 모름으로 두고 db를 만들지 않는다', () => {
    const plain = mkdtempSync(join(tmpdir(), 'gestalt-rounds-plain-'));
    try {
      const reader = localPrReviewRounds([plain]);
      expect(reader.stamp(plain)).toBe('-');
      expect(reader.rounds(plain, 'feat/x')).toBeNull();
      expect(existsSync(join(plain, '.gestalt'))).toBe(false);
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it('로컬 PR을 쓴 적 없는 git 레포는 모름으로 두고 reviews.db와 디렉토리를 만들지 않는다', () => {
    const fresh = mkdtempSync(join(tmpdir(), 'gestalt-rounds-fresh-'));
    try {
      run(fresh, ['init', '-q']);
      const db = reviewsDbPath(fresh);
      const reader = localPrReviewRounds([fresh]);
      reader.stamp(fresh);
      expect(reader.rounds(fresh, 'main')).toBeNull();
      expect(existsSync(db)).toBe(false);
      expect(existsSync(join(db, '..'))).toBe(false);
      expect(existsSync(join(fresh, '.gestalt'))).toBe(false);
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  });

  it('git을 띄우지 않고 읽는다', () => {
    const pr = engine.create({ title: 't', author: 'codex:worker-1' });
    engine.review(pr.id, { reviewer: 'gestalt:review', verdict: 'approve', summary: '좋아요' });
    vi.clearAllMocks();
    const reader = localPrReviewRounds([repo]);
    reader.stamp(repo);
    expect(reader.rounds(repo, 'feat/x')).not.toBeNull();
    expect(spawnCalls()).toBe(0);
  });

  it('워크트리에서 불러도 본체와 같은 reviews.db를 읽는다', () => {
    const wt = join(mkdtempSync(join(tmpdir(), 'gestalt-rounds-wt-')), 'wt');
    try {
      run(repo, ['worktree', 'add', '-q', '-b', 'feat/wt', wt]);
      expect(join(commonGitDir(wt)!, '..', '.gestalt', 'reviews.db')).toBe(reviewsDbPath(wt));
      expect(commonGitDir(wt)).toBe(commonGitDir(repo));
      expect(commonGitDir(wt, { worktreeOnly: true })).toBe(commonGitDir(repo));

      const pr = engine.create({ title: 't', author: 'codex:worker-1' });
      engine.review(pr.id, { reviewer: 'gestalt:review', verdict: 'approve', summary: '좋아요' });
      // 워커 워크트리는 repoPaths에 없어 worktreeOnly로 찾는다
      const reader = localPrReviewRounds([repo]);
      expect(reader.rounds(wt, 'feat/x')).toEqual(reader.rounds(repo, 'feat/x'));
      expect(reader.stamp(wt)).toBe(reader.stamp(repo));
    } finally {
      rmSync(join(wt, '..'), { recursive: true, force: true });
    }
  });

  it('지운 워크트리는 위 디렉토리의 바깥 레포를 잡지 않고 모름으로 둔다', () => {
    const outer = mkdtempSync(join(tmpdir(), 'gestalt-rounds-outer-'));
    try {
      run(outer, ['init', '-q']);
      const wt = join(outer, 'wt');
      run(repo, ['worktree', 'add', '-q', '-b', 'feat/gone', wt]);
      expect(commonGitDir(wt)).toBe(commonGitDir(repo));
      rmSync(wt, { recursive: true, force: true });
      expect(commonGitDir(wt)).toBeNull();
      expect(localPrReviewRounds([]).rounds(wt, 'feat/x')).toBeNull();
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  });

  it('commondir가 있는데 gitdir이 공용 디렉토리의 worktrees 아래가 아니면 믿지 않는다', () => {
    const forged = mkdtempSync(join(tmpdir(), 'gestalt-rounds-forged-'));
    try {
      const gitdir = join(forged, 'meta');
      mkdirSync(gitdir);
      writeFileSync(join(gitdir, 'commondir'), `${join(repo, '.git')}\n`);
      const wt = join(forged, 'wt');
      mkdirSync(wt);
      writeFileSync(join(wt, '.git'), `gitdir: ${gitdir}\n`);
      expect(commonGitDir(wt)).toBeNull();
    } finally {
      rmSync(forged, { recursive: true, force: true });
    }
  });

  it('워커 워크트리 자리에서는 다른 레포의 .git을 가리키게 고친 .git 파일을 믿지 않는다', () => {
    const pr = engine.create({ title: 't', author: 'codex:worker-1' });
    engine.review(pr.id, { reviewer: 'gestalt:review', verdict: 'approve', summary: '좋아요' });
    const forged = mkdtempSync(join(tmpdir(), 'gestalt-rounds-forged-git-'));
    try {
      writeFileSync(join(forged, '.git'), `gitdir: ${join(repo, '.git')}\n`);
      expect(commonGitDir(forged, { worktreeOnly: true })).toBeNull();
      expect(localPrReviewRounds([]).rounds(forged, 'feat/x')).toBeNull();
      // repoPaths에 적은 레포는 사람이 고른 자리라 rev-parse처럼 따라간다
      expect(localPrReviewRounds([forged]).rounds(forged, 'feat/x')).not.toBeNull();
    } finally {
      rmSync(forged, { recursive: true, force: true });
    }
  });

  it('워커 워크트리 자리에서는 다른 레포의 worktrees 자리를 가리키게 고친 .git 파일을 믿지 않는다', () => {
    const pr = engine.create({ title: 't', author: 'codex:worker-1' });
    engine.review(pr.id, { reviewer: 'gestalt:review', verdict: 'approve', summary: '좋아요' });
    const outer = mkdtempSync(join(tmpdir(), 'gestalt-rounds-forged-wt-'));
    try {
      const other = join(outer, 'other');
      run(repo, ['worktree', 'add', '-q', '-b', 'feat/other', other]);
      const forged = join(outer, 'forged');
      mkdirSync(forged);
      writeFileSync(join(forged, '.git'), `gitdir: ${join(repo, '.git', 'worktrees', 'other')}\n`);
      expect(commonGitDir(forged, { worktreeOnly: true })).toBeNull();
      expect(localPrReviewRounds([]).rounds(forged, 'feat/x')).toBeNull();
      expect(localPrReviewRounds([]).rounds(other, 'feat/x')).not.toBeNull();
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  });

  it('워커 워크트리 자리의 .git이 다른 워크트리 .git으로 가는 심링크면 믿지 않는다', () => {
    const pr = engine.create({ title: 't', author: 'codex:worker-1' });
    engine.review(pr.id, { reviewer: 'gestalt:review', verdict: 'approve', summary: '좋아요' });
    const outer = mkdtempSync(join(tmpdir(), 'gestalt-rounds-forged-link-'));
    try {
      const other = join(outer, 'other');
      run(repo, ['worktree', 'add', '-q', '-b', 'feat/other', other]);
      const absolute = join(outer, 'absolute');
      mkdirSync(absolute);
      symlinkSync(join(other, '.git'), join(absolute, '.git'));
      const relative = join(outer, 'relative');
      mkdirSync(relative);
      symlinkSync(join('..', 'other', '.git'), join(relative, '.git'));
      for (const forged of [absolute, relative]) {
        expect(commonGitDir(forged, { worktreeOnly: true })).toBeNull();
        expect(localPrReviewRounds([]).rounds(forged, 'feat/x')).toBeNull();
      }
      expect(localPrReviewRounds([]).rounds(other, 'feat/x')).not.toBeNull();
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  });

  it('워커 워크트리의 역참조 파일이 없으면 믿지 않고 같은 reader도 앞 결과를 다시 쓰지 않는다', () => {
    const pr = engine.create({ title: 't', author: 'codex:worker-1' });
    engine.review(pr.id, { reviewer: 'gestalt:review', verdict: 'approve', summary: '좋아요' });
    const outer = mkdtempSync(join(tmpdir(), 'gestalt-rounds-back-'));
    try {
      const wt = join(outer, 'wt');
      run(repo, ['worktree', 'add', '-q', '-b', 'feat/back', wt]);
      const reader = localPrReviewRounds([]);
      reader.stamp(wt);
      expect(reader.rounds(wt, 'feat/x')).not.toBeNull();

      rmSync(join(commonGitDir(repo)!, 'worktrees', basename(wt), 'gitdir'));
      expect(commonGitDir(wt, { worktreeOnly: true })).toBeNull();
      expect(reader.rounds(wt, 'feat/x')).toBeNull();
      expect(reader.stamp(wt)).toBe('-');
      expect(localPrReviewRounds([]).rounds(wt, 'feat/x')).toBeNull();
      // repoPaths에 적은 자리면 역참조 없이도 rev-parse처럼 따라간다
      expect(localPrReviewRounds([wt]).rounds(wt, 'feat/x')).not.toBeNull();
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  });

  it('같은 reader가 읽은 워커 워크트리의 .git을 심링크로 바꾸면 앞 결과를 다시 쓰지 않는다', () => {
    const pr = engine.create({ title: 't', author: 'codex:worker-1' });
    engine.review(pr.id, { reviewer: 'gestalt:review', verdict: 'approve', summary: '좋아요' });
    const outer = mkdtempSync(join(tmpdir(), 'gestalt-rounds-swap-'));
    try {
      const wt = join(outer, 'wt');
      const other = join(outer, 'other');
      run(repo, ['worktree', 'add', '-q', '-b', 'feat/swap', wt]);
      run(repo, ['worktree', 'add', '-q', '-b', 'feat/other', other]);
      const reader = localPrReviewRounds([]);
      reader.stamp(wt);
      expect(reader.rounds(wt, 'feat/x')).not.toBeNull();

      rmSync(join(wt, '.git'));
      symlinkSync(join(other, '.git'), join(wt, '.git'));
      expect(reader.rounds(wt, 'feat/x')).toBeNull();
      expect(reader.rounds(other, 'feat/x')).not.toBeNull();
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  });

  it('commondir가 없는 .git 파일(--separate-git-dir)은 rev-parse --git-common-dir와 같은 자리를 쓴다', () => {
    const base = mkdtempSync(join(tmpdir(), 'gestalt-rounds-sep-'));
    try {
      const wt = join(base, 'wt');
      run(base, ['init', '-q', '--separate-git-dir', join(base, 'sep.git'), wt]);
      const viaGit = realpathSync(resolve(wt, run(wt, ['rev-parse', '--git-common-dir'])));
      expect(commonGitDir(wt)).toBe(viaGit);
      // 워커 워크트리로 받은 루트면 git worktree add로 만든 자리가 아니라서 믿지 않는다
      expect(commonGitDir(wt, { worktreeOnly: true })).toBeNull();
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('리뷰가 더 쌓이면 같은 reader도 새 라운드를 읽는다', () => {
    const pr = engine.create({ title: 't', author: 'codex:worker-1' });
    const reader = localPrReviewRounds([repo]);
    expect(reader.rounds(repo, 'feat/x')).toEqual([{ round: 1, verdict: null, comments: 0 }]);
    engine.review(pr.id, {
      reviewer: 'gestalt:review',
      verdict: 'request_changes',
      summary: '고칠 게 있어요',
    });
    expect(reader.rounds(repo, 'feat/x')).toEqual([
      { round: 1, verdict: 'request_changes', comments: 0 },
      { round: 2, verdict: null, comments: 0 },
    ]);
  });

  it('같은 reader는 워커 워크트리의 .git이 그대로면 앞 결과를 다시 쓰고 .git을 고치면 다시 찾는다', () => {
    const pr = engine.create({ title: 't', author: 'codex:worker-1' });
    engine.review(pr.id, { reviewer: 'gestalt:review', verdict: 'approve', summary: '좋아요' });
    const outer = mkdtempSync(join(tmpdir(), 'gestalt-rounds-hit-'));
    try {
      const wt = join(outer, 'wt');
      run(repo, ['worktree', 'add', '-q', '-b', 'feat/hit', wt]);
      const reader = localPrReviewRounds([]);
      expect(reader.rounds(wt, 'feat/x')).not.toBeNull();

      vi.mocked(readFileSync).mockClear();
      expect(reader.rounds(wt, 'feat/x')).not.toBeNull();
      reader.stamp(wt);
      expect(readsOf(join(wt, '.git'))).toBe(0);

      writeFileSync(join(wt, '.git'), readFileSync(join(wt, '.git'), 'utf8'));
      vi.mocked(readFileSync).mockClear();
      expect(reader.rounds(wt, 'feat/x')).not.toBeNull();
      expect(readsOf(join(wt, '.git'))).toBeGreaterThan(0);
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  });

  it('워커 워크트리를 못 찾은 결과는 기억하지 않아 나중에 만들면 같은 reader가 찾는다', () => {
    const pr = engine.create({ title: 't', author: 'codex:worker-1' });
    engine.review(pr.id, { reviewer: 'gestalt:review', verdict: 'approve', summary: '좋아요' });
    const outer = mkdtempSync(join(tmpdir(), 'gestalt-rounds-late-'));
    try {
      const wt = join(outer, 'wt');
      const reader = localPrReviewRounds([]);
      expect(reader.rounds(wt, 'feat/x')).toBeNull();
      expect(reader.stamp(wt)).toBe('-');

      run(repo, ['worktree', 'add', '-q', '-b', 'feat/late', wt]);
      expect(reader.rounds(wt, 'feat/x')).not.toBeNull();
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  });
});
