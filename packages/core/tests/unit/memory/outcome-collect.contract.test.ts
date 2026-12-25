import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as gitUtils from '#core/utils/git.js';
import {
  collectOutcomes,
  describeFailure,
  type CollectOptions,
  type CollectResult,
} from '#core/memory/outcome/collect.js';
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
    const pr: LocalPrOutcome = {
      specId: SPEC_A,
      baseSha: base,
      headSha: base,
      mergeSha: null,
      rounds: 2,
      threads: 3,
      changeRequests: 1,
      unresolvedAtMerge: 0,
    };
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

  it('count가 ended면 관찰이 끝난 스펙만 센다', async () => {
    record(SPEC_A);
    record(SPEC_B);
    repo.commit(day(1), `feat(a): 작업\n\n${TRAILER_A}`, ['a.ts']);
    repo.commit(day(10), `feat(b): 작업\n\n${TRAILER_B}`, ['b.ts']);

    await collect(day(16), { count: 'ended' });

    expect(saved(SPEC_A)).toMatchObject({ status: 'final', rework: { reverts: 0 } });
    expect(saved(SPEC_B)).toMatchObject({ status: 'observing', rework: null, countedAt: null });
  });

  it('끝낸 결과를 다시 열면 앞서 굳힌 수치를 비운다', async () => {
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
