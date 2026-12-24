import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pendingCommandsPath, syncPendingCommands } from '#engine/execute/command-trust/pending.js';
import {
  answerHumanEyeCheck,
  type HumanEyeCheck,
  type HumanEyeCheckInput,
  humanEyeChecksPath,
  upsertHumanEyeCheck,
} from '#engine/execute/human-eye-pending.js';
import { updateWorkerInfo } from '#conductor/conductor/activity.js';
import {
  blockingHumanEyeChecksForOrder,
  decisionLines,
  readOpenDecisions,
  workerPlaces,
} from '#conductor/conductor/decisions.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { cleanupStateDirs, order, tempStateDir, worker } from './fixtures.js';

describe('사람 확인 결정', () => {
  let root: string;
  let repoRoot: string;
  let store: ConductorStore;
  let previousHome: string | undefined;

  beforeEach(() => {
    previousHome = process.env['GESTALT_HOME'];
    root = realpathSync(mkdtempSync(join(tmpdir(), 'human-eye-decisions-')));
    process.env['GESTALT_HOME'] = root;
    repoRoot = folder('repo');
    store = ConductorStore.open(tempStateDir());
  });

  afterEach(() => {
    cleanupStateDirs();
    rmSync(root, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = previousHome;
  });

  function folder(name: string): string {
    const path = join(root, name);
    mkdirSync(path, { recursive: true });
    return path;
  }

  function addCheck(over: Partial<HumanEyeCheckInput> = {}): HumanEyeCheck {
    return upsertHumanEyeCheck({
      sessionId: randomUUID(),
      repoRoot,
      worktreePath: folder('wt'),
      acIds: ['AC-2'],
      criteria: ['버튼 색이 시안과 같다'],
      requestedAt: '2026-11-01T00:00:00.000Z',
      ...over,
    });
  }

  function addCommand(): string {
    const command = './smoke.sh';
    const [item] = syncPendingCommands(repoRoot, {
      add: [{ command, acId: 'AC-1', sessionId: 's1', segments: [command], riskPatterns: [] }],
      settled: [],
    });
    return item!.id;
  }

  function addOrder(id: string, over: Parameters<typeof worker>[1] = {}): string {
    const workerId = `wrk-${id}`;
    store.addOrder(order({ id, status: 'running', workerId }));
    store.startWorker(worker(id, { id: workerId, kind: 'git-worktree', ...over }));
    return id;
  }

  const places = () => workerPlaces(store, { 'acme/app': repoRoot });
  const owners = () => readOpenDecisions(places()).decisions.map((d) => d.decision.owner);
  const blocking = (id: string) =>
    blockingHumanEyeChecksForOrder(id, places()).checks.map((c) => c.id);

  it('명령 승인과 함께 나오고 답한 항목은 빠진다', () => {
    const command = addCommand();
    const waiting = addCheck();
    const answered = addCheck();
    answerHumanEyeCheck(answered.id, 'rejected', { answeredAt: 't' });

    const { decisions, warning } = readOpenDecisions(places());

    expect(decisions.map((d) => [d.decision.id, d.decision.kind])).toEqual([
      [command, 'command-approval'],
      [waiting.id, 'human-eye-check'],
    ]);
    expect(decisions[1]!.createdAt).toBe(waiting.requestedAt);
    expect(warning).toBeUndefined();
  });

  it('사람이 읽는 줄에 주문과 답하는 명령이 나온다', () => {
    const check = addCheck();
    addOrder('ord-1', { handle: folder('wt') });
    const [line] = decisionLines(readOpenDecisions(places()).decisions);
    expect(line).toContain('사람 확인');
    expect(line).toContain('ord-1');
    expect(line).toContain('버튼 색이 시안과 같다');
    expect(line).toContain(`gestalt conductor decision resolve ${check.id} --approve`);
  });

  describe('주문 연결', () => {
    it('워커의 작업 폴더와 실제 경로가 같으면 그 주문이 owner다', () => {
      addCheck();
      symlinkSync(folder('wt'), join(root, 'link'));
      addOrder('ord-1', { handle: join(root, 'link') });
      addOrder('ord-2', { handle: folder('other') });
      expect(owners()).toEqual(['ord-1']);
    });

    it('오르카 워커는 tick이 적어 둔 작업 폴더로 찾는다', () => {
      addCheck();
      addOrder('ord-1', { kind: 'orca-worktree', handle: 'dispatch-1' });
      expect(owners()).toEqual([null]);
      updateWorkerInfo(store.dir, 'wrk-ord-1', { worktreePath: folder('wt') });
      expect(owners()).toEqual(['ord-1']);
    });

    it('폴더가 안 맞으면 레포와 브랜치가 같은 워커의 주문을 찾는다', () => {
      addCheck({ branch: 'feat/a' });
      addOrder('ord-1', { handle: folder('moved'), branch: 'feat/a' });
      expect(owners()).toEqual(['ord-1']);
    });

    it.each<[string, Partial<HumanEyeCheckInput>]>([
      ['브랜치가 다르면', { branch: 'feat/b' }],
      ['브랜치를 모르면', {}],
    ])('%s 주문과 잇지 않는다', (_name, over) => {
      addCheck(over);
      addOrder('ord-1', { handle: folder('moved'), branch: 'feat/a' });
      expect(owners()).toEqual([null]);
    });

    it('브랜치 이름만 같고 레포가 다르면 잇지 않는다', () => {
      addCheck({ branch: 'feat/a', repoRoot: folder('another-repo') });
      addOrder('ord-1', { handle: folder('moved'), branch: 'feat/a' });
      expect(owners()).toEqual([null]);
    });

    it('폴더가 맞는 주문이 있으면 브랜치가 맞는 나중 주문보다 먼저다', () => {
      addCheck({ branch: 'feat/a' });
      addOrder('ord-folder', { handle: folder('wt'), startedAt: '2026-11-01T00:00:00.000Z' });
      addOrder('ord-branch', {
        handle: folder('moved'),
        branch: 'feat/a',
        startedAt: '2026-11-02T00:00:00.000Z',
      });
      expect(owners()).toEqual(['ord-folder']);
      expect(blocking('ord-branch')).toEqual([]);
    });

    it('같은 폴더를 이어 쓴 주문이 여럿이면 나중에 띄운 워커의 주문이다', () => {
      addCheck();
      const handle = folder('wt');
      addOrder('ord-new', { handle, startedAt: '2026-11-02T00:00:00.000Z' });
      addOrder('ord-old', { handle, startedAt: '2026-11-01T00:00:00.000Z' });
      expect(owners()).toEqual(['ord-new']);
    });
  });

  it('답이 없거나 거절한 확인이 그 주문의 머지를 막고 승인하면 풀린다', () => {
    addOrder('ord-1', { handle: folder('wt') });
    addOrder('ord-2', { handle: folder('other') });
    const waiting = addCheck();
    const rejected = addCheck();
    const approved = addCheck();
    answerHumanEyeCheck(rejected.id, 'rejected', { answeredAt: 't' });
    answerHumanEyeCheck(approved.id, 'approved', { answeredAt: 't' });
    expect(blocking('ord-1')).toEqual([waiting.id, rejected.id]);
    expect(blocking('ord-2')).toEqual([]);
  });

  describe('목록을 못 읽을 때', () => {
    function breakFile(path: string): void {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, '{ 깨짐');
    }

    it('사람 확인을 못 읽어도 명령 승인은 돌려주고 이유를 싣는다', () => {
      const command = addCommand();
      breakFile(humanEyeChecksPath());
      const { decisions, warning } = readOpenDecisions(places());
      expect(decisions.map((d) => d.decision.id)).toEqual([command]);
      expect(warning).toContain('사람 확인 목록을 못 읽었어요');
      expect(blockingHumanEyeChecksForOrder('ord-1', places())).toEqual({
        checks: [],
        unreadable: expect.stringContaining('읽지 못했어요'),
      });
    });

    it('깨진 파일을 옮기고 새 목록을 만든 뒤에도 빠진 확인이 있을 수 있다고 알린다', () => {
      addOrder('ord-1', { handle: folder('wt') });
      addCheck();
      breakFile(humanEyeChecksPath());
      // 이 주문과 상관없는 세션이 새 확인을 올리면서 목록을 새로 만든다
      addCheck({ worktreePath: folder('other') });
      expect(blockingHumanEyeChecksForOrder('ord-1', places())).toEqual({
        checks: [],
        unreadable: expect.stringContaining('.corrupt-'),
      });
    });

    it('명령 승인을 못 읽어도 사람 확인은 돌려준다', () => {
      const check = addCheck();
      breakFile(pendingCommandsPath());
      const { decisions, warning } = readOpenDecisions(places());
      expect(decisions.map((d) => d.decision.id)).toEqual([check.id]);
      expect(warning).toContain('승인을 기다리는 명령 목록을 못 읽었어요');
    });
  });
});
