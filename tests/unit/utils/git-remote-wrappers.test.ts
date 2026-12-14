import { describe, expect, it, vi } from 'vitest';

// 별칭 해석이 실제 ~/.ssh/config를 읽지 않게 ssh만 실패시킨다. 못 풀면 주소를 그대로 쓴다
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const execFileSync = ((cmd: string, ...rest: unknown[]) => {
    if (cmd === 'ssh') throw new Error('ssh 차단');
    return (actual.execFileSync as (...args: unknown[]) => unknown)(cmd, ...rest);
  }) as typeof actual.execFileSync;
  return { ...actual, execFileSync };
});

import { normalizeRemoteUrl } from '#core/utils/claude-projects.js';
import { remoteMatches } from '#core/utils/parent-worktree.js';
import { parseGitHubRepo } from '#engine/harness-review/related-repos.js';
import { resolveGithubOwner } from '#engine/harness-review/github-backend.js';
import { resolveRemoteUrl } from '#engine/harness-review/remote-url.js';
import { githubSlugOf } from '#viewer/architecture/repo-visibility.js';

type Row = [
  input: string,
  normalized: string,
  matchesAcmeWidget: boolean,
  slug: string | null,
  repo: { owner: string; name: string } | null,
  owner: string | null,
];

// remote 래퍼가 core 파서로 옮기기 전에 내던 값이다. 호출처마다 다른 값이 맞는 자리도 그대로 적었다
const ROWS: Row[] = [
  [
    'git@github.com:acme/widget.git',
    'github.com/acme/widget',
    true,
    'acme/widget',
    { owner: 'acme', name: 'widget' },
    'acme',
  ],
  [
    'ssh://git@github.com/acme/widget.git',
    'github.com/acme/widget',
    true,
    'acme/widget',
    { owner: 'acme', name: 'widget' },
    'acme',
  ],
  [
    'ssh://git@github.com:22/acme/widget.git',
    'github.com/acme/widget',
    true,
    'acme/widget',
    null,
    null,
  ],
  [
    'https://github.com/acme/widget.git',
    'github.com/acme/widget',
    true,
    'acme/widget',
    { owner: 'acme', name: 'widget' },
    'acme',
  ],
  [
    'https://github.com/acme/widget',
    'github.com/acme/widget',
    true,
    'acme/widget',
    { owner: 'acme', name: 'widget' },
    'acme',
  ],
  [
    'https://user@github.com/acme/widget.git',
    'github.com/acme/widget',
    true,
    'acme/widget',
    null,
    'acme',
  ],
  [
    'https://user:token@github.com/acme/widget.git',
    'github.com/acme/widget',
    true,
    'acme/widget',
    null,
    'acme',
  ],
  ['github.com:acme/widget.git', 'github.com/acme/widget', true, 'acme/widget', null, 'acme'],
  [
    'git://github.com/acme/widget.git',
    'github.com/acme/widget',
    true,
    'acme/widget',
    { owner: 'acme', name: 'widget' },
    'acme',
  ],
  [
    'git+https://github.com/acme/widget.git',
    'github.com/acme/widget',
    true,
    null,
    { owner: 'acme', name: 'widget' },
    'acme',
  ],
  [
    'git+ssh://git@github.com/acme/widget.git',
    'github.com/acme/widget',
    true,
    null,
    { owner: 'acme', name: 'widget' },
    'acme',
  ],
  [
    'git+git@github.com:acme/widget.git',
    'github.com/acme/widget',
    true,
    'acme/widget',
    { owner: 'acme', name: 'widget' },
    'acme',
  ],
  [
    'https://www.github.com/acme/widget',
    'www.github.com/acme/widget',
    true,
    null,
    { owner: 'acme', name: 'widget' },
    'acme',
  ],
  ['git@github-work:acme/widget.git', 'github-work/acme/widget', true, null, null, null],
  ['ssh://git@github-work/acme/widget.git', 'github-work/acme/widget', true, null, null, null],
  [
    'https://github.com/acme/widget.GIT',
    'github.com/acme/widget.GIT',
    false,
    'acme/widget',
    { owner: 'acme', name: 'widget' },
    'acme',
  ],
  [
    'https://GitHub.com/Acme/Widget.git',
    'github.com/Acme/Widget',
    true,
    'Acme/Widget',
    { owner: 'Acme', name: 'Widget' },
    null,
  ],
  [
    'https://github.com/acme/widget/',
    'github.com/acme/widget',
    true,
    'acme/widget',
    { owner: 'acme', name: 'widget' },
    null,
  ],
  [
    'https://github.com/acme/widget.git/',
    'github.com/acme/widget',
    true,
    'acme/widget',
    { owner: 'acme', name: 'widget' },
    null,
  ],
  ['acme/widget', 'acme/widget', false, null, { owner: 'acme', name: 'widget' }, null],
  ['github:acme/widget', 'github/acme/widget', true, null, { owner: 'acme', name: 'widget' }, null],
  ['acme/widget.git', 'acme/widget', false, null, { owner: 'acme', name: 'widget' }, null],
  [
    'https://gitlab.example.com/acme/widget.git',
    'gitlab.example.com/acme/widget',
    true,
    null,
    null,
    null,
  ],
  [
    'git@gitlab.example.com:group/sub/widget.git',
    'gitlab.example.com/group/sub/widget',
    false,
    null,
    null,
    null,
  ],
  [
    'ssh://git@gitlab.example.com:2222/acme/widget.git',
    'gitlab.example.com/acme/widget',
    true,
    null,
    null,
    null,
  ],
  [
    'https://gitlab.example.com:8443/acme/widget',
    'gitlab.example.com/acme/widget',
    true,
    null,
    null,
    null,
  ],
  ['/tmp/acme/widget', '/tmp/acme/widget', true, null, null, null],
  ['file:///tmp/acme/widget.git', '/tmp/acme/widget', true, null, null, null],
  [
    '  https://github.com/acme/widget.git\n',
    'github.com/acme/widget',
    true,
    'acme/widget',
    { owner: 'acme', name: 'widget' },
    'acme',
  ],
  ['', '', false, null, null, null],
  ['https://github.com/acme', 'github.com/acme', false, null, null, null],
  [
    'https://github.com/acme/widget/tree/main',
    'github.com/acme/widget/tree/main',
    false,
    null,
    null,
    null,
  ],
  [
    'git@github.com:-acme/widget.git',
    'github.com/-acme/widget',
    false,
    null,
    { owner: '-acme', name: 'widget' },
    '-acme',
  ],
  ['https://notgithub.com/acme/widget', 'notgithub.com/acme/widget', true, null, null, 'acme'],
];

describe('remote 래퍼 출력 표', () => {
  it.each(ROWS)('%j', (input, normalized, matches, slug, repo, owner) => {
    expect(normalizeRemoteUrl(input)).toBe(normalized);
    expect(remoteMatches(input, 'acme/widget')).toBe(matches);
    expect(githubSlugOf(input)).toBe(slug);
    expect(parseGitHubRepo(input)).toEqual(repo);
    expect(resolveGithubOwner('/r', () => input)).toBe(owner);
  });

  it('remoteMatches는 대소문자를 안 가리고 마지막 두 칸만 본다', () => {
    expect(remoteMatches('git@github.com:Acme/Widget.git', 'acme/widget')).toBe(true);
    expect(remoteMatches('git@gitlab.example.com:group/sub/widget.git', 'sub/widget')).toBe(true);
    expect(remoteMatches('https://github.com/acme/other', 'acme/widget')).toBe(false);
  });
});

describe('resolveRemoteUrl 표', () => {
  const aliases: Record<string, string> = { 'github-work': 'github.com', corp: 'git.acme.dev' };
  const fakeSsh = (alias: string) => aliases[alias] ?? null;

  it.each([
    ['git@github-work:acme/widget.git', 'git@github.com:acme/widget.git'],
    ['ssh://git@github-work/acme/widget.git', 'ssh://git@github.com/acme/widget.git'],
    ['ssh://git@github-work:22/acme/widget.git', 'ssh://git@github.com:22/acme/widget.git'],
    ['ssh://github-work/acme/widget.git', 'ssh://github-work/acme/widget.git'],
    ['git@corp:acme/widget.git', 'git@git.acme.dev:acme/widget.git'],
    ['git@unknown:acme/widget.git', 'git@unknown:acme/widget.git'],
    ['github-work:acme/widget.git', 'github-work:acme/widget.git'],
    ['git@github.com:acme/widget.git', 'git@github.com:acme/widget.git'],
    ['https://user@github-work/acme/widget.git', 'https://user@github-work/acme/widget.git'],
    ['git://github-work/acme/widget.git', 'git://github-work/acme/widget.git'],
    ['/tmp/acme/widget', '/tmp/acme/widget'],
    ['', ''],
  ])('%s → %s', (input, expected) => {
    expect(resolveRemoteUrl(input, fakeSsh)).toBe(expected);
  });
});
