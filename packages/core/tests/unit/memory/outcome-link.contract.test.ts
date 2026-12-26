import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  gitReader,
  readCommitLog,
  resolveDefaultBranch,
  type CommitLog,
} from '#core/memory/outcome/commit-log.js';
import { linkCommits, type LinkResult, type LinkTarget } from '#core/memory/outcome/link.js';
import type { LocalPrOutcome } from '#core/memory/outcome/types.js';
import { DatedRepo, day, executionRecord } from '../../helpers/dated-repo.js';

const SPEC_A = '11111111-1111-4111-8111-111111111111';
const SPEC_B = '22222222-2222-4222-8222-222222222222';
const SPEC_C = '33333333-3333-4333-8333-333333333333';

const trailer = (specId: string): string => `Gestalt-Spec: ${specId}`;

function localPr(specId: string, baseSha: string, headSha: string): LocalPrOutcome {
  return {
    specId,
    baseSha,
    headSha,
    mergeSha: null,
    rounds: 1,
    threads: 0,
    changeRequests: 0,
    unresolvedAtMerge: 0,
  };
}

describe('linkCommits', () => {
  let repo: DatedRepo;
  let base: string;

  beforeEach(() => {
    repo = new DatedRepo();
    base = repo.commit(day(0), 'chore: init', ['README.md']);
  });

  afterEach(() => {
    repo.cleanup();
  });

  async function readMain(): Promise<CommitLog> {
    return readCommitLog(gitReader(repo.root), repo.git(['rev-parse', 'main']), null);
  }

  async function link(targets: LinkTarget[], prs: LocalPrOutcome[] = []): Promise<LinkResult> {
    return linkCommits(
      gitReader(repo.root),
      await readMain(),
      targets,
      (specIds) => new Map(specIds.map((id) => [id, prs.filter((pr) => pr.specId === id)])),
    );
  }

  function target(specId: string, files: string[] = [], baselineHead: string = base): LinkTarget {
    return { specId, executions: [executionRecord({ specId, files, baselineHead })] };
  }

  const shasOf = (result: LinkResult, specId: string): string[] | undefined =>
    result.links.get(specId)?.commits.map((c) => c.sha);

  it('스쿼시로 머지해도 본문의 스펙 줄로 스펙을 찾는다', async () => {
    repo.git(['checkout', '-q', '-b', 'feature']);
    repo.commit(day(1), `feat(a): 첫 단계\n\n${trailer(SPEC_A)}`, ['a.ts']);
    repo.commit(day(1), `feat(a): 둘째 단계\n\n${trailer(SPEC_A)}`, ['b.ts']);
    const body = [
      'feat(a): 기능 추가 (#1)',
      '',
      '* feat(a): 첫 단계',
      '',
      trailer(SPEC_A),
      '',
      '* feat(a): 둘째 단계',
      '',
      trailer(SPEC_A),
    ].join('\n');
    const squashed = repo.squash(day(2), 'feature', body);

    const { links } = await link([target(SPEC_A)]);

    expect(links.get(SPEC_A)).toEqual({
      method: 'trailer',
      confidence: 'exact',
      commits: [{ sha: squashed, mergeSha: squashed, mergedAt: day(2).toISOString() }],
    });
  });

  it('근거 순서대로 잇고 추정은 표시한다', async () => {
    const byTrailer = repo.commit(day(1), `feat(a): 줄\n\n${trailer(SPEC_A)}`, ['a.ts']);
    const byPr = repo.commit(day(1.1), 'feat(b): PR', ['b.ts']);
    const byGuess = repo.commit(day(1.2), 'feat(c): 추정', ['c.ts']);
    const files = ['a.ts', 'b.ts', 'c.ts'];

    const { links } = await link(
      [target(SPEC_A, files), target(SPEC_B, ['b.ts', 'c.ts']), target(SPEC_C, ['c.ts'])],
      // 스펙 줄이 있는 스펙의 PR은 안 본다
      [localPr(SPEC_A, byTrailer, byPr), localPr(SPEC_B, byTrailer, byPr)],
    );

    const summary = Object.fromEntries(
      [...links].map(([id, l]) => [id, [l.method, l.confidence, l.commits.map((c) => c.sha)]]),
    );
    expect(summary).toEqual({
      [SPEC_A]: ['trailer', 'exact', [byTrailer]],
      [SPEC_B]: ['local_pr', 'exact', [byPr]],
      [SPEC_C]: ['time_and_files', 'inferred', [byGuess]],
    });
  });

  it('머지 커밋으로 들어온 커밋은 그 머지 커밋의 시각에 머지된 것으로 본다', async () => {
    repo.git(['checkout', '-q', '-b', 'feature']);
    const work = repo.commit(day(1), `feat(a): 작업\n\n${trailer(SPEC_A)}`, ['a.ts']);
    const merged = repo.merge(day(5), 'feature');
    repo.commit(day(6), 'chore: 다음 작업', ['z.ts']);

    const { links } = await link([target(SPEC_A)]);

    expect(links.get(SPEC_A)?.commits).toEqual([
      { sha: work, mergeSha: merged, mergedAt: day(5).toISOString() },
    ]);
  });

  it('작업 중에 머지해 넣은 main의 커밋은 로컬 PR의 것으로 안 본다', async () => {
    repo.git(['checkout', '-q', '-b', 'feature']);
    const first = repo.commit(day(1), 'feat(a): 첫 단계', ['a.ts']);
    repo.git(['checkout', '-q', 'main']);
    repo.commit(day(1.1), 'feat(z): 남의 작업', ['z.ts']);
    repo.git(['checkout', '-q', 'feature']);
    repo.git(['merge', '-q', '--no-ff', '-m', 'Merge main', 'main'], day(1.2));
    const second = repo.commit(day(1.3), 'feat(a): 둘째 단계', ['b.ts']);
    repo.merge(day(2), 'feature');

    const result = await link([target(SPEC_A)], [localPr(SPEC_A, base, second)]);

    expect(shasOf(result, SPEC_A)?.sort()).toEqual([first, second].sort());
  });

  it('앞부분만 기본 브랜치에 들어온 로컬 PR은 들어온 커밋만 잇는다', async () => {
    repo.git(['checkout', '-q', '-b', 'feature']);
    const landed = repo.commit(day(1), 'feat(a): 먼저 머지한 단계', ['a.ts']);
    const pending = repo.commit(day(1.1), 'feat(a): 아직 머지 안 한 단계', ['b.ts']);
    repo.git(['checkout', '-q', 'main']);
    repo.git(['merge', '-q', '--ff-only', landed]);

    const result = await link([target(SPEC_A)], [localPr(SPEC_A, base, pending)]);

    expect(result.links.get(SPEC_A)?.method).toBe('local_pr');
    expect(shasOf(result, SPEC_A)).toEqual([landed]);
  });

  it('실행 기록의 스펙 번호가 대문자여도 소문자로 적은 스펙 줄에 잇는다', async () => {
    const spec = 'abcdefab-1111-4111-8111-abcdefabcdef';
    const work = repo.commit(day(1), `feat(a): 작업\n\n${trailer(spec)}`, ['a.ts']);

    const upper = spec.toUpperCase();
    expect(shasOf(await link([target(upper)]), upper)).toEqual([work]);
  });

  it('정리돼서 레포에 없는 로컬 PR은 건너뛴다', async () => {
    const gone = 'f'.repeat(40);
    const result = await link([target(SPEC_A)], [localPr(SPEC_A, base, gone)]);
    expect(result.links.size).toBe(0);
  });

  describe('시각과 파일로 추정할 때', () => {
    it('두 스펙이 같은 커밋을 잡으면 어느 쪽에도 안 잇는다', async () => {
      const shared = repo.commit(day(1.1), 'feat(a): 겹친 작업', ['a.ts']);
      const own = repo.commit(day(1.2), 'feat(b): 혼자 한 작업', ['b.ts']);

      const result = await link([target(SPEC_A, ['a.ts']), target(SPEC_B, ['a.ts', 'b.ts'])]);

      expect(result.notInferable).toEqual(new Set([shared]));
      expect(shasOf(result, SPEC_A)).toBeUndefined();
      expect(shasOf(result, SPEC_B)).toEqual([own]);
    });

    it('다른 스펙의 로컬 PR로 이은 커밋은 안 잇는다', async () => {
      const work = repo.commit(day(1.1), 'feat(a): 작업', ['a.ts']);

      const result = await link(
        [target(SPEC_A, ['a.ts']), target(SPEC_B, ['a.ts'])],
        [localPr(SPEC_A, base, work)],
      );

      expect(shasOf(result, SPEC_A)).toEqual([work]);
      expect(shasOf(result, SPEC_B)).toBeUndefined();
      expect(result.notInferable).toEqual(new Set([work]));
    });

    it('이미 확실하게 이은 스펙은 추정에 끼지 않아 다른 스펙이 잡은 커밋을 안 막는다', async () => {
      const work = repo.commit(day(1.1), 'feat(b): 작업', ['a.ts']);
      const commits = [{ sha: base, mergeSha: base, mergedAt: day(0).toISOString() }];
      for (const method of ['trailer', 'local_pr'] as const) {
        const linked: LinkTarget = {
          ...target(SPEC_A, ['a.ts']),
          known: { method, confidence: 'exact', commits },
        };

        const result = await link([linked, target(SPEC_B, ['a.ts'])]);

        expect(shasOf(result, SPEC_B), method).toEqual([work]);
        expect(result.notInferable.has(work), method).toBe(false);
      }
    });

    it('이미 스펙 줄로 이은 스펙은 로컬 PR을 안 본다', async () => {
      const work = repo.commit(day(1.1), 'feat(a): 작업', ['a.ts']);
      const known = {
        method: 'trailer',
        confidence: 'exact',
        commits: [{ sha: base, mergeSha: base, mergedAt: day(0).toISOString() }],
      } as const;

      const result = await link(
        [{ ...target(SPEC_A), known: { ...known, commits: [...known.commits] } }],
        [localPr(SPEC_A, base, work)],
      );

      expect(result.links.size).toBe(0);
    });

    it('실행 기록의 파일 목록이 잘려 절반이 안 되면 안 잇는다', async () => {
      const files = Array.from({ length: 500 }, (_, i) => `src/f${i}.ts`);
      repo.commit(day(1.1), 'refactor(a): 큰 작업', files);

      const cut = target(SPEC_A, files.slice(0, 200));

      expect((await link([cut])).links.size).toBe(0);
    });

    it('바꾼 파일의 절반 이상이 실행 기록에 있어야 잇는다', async () => {
      const half = repo.commit(day(1.1), 'feat(a): 절반', ['a.ts', 'x.ts']);
      repo.commit(day(1.2), 'feat(a): 절반 미만', ['a.ts', 'x.ts', 'y.ts']);

      expect(shasOf(await link([target(SPEC_A, ['a.ts'])]), SPEC_A)).toEqual([half]);
    });

    it('실행 시작부터 마지막 스냅샷 뒤 48시간까지 쓴 커밋만 잇는다', async () => {
      repo.commit(day(0.9), 'feat(a): 시작 전', ['a.ts']);
      const first = repo.commit(day(1), 'feat(a): 시작', ['a.ts']);
      const last = repo.commit(day(4), 'feat(a): 48시간', ['a.ts']);
      repo.commit(day(4.01), 'feat(a): 48시간 뒤', ['a.ts']);

      expect(shasOf(await link([target(SPEC_A, ['a.ts'])]), SPEC_A)).toEqual([first, last]);
    });

    it('git 시각에 없는 밀리초 때문에 시작 직후 커밋을 놓치지 않는다', async () => {
      const work = repo.commit(day(1), 'feat(a): 작업', ['a.ts']);
      const startedAt = new Date(day(1).getTime() + 999).toISOString();
      const execution = executionRecord({
        specId: SPEC_A,
        files: ['a.ts'],
        baselineHead: base,
        startedAt,
      });

      const result = await link([{ specId: SPEC_A, executions: [execution] }]);

      expect(shasOf(result, SPEC_A)).toEqual([work]);
    });

    it('기준점보다 먼저 들어와 있던 커밋과 다른 스펙 줄이 있는 커밋은 뺀다', async () => {
      const before = repo.commit(day(1.1), 'feat(a): 기준점', ['a.ts']);
      repo.commit(day(1.2), `feat(a): 모르는 스펙\n\n${trailer(SPEC_C)}`, ['a.ts']);
      const after = repo.commit(day(1.3), 'feat(a): 작업', ['a.ts']);

      expect(shasOf(await link([target(SPEC_A, ['a.ts'], before)]), SPEC_A)).toEqual([after]);
    });

    it('기준점을 모르거나 기준점이 레포에 없으면 안 잇는다', async () => {
      repo.commit(day(1.1), 'feat(a): 작업', ['a.ts']);
      const noBaseline: LinkTarget = {
        specId: SPEC_A,
        executions: [executionRecord({ specId: SPEC_A, files: ['a.ts'], baselineHead: null })],
      };

      expect((await link([noBaseline])).links.size).toBe(0);
      expect((await link([target(SPEC_A, ['a.ts'], 'f'.repeat(40))])).links.size).toBe(0);
    });
  });

  describe('resolveDefaultBranch', () => {
    const branch = () => resolveDefaultBranch(gitReader(repo.root));

    it('origin/HEAD, main, master 순으로 고른다', async () => {
      const pushed = repo.git(['rev-parse', 'HEAD']);
      const local = repo.commit(day(1), 'feat: 안 올린 커밋', ['a.ts']);
      repo.git(['update-ref', 'refs/remotes/origin/trunk', pushed]);
      repo.git(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk']);
      expect(await branch()).toEqual({ ref: 'refs/remotes/origin/trunk', tip: pushed });

      repo.git(['symbolic-ref', '--delete', 'refs/remotes/origin/HEAD']);
      expect(await branch()).toEqual({ ref: 'refs/heads/main', tip: local });

      repo.git(['branch', '-m', 'main', 'master']);
      expect(await branch()).toEqual({ ref: 'refs/heads/master', tip: local });

      repo.git(['branch', '-m', 'master', 'other']);
      expect(await branch()).toBeNull();
    });

    it('origin/HEAD가 없어진 브랜치를 가리키면 로컬 main을 쓴다', async () => {
      repo.git(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/gone']);
      expect(await branch()).toEqual({ ref: 'refs/heads/main', tip: base });
    });
  });
});
