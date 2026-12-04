import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  collectReferenceCandidates,
  parseRepoDirs,
  type CollectResult,
} from '#engine/harness-review/collect.js';
import { SEARCH_CACHE_TTL_MS } from '#engine/harness-review/code-search-cache.js';
import { GithubCodeSearchAdapter, orgWildcard } from '#engine/harness-review/github-code-search.js';
import { worktreeCloneRoot } from '#engine/harness-review/related-clones.js';
import { DETECTION_CACHE_PATH } from '#engine/harness-review/related-repos.js';
import type { GhRunner } from '#engine/review-loop/fetch.js';
import {
  buildIsolatedOrg,
  buildNoRemoteRepo,
  buildReceiveOnlyOrg,
  type IsolatedScenario,
  type NoRemoteScenario,
  type ReceiveOnlyScenario,
} from '../../fixtures/harness-repos/scenarios.js';
import { cleanupFakeRepos } from '../../helpers/fake-repo.js';
import { spawnAsync } from '../../helpers/spawn-async.js';

const offlineGh: GhRunner = () => {
  throw new Error('테스트에서는 gh를 부르지 않는다');
};

const CROSS_REPO_KINDS = ['forwardRef', 'backwardRef', 'knowledgeDoc'] as const;

function crossRepoCount(r: CollectResult): number {
  return CROSS_REPO_KINDS.reduce((n, k) => n + r.counts[k], 0);
}

/**
 * fixture 레포는 만들 때마다 git 커밋을 여럿 쌓아서 케이스마다 새로 만들면 느리다. 파일 전체가 시나리오마다
 * 한 벌을 같이 쓰고 레포에 워크트리를 붙이는 케이스만 따로 만든다.
 * 수집이 레포에 남기는 건 `.gestalt/` 아래 캐시 둘(관련 레포 탐지, 코드 검색 결과)뿐이라 케이스가 끝날 때마다
 * 디렉토리째 지워 캐시 없는 상태에서 시작하게 한다
 */
let isolated: IsolatedScenario;
let receiveOnly: ReceiveOnlyScenario;
let noRemote: NoRemoteScenario;
beforeAll(() => {
  isolated = buildIsolatedOrg();
  receiveOnly = buildReceiveOnlyOrg();
  noRemote = buildNoRemoteRepo();
});
afterEach(() => {
  const shared = [
    ...Object.values(isolated.org.repos),
    ...Object.values(receiveOnly.org.repos),
    noRemote.repo,
  ];
  for (const r of shared)
    rmSync(join(r.root, dirname(DETECTION_CACHE_PATH)), { recursive: true, force: true });
});
afterAll(() => cleanupFakeRepos());

describe('collectReferenceCandidates — e2e (로컬 clone 백엔드)', () => {
  it('참조를 주지도 받지도 않는 레포는 레포 간 후보가 0건이다', async () => {
    const s = isolated;
    const lonely = s.org.repos[s.isolated]!;
    const result = await collectReferenceCandidates({
      repoRoot: lonely.root,
      base: s.change.baseSha,
      head: s.change.headSha,
      backend: 'local',
      repoDirs: Object.values(s.org.repos).map((r) => r.root),
      gh: offlineGh,
    });

    expect(result.repo).toBe('acme/lonely-kit');
    expect(result.searchedRepos).toEqual(['acme/acme-app']);
    expect(crossRepoCount(result)).toBe(0);
    // 레포 안 검출기도 걸 게 없는 변경이라 리뷰어에게 넘길 후보가 아예 없다
    expect(Object.values(result.counts).every((n) => n === 0)).toBe(true);
    expect(result.noGitHubRemote).toBe(false);
    expect(result.lookupBlocked).toEqual([]);
    expect(result.referenceCheckSkipped).toBe(false);
    expect(Object.values(result.detectors).every((d) => d.status === 'ok')).toBe(true);
  });

  it('받기만 하는 레포에서 이름을 바꾸면 역방향 후보만 나오고 순방향은 0건이다', async () => {
    const s = receiveOnly;
    const receiver = s.org.repos[s.receiver]!;
    const result = await collectReferenceCandidates({
      repoRoot: receiver.root,
      base: s.rename.baseSha,
      head: s.rename.headSha,
      backend: 'local',
      repoDirs: [s.org.repos[s.caller.repo]!.root],
      gh: offlineGh,
    });

    expect(result.relatedRepos).toEqual([]);
    expect(result.counts.forwardRef).toBe(0);
    expect(result.counts.backwardRef).toBeGreaterThan(0);
    expect(result.candidates.backwardRef).toContainEqual(
      expect.objectContaining({
        kind: 'backwardRef',
        targetRepo: 'acme/acme-app',
        targetPath: s.caller.file,
        matchedText: s.rename.oldName,
      }),
    );
    expect(result.referenceCheckSkipped).toBe(false);
  });

  it('GitHub 원격이 없으면 참조 검사를 리뷰 불가로 표시하고 레포 안 검출기는 그대로 돈다', async () => {
    const s = noRemote;
    const result = await collectReferenceCandidates({
      repoRoot: s.repo.root,
      base: s.change.baseSha,
      head: s.change.headSha,
      backend: 'github',
      gh: offlineGh,
    });

    expect(result.noGitHubRemote).toBe(true);
    expect(result.org).toBeNull();
    expect(result.referenceCheckSkipped).toBe(true);
    expect(result.detectors.backwardSearch.status).toBe('skipped');
    expect(result.detectors.selfContamination.status).toBe('ok');
    expect(result.detectors.copyDrift.status).toBe('ok');
    expect(result.detectors.forwardSearch.status).toBe('ok');
  });

  it('없는 커밋을 주면 해당 검출기만 skipped로 적고 예외를 던지지 않는다', async () => {
    const s = isolated;
    const lonely = s.org.repos[s.isolated]!;
    const result = await collectReferenceCandidates({
      repoRoot: lonely.root,
      base: 'deadbeef',
      head: s.change.headSha,
      backend: 'local',
      gh: offlineGh,
    });

    expect(result.detectors.relatedRepos.status).toBe('ok');
    expect(result.detectors.copyDrift.status).toBe('skipped');
    expect(result.detectors.identifiers.status).toBe('skipped');
    expect(result.detectors.backwardSearch).toEqual({
      status: 'skipped',
      reason: '식별자를 뽑지 못했다',
    });
    expect(result.referenceCheckSkipped).toBe(true);
    expect(result.limitations.some((l) => l.startsWith('copyDrift 검출기를 건너뛰었다'))).toBe(
      true,
    );
  });

  it('GitHub 백엔드가 막히면 조회 막힘으로 올리고 PR을 막지 않는다', async () => {
    const s = receiveOnly;
    const receiver = s.org.repos[s.receiver]!;
    const calls: string[][] = [];
    const gh: GhRunner = (args) => {
      calls.push([...args]);
      if (args[0] === 'search') {
        throw Object.assign(new Error('gh failed'), { stderr: 'API rate limit exceeded' });
      }
      throw new Error('not found');
    };
    const result = await collectReferenceCandidates({
      repoRoot: receiver.root,
      base: s.rename.baseSha,
      head: s.rename.headSha,
      backend: 'github',
      gh,
    });

    expect(result.backendUsed).toBe('githubSearch');
    expect(result.searchedRepos).toEqual([orgWildcard('acme')]);
    expect(result.lookupBlocked).toEqual([
      expect.objectContaining({ source: 'backwardSearch', reason: 'rateLimited' }),
    ]);
    expect(result.referenceCheckSkipped).toBe(true);
    expect(result.counts.backwardRef).toBe(0);
    // 한 번 막힌 뒤로는 검색을 다시 부르지 않는다
    expect(calls.filter((c) => c[0] === 'search')).toHaveLength(1);
  });
});

describe('collectReferenceCandidates — github 백엔드와 관련 레포 클론', () => {
  const cloneRoots: string[] = [];
  afterEach(() => {
    for (const r of cloneRoots.splice(0)) rmSync(r, { recursive: true, force: true });
  });

  function setup(opts: {
    remaining: number;
    resetInSec: number;
    cloneFails?: boolean;
    ownFixture?: boolean;
    /** gh repo view가 레포를 못 찾는 레포 */
    missingRepos?: string[];
    /** gh repo view가 레포 존재와 무관한 이유로 실패하는 레포 */
    failingRepos?: string[];
  }) {
    const s = opts.ownFixture ? buildReceiveOnlyOrg() : receiveOnly;
    const caller = s.org.repos[s.caller.repo]!;
    const cloneRoot = resolve('.gestalt-test', `clones-${randomUUID()}`);
    cloneRoots.push(cloneRoot);
    const searches: string[] = [];
    const clones: string[] = [];
    const gh: GhRunner = (args) => {
      if (args[0] === 'api' && args[1] === 'rate_limit') {
        const reset = Math.floor(Date.now() / 1000) + opts.resetInSec;
        return JSON.stringify({
          resources: { code_search: { limit: 10, remaining: opts.remaining, reset } },
        });
      }
      if (args[0] === 'search') {
        searches.push(args[2]!);
        return '[]';
      }
      if (args[0] === 'repo' && args[1] === 'view') {
        if (opts.missingRepos?.includes(args[2]!)) {
          throw Object.assign(new Error('x'), {
            stderr: `GraphQL: Could not resolve to a Repository with the name '${args[2]}'. (repository)`,
          });
        }
        if (opts.failingRepos?.includes(args[2]!)) {
          throw Object.assign(new Error('x'), { stderr: 'API rate limit exceeded for user ID 1.' });
        }
        return 'main\n';
      }
      if (args[0] === 'repo' && args[1] === 'clone') {
        clones.push(args[2]!);
        if (opts.cloneFails) throw Object.assign(new Error('x'), { stderr: 'HTTP 404' });
        execFileSync('git', ['clone', '-q', '--depth', '1', `file://${caller.root}`, args[3]!], {
          stdio: 'ignore',
        });
        return '';
      }
      throw new Error('not found');
    };
    const run = (repoRoot = s.org.repos[s.receiver]!.root, refresh = false, now?: Date) =>
      collectReferenceCandidates({
        repoRoot,
        base: s.rename.baseSha,
        head: s.rename.headSha,
        backend: 'github',
        extraRepos: ['acme/acme-app'],
        cloneRoot,
        gh,
        refresh,
        ...(now ? { now } : {}),
        sleep: async () => {},
      });
    return { s, run, searches, clones, cloneRoot };
  }

  it('워크트리마다 클론을 따로 받고 서로의 클론을 안 쓴다', async () => {
    // 이 케이스만 레포에 워크트리를 붙였다 떼서 fixture를 따로 만든다
    const { s, run, clones, cloneRoot } = setup({
      remaining: 10,
      resetInSec: 60,
      ownFixture: true,
    });
    const main = s.org.repos[s.receiver]!.root;
    const other = resolve('.gestalt-test', `wt-${randomUUID()}`);
    cloneRoots.push(other);
    execFileSync('git', ['-C', main, 'worktree', 'add', '-q', '--detach', other], {
      stdio: 'ignore',
    });

    const a = await run(main);
    const b = await run(other);

    expect(clones).toEqual(['acme/acme-app', 'acme/acme-app']);
    const roots = readdirSync(cloneRoot).sort();
    expect(roots).toHaveLength(2);
    for (const root of roots) {
      expect(existsSync(join(cloneRoot, root, 'acme', 'acme-app', '.git'))).toBe(true);
    }
    expect(a.limitations.join('\n')).not.toMatch(/fetch/);
    expect(b.limitations.join('\n')).not.toMatch(/fetch/);

    // 워크트리를 지우면 다음 수집이 그 클론을 치운다
    execFileSync('git', ['-C', main, 'worktree', 'remove', '--force', other], { stdio: 'ignore' });
    await run(main);
    expect(readdirSync(cloneRoot)).toHaveLength(1);
  });

  it('관련 레포는 클론에서 찾고 GitHub에는 조직 와일드카드 질의만 보낸다', async () => {
    const { s, run, searches, clones } = setup({ remaining: 10, resetInSec: 60 });
    const result = await run();

    expect(clones).toEqual(['acme/acme-app']);
    expect(result.searchedRepos).toEqual(['acme/acme-app', orgWildcard('acme')]);
    expect(result.candidates.backwardRef).toContainEqual(
      expect.objectContaining({ targetRepo: 'acme/acme-app', targetPath: s.caller.file }),
    );
    // 로컬에서 찾은 참조는 줄 번호가 있다. GitHub 결과(줄 0)가 아니라는 뜻이다
    expect(result.candidates.backwardRef.every((c) => c.sourceLine > 0)).toBe(true);
    const cov = result.backwardSearchCoverage!;
    expect(searches).toHaveLength(cov.orgWide!.planned);
    expect(cov.byBackend.localClone!.searched).toBe(cov.planned);
    expect(result.lookupBlocked).toEqual([]);
    expect(result.referenceCheckSkipped).toBe(false);
  });

  it('한도 때문에 조직 와일드카드만 못 봤으면 막힘이 아니라 범위로 남긴다', async () => {
    const { run, searches } = setup({ remaining: 0, resetInSec: 600 });
    const result = await run();

    expect(searches).toEqual([]);
    expect(result.lookupBlocked).toEqual([]);
    expect(result.skippedRepos).toEqual([]);
    expect(result.referenceCheckSkipped).toBe(false);
    expect(result.backwardSearchCoverage!.orgWide!.searched).toBe(0);
    expect(result.limitations).toContainEqual(
      expect.stringMatching(/^조직 전체 검색은 질의 0\/\d+개만 봤다\. 관련 레포는 전부 찾았다/),
    );
  });

  it('하네스 문서의 경로가 레포처럼 읽혀도 GitHub에서 조회가 안 되면 관련 레포에서 빼고 클론도 안 받는다', async () => {
    const { s, run, clones, searches } = setup({
      remaining: 0,
      resetInSec: 600,
      ownFixture: true,
      missingRepos: ['acme/chart'],
    });
    const receiver = s.org.repos[s.receiver]!.root;
    writeFileSync(join(receiver, 'CLAUDE.md'), '차트 코드는 `acme/chart` 디렉토리에 있다.\n');
    const result = await run(receiver);

    expect(result.relatedRepos).toEqual(['acme/acme-app']);
    expect(result.unresolvedRepos).toEqual([
      {
        repo: 'acme/chart',
        detail:
          "GraphQL: Could not resolve to a Repository with the name 'acme/chart'. (repository)",
      },
    ]);
    expect(result.limitations).toContainEqual(
      expect.stringMatching(
        /^acme\/chart는 하네스 문서에 레포처럼 적혀 있지만 GitHub에서 조회되지 않아/,
      ),
    );
    expect(clones).toEqual(['acme/acme-app']);
    expect(searches).toEqual([]);
    expect(result.lookupBlocked).toEqual([]);
    expect(result.referenceCheckSkipped).toBe(false);
  });

  it('기본 브랜치를 못 읽어 main으로 둔 레포는 실패 문구와 함께 limitations에 남긴다', async () => {
    const { s, run } = setup({
      remaining: 0,
      resetInSec: 600,
      ownFixture: true,
      failingRepos: ['acme/acme-app'],
    });
    const result = await run(s.org.repos[s.receiver]!.root);

    expect(result.relatedRepos).toEqual(['acme/acme-app']);
    expect(result.unresolvedRepos).toEqual([]);
    expect(result.limitations).toContainEqual(
      'acme/acme-app 기본 브랜치를 조회하지 못해 main으로 두고 진행했다 (API rate limit exceeded for user ID 1.)',
    );
  });

  it('한도에 걸려 멈춘 뒤 다시 부르면 받아 둔 질의는 다시 안 보내고 남은 질의부터 보낸다', async () => {
    const { run, searches } = setup({ remaining: 1, resetInSec: 600, cloneFails: true });
    const first = await run();
    expect(first.lookupBlocked).toEqual([
      expect.objectContaining({ source: 'backwardSearch', reason: 'rateLimited' }),
    ]);
    const sentFirst = searches.splice(0);
    expect(sentFirst).toHaveLength(1);

    const second = await run();
    expect(searches).toHaveLength(1);
    expect(sentFirst).not.toContain(searches[0]);
    expect(second.backwardSearchCoverage!.searched).toBeGreaterThan(
      first.backwardSearchCoverage!.searched,
    );
  });

  it('받아 둔 검색 결과의 만료는 수집에 넘긴 시각을 따른다', async () => {
    const { run, searches } = setup({ remaining: 1, resetInSec: 600, cloneFails: true });
    const t0 = new Date();
    await run(undefined, false, t0);
    await run(undefined, false, new Date(t0.getTime() + SEARCH_CACHE_TTL_MS));
    expect(searches).toHaveLength(2);
    expect(searches[1]).toBe(searches[0]);
  });

  it('refresh를 주면 받아 둔 검색 결과를 안 쓰고 처음 질의부터 보낸다', async () => {
    const { run, searches } = setup({ remaining: 1, resetInSec: 600, cloneFails: true });
    await run();
    await run(undefined, true);
    expect(searches).toHaveLength(2);
    expect(searches[1]).toBe(searches[0]);
  });

  it('클론을 못 받은 관련 레포가 한도에 걸리면 지금처럼 조회 막힘으로 올린다', async () => {
    const { run } = setup({ remaining: 0, resetInSec: 600, cloneFails: true });
    const result = await run();

    expect(result.limitations).toContainEqual(
      expect.stringMatching(/^acme\/acme-app: 로컬 클론을 못 얻어 GitHub 검색으로 넘겼다/),
    );
    expect(result.lookupBlocked).toEqual([
      expect.objectContaining({ source: 'backwardSearch', reason: 'rateLimited' }),
    ]);
    expect(result.referenceCheckSkipped).toBe(true);
  });
});

describe('GithubCodeSearchAdapter', () => {
  const searchJson = JSON.stringify([
    {
      path: 'plugin/skills/release/SKILL.md',
      repository: { nameWithOwner: 'acme/acme-app' },
      textMatches: [{ fragment: '앞 줄\n출시 전에 widget-audit 스킬을 먼저 돌린다.' }],
    },
    {
      path: 'plugin/skills/widget-audit/SKILL.md',
      repository: { nameWithOwner: 'acme/widget-kit' },
      textMatches: [{ fragment: 'name: widget-audit' }],
    },
    {
      path: 'docs/a.md',
      repository: { nameWithOwner: 'acme/other' },
      textMatches: [],
    },
  ]);

  it('조직 전체 검색에서 자기 레포를 빼고 식별자가 든 줄만 hit로 만든다', async () => {
    const queries: string[] = [];
    const adapter = new GithubCodeSearchAdapter({
      owner: 'acme',
      selfRepo: 'acme/widget-kit',
      gh: (args) => {
        if (args[0] === 'search') queries.push(args[2]!);
        return searchJson;
      },
    });
    const r = await adapter.search('widget-audit', [orgWildcard('acme')]);

    expect(queries).toEqual(['"widget-audit"']);
    expect(r.skipped).toEqual([]);
    expect(r.hits).toEqual([
      {
        repo: 'acme/acme-app',
        path: 'plugin/skills/release/SKILL.md',
        line: 0,
        text: '출시 전에 widget-audit 스킬을 먼저 돌린다.',
      },
      { repo: 'acme/other', path: 'docs/a.md', line: 0, text: '' },
    ]);
  });

  it('와일드카드가 없으면 목록 안 레포의 결과만 남긴다', async () => {
    const adapter = new GithubCodeSearchAdapter({ owner: 'acme', gh: () => searchJson });
    const r = await adapter.search('widget-audit', ['acme/other']);
    expect(r.hits.map((h) => h.repo)).toEqual(['acme/other']);
  });

  it('막히면 blocked를 채우고 모든 레포를 skipped로 돌려준다', async () => {
    const adapter = new GithubCodeSearchAdapter({
      owner: 'acme',
      gh: () => {
        throw Object.assign(new Error('x'), {
          stderr: 'To get started with GitHub CLI, please run: gh auth login',
        });
      },
    });
    const r = await adapter.search('widget-audit', ['acme/a', 'acme/b']);
    expect(adapter.blocked?.reason).toBe('notLoggedIn');
    expect(r.hits).toEqual([]);
    expect(r.skipped.map((s) => s.repo)).toEqual(['acme/a', 'acme/b']);
  });

  it('원격이 없으면 gh를 부르지 않고 noGitHubRemote로 막힌다', async () => {
    let called = false;
    const adapter = new GithubCodeSearchAdapter({
      owner: null,
      gh: () => {
        called = true;
        return '[]';
      },
    });
    await adapter.search('widget-audit', ['acme/a']);
    expect(called).toBe(false);
    expect(adapter.blocked?.reason).toBe('noGitHubRemote');
  });
});

describe('parseRepoDirs', () => {
  it('owner/name=경로 꼴은 표기를 그대로 쓰고 원격이 없는 경로는 조직과 디렉토리 이름으로 채운다', () => {
    const s = noRemote;
    const dirs = parseRepoDirs(['acme/app=./some/dir', s.repo.root, s.repo.root], 'acme');
    expect(dirs).toEqual([
      { repo: 'acme/app', dir: resolve('./some/dir') },
      { repo: `acme/${s.repo.root.split('/').pop()!}`, dir: s.repo.root },
    ]);
  });
});

/** CLI를 tsx로 띄운다. fixture 레포가 cwd인 케이스가 있어 tsx는 절대 경로로 건다 */
const tsx = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
function gestalt(args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) {
  return spawnAsync(process.execPath, ['--import', tsx, resolve('bin/gestalt.ts'), ...args], {
    cwd: opts.cwd,
    env: { ...process.env, GESTALT_NO_UPDATE_CHECK: '1', ...opts.env },
  });
}

/** CLI를 한 번 띄우는 데 몇 초씩 걸려서 케이스끼리 동시에 돌린다. 케이스마다 쓰는 디렉토리가 다르다 */
describe.concurrent('gestalt harness-refs CLI', () => {
  describe('clones prune', () => {
    it('GESTALT_HOME 아래 클론 중 워크트리가 사라진 것만 지우고 --all은 전부 지운다', async () => {
      const home = resolve('.gestalt-test', `home-${randomUUID()}`);
      const wt = resolve('.gestalt-test', `wt-${randomUUID()}`);
      mkdirSync(wt, { recursive: true });
      try {
        const base = join(home, '.gestalt', 'repos');
        const alive = worktreeCloneRoot(base, wt);
        const gone = worktreeCloneRoot(base, resolve('.gestalt-test', `gone-${randomUUID()}`));
        const prune = (...args: string[]) =>
          gestalt(['harness-refs', 'clones', 'prune', '--json', ...args], {
            env: { GESTALT_HOME: home },
          });

        // 잘못된 값은 클론을 건드리기 전에 끝나서 첫 정리와 동시에 부른다
        const [r, invalid] = await Promise.all([prune(), prune('--max-idle-days', 'x')]);
        expect(r.status).toBe(0);
        const out = JSON.parse(r.stdout) as { pruned: { root: string; reason: string }[] };
        expect(out.pruned).toEqual([
          expect.objectContaining({ root: gone, reason: 'worktreeGone' }),
        ]);
        expect(existsSync(alive)).toBe(true);

        expect((await prune('--all')).status).toBe(0);
        expect(readdirSync(base)).toEqual([]);
        expect(invalid.status).toBe(1);
      } finally {
        rmSync(home, { recursive: true, force: true });
        rmSync(wt, { recursive: true, force: true });
      }
    }, 30_000);
  });

  describe('collect', () => {
    it('--json이면 stdout에 JSON 한 줄만 낸다', async () => {
      // 다른 케이스의 afterEach가 공유 fixture의 캐시를 지우는 동안에도 돌아서 fixture를 따로 만든다
      const s = buildIsolatedOrg();
      const lonely = s.org.repos[s.isolated]!;
      const r = await gestalt(
        [
          'harness-refs',
          'collect',
          '--base',
          s.change.baseSha,
          '--head',
          s.change.headSha,
          '--backend',
          'local',
          '--repo-dir',
          s.org.repos['acme-app']!.root,
          '--json',
        ],
        { cwd: lonely.root },
      );

      expect(r.status).toBe(0);
      const lines = r.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const parsed = JSON.parse(lines[0]!) as CollectResult;
      expect(parsed.repo).toBe('acme/lonely-kit');
      expect(crossRepoCount(parsed)).toBe(0);
    }, 30_000);

    it('--backend가 잘못되면 1로 끝난다', async () => {
      const r = await gestalt([
        'harness-refs',
        'collect',
        '--base',
        'a',
        '--head',
        'b',
        '--backend',
        'svn',
      ]);
      expect(r.status).toBe(1);
      expect(r.stdout).toBe('');
    }, 30_000);
  });
});
