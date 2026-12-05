import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { EventStore } from '#core/events/store.js';
import { SessionManager } from '#engine/interview/session.js';
import { buildTrailHtml } from '#viewer/trail/build.js';
import { trailDbPath } from '#viewer/trail/store.js';
import { serveTrail, trailCommand } from '../../../src/cli/commands/trail.js';

describe('gestalt trail --out', () => {
  let home: string;
  let prevHome: string | undefined;
  let repoA: string;
  let base: string;

  beforeAll(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'gestalt-trail-')));
    repoA = join(base, 'repo-a');
    execFileSync('git', ['init', '-q', '-b', 'main', repoA], { stdio: 'ignore' });
    execFileSync(
      'git',
      [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@example.com',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'init',
      ],
      { cwd: repoA, stdio: 'ignore' },
    );
  });
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  beforeEach(() => {
    home = resolve(`.gestalt-test/trail-cli-${randomUUID()}`);
    prevHome = process.env.GESTALT_HOME;
    process.env.GESTALT_HOME = home;
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
    if (prevHome === undefined) delete process.env.GESTALT_HOME;
    else process.env.GESTALT_HOME = prevHome;
    rmSync(home, { recursive: true, force: true });
  });

  it('db가 없으면 db를 만들지 않고 빈 목록 안내 HTML을 쓴다', async () => {
    const out = join(home, 'out', 'trail.html');
    await trailCommand({ out });
    expect(process.exitCode ?? 0).toBe(0);
    expect(readFileSync(out, 'utf8')).toContain('아직 기록된 세션이 없어요');
    expect(existsSync(trailDbPath())).toBe(false);
  });

  it('현재 레포 세션만 담고 --all이면 전부 담는다', async () => {
    const writer = new EventStore(trailDbPath());
    const manager = new SessionManager(writer);
    const a = manager.create('레포 A 인터뷰', 'greenfield', {
      repoRoot: repoA,
      worktreePath: repoA,
      branch: 'main',
    });
    const b = manager.create('레포 B 인터뷰', 'greenfield', {
      repoRoot: join(base, 'repo-b'),
      worktreePath: join(base, 'repo-b'),
      branch: 'main',
    });
    writer.close();

    const scoped = buildTrailHtml({ cwd: repoA });
    expect(scoped).toContain(a.sessionId);
    expect(scoped.split(b.sessionId)).toHaveLength(1);

    const out = join(home, 'all.html');
    await trailCommand({ out, all: true });
    const all = readFileSync(out, 'utf8');
    expect(all).toContain(a.sessionId);
    expect(all).toContain(b.sessionId);
  });

  it('--out이 없으면 127.0.0.1 서버를 띄우고 주소를 찍는다', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const server = await serveTrail({ all: true, port: '0' });
    try {
      expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
      expect(log).toHaveBeenCalledWith(`trail: ${server.url}`);
      expect(existsSync(trailDbPath())).toBe(false);
    } finally {
      await server.close();
    }
  });

  it('--port가 정수가 아니면 서버를 안 띄운다', async () => {
    await expect(serveTrail({ port: 'abc' })).rejects.toThrow('--port');
  });
});
