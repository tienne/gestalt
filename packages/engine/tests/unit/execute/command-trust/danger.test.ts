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
    [`touch ${join(homedir(), '.outside-repo-file').toUpperCase()}`, 'home-write'],
    ['cp -t~/x a', 'home-write'],
    ['dd if=a of=~/x', 'home-write'],
    ['echo x >&~/x', 'home-write'],
    ['echo x >& ~/x', 'home-write'],
    ['echo x >&$HOME/x', 'home-write'],
    ['echo x &> ~/x', 'home-write'],
    ['echo x >| ~/x', 'home-write'],
    ['echo x > "$HOME"/x', 'home-write'],
    // 줄 이음 역슬래시로 단어를 떼어 놓은 꼴
    ['git \\\n push origin main', 'git-push'],
    ['cu\\\nrl example.com', 'network'],
    ['pnpm test > \\\n ~/.bashrc', 'home-write'],
    ['pnpm test a\\\\\nrm -rf dist /x', 'rm-outside-repo'],
    ['cat x |\n sh', 'pipe-to-shell'],
    ['cat x | (sh)', 'pipe-to-shell'],
    // 인자로 온 구분자 글자 뒤에 숨긴 꼴
    ['rm -rf dist 2>&1 /x', 'rm-outside-repo'],
    ["rm -rf dist ';' /x", 'rm-outside-repo'],
    ["rm -rf dist '|' ~/x", 'rm-outside-repo'],
    ["rm -rf dist '(' /x", 'rm-outside-repo'],
    ["tee log ';' ~/.zshrc", 'home-write'],
    ["git ';' push", 'git-push'],
    ['rm -rf dist {..,}/x', 'rm-outside-repo'],
    ['rm -rf dist [.][.]/x', 'rm-outside-repo'],
    // -로 시작하지만 옵션이 아닌 경로
    ['rm -rf dist -- -x/../../../sib', 'rm-outside-repo'],
    ["rm -rf dist 'x -/../../../sib'", 'rm-outside-repo'],
    ['rm -rf dist -/../../sib', 'rm-outside-repo'],
    // 자리를 옮긴 뒤의 상대 경로
    ['cd .. && rm -rf dist', 'rm-outside-repo'],
    ['cd sub && cd ../.. && rm -rf dist', 'rm-outside-repo'],
    ['cd sub; rm -rf ..', 'rm-outside-repo'],
    ['cd a/b || rm -rf ..', 'rm-outside-repo'],
    ['(cd a/b); rm -rf ..', 'rm-outside-repo'],
    ['cd "a b/../../.." && rm -rf dist', 'rm-outside-repo'],
    ['cd $DIR && rm -rf dist', 'rm-outside-repo'],
    ['cd - && rm -rf dist', 'rm-outside-repo'],
    ['cd && rm -rf dist', 'rm-outside-repo'],
    ['pushd /tmp && rm -rf dist', 'rm-outside-repo'],
    ['popd && rm -rf dist', 'rm-outside-repo'],
    ['chdir .. && rm -rf dist', 'rm-outside-repo'],
    ['cd ~ && touch x', 'home-write'],
    ['cd ~ && echo x > .bashrc', 'home-write'],
    ['rm --recursive /x', 'rm-outside-repo'],
    ['rm -R /x', 'rm-outside-repo'],
  ])('%s → %s', (command, pattern) => {
    expect(patterns(command)).toContain(pattern);
  });

  it.each([
    ...['curl', 'wget', 'ssh', 'scp', 'sftp', 'nc', 'ncat', 'telnet'].map((c) => [
      `${c} h 1`,
      'network',
    ]),
    ...['sudo', 'doas'].map((c) => [`${c} ls`, 'sudo']),
    ...['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'].map((c) => [`cat x | ${c}`, 'pipe-to-shell']),
    ...['sudo', 'doas', 'env', 'exec', 'command'].map((c) => [`cat x | ${c} sh`, 'pipe-to-shell']),
    ['cat x | X=1 sh', 'pipe-to-shell'],
    ...['cp', 'mv', 'tee', 'touch', 'mkdir', 'ln', 'install', 'rsync', 'truncate'].map((c) => [
      `${c} a ~/x`,
      'home-write',
    ]),
    ...['chmod', 'chown', 'rm', 'rmdir'].map((c) => [`${c} ~/x`, 'home-write']),
  ])('명령 이름마다 걸린다: %s → %s', (command, pattern) => {
    expect(patterns(command!)).toContain(pattern);
  });

  it.each([
    'pnpm test --run foo',
    'rm -rf dist',
    'rm -rf ./node_modules/.cache',
    'rm -rf ..cache',
    'docker build \\\n -t app .',
    'pnpm test > out.log',
    'pnpm test >&2',
    'pnpm test 2>&-',
    'rm ../single-file',
    'pnpm build || pnpm test',
    'pnpm test 2>&1 | tee out.log',
    'cat ~/.npmrc',
    'cd packages/x && rm -rf dist',
    'rm -rf -v dist',
    'rm -rf -- dist',
    'git status',
  ])('%s는 걸리지 않는다', (command) => {
    expect(detectDangers(command, REPO)).toEqual([]);
  });

  it('레포가 홈 아래여도 레포 안에 쓰는 건 홈 쓰기가 아니다', () => {
    const repo = join(homedir(), 'dev', 'repo');
    expect(patterns(`touch ${join(repo, 'out.txt')}`, repo)).toEqual([]);
    expect(patterns('echo x > out.txt', repo)).toEqual([]);
  });

  it.each(['echo x >> ../../x', 'cp a ../../x', 'touch ../sibling'])(
    '레포가 홈 아래면 상대 경로로 레포를 벗어나는 %s도 홈 쓰기다',
    (command) => {
      expect(patterns(command, join(homedir(), 'dev', 'repo'))).toContain('home-write');
    },
  );

  it('레포 루트 자체를 지우는 것도 레포 밖으로 본다', () => {
    expect(patterns(`rm -rf ${REPO}`)).toContain('rm-outside-repo');
  });

  it('같은 패턴과 detail은 한 번만 싣는다', () => {
    expect(detectDangers('curl a && curl b', REPO)).toEqual([
      { pattern: 'network', detail: 'curl' },
    ]);
  });
});
