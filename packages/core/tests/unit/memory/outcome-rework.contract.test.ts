import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gitReader, readCommitLog } from '#core/memory/outcome/commit-log.js';
import { linkCommits } from '#core/memory/outcome/link.js';
import { countRework, type ReworkInput } from '#core/memory/outcome/rework.js';
import type { ReworkSummary } from '#core/memory/outcome/types.js';
import { DatedRepo, day, executionRecord } from '../../helpers/dated-repo.js';

const SPEC_A = '11111111-1111-4111-8111-111111111111';
const SPEC_B = '22222222-2222-4222-8222-222222222222';
const TRAILER = `Gestalt-Spec: ${SPEC_A}`;

describe('countRework', () => {
  let repo: DatedRepo;

  beforeEach(() => {
    repo = new DatedRepo();
    repo.commit(day(0), 'chore: init', ['README.md']);
  });

  afterEach(() => {
    repo.cleanup();
  });

  async function count(
    over: Partial<ReworkInput> = {},
    cwd: string = repo.root,
  ): Promise<ReworkSummary> {
    const git = gitReader(cwd);
    const log = await readCommitLog(git, repo.git(['rev-parse', 'main']), null);
    const target = { specId: SPEC_A, executions: [executionRecord({ specId: SPEC_A })] };
    const { links } = await linkCommits(git, log, [target], () => new Map());
    return countRework({ log, link: links.get(SPEC_A)!, until: day(30), ...over });
  }

  it('되돌린 커밋과 fix 커밋을 따로 센다', async () => {
    const work = repo.commit(day(1), `feat(a): 작업\n\n${TRAILER}`, ['a.ts']);
    repo.git(['revert', '--no-edit', work], day(2));
    repo.commit(day(3), 'fix(a): 고침', ['a.ts']);
    repo.commit(day(4), `fix(a): 같은 스펙에서 고침\n\n${TRAILER}`, ['a.ts']);

    expect(await count()).toEqual({ reverts: 1, fixCandidates: 1 });
  });

  it('하위 폴더에서 세고 diff.relative를 켜 뒀어도 레포 전체의 파일을 본다', async () => {
    repo.git(['config', 'diff.relative', 'true']);
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER}`, ['a.ts', 'sub/b.ts']);
    repo.commit(day(2), 'fix(a): 고침', ['a.ts']);

    expect(await count({}, join(repo.root, 'sub'))).toEqual({ reverts: 0, fixCandidates: 1 });
  });

  it('git revert로 만든 커밋을 되돌림으로만 센다', async () => {
    const work = repo.commit(day(1), `feat(a): 작업\n\n${TRAILER}`, ['a.ts']);
    repo.git(['revert', '--no-edit', work], day(2));

    expect(await count()).toEqual({ reverts: 1, fixCandidates: 0 });
  });

  it('줄여 적은 sha와 머지 커밋을 되돌린 것도 센다', async () => {
    repo.git(['checkout', '-q', '-b', 'feature']);
    const work = repo.commit(day(1), `feat(a): 작업\n\n${TRAILER}`, ['a.ts']);
    const merged = repo.merge(day(2), 'feature');
    repo.commit(day(3), `chore: 머지 취소\n\nThis reverts commit ${merged}, reversing`, ['z.ts']);
    repo.commit(day(4), `chore: 취소\n\nThis reverts commit ${work.slice(0, 9)}.`, ['z.ts']);

    expect(await count()).toEqual({ reverts: 2, fixCandidates: 0 });
  });

  it('로컬 PR을 머지한 커밋을 되돌린 것도 센다', async () => {
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER}`, ['a.ts']);
    const localMerge = repo.commit(day(1.1), 'chore: 로컬 머지', ['z.ts']);
    repo.commit(day(2), `chore: 취소\n\nThis reverts commit ${localMerge}.`, ['y.ts']);

    expect((await count()).reverts).toBe(0);
    expect((await count({ localMergeShas: [localMerge] })).reverts).toBe(1);
  });

  it('다른 스펙의 fix는 세고 연결 커밋보다 먼저 들어온 fix는 안 센다', async () => {
    repo.commit(day(0.5), 'fix(a): 작업 전에 고침', ['a.ts']);
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER}`, ['a.ts']);
    repo.commit(day(2), `fix(a): 다른 스펙\n\nGestalt-Spec: ${SPEC_B}`, ['a.ts']);

    expect(await count()).toEqual({ reverts: 0, fixCandidates: 1 });
  });

  it.each([
    ['fix: 고침', 1],
    ['fix(a)!: 고침', 1],
    ['hotfix(a): 고침', 1],
    ['revert(a): 되돌림', 1],
    ['Revert "feat(a): 작업"', 1],
    ['feat(a): 기능', 0],
    ['fixture 정리', 0],
    ['refactor: fix 제거', 0],
  ])('제목 "%s"는 재작업 후보 %i개다', async (subject, expected) => {
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER}`, ['a.ts']);
    repo.commit(day(2), subject, ['a.ts']);

    expect(await count()).toEqual({ reverts: 0, fixCandidates: expected });
  });

  it('잠금 파일만 겹치면 안 센다', async () => {
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER}`, ['a.ts', 'pnpm-lock.yaml']);
    repo.commit(day(2), 'fix(deps): 의존성', ['pnpm-lock.yaml', 'package.json']);
    repo.commit(day(3), 'fix(a): 고침', ['pnpm-lock.yaml', 'a.ts']);

    expect((await count()).fixCandidates).toBe(1);
  });

  it('파일 이름을 바꾼 fix 커밋도 센다', async () => {
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER}`, ['a.ts']);
    repo.git(['mv', 'a.ts', 'renamed.ts']);
    repo.git(['commit', '-q', '-m', 'fix(a): 이름 고침'], day(2));

    expect((await count()).fixCandidates).toBe(1);
  });

  it('기간이 끝난 뒤에 들어온 커밋은 안 센다', async () => {
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER}`, ['a.ts']);
    repo.commit(day(15), 'fix(a): 마지막 날', ['a.ts']);
    repo.commit(day(15.1), 'fix(a): 다음 날', ['a.ts']);

    expect((await count({ until: day(15) })).fixCandidates).toBe(1);
  });

  it('머지 커밋은 안 세고 그 안의 fix 커밋만 센다', async () => {
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER}`, ['a.ts']);
    repo.git(['checkout', '-q', '-b', 'hotfix']);
    repo.commit(day(2), 'fix(a): 고침', ['a.ts']);
    repo.merge(day(3), 'hotfix', 'fix(a): 머지');

    expect((await count()).fixCandidates).toBe(1);
  });

  it('같은 머지의 커밋과 앞서 머지한 커밋을 함께 되돌린 커밋은 되돌림으로 센다', async () => {
    const first = repo.commit(day(1), `feat(a): 첫 작업\n\n${TRAILER}`, ['a.ts']);
    repo.git(['checkout', '-q', '-b', 'feature']);
    const work = repo.commit(day(2), `feat(b): 작업\n\n${TRAILER}`, ['b.ts']);
    repo.commit(day(2.1), revertOf('chore: 취소', work, first), ['a.ts', 'b.ts']);
    repo.merge(day(3), 'feature');

    expect(await count()).toEqual({ reverts: 1, fixCandidates: 0 });
  });

  describe('다른 스펙의 커밋을 되돌린 커밋', () => {
    const feat = `feat(b): 다른 스펙\n\nGestalt-Spec: ${SPEC_B}`;

    beforeEach(() => {
      repo.commit(day(1), `feat(a): 작업\n\n${TRAILER}`, ['a.ts']);
    });

    it('같은 머지로 들어온 커밋을 되돌렸어도 앞서 머지한 작업의 파일을 고쳤으면 재작업 후보로 센다', async () => {
      repo.git(['checkout', '-q', '-b', 'feature']);
      const other = repo.commit(day(2), feat, ['a.ts']);
      repo.commit(day(2.1), revertOf('Revert "feat(b)"', other), ['a.ts']);
      repo.merge(day(3), 'feature');

      expect(await count()).toEqual({ reverts: 0, fixCandidates: 1 });
    });

    it('브랜치로 가져온 기본 브랜치를 되돌려 작업이 사라졌으면 재작업 후보로 센다', async () => {
      repo.git(['checkout', '-q', '-b', 'feature', 'main~1']);
      repo.commit(day(1.5), 'feat(b): 딴 작업', ['b.ts']);
      repo.git(['merge', '-q', '--no-ff', '-m', 'Merge main', 'main'], day(2));
      repo.git(['revert', '--no-edit', '-m', '1', 'HEAD'], day(2.1));
      repo.merge(day(3), 'feature');

      expect(await count()).toEqual({ reverts: 0, fixCandidates: 1 });
    });

    it('앞서 머지한 커밋을 되돌렸으면 재작업 후보로 센다', async () => {
      const other = repo.commit(day(2), feat, ['a.ts']);
      repo.commit(day(3), revertOf('Revert "feat(b)"', other), ['a.ts']);

      expect(await count()).toEqual({ reverts: 0, fixCandidates: 1 });
    });

    it('앞서 머지한 커밋도 함께 되돌렸으면 재작업 후보로 센다', async () => {
      const earlier = repo.commit(day(2), feat, ['a.ts']);
      repo.git(['checkout', '-q', '-b', 'feature']);
      const other = repo.commit(day(3), feat, ['a.ts']);
      repo.commit(day(3.1), revertOf('Revert "feat(b)"', other, earlier), ['a.ts']);
      repo.merge(day(4), 'feature');

      expect(await count()).toEqual({ reverts: 0, fixCandidates: 1 });
    });
  });
});

function revertOf(subject: string, ...shas: readonly string[]): string {
  return [subject, ...shas.map((sha) => `This reverts commit ${sha}.`)].join('\n\n');
}
