import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FILE_LIMIT } from '#core/memory/outcome/snapshot.js';
import {
  readOutcomeFile,
  updateOutcomeFile,
  upsertExecutionRecord,
} from '#core/memory/outcome/store.js';
import { LocalPrEngine } from '#local-pr/local-pr/index.js';
import { DatedRepo, executionRecord } from '../../../packages/core/tests/helpers/dated-repo.js';
import { runCli, type CliResult } from '../../helpers/cli.js';

const SPEC_A = '11111111-1111-4111-8111-111111111111';
const SPEC_B = '22222222-2222-4222-8222-222222222222';
const DAY_MS = 24 * 60 * 60 * 1_000;

describe('gestalt outcome', () => {
  let repo: DatedRepo;
  let path: string;

  // 명령은 지금 시각으로 상태를 정해서 커밋 날짜를 오늘에서 거꾸로 센다
  const ago = (days: number): Date => new Date(Date.now() - days * DAY_MS);

  beforeEach(() => {
    repo = new DatedRepo();
    repo.commit(ago(40), 'chore: init', ['README.md']);
    path = join(repo.root, '.gestalt', 'outcomes.json');
  });

  afterEach(() => {
    repo.cleanup();
  });

  function record(specId: string, over: Parameters<typeof executionRecord>[0] = {}): void {
    upsertExecutionRecord(
      path,
      executionRecord({
        specId,
        executeSessionId: `exec-${specId}`,
        startedAt: ago(35).toISOString(),
        snapshotAt: ago(30).toISOString(),
        ...over,
      }),
    );
  }

  const outcome = (...args: string[]): Promise<CliResult> =>
    runCli(['outcome', ...args], { cwd: repo.root });

  it('dry-run은 쓰지 않고 show는 모은 결과를 보여 준다', async () => {
    record(SPEC_A, { executeSessionId: 'exec-1', firstScore: 0.61, finalScore: 0.93 });
    record(SPEC_A, { executeSessionId: 'exec-2', firstScore: null, finalScore: null });
    repo.git(['checkout', '-q', '-b', 'feature']);
    const work = repo.commit(ago(34), `feat(a): 작업\n\nGestalt-Spec: ${SPEC_A}`, ['a.ts']);
    const engine = new LocalPrEngine(repo.root);
    try {
      const { id } = engine.create({ title: 'a', author: 'me', head: 'feature' });
      engine.review(id, { reviewer: 'you', verdict: 'request_changes', summary: '' });
    } finally {
      engine.dispose();
    }
    repo.merge(ago(33), 'feature');
    repo.git(['revert', '--no-edit', work], ago(32));
    repo.commit(ago(31), 'fix(a): 고침', ['a.ts']);
    repo.commit(ago(30), 'hotfix(a): 또 고침', ['a.ts']);
    repo.commit(ago(29), 'fix(a): 또또 고침', ['a.ts']);
    const before = readFileSync(path, 'utf-8');

    const dry = await outcome('collect', '--dry-run');

    expect(dry).toMatchObject({ status: 0, stderr: '' });
    expect(dry.stdout).toContain('커밋의 스펙 줄 (exact)');
    expect(dry.stdout).toContain(work.slice(0, 9));
    expect(dry.stdout).not.toContain('되돌림');
    expect(readFileSync(path, 'utf-8')).toBe(before);

    expect(await outcome('collect')).toMatchObject({ status: 0, stderr: '' });
    const show = await outcome('show', SPEC_A);

    expect(show.status).toBe(0);
    for (const line of [
      /기준: refs\/heads\/main [0-9a-f]{9} \(\d{4}-\d\d-\d\d \d\d:\d\d 커밋\)/,
      /상태: 관찰 끝 \(final\)/,
      /라운드 2,/,
      /되돌림: 1$/m,
      /재작업 후보: 3$/m,
      /exec-1 evaluated: 첫 점수 0\.61, 마지막 점수 0\.93/,
      /exec-2 evaluated: 첫 점수 없음, 마지막 점수 없음/,
    ]) {
      expect(show.stdout).toMatch(line);
    }
  });

  it('dry-run의 --json은 연결만 싣는다', async () => {
    record(SPEC_A);
    repo.commit(ago(34), `feat(a): 작업\n\nGestalt-Spec: ${SPEC_A}`, ['a.ts']);

    const { dryRun, outcomes } = JSON.parse(
      (await outcome('collect', '--dry-run', '--json')).stdout,
    );

    expect(dryRun).toBe(true);
    expect(outcomes).toEqual([
      { specId: SPEC_A, link: expect.objectContaining({ method: 'trailer' }) },
    ]);
  });

  it('show는 기록에 든 제어 문자와 git 옵션을 그대로 안 쓴다', async () => {
    record(SPEC_A, { goal: '목표\u001b[2J끝' });
    repo.commit(ago(34), `feat(a): 작업\n\nGestalt-Spec: ${SPEC_A}`, ['a.ts']);
    await outcome('collect');
    const planted = join(repo.root, 'planted');
    updateOutcomeFile(path, (file) => {
      file.scannedTip = `--output=${planted}`;
      Object.assign(file.outcomes![SPEC_A]!.link!, { confidence: 'exact\u001b[31m' });
    });

    const show = await outcome('show', SPEC_A);

    expect(show.status).toBe(0);
    expect(show.stdout).toContain('목표: 목표[2J끝');
    expect(show.stdout).toContain('(exact[31m)');
    expect(show.stdout).not.toContain('\u001b');
    expect(existsSync(planted)).toBe(false);
  });

  it('파일 목록이 잘린 실행이 연결을 못 찾았으면 show가 알려 준다', async () => {
    record(SPEC_A, { files: ['a.ts'], fileCount: FILE_LIMIT + 1 });
    record(SPEC_B, { files: ['b.ts'], fileCount: 1 });
    await outcome('collect');

    expect((await outcome('show', SPEC_A)).stdout).toContain(
      `파일 목록이 ${FILE_LIMIT}개에서 잘려`,
    );
    expect((await outcome('show', SPEC_B)).stdout).not.toContain(
      `파일 목록이 ${FILE_LIMIT}개에서 잘려`,
    );
  });

  it('--spec은 그 스펙만 모으고 show는 안 모은 스펙을 알려 준다', async () => {
    record(SPEC_A);
    record(SPEC_B);

    const collected = JSON.parse((await outcome('collect', '--spec', SPEC_A, '--json')).stdout);
    const shown = JSON.parse((await outcome('show', '--json')).stdout);

    expect(collected).toMatchObject({
      dryRun: false,
      branch: { ref: 'refs/heads/main', tip: repo.head() },
      outcomes: [{ specId: SPEC_A, status: 'unmerged' }],
    });
    expect(shown).toMatchObject({ outcomes: [{ specId: SPEC_A }], uncollected: [SPEC_B] });
    expect((await outcome('show')).stdout).toContain(`아직 안 모은 스펙 1개: ${SPEC_B}`);
  });

  it('--window가 없으면 설정의 기간을 쓴다', async () => {
    record(SPEC_A);
    repo.commit(ago(20), `feat(a): 작업\n\nGestalt-Spec: ${SPEC_A}`, ['a.ts']);
    writeFileSync(
      join(repo.root, 'gestalt.json'),
      JSON.stringify({ outcome: { reworkWindowDays: 30 } }),
    );

    await outcome('collect');
    expect(readOutcomeFile(path).outcomes?.[SPEC_A]).toMatchObject({
      windowDays: 30,
      status: 'observing',
    });

    await outcome('collect', '--window', '7', '--refresh');
    expect(readOutcomeFile(path).outcomes?.[SPEC_A]).toMatchObject({
      windowDays: 7,
      status: 'final',
    });
  });

  it.each([
    [['collect', '--window', '0'], '--window는 1에서 90 사이'],
    [['collect', '--window', '91'], '--window는 1에서 90 사이'],
    [['collect', '--window', '1.5'], '--window는 1에서 90 사이'],
    [['collect', '--spec', SPEC_B], '실행 기록이 없는 스펙'],
    [['show', SPEC_B], '실행 기록이 없는 스펙'],
  ])('%j는 이유를 stderr에 쓰고 1로 끝난다', async (args, message) => {
    record(SPEC_A);

    const result = await outcome(...args);

    expect(result).toMatchObject({ status: 1, stdout: '' });
    expect(result.stderr).toContain(message);
  });

  it('show는 마지막 수집이 실패한 이유를 보여 준다', async () => {
    record(SPEC_A);
    updateOutcomeFile(path, (file) => {
      file.lastCollectAt = ago(1).toISOString();
      file.lastCollectError = '시간이 다 됐어요';
    });

    expect((await outcome('show')).stdout).toContain('마지막 수집 오류: 시간이 다 됐어요');
  });

  it('기록이 없으면 안내만 하고 기록 파일을 안 만든다', async () => {
    expect((await outcome('collect')).stdout).toContain('모을 실행 기록이 없어요');
    expect((await outcome('show')).stdout).toContain('모은 결과가 없어요');
    expect(existsSync(path)).toBe(false);
  });
});
