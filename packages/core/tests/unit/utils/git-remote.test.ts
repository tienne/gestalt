import { describe, expect, it } from 'vitest';
import { githubRepoOf, parseGitRemote, resolveSshAlias } from '#core/utils/git-remote.js';

describe('parseGitRemote', () => {
  it('https 주소를 칸으로 나눈다', () => {
    expect(parseGitRemote('https://user:token@GitHub.com:8443/acme/widget.git/')).toEqual({
      scheme: 'https',
      user: 'user:token',
      host: 'GitHub.com',
      port: '8443',
      form: 'url',
      path: 'acme/widget',
      owner: 'acme',
      name: 'widget',
    });
  });

  it('scp 꼴은 scheme이 없고 콜론 뒤 숫자를 포트로 안 읽는다', () => {
    expect(parseGitRemote('git@github.com:22/widget.git')).toMatchObject({
      scheme: null,
      user: 'git',
      host: 'github.com',
      port: null,
      form: 'scp',
      path: '22/widget',
      owner: '22',
      name: 'widget',
    });
  });

  it('로컬 경로는 호스트가 비고 경로가 세 칸이면 owner와 name이 없다', () => {
    expect(parseGitRemote('/tmp/acme/widget')).toMatchObject({
      host: '',
      form: 'path',
      path: 'tmp/acme/widget',
      owner: null,
      name: null,
    });
  });

  it('대문자 .git은 경로에 남긴다', () => {
    expect(parseGitRemote('https://github.com/acme/widget.GIT')?.path).toBe('acme/widget.GIT');
  });

  it('빈 문자열은 null이다', () => {
    expect(parseGitRemote('   ')).toBeNull();
  });
});

describe('githubRepoOf', () => {
  it('github.com 주소에서 owner와 name을 꺼내고 .git은 대소문자 없이 뗀다', () => {
    expect(githubRepoOf('git@github.com:acme/widget.GIT')).toEqual({
      owner: 'acme',
      name: 'widget',
    });
  });

  it('기본은 github.com만 받는다', () => {
    expect(githubRepoOf('https://gitlab.example.com/acme/widget')).toBeNull();
    expect(githubRepoOf('https://www.github.com/acme/widget')).toBeNull();
    expect(githubRepoOf('https://www.github.com/acme/widget', { allowWww: true })).toEqual({
      owner: 'acme',
      name: 'widget',
    });
  });

  it('requireGithubHost가 false면 호스트를 안 본다', () => {
    expect(
      githubRepoOf('https://gitlab.example.com/acme/widget', { requireGithubHost: false }),
    ).toEqual({ owner: 'acme', name: 'widget' });
  });

  it('축약 꼴은 allowShorthand일 때만 받는다', () => {
    expect(githubRepoOf('github:acme/widget')).toBeNull();
    expect(githubRepoOf('github:acme/widget', { allowShorthand: true })).toEqual({
      owner: 'acme',
      name: 'widget',
    });
    expect(githubRepoOf('acme/widget.git', { allowShorthand: true })).toEqual({
      owner: 'acme',
      name: 'widget',
    });
  });

  it('accept가 거르면 주소 꼴로는 안 받고 축약 꼴만 남는다', () => {
    const noUser = { accept: (r: { user: string | null }) => r.user === null };
    expect(githubRepoOf('https://user@github.com/acme/widget', noUser)).toBeNull();
    expect(githubRepoOf('https://github.com/acme/widget', noUser)).toEqual({
      owner: 'acme',
      name: 'widget',
    });
  });
});

describe('resolveSshAlias', () => {
  const aliases: Record<string, string> = { 'github-work': 'github.com' };
  const fakeSsh = (alias: string) => aliases[alias] ?? null;

  it('별칭 호스트를 실제 호스트로 바꾼다', () => {
    expect(resolveSshAlias('git@github-work:acme/widget.git', fakeSsh)).toBe(
      'git@github.com:acme/widget.git',
    );
  });

  it('github.com이나 사용자 없는 URL은 ssh를 안 부른다', () => {
    const never = () => {
      throw new Error('ssh를 부르면 안 된다');
    };
    expect(resolveSshAlias('git@github.com:acme/widget.git', never)).toBe(
      'git@github.com:acme/widget.git',
    );
    expect(resolveSshAlias('https://gitlab.example.com/acme/widget', never)).toBe(
      'https://gitlab.example.com/acme/widget',
    );
  });

  it('못 풀면 받은 주소를 그대로 돌려준다', () => {
    expect(resolveSshAlias('git@unknown:acme/widget.git', () => null)).toBe(
      'git@unknown:acme/widget.git',
    );
  });
});
