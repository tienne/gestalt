import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as gitUtils from '#core/utils/git.js';
import {
  collectOutcomes,
  describeFailure,
  type CollectOptions,
  type CollectResult,
} from '#core/memory/outcome/collect.js';
import { gitReader } from '#core/memory/outcome/commit-log.js';
import { readOutcomeFile, updateOutcomeFile } from '#core/memory/outcome/store.js';
import type { ExecutionRecord, LocalPrOutcome, SpecOutcome } from '#core/memory/outcome/types.js';
import { DatedRepo, day, executionRecord } from '../../helpers/dated-repo.js';

vi.mock('#core/utils/git.js', async (importOriginal) => {
  const actual = await importOriginal<typeof gitUtils>();
  return { ...actual, runGitAsync: vi.fn(actual.runGitAsync) };
});

const SPEC_A = '11111111-1111-4111-8111-111111111111';
const SPEC_B = '22222222-2222-4222-8222-222222222222';
const TRAILER_A = `Gestalt-Spec: ${SPEC_A}`;
const TRAILER_B = `Gestalt-Spec: ${SPEC_B}`;

const { runGitAsync: realGit } = await vi.importActual<typeof gitUtils>('#core/utils/git.js');
const git = vi.mocked(gitUtils.runGitAsync);

describe('collectOutcomes', () => {
  let repo: DatedRepo;
  let path: string;
  let base: string;

  beforeEach(() => {
    repo = new DatedRepo();
    base = repo.commit(day(0), 'chore: init', ['README.md']);
    path = join(repo.root, '.gestalt', 'outcomes.json');
    git.mockClear();
  });

  afterEach(() => {
    git.mockReset();
    repo.cleanup();
  });

  function record(specId: string, over: Partial<ExecutionRecord> = {}): void {
    const execution = executionRecord({
      specId,
      executeSessionId: `exec-${specId}`,
      baselineHead: base,
      ...over,
    });
    updateOutcomeFile(path, (file) => {
      file.executions[execution.executeSessionId] = execution;
    });
  }

  function collect(now: Date, over: Partial<CollectOptions> = {}): Promise<CollectResult> {
    return collectOutcomes({
      path,
      repoRoot: repo.root,
      windowDays: 14,
      localPrs: () => [],
      now,
      ...over,
    });
  }

  function localPr(specId: string, headSha: string): LocalPrOutcome {
    return {
      specId,
      baseSha: base,
      headSha,
      mergeSha: null,
      rounds: 2,
      threads: 3,
      changeRequests: 1,
      unresolvedAtMerge: 0,
    };
  }

  const saved = (specId = SPEC_A): SpecOutcome | undefined =>
    readOutcomeFile(path).outcomes?.[specId];
  const linkedShas = (specId = SPEC_A): string[] | undefined =>
    saved(specId)?.link?.commits.map((c) => c.sha);

  it('머지 여부와 지난 날 수로 상태를 정한다', async () => {
    record(SPEC_A);
    await collect(day(2));
    expect(saved()).toMatchObject({ status: 'unmerged', link: null, observeUntil: null });

    // 마지막 스냅샷은 2일째다
    await collect(day(92));
    expect(saved()?.status).toBe('unmerged');
    await collect(day(92.1));
    expect(saved()?.status).toBe('expired');

    const merged = repo.commit(day(100), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
    await collect(day(113.9));
    expect(saved()).toMatchObject({
      status: 'observing',
      executeSessionIds: [`exec-${SPEC_A}`],
      firstMergedAt: day(100).toISOString(),
      lastMergedAt: day(100).toISOString(),
      observeUntil: day(114).toISOString(),
      windowDays: 14,
      rework: { reverts: 0, fixCandidates: 0 },
    });
    expect(linkedShas()).toEqual([merged]);

    await collect(day(114));
    expect(saved()).toMatchObject({ status: 'final', countedAt: day(114).toISOString() });
  });

  it('끝낸 결과는 새 연결 커밋이 올 때만 다시 모은다', async () => {
    record(SPEC_A);
    const first = repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
    await collect(day(20));
    const settled = saved();
    expect(settled?.status).toBe('final');

    repo.commit(day(21), 'fix(a): 기간 뒤에 고침', ['a.ts']);
    await collect(day(22));
    expect(saved()).toEqual(settled);

    const second = repo.commit(day(23), `feat(a): 이어서\n\n${TRAILER_A}`, ['b.ts']);
    await collect(day(24));
    expect(saved()).toMatchObject({
      status: 'observing',
      lastMergedAt: day(23).toISOString(),
      observeUntil: day(37).toISOString(),
      rework: { reverts: 0, fixCandidates: 1 },
    });
    expect(linkedShas()).toEqual([first, second]);
  });

  it('PR 여럿으로 나뉜 스펙은 마지막 머지를 기준으로 관찰을 끝낸다', async () => {
    record(SPEC_A);
    repo.commit(day(1), `feat(a): 첫 PR\n\n${TRAILER_A}`, ['a.ts']);
    repo.commit(day(5), 'fix(a): 두 머지 사이에 고침', ['a.ts']);
    repo.commit(day(10), `feat(a): 둘째 PR\n\n${TRAILER_A}`, ['b.ts']);

    await collect(day(16));
    expect(saved()).toMatchObject({
      status: 'observing',
      firstMergedAt: day(1).toISOString(),
      lastMergedAt: day(10).toISOString(),
      observeUntil: day(24).toISOString(),
      rework: { reverts: 0, fixCandidates: 1 },
    });

    repo.commit(day(23), 'fix(b): 마지막 머지 뒤에 고침', ['b.ts']);
    await collect(day(24));
    expect(saved()).toMatchObject({
      status: 'final',
      rework: { reverts: 0, fixCandidates: 2 },
    });
  });

  it('스펙을 여러 번 실행했으면 결과 한 건이 실행을 모두 가리킨다', async () => {
    record(SPEC_A, { executeSessionId: 'exec-1' });
    record(SPEC_A, { executeSessionId: 'exec-2', status: 'running' });

    const { outcomes } = await collect(day(3));

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]?.executeSessionIds).toEqual(['exec-1', 'exec-2']);
  });

  it('실행 기록이 없는 스펙 줄은 버린다', async () => {
    record(SPEC_A);
    repo.commit(day(1), `feat(b): 작업\n\n${TRAILER_B}`, ['b.ts']);

    await collect(day(3));

    expect(Object.keys(readOutcomeFile(path).outcomes ?? {})).toEqual([SPEC_A]);
  });

  it('로컬 PR 여럿의 리뷰 수치를 스펙마다 합친다', async () => {
    record(SPEC_A);
    const pr = localPr(SPEC_A, base);
    const second = { ...pr, rounds: 1, threads: 4, changeRequests: 0, unresolvedAtMerge: 2 };

    await collect(day(3), { localPrs: () => [pr, second, { ...pr, specId: SPEC_B }] });

    expect(saved()?.review).toEqual({
      prCount: 2,
      rounds: 3,
      threads: 7,
      changeRequests: 1,
      unresolvedAtMerge: 2,
    });
  });

  it('커밋을 이을 때 안 물은 스펙의 리뷰 수치도 센다', async () => {
    record(SPEC_A);
    record(SPEC_B);
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
    const prs = [localPr(SPEC_A, base), localPr(SPEC_B, base)];
    const localPrs = vi.fn((_root: string, ids: readonly string[]) =>
      prs.filter((pr) => ids.includes(pr.specId)),
    );

    await collect(day(3), { localPrs, deadline: 7 });

    expect(saved(SPEC_A)?.review?.prCount).toBe(1);
    expect(saved(SPEC_B)?.review?.prCount).toBe(1);
    expect(localPrs.mock.calls).toEqual([
      [repo.root, [SPEC_B], { deadline: 7 }],
      [repo.root, [SPEC_A], { deadline: 7 }],
    ]);
  });

  it('머지 없이 90일이 지난 스펙은 한 번만 센다', async () => {
    record(SPEC_A);
    await collect(day(100));
    expect(saved()).toMatchObject({ status: 'expired', countedAt: day(100).toISOString() });

    await collect(day(101));
    expect(saved()?.countedAt).toBe(day(100).toISOString());

    await collect(day(102), { refresh: true });
    expect(saved()?.countedAt).toBe(day(102).toISOString());
  });

  it('expired가 되기 전에 센 스펙은 expired가 된 뒤 한 번 더 센다', async () => {
    record(SPEC_A);
    await collect(day(3));

    await collect(day(100));

    expect(saved()).toMatchObject({ status: 'expired', countedAt: day(100).toISOString() });
  });

  it('확정한 스펙에 실행이 늘면 봤다는 시각만 옮긴다', async () => {
    record(SPEC_A);
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
    await collect(day(20));
    const settled = saved()!;

    record(SPEC_A, { executeSessionId: 'exec-2', snapshotAt: day(25).toISOString() });
    await collect(day(26));

    expect(saved()).toEqual({
      ...settled,
      executeSessionIds: [`exec-${SPEC_A}`, 'exec-2'],
      collectedAt: day(26).toISOString(),
    });
  });

  describe('추정한 작업을 48시간 안에 되돌렸을 때', () => {
    beforeEach(() => record(SPEC_A, { files: ['a.ts'] }));

    const revert = (at: Date, sha: string, subject = 'Revert "작업"') =>
      repo.commit(at, `${subject}\n\nThis reverts commit ${sha}.`, ['a.ts']);

    it.each([
      ['한 번에 모으면', false],
      ['나눠 모으면', true],
    ])('%s 되돌림은 안 잇고 되돌림으로 센다', async (_, split) => {
      const work = repo.commit(day(1.5), 'feat(a): 작업', ['a.ts']);
      if (split) await collect(day(2.1));
      revert(day(2.5), work);

      await collect(day(20));

      expect(linkedShas()).toEqual([work]);
      expect(saved()).toMatchObject({ status: 'final', rework: { reverts: 1, fixCandidates: 0 } });
    });

    it.each([
      ['한 번에 모아도', false],
      ['나눠 모아도', true],
    ])('%s 되돌림을 다시 되돌린 커밋은 작업으로 잇는다', async (_, split) => {
      const work = repo.commit(day(1.5), 'feat(a): 작업', ['a.ts']);
      const reverted = revert(day(2), work);
      if (split) await collect(day(2.1));
      const again = revert(day(2.5), reverted, 'Reapply "작업"');

      await collect(day(20));

      expect(linkedShas()?.sort()).toEqual([work, again].sort());
      expect(saved()?.rework).toEqual({ reverts: 1, fixCandidates: 0 });
    });

    it.each([
      ['한 번에 모아도', false],
      ['나눠 모아도', true],
    ])('%s 머지 커밋을 되돌린 커밋은 되돌림으로 센다', async (_, split) => {
      repo.git(['checkout', '-q', '-b', 'feature']);
      const work = repo.commit(day(1.2), 'feat(a): 작업', ['a.ts']);
      const merged = repo.merge(day(1.5), 'feature');
      if (split) await collect(day(2.1));
      repo.git(['revert', '--no-edit', '-m', '1', merged], day(2.5));

      await collect(day(20));

      expect(linkedShas()).toEqual([work]);
      expect(saved()?.rework?.reverts).toBe(1);
    });

    it('한 머지 안에서 되돌린 커밋은 잇지도 세지도 않고 다시 되돌린 커밋은 잇는다', async () => {
      repo.git(['checkout', '-q', '-b', 'feature']);
      const work = repo.commit(day(1.2), 'feat(a): 작업', ['a.ts']);
      const reverted = revert(day(1.3), work);
      repo.merge(day(1.5), 'feature');
      const again = revert(day(2), reverted, 'Reapply "작업"');

      await collect(day(20));

      expect(linkedShas()).toEqual([work, again]);
      expect(saved()?.rework?.reverts).toBe(0);
    });

    it('한 머지 안에서 되돌린 커밋도 앞서 머지한 작업의 파일을 고쳤으면 재작업 후보로 센다', async () => {
      const first = repo.commit(day(1.1), 'feat(a): 첫 작업', ['a.ts']);
      repo.git(['checkout', '-q', '-b', 'feature']);
      const work = repo.commit(day(1.2), 'feat(a): 작업', ['a.ts']);
      revert(day(1.3), work);
      repo.commit(day(1.4), 'fix(a): 딴 버그', ['a.ts', 'x.ts', 'y.ts']);
      repo.merge(day(1.5), 'feature');

      await collect(day(20));

      expect(linkedShas()).toEqual([first, work]);
      expect(saved()?.rework).toEqual({ reverts: 0, fixCandidates: 2 });
    });

    it('다른 스펙의 작업으로 이어 둔 커밋이 되돌림으로 밝혀지면 연결을 푼다', async () => {
      const work = repo.commit(day(1.2), 'feat(a): 작업', ['a.ts']);
      record(SPEC_A, { files: [], snapshotAt: day(1.4).toISOString() });
      record(SPEC_B, { files: ['a.ts'], startedAt: day(1.3).toISOString(), baselineHead: work });
      const reverted = revert(day(1.5), work);
      await collect(day(2.1));
      expect(linkedShas(SPEC_B)).toEqual([reverted]);

      record(SPEC_A, { files: ['a.ts'], snapshotAt: day(2.2).toISOString() });
      await collect(day(2.3));

      expect(linkedShas()).toEqual([work]);
      expect(saved(SPEC_B)?.link).toBeNull();
      expect(saved()?.rework?.reverts).toBe(1);
    });

    it('커밋 시각이 앞선 커밋보다 이르게 찍혀도 되돌림은 안 잇는다', async () => {
      repo.git(['checkout', '-q', '-b', 'feature']);
      const work = repo.commit(day(1.3), 'feat(a): 작업', ['a.ts']);
      repo.git(['branch', 'side']);
      revert(day(1.2), work);
      repo.git(['checkout', '-q', 'side']);
      repo.commit(day(1.4), 'chore: 딴 작업', ['x.ts']);
      repo.git(['merge', '-q', '--no-ff', '-m', 'Merge feature', 'feature'], day(1.5));
      repo.merge(day(1.6), 'side');

      await collect(day(20));

      expect(linkedShas()).toEqual([work]);
    });

    it.each([
      ['앞선 작업 전에 시작했고 한 번에 모으면', false, false],
      ['앞선 작업 전에 시작했고 나눠 모으면', false, true],
      ['앞선 작업 뒤에 시작했고 한 번에 모으면', true, false],
      ['앞선 작업 뒤에 시작했고 나눠 모으면', true, true],
    ])('다른 스펙이 %s 되돌림을 그 스펙에도 안 잇는다', async (_, isAfter, split) => {
      const work = repo.commit(day(1.2), 'feat(a): 작업', ['a.ts']);
      record(SPEC_B, {
        files: ['a.ts', 'b.ts'],
        startedAt: day(1.3).toISOString(),
        baselineHead: isAfter ? work : base,
      });
      if (split) await collect(day(2.1));
      revert(day(2.5), work);

      await collect(day(20));

      expect(linkedShas()).toEqual([work]);
      expect(saved(SPEC_B)?.link).toBeNull();
      expect(saved()?.rework?.reverts).toBe(1);
    });

    it('이 스펙의 커밋이 아닌 것을 되돌린 작업은 그대로 잇는다', async () => {
      const before = revert(day(1.2), base);
      const other = repo.commit(day(1.3), 'chore: 딴 작업', ['a.ts', 'x.ts', 'y.ts']);
      const after = revert(day(1.5), other);

      await collect(day(3));

      expect(linkedShas()?.sort()).toEqual([before, after].sort());
    });

    it('실행 뒤에 다른 스펙이 확실하게 이은 커밋을 되돌린 커밋은 안 잇는다', async () => {
      record(SPEC_B);
      const other = repo.commit(day(1.3), `feat(b): 작업\n\n${TRAILER_B}`, ['a.ts']);
      revert(day(1.5), other);

      await collect(day(3));

      expect(saved(SPEC_A)?.link).toBeNull();
      expect(saved(SPEC_B)?.rework?.reverts).toBe(1);
    });

    it('실행 전에 다른 스펙이 확실하게 이은 커밋을 되돌린 커밋은 작업으로 잇는다', async () => {
      record(SPEC_B, { startedAt: day(0.3).toISOString() });
      const other = repo.commit(day(0.5), `feat(b): 작업\n\n${TRAILER_B}`, ['a.ts']);
      record(SPEC_A, { files: ['a.ts'], baselineHead: other });
      const reverted = revert(day(1.5), other);

      await collect(day(20));

      expect(linkedShas()).toEqual([reverted]);
      expect(saved(SPEC_B)?.rework?.reverts).toBe(1);
    });

    it('다른 스펙의 커밋 위에서 다시 실행해 되돌린 커밋은 작업으로 잇는다', async () => {
      record(SPEC_B);
      const other = repo.commit(day(1.1), `feat(b): 작업\n\n${TRAILER_B}`, ['a.ts']);
      record(SPEC_A, { files: ['a.ts'], executeSessionId: 'exec-2', baselineHead: other });
      const reverted = revert(day(1.5), other);

      await collect(day(3));

      expect(linkedShas()).toEqual([reverted]);
    });
  });

  describe('여러 스펙이 같은 커밋을 고친 것처럼 보일 때', () => {
    let work: string;

    beforeEach(() => {
      record(SPEC_A, { files: ['a.ts'] });
      work = repo.commit(day(1.5), 'feat(a): 작업', ['a.ts']);
    });

    it('스펙 하나만 모아도 다른 스펙이 같이 잡은 커밋은 안 잇는다', async () => {
      record(SPEC_B, { files: ['a.ts'] });

      await collect(day(3), { specId: SPEC_A });
      expect(saved(SPEC_A)).toMatchObject({ status: 'unmerged', link: null });
      expect(saved(SPEC_B)).toBeUndefined();

      await collect(day(3), { specId: SPEC_A, refresh: true });
      expect(saved(SPEC_A)?.link).toBeNull();
    });

    it('나중에 생긴 스펙만 모아도 앞서 추정으로 이은 스펙의 연결까지 푼다', async () => {
      await collect(day(3));
      expect(linkedShas(SPEC_A)).toEqual([work]);

      record(SPEC_B, { files: ['a.ts'] });
      const { outcomes } = await collect(day(4), { specId: SPEC_B, windowDays: 30 });

      expect(outcomes.map((o) => o.specId)).toEqual([SPEC_B]);
      expect(saved(SPEC_B)?.link).toBeNull();
      expect(saved(SPEC_A)).toMatchObject({
        status: 'unmerged',
        link: null,
        rework: null,
        windowDays: 14,
        collectedAt: day(3).toISOString(),
      });
    });

    it('앞서 로컬 PR로 이은 커밋은 나중에 훑는 스펙이 추정으로 안 잇는다', async () => {
      const localPrs = () => [localPr(SPEC_A, work)];
      await collect(day(3), { localPrs });
      expect(saved(SPEC_A)?.link?.method).toBe('local_pr');

      record(SPEC_B, { files: ['a.ts'] });
      await collect(day(4), { localPrs });

      expect(linkedShas(SPEC_A)).toEqual([work]);
      expect(saved(SPEC_B)).toMatchObject({ status: 'unmerged', link: null });
    });

    it('로컬 PR 기록이 없어져도 앞서 이은 커밋은 다른 스펙이 추정으로 안 잇는다', async () => {
      await collect(day(3), { localPrs: () => [localPr(SPEC_A, work)] });

      record(SPEC_B, { files: ['a.ts'] });
      await collect(day(4), { localPrs: () => [] });

      expect(linkedShas(SPEC_A)).toEqual([work]);
      expect(saved(SPEC_B)).toMatchObject({ status: 'unmerged', link: null });
    });

    it('다른 스펙만 모아도 스스로 더 확실하게 잡은 커밋은 연결에서 안 뺀다', async () => {
      await collect(day(3));
      expect(saved(SPEC_A)?.link?.method).toBe('time_and_files');

      // 새 스펙이 있어야 이미 훑은 구간을 다시 읽는다
      record(SPEC_B, { files: ['z.ts'] });
      const localPrs = () => [localPr(SPEC_A, work)];
      await collect(day(4), { specId: SPEC_B, localPrs });
      expect(linkedShas(SPEC_A)).toEqual([work]);

      await collect(day(5), { localPrs });
      expect(linkedShas(SPEC_A)).toEqual([work]);
    });

    it('확정한 추정 연결은 다른 스펙만 모아도 안 푼다', async () => {
      await collect(day(20));
      const settled = saved(SPEC_A);
      expect(settled?.status).toBe('final');

      record(SPEC_B, { files: ['a.ts'] });
      await collect(day(21), { specId: SPEC_B });

      expect(saved(SPEC_A)).toEqual(settled);
    });

    it('추정으로 이은 커밋을 다른 스펙의 로컬 PR이 가져가면 연결을 푼다', async () => {
      await collect(day(3));
      expect(linkedShas(SPEC_A)).toEqual([work]);

      record(SPEC_B);
      await collect(day(4), { localPrs: () => [localPr(SPEC_B, work)] });

      expect(linkedShas(SPEC_B)).toEqual([work]);
      expect(saved(SPEC_A)).toMatchObject({ status: 'unmerged', link: null });
    });
  });

  describe('이어서 훑기', () => {
    it('앞서 훑은 커밋은 다시 안 읽는다', async () => {
      record(SPEC_A);
      const first = repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
      await collect(day(3), { count: 'ended' });
      expect(readOutcomeFile(path)).toMatchObject({
        scannedRef: 'refs/heads/main',
        scannedTip: first,
      });

      const second = repo.commit(day(4), `feat(a): 이어서\n\n${TRAILER_A}`, ['b.ts']);
      git.mockClear();
      await collect(day(5), { count: 'ended' });

      const logs = git.mock.calls.map(([, args]) => args).filter((args) => args.includes('-z'));
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain(`^${first}`);
      expect(linkedShas()).toEqual([first, second]);
    });

    it('훑은 자리가 이력에서 사라졌으면 처음부터 다시 잇는다', async () => {
      record(SPEC_A);
      repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
      await collect(day(3));

      repo.git(['reset', '-q', '--hard', base]);
      const rewritten = repo.commit(day(4), `feat(a): 다시 쓴 커밋\n\n${TRAILER_A}`, ['a.ts']);
      await collect(day(5));

      expect(linkedShas()).toEqual([rewritten]);
      expect(readOutcomeFile(path).scannedTip).toBe(rewritten);
    });

    it('나중에 실행 기록이 생긴 스펙은 이미 훑은 구간도 다시 본다', async () => {
      record(SPEC_A);
      const work = repo.commit(day(1.5), `feat(b): 작업\n\n${TRAILER_B}`, ['b.ts']);
      await collect(day(3));

      record(SPEC_B);
      await collect(day(4));

      expect(linkedShas(SPEC_B)).toEqual([work]);
    });

    it('실행 기록의 파일이 늘면 추정으로 못 이은 커밋을 다시 본다', async () => {
      record(SPEC_A, { files: [], snapshotAt: day(1).toISOString() });
      const work = repo.commit(day(1.5), 'feat(a): 작업', ['a.ts']);
      await collect(day(1.6));
      expect(saved()?.link).toBeNull();

      record(SPEC_A, { files: ['a.ts'], snapshotAt: day(2).toISOString() });
      await collect(day(3));

      expect(saved()?.link).toMatchObject({ method: 'time_and_files', confidence: 'inferred' });
      expect(linkedShas()).toEqual([work]);
    });

    it('추정으로 이은 커밋을 다른 스펙도 잡으면 연결을 푼다', async () => {
      record(SPEC_A, { files: ['a.ts'] });
      repo.commit(day(1.5), 'feat(a): 작업', ['a.ts']);
      await collect(day(3));
      expect(saved()?.status).toBe('observing');

      record(SPEC_B, { files: ['a.ts'] });
      await collect(day(4));

      expect(saved(SPEC_A)).toMatchObject({ status: 'unmerged', link: null });
      expect(saved(SPEC_B)).toMatchObject({ status: 'unmerged', link: null });
    });

    it('추정으로 이었어도 스펙 줄이 있는 커밋이 오면 그것만 남긴다', async () => {
      record(SPEC_A, { files: ['a.ts'] });
      repo.commit(day(1.5), 'feat(a): 작업', ['a.ts']);
      await collect(day(3));
      expect(saved()?.link?.method).toBe('time_and_files');

      const exact = repo.commit(day(4), `feat(a): 이어서\n\n${TRAILER_A}`, ['a.ts']);
      await collect(day(5));

      expect(saved()?.link?.method).toBe('trailer');
      expect(linkedShas()).toEqual([exact]);
    });

    it('스펙 하나만 모으면 훑은 자리를 안 옮긴다', async () => {
      record(SPEC_A);
      record(SPEC_B);
      repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
      const work = repo.commit(day(1.1), `feat(b): 작업\n\n${TRAILER_B}`, ['b.ts']);

      const { outcomes } = await collect(day(3), { specId: SPEC_A });

      expect(outcomes.map((o) => o.specId)).toEqual([SPEC_A]);
      expect(readOutcomeFile(path)).not.toHaveProperty('scannedTip');
      await collect(day(4));
      expect(linkedShas(SPEC_B)).toEqual([work]);
    });
  });

  it('스펙 하나만 모아도 겹치지 않는 다른 스펙의 수치는 그대로다', async () => {
    record(SPEC_A);
    record(SPEC_B);
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
    repo.commit(day(1.1), `feat(b): 작업\n\n${TRAILER_B}`, ['b.ts']);
    await collect(day(3));
    const before = saved(SPEC_B);

    await collect(day(4), { specId: SPEC_A });

    expect(saved(SPEC_B)).toEqual(before);
  });

  it('로컬 PR이 여럿이어도 git은 두 번만 부르고 새 커밋이 없으면 안 부른다', async () => {
    record(SPEC_A);
    record(SPEC_B);
    repo.git(['checkout', '-q', '-b', 'feature']);
    const one = repo.commit(day(1.2), 'feat: 1', ['a.ts']);
    const two = repo.commit(day(1.3), 'feat: 2', ['b.ts']);
    repo.git(['checkout', '-q', 'main']);
    repo.commit(day(1.5), 'chore: other', ['z.ts']);
    const localPrs = () => [localPr(SPEC_A, one), localPr(SPEC_B, two)];
    const prReads = () =>
      git.mock.calls.filter(([, args]) => args.includes('--no-walk') || args.includes('--parents'));

    await collect(day(3), { localPrs });
    expect(prReads()).toHaveLength(2);

    git.mockClear();
    await collect(day(4), { localPrs });
    expect(prReads()).toHaveLength(0);
  });

  it('로컬 PR의 head가 sha 꼴이 아니면 git에 안 넘긴다', async () => {
    record(SPEC_A);
    repo.commit(day(1.5), 'chore: other', ['z.ts']);

    await collect(day(3), { localPrs: () => [localPr(SPEC_A, '--all')] });

    expect(git.mock.calls.flatMap(([, args]) => args)).not.toContain('--all');
    expect(saved()?.link).toBeNull();
  });

  it('refresh는 끝낸 결과도 새 기간으로 다시 센다', async () => {
    record(SPEC_A);
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
    await collect(day(20));
    repo.commit(day(19), 'fix(a): 기간 밖', ['a.ts']);

    await collect(day(40), { refresh: true, windowDays: 30 });

    expect(saved()).toMatchObject({
      status: 'final',
      windowDays: 30,
      rework: { fixCandidates: 1 },
    });
  });

  it('refresh는 기본 브랜치에 없는 저장된 커밋을 버린다', async () => {
    record(SPEC_A);
    const first = repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
    await collect(day(20));
    updateOutcomeFile(path, (file) => {
      const gone = 'f'.repeat(40);
      const mergedAt = day(2).toISOString();
      file.outcomes![SPEC_A]!.link!.commits.push({ sha: gone, mergeSha: gone, mergedAt });
    });

    await collect(day(40), { refresh: true });

    expect(linkedShas()).toEqual([first]);
  });

  it('훑은 자리가 커밋 sha 꼴이 아니면 git에 안 넘기고 처음부터 훑는다', async () => {
    record(SPEC_A);
    const work = repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
    await collect(day(3));
    const planted = `--output=${join(repo.root, 'planted')}`;
    updateOutcomeFile(path, (file) => {
      file.scannedTip = planted;
    });

    git.mockClear();
    await collect(day(5));

    expect(git.mock.calls.flatMap(([, args]) => args)).not.toContain(planted);
    expect(existsSync(join(repo.root, 'planted'))).toBe(false);
    expect(linkedShas()).toEqual([work]);
  });

  it('저장된 머지 커밋이 sha 꼴이 아니면 git에 안 넘긴다', async () => {
    record(SPEC_A);
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
    await collect(day(3));
    const planted = '--since=2001-01-01';
    updateOutcomeFile(path, (file) => {
      file.outcomes![SPEC_A]!.link!.commits[0]!.mergeSha = planted;
    });

    git.mockClear();
    await collect(day(5));

    expect(git.mock.calls.flatMap(([, args]) => args).join(' ')).not.toContain(planted);
  });

  it('관찰 중에 연결이 바뀌면 옛 연결로 센 수치를 비운다', async () => {
    record(SPEC_A);
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
    await collect(day(3));
    expect(saved()?.rework).not.toBeNull();
    repo.commit(day(4), `feat(a): 이어서\n\n${TRAILER_A}`, ['b.ts']);

    await collect(day(5), { count: 'ended' });

    expect(saved()).toMatchObject({ status: 'observing', rework: null, countedAt: null });
  });

  it('count가 ended면 관찰이 끝난 스펙만 센다', async () => {
    record(SPEC_A);
    record(SPEC_B);
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
    repo.commit(day(10), `feat(b): 작업\n\n${TRAILER_B}`, ['b.ts']);

    await collect(day(16), { count: 'ended' });

    expect(saved(SPEC_A)).toMatchObject({ status: 'final', rework: { reverts: 0 } });
    expect(saved(SPEC_B)).toMatchObject({ status: 'observing', rework: null, countedAt: null });
  });

  it('끝낸 결과를 다시 열면 앞서 확정한 수치를 비운다', async () => {
    record(SPEC_A);
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
    await collect(day(20));
    repo.commit(day(23), `feat(a): 이어서\n\n${TRAILER_A}`, ['b.ts']);

    await collect(day(24), { count: 'ended' });

    expect(saved()).toMatchObject({
      status: 'observing',
      review: null,
      rework: null,
      countedAt: null,
    });
  });

  it('세는 사이에 연결이 바뀐 스펙에는 옛 수치를 안 적는다', async () => {
    record(SPEC_A);
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
    const localPrs = () => {
      updateOutcomeFile(path, (file) => {
        file.outcomes![SPEC_A]!.link!.commits.push({
          sha: 'f'.repeat(40),
          mergeSha: 'f'.repeat(40),
          mergedAt: day(19).toISOString(),
        });
      });
      return [];
    };

    await collect(day(20), { localPrs });

    expect(saved()).toMatchObject({ status: 'observing', rework: null });
    expect(linkedShas()).toHaveLength(2);
  });

  it('dry-run은 같은 결과를 돌려주고 기록 파일을 안 바꾼다', async () => {
    record(SPEC_A);
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
    const before = readFileSync(path, 'utf-8');

    const { outcomes } = await collect(day(3), { dryRun: true });

    expect(outcomes[0]?.link?.method).toBe('trailer');
    expect(readFileSync(path, 'utf-8')).toBe(before);
  });

  it('대상이 없으면 git을 안 부르고 파일도 안 만든다', async () => {
    expect(await collect(day(3))).toEqual({ branch: null, outcomes: [] });
    expect(existsSync(path)).toBe(false);

    record(SPEC_A, { executeSessionId: 'mine' });
    await collect(day(3), { excludeSessionId: 'mine' });
    expect(git).not.toHaveBeenCalled();
  });

  describe('실패했을 때', () => {
    it('이유를 한 줄 남기고 훑은 자리는 그대로 둔 채 던진다', async () => {
      record(SPEC_A);
      const first = repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
      await collect(day(3));
      const work = repo.commit(day(4), `feat(a): 이어서\n\n${TRAILER_A}`, ['b.ts']);
      git.mockImplementation((cwd, args, opts) =>
        args.includes('-z') ? Promise.reject(new Error('more\nboom')) : realGit(cwd, args, opts),
      );

      await expect(collect(day(5))).rejects.toThrow('boom');

      expect(readOutcomeFile(path)).toMatchObject({
        scannedTip: first,
        lastCollectAt: day(5).toISOString(),
        lastCollectError: 'boom',
      });

      git.mockImplementation(realGit);
      await collect(day(6));
      expect(readOutcomeFile(path)).toMatchObject({ scannedTip: work });
      expect(readOutcomeFile(path)).not.toHaveProperty('lastCollectError');
    });

    it('중단하면 중단한 이유로 던지고 못 끝낸 스펙은 다음에 센다', async () => {
      record(SPEC_A);
      const work = repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
      const stop = new AbortController();
      git.mockImplementation((cwd, args, opts) => {
        if (args.includes('-z')) stop.abort(new Error('시간이 다 됐어요'));
        return realGit(cwd, args, opts);
      });

      await expect(collect(day(20), { signal: stop.signal })).rejects.toThrow('시간이 다 됐어요');
      expect(readOutcomeFile(path)).toMatchObject({ lastCollectError: '시간이 다 됐어요' });
      expect(readOutcomeFile(path)).not.toHaveProperty('scannedTip');

      git.mockImplementation(realGit);
      await collect(day(21));
      expect(saved()?.status).toBe('final');
      expect(linkedShas()).toEqual([work]);
    });

    it('수치를 세다 실패하면 그때까지 센 스펙은 남긴다', async () => {
      record(SPEC_A);
      record(SPEC_B);
      repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
      repo.commit(day(5), `feat(b): 작업\n\n${TRAILER_B}`, ['b.ts']);
      const broken = { ...localPr(SPEC_B, base) };
      Object.defineProperty(broken, 'rounds', {
        enumerable: true,
        get() {
          throw new Error('boom');
        },
      });

      await expect(
        collect(day(20), {
          localPrs: () => [localPr(SPEC_A, base), broken],
        }),
      ).rejects.toThrow('boom');

      expect(saved(SPEC_A)).toMatchObject({ status: 'final', review: { prCount: 1 } });
      expect(saved(SPEC_B)).toMatchObject({ status: 'observing', countedAt: null });
      expect(readOutcomeFile(path).lastCollectError).toBe('boom');
    });

    it('dry-run이나 스펙 하나만 모으다 실패하면 기록 파일을 안 바꾼다', async () => {
      record(SPEC_A);
      repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
      const before = readFileSync(path, 'utf-8');
      git.mockImplementation((cwd, args, opts) =>
        args.includes('-z') ? Promise.reject(new Error('boom')) : realGit(cwd, args, opts),
      );

      await expect(collect(day(3), { dryRun: true })).rejects.toThrow('boom');
      await expect(collect(day(3), { specId: SPEC_A })).rejects.toThrow('boom');

      expect(readFileSync(path, 'utf-8')).toBe(before);
    });

    it('다른 프로세스가 파일을 잡고 있으면 정한 시간만 기다리고 던진다', async () => {
      record(SPEC_A);
      const lock = `${path}.lock`;
      mkdirSync(lock);
      writeFileSync(join(lock, 'owner'), JSON.stringify({ token: 'other', pid: process.pid }));
      let lastGitDone = 0;
      git.mockImplementation(async (cwd, args, opts) => {
        const out = await realGit(cwd, args, opts);
        lastGitDone = Date.now();
        return out;
      });

      await expect(collect(day(3), { lockWaitMs: 0 })).rejects.toThrow('잠겨 있어서');

      expect(Date.now() - lastGitDone).toBeLessThan(1_000);
    });

    it('마감 시각이 지났으면 잠금을 lockWaitMs만큼 기다리지 않고 실패를 적을 때만 그만큼 기다린다', async () => {
      record(SPEC_A);
      const lock = `${path}.lock`;
      mkdirSync(lock);
      writeFileSync(join(lock, 'owner'), JSON.stringify({ token: 'other', pid: process.pid }));
      let lastGitDone = 0;
      git.mockImplementation(async (cwd, args, opts) => {
        const out = await realGit(cwd, args, opts);
        lastGitDone = Date.now();
        return out;
      });

      await expect(
        collect(day(3), { lockWaitMs: 1_500, deadline: Date.now() - 1 }),
      ).rejects.toThrow('잠겨 있어서');

      const waited = Date.now() - lastGitDone;
      expect(waited).toBeGreaterThanOrEqual(1_500);
      expect(waited).toBeLessThan(3_000);
    });

    it('기본 브랜치가 없으면 던진다', async () => {
      record(SPEC_A);
      repo.git(['branch', '-m', 'main', 'other']);
      await expect(collect(day(3))).rejects.toThrow('기본 브랜치');
    });

    it('이유에서 주소의 계정 정보와 토큰을 가린다', () => {
      const token = `ghp_${'a'.repeat(36)}`;
      const line = describeFailure(
        new Error(`fatal: unable to access 'https://user:secret@example.com/r.git' ${token}`),
      );
      expect(line).toContain('example.com');
      expect(line).not.toMatch(/user|secret|ghp_a/);
    });

    it('이유에서 제어 문자를 뺀다', () => {
      expect(describeFailure(new Error('boom\u001b[31m \u202eend'))).toBe('boom[31m end');
    });
  });
});

describe('gitReader', () => {
  let repo: DatedRepo;

  beforeEach(() => {
    repo = new DatedRepo();
    git.mockImplementation(realGit);
  });

  afterEach(() => {
    git.mockReset();
    repo.cleanup();
  });

  it('부분 클론에 없는 객체를 원격에서 받아 오지 않는다', async () => {
    repo.commit(day(0), 'chore: init', ['a.ts']);
    repo.git(['config', 'uploadpack.allowFilter', 'true']);
    const parent = mkdtempSync(join(tmpdir(), 'gestalt-partial-'));
    const clone = join(parent, 'clone');
    try {
      repo.git(['clone', '-q', '--no-checkout', '--filter=tree:0', `file://${repo.root}`, clone]);
      const packs = () => readdirSync(join(clone, '.git', 'objects', 'pack')).sort();
      const before = packs();

      const reader = gitReader(clone);
      expect(await reader.tryRun(['log', '--name-only', '--format=%H', 'HEAD', '--'])).toBeNull();

      expect(packs()).toEqual(before);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  it('사용자 설정과 상관없이 원격을 안 부르고 서명을 안 확인한다', async () => {
    await gitReader(repo.root).tryRun(['rev-parse', 'HEAD']);

    expect(git.mock.lastCall?.[2]).toMatchObject({
      config: { 'log.showSignature': 'false', 'diff.relative': 'false' },
      env: { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
    });
  });
});

describe('runGitAsync', () => {
  // PC가 바쁘면 프로세스 하나 뜨는 데 1초가 넘는다
  const SPAWN_WAIT = { timeout: 10_000 };

  it('중단하면 돌던 프로세스를 죽인다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gestalt-fake-git-'));
    const pidFile = join(dir, 'pid');
    writeFileSync(join(dir, 'git'), `#!/bin/sh\necho $$ > "${pidFile}"\nexec sleep 30\n`, {
      mode: 0o755,
    });
    const stop = new AbortController();
    try {
      const running = realGit(dir, ['log'], {
        env: { ...process.env, PATH: `${dir}:${process.env['PATH']}` },
        signal: stop.signal,
      });
      const settled = expect(running).rejects.toMatchObject({ name: 'AbortError' });
      const pid = await vi.waitFor(() => {
        const value = Number(readFileSync(pidFile, 'utf-8'));
        expect(value).toBeGreaterThan(0);
        return value;
      }, SPAWN_WAIT);

      stop.abort();
      await settled;

      await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), SPAWN_WAIT);
    } finally {
      stop.abort();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
