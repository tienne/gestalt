import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { EventStore } from '#core/events/store.js';
import { SessionManager } from '#engine/interview/session.js';
import { buildBlickHtml } from '#viewer/blick/build.js';
import { blickDbPath } from '#viewer/blick/store.js';
import { serveBlick, blickCommand } from '../../../src/cli/commands/blick.js';

describe('gestalt blick --out', () => {
  let home: string;
  let prevHome: string | undefined;
  let repoA: string;
  let base: string;

  beforeAll(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'gestalt-blick-')));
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
    home = resolve(`.gestalt-test/blick-cli-${randomUUID()}`);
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
    const out = join(home, 'out', 'blick.html');
    await blickCommand({ out });
    expect(process.exitCode ?? 0).toBe(0);
    expect(readFileSync(out, 'utf8')).toContain('아직 기록된 세션이 없어요');
    expect(existsSync(blickDbPath())).toBe(false);
  });

  it('현재 레포 세션만 담고 --all이면 전부 담는다', async () => {
    const writer = new EventStore(blickDbPath());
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

    const scoped = buildBlickHtml({ cwd: repoA });
    expect(scoped).toContain(a.sessionId);
    expect(scoped.split(b.sessionId)).toHaveLength(1);

    const out = join(home, 'all.html');
    await blickCommand({ out, all: true });
    const all = readFileSync(out, 'utf8');
    expect(all).toContain(a.sessionId);
    expect(all).toContain(b.sessionId);
  });

  it('--out이 없으면 127.0.0.1 서버를 띄우고 주소를 찍는다', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const server = await serveBlick({ all: true, port: '0' });
    try {
      expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
      expect(log).toHaveBeenCalledWith(`blick: ${server.url}`);
      expect(existsSync(blickDbPath())).toBe(false);
    } finally {
      await server.close();
    }
  });

  it('--port가 정수가 아니면 서버를 안 띄운다', async () => {
    await expect(serveBlick({ port: 'abc' })).rejects.toThrow('--port');
  });

  it('--conductor-port가 포트 범위 밖이면 서버를 안 띄운다', async () => {
    for (const conductorPort of ['abc', '0']) {
      await expect(serveBlick({ port: '0', conductorPort })).rejects.toThrow('--conductor-port는');
    }
  });

  it('--out은 주문 링크를 싣지 않아서 --conductor-port를 무시한다고 알리고 파일을 뽑는다', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const out = join(home, 'out', 'blick.html');
    await blickCommand({ out, conductorPort: '65536' });
    expect(process.exitCode ?? 0).toBe(0);
    expect(err.mock.calls.map((c) => c[0])).toEqual([
      '--out에는 --conductor-port를 쓰지 않아요. 무시하고 파일만 뽑아요.',
    ]);
    expect(existsSync(out)).toBe(true);
  });
});
