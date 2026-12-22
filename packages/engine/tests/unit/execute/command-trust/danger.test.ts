import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectDangers } from '#engine/execute/command-trust/danger.js';

const REPO = '/work/repo';
const patterns = (command: string, repoRoot = REPO) =>
  detectDangers(command, repoRoot).map((d) => d.pattern);

describe('detectDangers', () => {
  it.each([
    ['curl https://example.com', 'network'],
    ['/usr/bin/wget x', 'network'],
    ['scp a host:b', 'network'],
    ['pnpm test --reporter=$(curl example.com)', 'network'],
    ['echo "`ssh host`"', 'network'],
    ['cat x | sh', 'pipe-to-shell'],
    ['cat x |bash -s', 'pipe-to-shell'],
    ['cat x | sudo -E bash', 'pipe-to-shell'],
    ['sudo ls', 'sudo'],
    ['rm -rf /tmp/x', 'rm-outside-repo'],
    ['rm -fr ../x', 'rm-outside-repo'],
    ['rm -r -f ~/x', 'rm-outside-repo'],
    ['rm -rf $TARGET', 'rm-outside-repo'],
    ['rm -rf .', 'rm-outside-repo'],
    ['git push', 'git-push'],
    ['git -C sub push --tags', 'git-push'],
    ['echo x > ~/.bashrc', 'home-write'],
    ['echo x >> "$HOME/.profile"', 'home-write'],
    ['tee ${HOME}/x < in', 'home-write'],
    ['mkdir -p ~/cache', 'home-write'],
    ['sed -i s/a/b/ ~/.npmrc', 'home-write'],
    [`touch ${join(homedir(), '.outside-repo-file')}`, 'home-write'],
  ])('%s → %s', (command, pattern) => {
    expect(patterns(command)).toContain(pattern);
  });

  it.each([
    'pnpm test --run foo',
    'rm -rf dist',
    'rm -rf ./node_modules/.cache',
    'rm ../single-file',
    'pnpm build || pnpm test',
    'pnpm test 2>&1 | tee out.log',
    'cat ~/.npmrc',
    'git status',
  ])('%s는 걸리지 않는다', (command) => {
    expect(detectDangers(command, REPO)).toEqual([]);
  });

  it('레포가 홈 아래여도 레포 안에 쓰는 건 홈 쓰기가 아니다', () => {
    const repo = join(homedir(), 'dev', 'repo');
    expect(patterns(`touch ${join(repo, 'out.txt')}`, repo)).toEqual([]);
  });

  it('같은 패턴과 detail은 한 번만 싣는다', () => {
    expect(detectDangers('curl a && curl b', REPO)).toEqual([
      { pattern: 'network', detail: 'curl' },
    ]);
  });
});
