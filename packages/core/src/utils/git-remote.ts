import { execFileSync } from 'node:child_process';

/** git remote 주소를 칸으로 나눈 결과 */
export interface GitRemote {
  /** `https`, `ssh`, `git+https`처럼 소문자로 바꾼 scheme. scp 꼴과 로컬 경로는 null */
  scheme: string | null;
  /** `@` 앞 사용자. `user:token`이면 토큰까지 들어 있다. 없으면 null */
  user: string | null;
  /** 적힌 대소문자 그대로의 호스트. 로컬 경로(`/tmp/repo`)면 빈 문자열 */
  host: string;
  /** scheme이 있는 주소의 `host:22/` 포트. scp 꼴(`git@host:22/name`)의 숫자는 경로 첫 칸으로 둔다 */
  port: string | null;
  /** 호스트 뒤가 포트 아닌 `:`이면 scp(scheme이 붙어 있어도), 그 밖에 scheme이 있으면 url, 둘 다 아니면 path */
  form: 'url' | 'scp' | 'path';
  /** 호스트 뒤 경로. 끝 슬래시와 소문자 `.git`을 뗐다. 대소문자는 그대로 둔다 */
  path: string;
  /** path가 정확히 두 칸이면 앞 칸 */
  owner: string | null;
  /** path가 정확히 두 칸이면 뒤 칸 */
  name: string | null;
}

/** remote 주소를 scheme, 사용자, 호스트, 포트, 경로로 나눈다. 빈 문자열이면 null */
export function parseGitRemote(url: string): GitRemote | null {
  let rest = url.trim();
  if (!rest) return null;

  let scheme: string | null = null;
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(rest);
  if (schemeMatch) {
    scheme = schemeMatch[1]!.toLowerCase();
    rest = rest.slice(schemeMatch[0].length);
  }

  let user: string | null = null;
  const userMatch = /^([^@/]*)@/.exec(rest);
  if (userMatch) {
    user = userMatch[1]!;
    rest = rest.slice(userMatch[0].length);
  }

  let port: string | null = null;
  let form: GitRemote['form'] = scheme ? 'url' : 'path';
  const portMatch = scheme ? /^([^/:]+):(\d+)\//.exec(rest) : null;
  const colonMatch = portMatch ? null : /^([^/:]+):/.exec(rest);
  if (portMatch) {
    port = portMatch[2]!;
    rest = `${portMatch[1]}/${rest.slice(portMatch[0].length)}`;
  } else if (colonMatch) {
    form = 'scp';
    rest = `${colonMatch[1]}/${rest.slice(colonMatch[0].length)}`;
  }

  rest = rest
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '');
  const slash = rest.indexOf('/');
  const host = slash < 0 ? rest : rest.slice(0, slash);
  const path = slash < 0 ? '' : rest.slice(slash + 1);
  const parts = path.split('/');
  const pair = parts.length === 2 && parts[0] && parts[1];
  return {
    scheme,
    user,
    host,
    port,
    form,
    path,
    owner: pair ? parts[0]! : null,
    name: pair ? parts[1]! : null,
  };
}

export interface GithubRepoOfOptions {
  /** 기본 true. false면 호스트를 안 보고 경로의 owner/name만 꺼낸다 */
  requireGithubHost?: boolean;
  /** 기본 false. true면 `www.github.com`도 github.com으로 받는다 */
  allowWww?: boolean;
  /** 기본 false. true면 `owner/name`과 `github:owner/name` 축약도 받는다 */
  allowShorthand?: boolean;
  /**
   * 나눈 주소를 받을지 정한다. scheme과 사용자, 포트를 어디까지 받을지가 호출처마다 달라서 둔다.
   * 축약 꼴에는 안 부른다
   */
  accept?: (remote: GitRemote) => boolean;
}

export interface GithubRepoRef {
  owner: string;
  name: string;
}

const SHORTHAND_RE = /^(?:github:)?([A-Za-z0-9][\w-]*)\/([\w.-]+?)(?:\.git)?$/;

/** remote 주소에서 GitHub `owner/name`을 꺼낸다. 이름 끝 `.git`은 대소문자를 안 가리고 뗀다 */
export function githubRepoOf(url: string, options: GithubRepoOfOptions = {}): GithubRepoRef | null {
  const { requireGithubHost = true, allowWww = false, allowShorthand = false, accept } = options;
  const remote = parseGitRemote(url);
  if (remote?.owner && remote.name && (!accept || accept(remote))) {
    const host = remote.host.toLowerCase();
    const hostOk =
      !requireGithubHost || host === 'github.com' || (allowWww && host === 'www.github.com');
    const name = remote.name.replace(/\.git$/i, '');
    if (hostOk && name) return { owner: remote.owner, name };
  }
  if (allowShorthand) {
    const short = SHORTHAND_RE.exec(url.trim());
    if (short) return { owner: short[1]!, name: short[2]! };
  }
  return null;
}

/** SSH 호스트 별칭을 실제 호스트 이름으로 푼다. 못 풀면 null */
export type SshHostResolver = (alias: string) => string | null;

const SSH_RESOLVE_TIMEOUT_MS = 3000;

// `ssh -G`는 ~/.ssh/config를 풀어 실제 접속 설정을 찍기만 하고 접속하지 않는다
const defaultSshHost: SshHostResolver = (alias) => {
  try {
    const out = execFileSync('ssh', ['-G', alias], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: SSH_RESOLVE_TIMEOUT_MS,
    });
    const m = /^hostname\s+(\S+)/m.exec(out);
    return m ? m[1]! : null;
  } catch {
    // ssh가 없거나 설정을 못 읽으면 별칭이 아닌 것으로 보고 주소를 그대로 쓴다
    return null;
  }
};

const SSH_REMOTE_RE = /^(ssh:\/\/)?([\w.-]+@)?([\w.-]+)([:/])(.+)$/;

/**
 * SSH 호스트 별칭(`git@github-work:owner/name.git`)을 실제 호스트로 바꾼 원격 주소.
 * 계정을 여럿 쓰는 사람은 별칭을 두는 게 흔한데, 주소에 github.com이 없다고 원격 없음으로 보면
 * GitHub 레포를 놓친다. 별칭이 아니거나 못 풀면 받은 주소를 그대로 돌려준다.
 */
export function resolveSshAlias(url: string, sshHost: SshHostResolver = defaultSshHost): string {
  if (/github\.com/i.test(url) || /^[a-z]+:\/\/(?!.*@)/i.test(url) || /^https?:/i.test(url)) {
    return url;
  }
  const m = SSH_REMOTE_RE.exec(url);
  if (!m || (!m[1] && !m[2])) return url;
  const host = sshHost(m[3]!);
  if (!host || host === m[3]) return url;
  return `${m[1] ?? ''}${m[2] ?? ''}${host}${m[4]}${m[5]}`;
}
