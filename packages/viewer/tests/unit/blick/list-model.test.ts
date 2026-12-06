import { afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CACHE_MAX_ENTRIES } from '#core/utils/session-origin.js';
import {
  buildBlickList,
  cachedRepoResolver,
  defaultResolveRepo,
  STALE_AFTER_MS,
  type OrderLinkSource,
} from '#viewer/blick/list-model.js';
import { ROLE_BY_STATE, roleTextVar } from '#design-system/ui/blick/status.js';
import {
  emptyData,
  makeExecute,
  makeInterview,
  makeSpec,
  makeSpecRecord,
  minutesAgo,
  NOW,
  REPO_A,
  REPO_B,
} from './fixtures.js';

const noGit = () => undefined;

describe('buildBlickList — 행 합치기', () => {
  it('실행 세션과 그 스펙, 인터뷰를 한 행으로 합친다', () => {
    const interview = makeInterview('iv-1');
    const spec = makeSpec('sp-1', { interviewSessionId: 'iv-1' });
    const data = {
      executes: [makeExecute('ex-1', spec)],
      interviews: [interview],
      specs: [makeSpecRecord(spec)],
    };
    const list = buildBlickList(data, { now: NOW, resolveRepo: noGit });
    expect(list.rows).toHaveLength(1);
    const row = list.rows[0]!;
    expect(row).toMatchObject({
      id: 'ex-1',
      kind: 'execute',
      entrySkill: 'solve',
      executeId: 'ex-1',
      specId: 'sp-1',
      interviewId: 'iv-1',
    });
    expect(row.phases).toEqual(['done', 'done', 'done', 'active', '']);
  });

  it('실행 없는 스펙과 스펙 없는 인터뷰는 따로 한 행이 되고 뒤 단계 칸이 비어 있다', () => {
    const iv = makeInterview('iv-2', { status: 'in_progress', updatedAt: minutesAgo(1) });
    const spec = makeSpec('sp-2');
    const data = { executes: [], interviews: [iv], specs: [makeSpecRecord(spec)] };
    const list = buildBlickList(data, { now: NOW, resolveRepo: noGit });
    const byId = new Map(list.rows.map((r) => [r.id, r]));
    expect(byId.get('sp-2')).toMatchObject({ kind: 'spec', entrySkill: 'spec' });
    expect(byId.get('sp-2')!.phases).toEqual(['', 'done', '', '', '']);
    expect(byId.get('iv-2')).toMatchObject({
      kind: 'interview',
      entrySkill: 'interview',
      state: 'running',
    });
    expect(byId.get('iv-2')!.phases).toEqual(['active', '', '', '', '']);
  });

  it('interviewSessionId가 text-input이면 인터뷰 칸을 비우고 진입 스킬을 execute로 둔다', () => {
    const spec = makeSpec('sp-3', { interviewSessionId: 'text-input' });
    const data = {
      ...emptyData(),
      executes: [makeExecute('ex-3', spec)],
      specs: [makeSpecRecord(spec)],
    };
    const row = buildBlickList(data, { now: NOW, resolveRepo: noGit }).rows[0]!;
    expect(row.entrySkill).toBe('execute');
    expect(row.phases[0]).toBe('');
    expect(row.interviewId).toBeUndefined();
  });
});

describe('buildBlickList — 묶음과 필터 개수', () => {
  const spec = (id: string) => makeSpec(id);
  const data = {
    executes: [
      makeExecute('ex-run', spec('s1')),
      makeExecute('ex-gate', spec('s2'), {
        status: 'awaiting_human',
        humanGates: [{ gateId: 'g', question: '이 방향으로 갈까요?', status: 'open' } as never],
      }),
      makeExecute('ex-done', spec('s3'), { status: 'completed', terminationReason: 'success' }),
      makeExecute('ex-fail', spec('s4'), { status: 'failed', terminationReason: 'hard_cap' }),
    ],
    interviews: [],
    specs: [],
  };
  const list = buildBlickList(data, { now: NOW, resolveRepo: noGit });

  it('진행 중, 사람 판단 대기, 최근 순서로 묶고 묶음 행 수를 센다', () => {
    expect(list.groups.map((g) => [g.key, g.rows.length])).toEqual([
      ['running', 1],
      ['gate', 1],
      ['recent', 2],
    ]);
  });

  it('awaiting_human 세션은 사람 판단 대기 묶음에만 나온다', () => {
    const where = list.groups
      .filter((g) => g.rows.some((r) => r.id === 'ex-gate'))
      .map((g) => g.key);
    expect(where).toEqual(['gate']);
    const row = list.rows.find((r) => r.id === 'ex-gate')!;
    expect(row.nowCode).toBe('awaiting_human');
    expect(row.nowDetail).toBe('이 방향으로 갈까요?');
    expect(row.phases[4]).toBe('gate');
  });

  it('human_escalation으로 끝난 세션도 사람 판단 대기 묶음에 두고 V 칸을 대기로 그린다', () => {
    const ended = makeExecute('ex-esc', spec('s5'), {
      status: 'failed',
      terminationReason: 'human_escalation',
      evaluationResult: { verifications: [], overallScore: 0.4 } as never,
    });
    const row = buildBlickList(
      { ...emptyData(), executes: [ended] },
      { now: NOW, resolveRepo: noGit },
    ).rows[0]!;
    expect(row.state).toBe('gate');
    expect(row.phases[4]).toBe('gate');
  });

  it('필터 칩 네 개의 개수를 센다', () => {
    expect(list.counts).toEqual({ all: 4, running: 1, gate: 1, done: 2 });
  });

  it('행이 없는 묶음은 뺀다', () => {
    const only = buildBlickList(
      { ...emptyData(), executes: [makeExecute('x', spec('s9'), { status: 'completed' })] },
      { now: NOW, resolveRepo: noGit },
    );
    expect(only.groups.map((g) => g.key)).toEqual(['recent']);
  });
});

describe('buildBlickList — 레포 필터', () => {
  const a = makeSpec('sp-a');
  const b = makeSpec('sp-b');
  const data = {
    executes: [
      makeExecute('ex-a', a, { origin: REPO_A }),
      makeExecute('ex-b', b, { origin: REPO_B }),
      makeExecute('ex-old', makeSpec('sp-old')),
    ],
    interviews: [],
    specs: [],
  };

  it('현재 레포를 주면 그 레포 행만 남기고 나머지 수를 센다', () => {
    const list = buildBlickList(data, { repoRoot: REPO_A.repoRoot, now: NOW, resolveRepo: noGit });
    expect(list.rows.map((r) => r.id)).toEqual(['ex-a']);
    expect(list.hiddenCount).toBe(2);
    expect(list.repoRoot).toBe(REPO_A.repoRoot);
  });

  it('레포를 주지 않으면 전부 남긴다', () => {
    const list = buildBlickList(data, { now: NOW, resolveRepo: noGit });
    expect(list.rows.map((r) => r.id).sort()).toEqual(['ex-a', 'ex-b', 'ex-old']);
    expect(list.hiddenCount).toBe(0);
  });

  it('레포 정보가 없는 옛 세션은 대상 레포 경로로 레포를 추정한다', () => {
    const old = makeExecute('ex-guess', makeSpec('sp-g'), {
      targetRepository: { name: 'repo-a', root: '/work/repo-a-wt/other' },
    });
    const list = buildBlickList(
      { ...emptyData(), executes: [old] },
      { repoRoot: REPO_A.repoRoot, now: NOW, resolveRepo: () => REPO_A.repoRoot },
    );
    expect(list.rows.map((r) => r.id)).toEqual(['ex-guess']);
    expect(list.rows[0]!.origin).toEqual({});
  });

  it('추정할 단서도 없으면 레포 미상으로 두고 origin이 비어 있다', () => {
    const row = buildBlickList(data, { now: NOW, resolveRepo: noGit }).rows.find(
      (r) => r.id === 'ex-old',
    )!;
    expect(row.repoRoot).toBeUndefined();
    expect(row.origin).toEqual({});
  });
});

describe('buildBlickList — 상태 역할', () => {
  it('다섯 상태가 PIPELINE_STATUS_ROLE의 역할로 이어진다', () => {
    const spec = (id: string) => makeSpec(id);
    const data = {
      executes: [
        makeExecute('running', spec('a')),
        makeExecute('gate', spec('b'), { status: 'awaiting_human' }),
        makeExecute('done', spec('c'), { status: 'completed', terminationReason: 'success' }),
        makeExecute('failed', spec('d'), { status: 'failed', terminationReason: 'stagnation' }),
      ],
      interviews: [],
      specs: [makeSpecRecord(spec('idle'))],
    };
    const rows = new Map(
      buildBlickList(data, { now: NOW, resolveRepo: noGit }).rows.map((r) => [r.id, r]),
    );
    const roles = Object.fromEntries(
      ['running', 'gate', 'done', 'failed', 'idle'].map((id) => [
        id,
        roleTextVar(ROLE_BY_STATE[rows.get(id)!.state]),
      ]),
    );
    expect(roles).toEqual({
      running: 'var(--gestalt-color-info-text)',
      gate: 'var(--gestalt-color-warning-text)',
      done: 'var(--gestalt-color-success-text)',
      failed: 'var(--gestalt-color-danger-text)',
      idle: 'var(--gestalt-color-text-muted)',
    });
  });

  it('오래 이벤트가 없는 진행 중 세션은 멈춤으로 내려 최근 묶음에 둔다', () => {
    const spec = makeSpec('s');
    const stale = makeExecute('ex-stale', spec, {
      updatedAt: new Date(NOW - STALE_AFTER_MS - 60_000).toISOString(),
    });
    const list = buildBlickList(
      { ...emptyData(), executes: [stale] },
      { now: NOW, resolveRepo: noGit },
    );
    expect(list.rows[0]).toMatchObject({ state: 'idle', stale: true, nowCode: '멈춤' });
    expect(list.groups.map((g) => g.key)).toEqual(['recent']);
  });
});

describe('buildBlickList — 주문 보기 링크', () => {
  const href = (order: string) => `http://127.0.0.1:7894/#order/${order}`;
  /** 키는 '종류:id'다. 찾은 주문이 있으면 그 주문 상세 주소를 돌려준다 */
  const links = (map: Record<string, string>, asked: string[] = []): OrderLinkSource => ({
    stamp: () => 'links-1',
    resolver: () => (kind, id) => {
      asked.push(`${kind}:${id}`);
      const order = map[`${kind}:${id}`];
      return order ? { href: href(order) } : undefined;
    },
  });

  function data() {
    const spec = makeSpec('sp-1', { interviewSessionId: 'iv-1' });
    const free = makeSpec('sp-free');
    return {
      executes: [makeExecute('ex-1', spec), makeExecute('ex-free', free)],
      interviews: [makeInterview('iv-1')],
      specs: [makeSpecRecord(spec), makeSpecRecord(free)],
    };
  }

  it('컨덕터가 띄운 세션 행에만 그 주문 상세 주소를 달고 밖에서 시작한 행에는 칸 자체가 없다', () => {
    const list = buildBlickList(data(), {
      now: NOW,
      resolveRepo: noGit,
      orderLinks: links({ 'execute:ex-1': 'ord-a' }),
    });
    const rows = new Map(list.rows.map((r) => [r.id, r]));
    expect(rows.get('ex-1')!.orderLink).toEqual({ href: href('ord-a') });
    expect(rows.get('ex-free')).not.toHaveProperty('orderLink');
  });

  it('주문이 실행 세션 대신 스펙이나 인터뷰만 잡았어도 그 행에 링크를 단다', () => {
    const viaSpec = buildBlickList(data(), {
      now: NOW,
      resolveRepo: noGit,
      orderLinks: links({ 'spec:sp-1': 'ord-s' }),
    });
    expect(viaSpec.rows.find((r) => r.id === 'ex-1')!.orderLink).toEqual({ href: href('ord-s') });
    const viaInterview = buildBlickList(data(), {
      now: NOW,
      resolveRepo: noGit,
      orderLinks: links({ 'interview:iv-1': 'ord-i' }),
    });
    expect(viaInterview.rows.find((r) => r.id === 'ex-1')!.orderLink).toEqual({
      href: href('ord-i'),
    });
  });

  it('실행 세션으로 찾은 주문이 스펙으로 찾은 주문보다 앞선다', () => {
    const asked: string[] = [];
    const list = buildBlickList(data(), {
      now: NOW,
      resolveRepo: noGit,
      orderLinks: links({ 'execute:ex-1': 'ord-e', 'spec:sp-1': 'ord-s' }, asked),
    });
    expect(list.rows.find((r) => r.id === 'ex-1')!.orderLink).toEqual({ href: href('ord-e') });
    expect(asked).not.toContain('spec:sp-1');
  });

  it('주문 보기 출처가 없으면 어느 행에도 칸이 없다', () => {
    const list = buildBlickList(data(), { now: NOW, resolveRepo: noGit });
    for (const row of list.rows) expect(row).not.toHaveProperty('orderLink');
  });
});

describe('레포 resolver', () => {
  it('.git이 있는 절대 경로가 아니면 git을 부르지 않고 비워 둔다', () => {
    expect(defaultResolveRepo('relative/repo')).toBeUndefined();
    const plain = resolve(`.gestalt-test/blick-no-git-${randomUUID()}`);
    mkdirSync(plain, { recursive: true });
    try {
      expect(defaultResolveRepo(plain)).toBeUndefined();
      expect(defaultResolveRepo(join(plain, 'gone'))).toBeUndefined();
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it('경로별 결과를 만료 없이 기억하고 못 찾은 결과도 기억한다', () => {
    const asked: string[] = [];
    const cached = cachedRepoResolver((p) => {
      asked.push(p);
      return p === '/work/a' ? '/work/a' : undefined;
    });
    expect(cached('/work/a')).toBe('/work/a');
    expect(cached('/work/a')).toBe('/work/a');
    expect(cached('/gone')).toBeUndefined();
    expect(cached('/gone')).toBeUndefined();
    expect(asked).toEqual(['/work/a', '/gone']);
  });

  it('상한에 닿으면 기억을 통째로 비운다', () => {
    let calls = 0;
    const cached = cachedRepoResolver((p) => {
      calls += 1;
      return p;
    });
    for (let i = 0; i <= CACHE_MAX_ENTRIES; i++) cached(`/work/${i}`);
    expect(calls).toBe(CACHE_MAX_ENTRIES + 1);
    cached(`/work/${CACHE_MAX_ENTRIES}`);
    expect(calls).toBe(CACHE_MAX_ENTRIES + 1);
    cached('/work/0');
    expect(calls).toBe(CACHE_MAX_ENTRIES + 2);
  });

  describe('git 워크트리', () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'blick-wt-')));
    afterAll(() => rmSync(base, { recursive: true, force: true }));

    it('.git이 파일인 워크트리 경로도 메인 레포로 묶는다', () => {
      const repo = join(base, 'repo');
      const wt = join(base, 'repo-wt');
      const git = (cwd: string, ...args: string[]) =>
        execFileSync(
          'git',
          [
            '-c',
            'user.name=t',
            '-c',
            'user.email=t@example.com',
            '-c',
            'commit.gpgsign=false',
            ...args,
          ],
          { cwd, stdio: 'pipe' },
        );
      mkdirSync(repo);
      git(repo, 'init', '-q', '-b', 'main');
      git(repo, 'commit', '-q', '--allow-empty', '-m', 'init');
      git(repo, 'worktree', 'add', '-q', '-b', 'b', wt);
      expect(statSync(join(wt, '.git')).isFile()).toBe(true);
      expect(defaultResolveRepo(repo)).toBe(repo);
      expect(defaultResolveRepo(wt)).toBe(repo);
    });
  });
});
