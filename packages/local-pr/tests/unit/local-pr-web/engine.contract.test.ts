import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, type AddressInfo } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrWebEngine } from '#local-pr/local-pr-web/engine.js';
import { registerRepo } from '#local-pr/local-pr/registry.js';

/**
 * 서버 하나가 등록된 레포를 전부 연다.
 *
 * 목록에는 남의 레포가 섞여 있고 그중 하나가 옮겨지거나 .git이 깨질 수 있다.
 * 그때 나머지까지 못 보면 목록이 길수록 서버가 잘 안 뜬다.
 */
function run(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim();
}

/**
 * 목록에는 있는데 못 여는 자리를 만든다.
 *
 * `.git`이 없는 자리를 가리키는 파일이라 존재 검사는 통과하고 열 때 죽는다.
 *
 * 목록에 직접 써 넣는 이유는 `registerRepo`를 거치면 그 호출이 `gitCommonDir`를
 * 캐시해서, 뒤에 레포를 깨도 캐시된 값으로 열리기 때문이다. 이 프로세스가 한 번도
 * 안 열어 본 자리여야 진짜로 못 여는 상태가 된다.
 */
function addBrokenRepo(home: string, key: string): string {
  const dir = mkdtempSync(join(tmpdir(), `gestalt-web-broken-${randomUUID().slice(0, 8)}-`));
  writeFileSync(join(dir, '.git'), 'gitdir: /nonexistent-gestalt-broken\n', 'utf-8');

  const path = join(home, '.gestalt', 'repos.json');
  const current = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf-8')) as unknown[]) : [];
  mkdirSync(join(home, '.gestalt'), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify([...current, { key, path: dir, name: 'broken', addedAt: '' }], null, 2),
    'utf-8',
  );
  return dir;
}

function makeRepo(label: string): string {
  const repo = mkdtempSync(join(tmpdir(), `gestalt-web-${label}-${randomUUID().slice(0, 8)}-`));
  run(repo, ['init', '-q']);
  run(repo, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  run(repo, ['config', 'user.email', 't@e.st']);
  run(repo, ['config', 'user.name', 'test']);
  writeFileSync(join(repo, 'a.txt'), 'x\n');
  run(repo, ['add', '-A']);
  run(repo, ['commit', '-q', '-m', 'init']);
  return repo;
}

describe('PrWebEngine', () => {
  let home: string;
  let savedHome: string | undefined;
  const repos: string[] = [];
  let engine: PrWebEngine;

  beforeEach(() => {
    savedHome = process.env['GESTALT_HOME'];
    home = mkdtempSync(join(tmpdir(), `gestalt-web-home-${randomUUID().slice(0, 8)}-`));
    process.env['GESTALT_HOME'] = home;
    engine = new PrWebEngine();
  });

  afterEach(async () => {
    await engine.stop();
    if (savedHome === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = savedHome;
    rmSync(home, { recursive: true, force: true });
    for (const r of repos.splice(0)) rmSync(r, { recursive: true, force: true });
  });

  it('등록된 레포를 전부 연다', async () => {
    const a = makeRepo('a');
    const b = makeRepo('b');
    repos.push(a, b);
    registerRepo(a);
    registerRepo(b);

    const result = await engine.start({ repoRoot: a, port: 0, openBrowser: false });

    const res = await fetch(`${result.url}/api/repos`);
    expect((await res.json()) as unknown[]).toHaveLength(2);
  });

  it('못 여는 레포가 있어도 나머지는 연다', async () => {
    const good = makeRepo('good');
    repos.push(good);
    registerRepo(good);
    repos.push(addBrokenRepo(home, 'deadbeef'));

    const result = await engine.start({ repoRoot: good, port: 0, openBrowser: false });

    // 응답에 path는 안 실린다. 이름으로 어느 레포가 살아남았는지 본다
    const listed = (await (await fetch(`${result.url}/api/repos`)).json()) as { name: string }[];
    expect(listed).toHaveLength(1);
    expect(listed[0]!.name).toContain('good');
  });

  it('지금 자리를 못 열면 알리고 멈춘다', async () => {
    const repo = mkdtempSync(join(tmpdir(), `gestalt-web-self-${randomUUID().slice(0, 8)}-`));
    repos.push(repo);
    writeFileSync(join(repo, '.git'), 'gitdir: /nonexistent-gestalt-broken\n', 'utf-8');

    // 나머지는 건너뛰어도 되지만 정작 이 자리를 못 열면 보여줄 게 없다.
    // 메시지를 고정한다 — 인자 없는 toThrow는 registerRepo가 먼저 던져도 통과해서
    // 정작 겨냥한 가드를 지워도 초록불이었다
    await expect(engine.start({ repoRoot: repo, port: 0, openBrowser: false })).rejects.toThrow(
      /못 열/,
    );
  });

  it('같은 인스턴스로 다시 start를 불러도 앞 서버가 안 남는다', async () => {
    const repo = makeRepo('restart');
    repos.push(repo);
    registerRepo(repo);

    const first = await engine.start({ repoRoot: repo, port: 0, openBrowser: false });
    const listenersBefore = process.listenerCount('SIGINT');

    const second = await engine.start({ repoRoot: repo, port: 0, openBrowser: false });

    // 앞 서버가 참조에서만 밀려나면 소켓과 포트, SIGINT 리스너가 그대로 남는다
    expect(second.url).not.toBe(first.url);
    await expect(fetch(`${first.url}/api/repos`)).rejects.toThrow();
    expect(process.listenerCount('SIGINT')).toBe(listenersBefore);
  });

  it('지정한 포트를 이미 쓰고 있으면 다음 포트로 띄우고 그 포트를 url에 담는다', async () => {
    const repo = makeRepo('taken');
    repos.push(repo);
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const taken = (blocker.address() as AddressInfo).port;

    try {
      const result = await engine.start({ repoRoot: repo, port: taken, openBrowser: false });
      expect(result.port).toBeGreaterThan(taken);
      expect((await fetch(`http://127.0.0.1:${result.port}/api/repos`)).status).toBe(200);
      expect(result.url).toBe(`http://127.0.0.1:${result.port}`);
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  });

  it('서버를 못 띄우면 원래 에러를 던지고 그 뒤 stop()은 에러가 없다', async () => {
    const repo = makeRepo('badport');
    repos.push(repo);

    await expect(
      engine.start({ repoRoot: repo, port: 70000, openBrowser: false }),
    ).rejects.toMatchObject({ code: 'ERR_SOCKET_BAD_PORT' });
    await expect(engine.stop()).resolves.toBeUndefined();
  });
});
