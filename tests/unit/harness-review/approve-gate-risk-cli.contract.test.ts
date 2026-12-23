import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { readRounds } from '#engine/harness-review/approve-gate.js';
import { preparePrCommits, type GhRunner } from '#engine/review-loop/index.js';
import { runApproveGate } from '../../../src/cli/commands/approve-gate.js';
import {
  cleanupFakeRepos,
  createFakeOrg,
  type FakeRepo,
  type FileMap,
} from '../../helpers/fake-repo.js';
import { spawnAsync } from '../../helpers/spawn-async.js';

const PR = { owner: 'acme', repo: 'widget-kit', prNumber: 7 };
const PR_URL = 'https://github.com/acme/widget-kit/pull/7';
const RULES = '.gestalt-structure/rules.yaml';
const SENSITIVE = `sensitivePaths:
  - { name: payments, paths: ['src/pay/**'], level: high, reason: 결제 흐름 }
  - { name: copy, paths: ['copy/**'], level: medium }
`;

interface PrFixture {
  /** 리뷰어의 클론. PR head는 아직 없다 */
  clone: FakeRepo;
  forkPoint: string;
  baseSha: string;
  headSha: string;
  gh: GhRunner;
  points: string;
}

/**
 * 원격 레포에 PR head를 `refs/pull/7/head`로만 두고 리뷰어의 클론에는 그 커밋이 없게 만든다.
 * 원격 주소는 로컬 경로라 네트워크를 안 탄다
 */
function prFixture(opts: { base: FileMap; head: FileMap; removed?: string[] }): PrFixture {
  const { repos } = createFakeOrg({
    repos: { 'widget-kit': { remote: false, files: opts.base }, clone: { remote: false } },
  });
  const upstream = repos['widget-kit']!;
  const clone = repos['clone']!;
  const forkPoint = upstream.head();
  upstream.branch('feature');
  for (const path of opts.removed ?? []) upstream.remove(path);
  const headSha = upstream.commit('feature', opts.head);
  upstream.checkout('main');
  const baseSha = upstream.commit('main moves on', { 'unrelated.txt': 'x' });
  upstream.git('update-ref', 'refs/pull/7/head', headSha);
  upstream.git('branch', '-D', 'feature');
  clone.git('remote', 'add', 'upstream', join(upstream.root, '..', 'acme', 'widget-kit.git'));
  mkdirSync(join(upstream.root, '..', 'acme'), { recursive: true });
  upstream.git('clone', '-q', '--mirror', '.', join(upstream.root, '..', 'acme', 'widget-kit.git'));
  clone.git('fetch', '-q', 'upstream', '+refs/heads/main:refs/remotes/upstream/main');
  clone.git('reset', '-q', '--hard', 'upstream/main');
  const points = JSON.stringify({ baseRef: 'main', baseSha, headSha });
  return { clone, forkPoint, baseSha, headSha, gh: () => points, points };
}

const PLAIN = { 'src/pay/charge.txt': 'charge', 'notes.txt': 'n' };

afterAll(cleanupFakeRepos);

describe('preparePrCommits', () => {
  it('로컬에 없는 head를 받아 오고 merge-base를 낸다. 체크아웃과 브랜치는 그대로다', () => {
    const f = prFixture({ base: PLAIN, head: { 'notes.txt': 'changed' } });
    const refs = f.clone.git('for-each-ref');
    expect(() => f.clone.git('cat-file', '-e', f.headSha)).toThrow();

    expect(preparePrCommits(PR, f.gh, f.clone.root)).toEqual({
      ok: true,
      repoRoot: f.clone.root,
      mergeBase: f.forkPoint,
      headSha: f.headSha,
    });
    expect(f.clone.git('for-each-ref')).toBe(refs);
    expect(f.clone.head()).toBe(f.baseSha);
    expect(f.clone.git('status', '--porcelain')).toBe('');
  });

  it('받을 수 없거나 받아도 없으면 원인과 SHA를 돌려준다', () => {
    const f = prFixture({ base: PLAIN, head: { 'notes.txt': 'changed' } });
    const gone = 'a'.repeat(40);
    const points = JSON.stringify({ baseRef: 'main', baseSha: f.baseSha, headSha: gone });
    expect(preparePrCommits(PR, () => points, f.clone.root)).toEqual({
      ok: false,
      cause: expect.stringMatching(/^head 커밋을 못 읽었다.*커밋이 없다$/),
      baseSha: f.baseSha,
      headSha: gone,
    });
    const other = preparePrCommits({ ...PR, prNumber: 8 }, () => points, f.clone.root);
    expect(other).toMatchObject({ ok: false, cause: expect.stringContaining('받지 못했다') });
  });

  it.each([
    [
      'gh가 실패하면',
      () => {
        throw new Error('not logged in');
      },
    ],
    ['SHA 꼴이 아니면', () => '{"baseRef":"main","baseSha":"--upload-pack=x","headSha":"b"}'],
  ] as [string, GhRunner][])('%s 던지지 않고 원인을 낸다', (_label, gh) => {
    const f = prFixture({ base: PLAIN, head: {} });
    const result = preparePrCommits(PR, gh, f.clone.root);
    expect(result).toMatchObject({ ok: false, cause: expect.stringContaining('조회하지 못했다') });
  });
});

describe('approve-gate의 PR 위험 등급', () => {
  const gate = (f: PrFixture, over: Parameters<typeof runApproveGate>[0] = {}) =>
    runApproveGate({ pr: PR_URL, event: 'APPROVE', ...over }, { gh: f.gh, cwd: f.clone.root });

  it('head에서 규칙을 지워도 갈라진 지점의 규칙으로 막고 그 커밋을 싣는다', async () => {
    const f = prFixture({
      base: { ...PLAIN, [RULES]: SENSITIVE },
      head: { 'src/pay/charge.txt': 'changed' },
      removed: [RULES],
    });
    const result = await gate(f, { record: true });
    expect(result.event).toBe('COMMENT');
    expect(result.gate).toMatchObject({ decision: 'block', riskLevel: 'high' });
    expect(result.gate.reason).toContain('payments(결제 흐름)');
    expect(result.risk).toMatchObject({
      level: 'high',
      baseSha: f.forkPoint,
      headSha: f.headSha,
      rulesChangedInPr: true,
    });
    expect(readRounds(result.dir)).toEqual([
      expect.objectContaining({ roundNumber: 1, riskLevel: 'high', postedEvent: 'COMMENT' }),
    ]);
  });

  it('명시하면 등급은 그대로 싣고 승인을 허용한다', async () => {
    const f = prFixture({
      base: { ...PLAIN, [RULES]: SENSITIVE },
      head: { 'src/pay/charge.txt': 'changed' },
    });
    const result = await gate(f, { scope: 'thisRound' });
    expect(result).toMatchObject({ event: 'APPROVE', recorded: false, risk: { level: 'high' } });
    expect(readRounds(result.dir)).toEqual([]);
  });

  it('medium이나 걸린 규칙이 없는 PR은 명시 없이도 승인한다', async () => {
    const base = { ...PLAIN, [RULES]: SENSITIVE };
    const medium = await gate(prFixture({ base, head: { 'copy/a.txt': 'x' } }));
    expect(medium).toMatchObject({ event: 'APPROVE', risk: { level: 'medium' } });
    const none = await gate(prFixture({ base, head: { 'notes.txt': 'x' } }));
    expect(none).toMatchObject({ event: 'APPROVE', risk: { level: 'none', reasons: [] } });
  });

  it('갈라진 지점의 규칙 파일이 깨졌으면 unknown으로 막는다', async () => {
    const f = prFixture({
      base: { ...PLAIN, [RULES]: 'nope: []\n' },
      head: { [RULES]: SENSITIVE },
    });
    const result = await gate(f);
    expect(result).toMatchObject({ event: 'COMMENT', risk: { level: 'unknown' } });
    expect(result.gate.reason).toContain('nope');
  });

  it('head 커밋을 못 읽으면 unknown으로 막는다', async () => {
    const f = prFixture({ base: PLAIN, head: { 'notes.txt': 'x' } });
    f.clone.git('remote', 'set-url', 'upstream', join(f.clone.root, 'missing.git'));
    const result = await gate(f);
    expect(result).toMatchObject({
      event: 'COMMENT',
      risk: { level: 'unknown', headSha: f.headSha },
    });
    expect(result.risk?.unknownCause).toContain('head 커밋을 못 읽었다');
  });

  it('승인을 내려던 라운드가 아니거나 PR이 없으면 등급을 안 구한다', async () => {
    const f = prFixture({ base: PLAIN, head: { 'notes.txt': 'x' } });
    const never: GhRunner = () => {
      throw new Error('gh를 부르면 안 된다');
    };
    const deps = { gh: never, cwd: f.clone.root };
    for (const event of ['COMMENT', 'REQUEST_CHANGES']) {
      const result = await runApproveGate({ pr: PR_URL, event }, deps);
      expect(result).toMatchObject({ event, risk: null });
      expect(result.round).not.toHaveProperty('riskLevel');
    }
    expect((await runApproveGate({ event: 'APPROVE' }, deps)).risk).toBeNull();
  });
});

describe('CLI approve-gate --pr', { timeout: 60_000 }, () => {
  it('출력 JSON에 등급과 이유, 규칙을 읽은 커밋이 실리고 --record가 등급을 남긴다', async () => {
    const f = prFixture({
      base: { ...PLAIN, [RULES]: SENSITIVE },
      head: { 'src/pay/charge.txt': 'changed' },
    });
    const binDir = join(f.clone.root, '..', 'bin');
    mkdirSync(binDir);
    writeFileSync(join(binDir, 'gh'), `#!/bin/sh\nprintf '%s' '${f.points}'\n`);
    chmodSync(join(binDir, 'gh'), 0o755);
    const tsx = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
    const flags = ['--pr', PR_URL, '--event', 'APPROVE', '--record'];
    const { status, stdout } = await spawnAsync(
      process.execPath,
      ['--import', tsx, resolve('bin/gestalt.ts'), 'review-loop', 'approve-gate', ...flags],
      {
        cwd: f.clone.root,
        env: { ...process.env, PATH: `${binDir}${delimiter}${process.env['PATH'] ?? ''}` },
      },
    );

    expect(status).toBe(0);
    const out = JSON.parse(stdout) as Awaited<ReturnType<typeof runApproveGate>>;
    expect(out).toMatchObject({ event: 'COMMENT', recorded: true });
    expect(out.risk).toMatchObject({
      level: 'high',
      baseSha: f.forkPoint,
      reasons: [{ rule: 'payments', reason: '결제 흐름', targets: ['src/pay/charge.txt'] }],
    });
    expect(readRounds(out.dir)[0]!.riskLevel).toBe('high');
  });
});
