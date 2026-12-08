import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GhRunner } from '#engine/review-loop/fetch.js';
import { stateDir } from '#engine/review-loop/state.js';
import type { ReviewThread } from '#engine/review-loop/threads.js';
import {
  decideLoopVerdict,
  readLoopVerdict,
  ROUND_START_HEAD_FILE,
  readThreadBaseline,
  recordThreadBaseline,
  resolveApproveWhenNoBlocking,
  threadBaselineFile,
} from '#engine/review-loop/verdict.js';

const ME = 'reviewer';

/** 내가 열고 작성자가 아직 안 건드린 스레드 */
const open = (id: string, login = ME): ReviewThread => ({
  id,
  isResolved: false,
  isOutdated: false,
  opener: { nodes: [{ author: { login } }] },
  latest: { nodes: [{ author: { login } }] },
});

const ON = { value: true, source: 'default' as const };
const OFF = { value: false, source: 'flag' as const };

describe('approveWhenNoBlocking 해석 순서', () => {
  it('호출 인자가 프로필보다 앞선다', () => {
    expect(resolveApproveWhenNoBlocking(false, true)).toEqual({ value: false, source: 'flag' });
  });

  it('인자가 없으면 프로필을 쓴다', () => {
    expect(resolveApproveWhenNoBlocking(undefined, false)).toEqual({
      value: false,
      source: 'profile',
    });
  });

  it('둘 다 없으면 켜짐이다', () => {
    expect(resolveApproveWhenNoBlocking(undefined, undefined)).toEqual({
      value: true,
      source: 'default',
    });
  });
});

describe('2.2 판정표', () => {
  it('Block 이면 스레드와 무관하게 변경 요청이다', () => {
    const d = decideLoopVerdict({
      overallApproved: false,
      pending: [],
      baselineIds: new Set(),
      approveWhenNoBlocking: true,
    });
    expect(d.event).toBe('REQUEST_CHANGES');
  });

  it('켜져 있으면 이번 라운드에 새로 단 스레드는 승인을 안 막는다', () => {
    const d = decideLoopVerdict({
      overallApproved: true,
      pending: [open('NEW')],
      baselineIds: new Set(['OLD_RESOLVED']),
      approveWhenNoBlocking: true,
    });
    expect(d).toEqual({
      event: 'APPROVE',
      pending: 1,
      blockingPending: 0,
      thisRoundPending: 1,
      baseline: 'used',
    });
  });

  it('이전 라운드 스레드가 미대응으로 남았으면 켜져 있어도 코멘트다', () => {
    const d = decideLoopVerdict({
      overallApproved: true,
      pending: [open('OLD'), open('NEW')],
      baselineIds: new Set(['OLD']),
      approveWhenNoBlocking: true,
    });
    expect(d.event).toBe('COMMENT');
    expect(d.blockingPending).toBe(1);
    expect(d.thisRoundPending).toBe(1);
  });

  it('꺼져 있으면 이번 라운드 스레드도 막는다', () => {
    const d = decideLoopVerdict({
      overallApproved: true,
      pending: [open('NEW')],
      baselineIds: new Set(),
      approveWhenNoBlocking: false,
    });
    expect(d.event).toBe('COMMENT');
    expect(d.baseline).toBe('off');
  });

  it('기준선이 없으면 이번 라운드 것을 못 갈라 전부 막는다', () => {
    // 가르지 못한 스레드를 빼는 쪽으로 틀리면 승인이 나간다
    const d = decideLoopVerdict({
      overallApproved: true,
      pending: [open('NEW')],
      baselineIds: null,
      approveWhenNoBlocking: true,
    });
    expect(d.event).toBe('COMMENT');
    expect(d.baseline).toBe('missing');
  });

  it('id 가 빈 스레드는 이번 라운드 것으로 안 친다', () => {
    const d = decideLoopVerdict({
      overallApproved: true,
      pending: [open('')],
      baselineIds: new Set(),
      approveWhenNoBlocking: true,
    });
    expect(d.event).toBe('COMMENT');
  });

  it('미대응이 없으면 꺼져 있어도 승인이다', () => {
    const d = decideLoopVerdict({
      overallApproved: true,
      pending: [],
      baselineIds: null,
      approveWhenNoBlocking: false,
    });
    expect(d.event).toBe('APPROVE');
  });
});

/**
 * 기준선 기록과 판정이 실제 상태 자리에서 이어지는지. 기준선을 적은 뒤에 단 스레드만
 * 이번 라운드 것으로 읽혀야 하고 기록이 틀린 꼴이면 판정하지 않아야 한다.
 */
describe('기준선을 적고 판정에 쓴다', () => {
  const PR = 9;
  let repo: string;
  let dir: string;

  const snapshot = (threads: ReviewThread[], head = 'head1') =>
    JSON.stringify({
      data: {
        repository: {
          pullRequest: {
            state: 'OPEN',
            headRefOid: head,
            reviewRequests: { nodes: [] },
            reviewThreads: { pageInfo: { hasNextPage: false, endCursor: '' }, nodes: threads },
          },
        },
      },
    });

  const stub = (threads: ReviewThread[] | (() => string)): GhRunner => {
    return (args) => {
      if (args[0] === 'api' && args[1] === 'graphql')
        return typeof threads === 'function' ? threads() : snapshot(threads);
      if (args[0] === 'api' && args[1] === 'user') return `${ME}\n`;
      throw new Error(`예상 못 한 호출: ${args.join(' ')}`);
    };
  };

  const base = { prNumber: PR, owner: 'o', repo: 'r' };

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'gestalt-verdict-'));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    dir = stateDir({ owner: 'o', repo: 'r', prNumber: PR }, repo);
    mkdirSync(dir, { recursive: true });
    // 1.1 이 적는 값. 스냅샷의 headRefOid 와 같다
    writeFileSync(join(dir, ROUND_START_HEAD_FILE), 'head1\n');
  });

  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it('기준선 뒤에 단 warning 만 남은 Pass 라운드는 승인이다', () => {
    recordThreadBaseline({ ...base, round: 2, cwd: repo }, stub([open('OLD_DONE')]));
    const r = readLoopVerdict(
      { ...base, round: 2, overallApproved: true, approveWhenNoBlocking: ON, cwd: repo },
      stub([{ ...open('OLD_DONE'), isResolved: true }, open('NEW')]),
    );
    expect(r.event).toBe('APPROVE');
    expect(r.thisRoundPending).toBe(1);
    expect(r.approveWhenNoBlockingSource).toBe('default');
  });

  it('이전 라운드 미대응이 남으면 코멘트다', () => {
    recordThreadBaseline({ ...base, round: 2, cwd: repo }, stub([open('OLD')]));
    const r = readLoopVerdict(
      { ...base, round: 2, overallApproved: true, approveWhenNoBlocking: ON, cwd: repo },
      stub([open('OLD'), open('NEW')]),
    );
    expect(r.event).toBe('COMMENT');
    expect(r.blockingPending).toBe(1);
  });

  it('다른 라운드의 기준선은 안 쓴다', () => {
    recordThreadBaseline({ ...base, round: 1, cwd: repo }, stub([]));
    const r = readLoopVerdict(
      { ...base, round: 2, overallApproved: true, approveWhenNoBlocking: ON, cwd: repo },
      stub([open('OLD')]),
    );
    expect(r.baseline).toBe('missing');
    expect(r.event).toBe('COMMENT');
  });

  it('기준선 head 가 라운드 시작 head 와 다르면 기준선을 안 쓴다', () => {
    recordThreadBaseline({ ...base, round: 2, cwd: repo }, stub([open('OLD_DONE')]));
    writeFileSync(join(dir, ROUND_START_HEAD_FILE), 'head2\n');
    const r = readLoopVerdict(
      { ...base, round: 2, overallApproved: true, approveWhenNoBlocking: ON, cwd: repo },
      stub([{ ...open('OLD_DONE'), isResolved: true }, open('NEW')]),
    );
    expect(r.baseline).toBe('missing');
    expect(r.event).toBe('COMMENT');
  });

  it('라운드 시작 head 가 없으면 기준선을 안 쓴다', () => {
    recordThreadBaseline({ ...base, round: 2, cwd: repo }, stub([open('OLD_DONE')]));
    rmSync(join(dir, ROUND_START_HEAD_FILE));
    const r = readLoopVerdict(
      { ...base, round: 2, overallApproved: true, approveWhenNoBlocking: ON, cwd: repo },
      stub([open('NEW')]),
    );
    expect(r.baseline).toBe('missing');
    expect(r.event).toBe('COMMENT');
  });

  it('빈 head 가 적힌 기준선 파일은 라운드 시작 head 와 상관없이 꼴 오류로 던진다', () => {
    writeFileSync(join(dir, threadBaselineFile(2)), '{"round":2,"head":"","threadIds":[]}');
    writeFileSync(join(dir, ROUND_START_HEAD_FILE), 'head1');
    expect(() =>
      readLoopVerdict(
        { ...base, round: 2, overallApproved: true, approveWhenNoBlocking: ON, cwd: repo },
        stub([open('NEW')]),
      ),
    ).toThrow(/꼴이 틀렸다/);
  });

  it('라운드 시작 head 파일이 비어 있으면 기준선을 안 쓴다', () => {
    recordThreadBaseline({ ...base, round: 2, cwd: repo }, stub([open('OLD_DONE')]));
    writeFileSync(join(dir, ROUND_START_HEAD_FILE), '');
    const r = readLoopVerdict(
      { ...base, round: 2, overallApproved: true, approveWhenNoBlocking: ON, cwd: repo },
      stub([open('NEW')]),
    );
    expect(r.baseline).toBe('missing');
    expect(r.event).toBe('COMMENT');
  });

  it('PR head 를 못 읽으면 기준선을 안 남긴다', () => {
    const empty: GhRunner = (args) => {
      if (args[0] === 'api' && args[1] === 'graphql') return snapshot([], '');
      if (args[0] === 'api' && args[1] === 'user') return `${ME}\n`;
      throw new Error(`예상 못 한 호출: ${args.join(' ')}`);
    };
    expect(() => recordThreadBaseline({ ...base, round: 2, cwd: repo }, empty)).toThrow(/head/);
    expect(existsSync(join(dir, threadBaselineFile(2)))).toBe(false);
  });

  it('판정 조회가 실패하면 판정하지 않고 던진다', () => {
    recordThreadBaseline({ ...base, round: 2, cwd: repo }, stub([]));
    expect(() =>
      readLoopVerdict(
        { ...base, round: 2, overallApproved: true, approveWhenNoBlocking: ON, cwd: repo },
        stub(() => JSON.stringify({ errors: [{ message: 'boom' }] })),
      ),
    ).toThrow();
  });

  it('기준선 꼴이 틀리면 판정하지 않는다', () => {
    writeFileSync(join(dir, threadBaselineFile(2)), '{"round":2,"head":"h","threadIds":"x"}');
    expect(() =>
      readLoopVerdict(
        { ...base, round: 2, overallApproved: true, approveWhenNoBlocking: ON, cwd: repo },
        stub([open('OLD')]),
      ),
    ).toThrow(/꼴이 틀렸다/);
  });

  it('깨진 JSON 도 빈 목록으로 안 읽는다', () => {
    writeFileSync(join(dir, threadBaselineFile(2)), '');
    expect(() => readThreadBaseline(dir, 2)).toThrow(/못 읽었다/);
  });

  it('꺼져 있으면 기준선이 깨져 있어도 기존 판정을 낸다', () => {
    writeFileSync(join(dir, threadBaselineFile(2)), 'garbage');
    const r = readLoopVerdict(
      { ...base, round: 2, overallApproved: true, approveWhenNoBlocking: OFF, cwd: repo },
      stub([open('NEW')]),
    );
    expect(r.event).toBe('COMMENT');
    expect(r.baseline).toBe('off');
  });

  it('조회가 실패하면 지난 시도의 기준선도 남기지 않는다', () => {
    // 같은 라운드를 다시 돌 때 남은 기준선은 그 뒤에 단 코멘트를 전부 이번 라운드 것으로 만든다
    recordThreadBaseline({ ...base, round: 3, cwd: repo }, stub([]));
    const path = join(dir, threadBaselineFile(3));
    expect(existsSync(path)).toBe(true);
    expect(() =>
      recordThreadBaseline(
        { ...base, round: 3, cwd: repo },
        stub(() => JSON.stringify({ errors: [{ message: 'boom' }] })),
      ),
    ).toThrow();
    // 로그인 캐시는 앞 호출이 남겼으므로 실패 지점은 조회다. 그래도 파일은 지워져야 한다
    expect(existsSync(path)).toBe(false);
  });

  it('PR 의 스레드 id 를 전부 적는다', () => {
    const b = recordThreadBaseline(
      { ...base, round: 1, cwd: repo },
      stub([open('A'), open('B', 'someone')]),
    );
    expect(JSON.parse(readFileSync(b.path, 'utf-8'))).toEqual({
      round: 1,
      head: 'head1',
      threadIds: ['A', 'B'],
    });
  });

  it('라운드 번호가 양의 정수가 아니면 던진다', () => {
    expect(() => threadBaselineFile(0)).toThrow();
    expect(() => threadBaselineFile(1.5)).toThrow();
  });
});
