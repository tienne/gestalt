import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readWorkerInfo } from '#conductor/conductor/activity.js';
import { buildStatusReport, type StatusJson } from '#conductor/conductor/status-report.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import { runCtx } from './bot-fixtures.js';
import { decisionHome } from './decision-fixtures.js';
import { cleanupStateDirs, order, tempStateDir, worker } from './fixtures.js';

vi.mock('#conductor/conductor/activity.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#conductor/conductor/activity.js')>();
  return { ...actual, readWorkerInfo: vi.fn(actual.readWorkerInfo) };
});

describe('status의 기다리는 결정', () => {
  let home: ReturnType<typeof decisionHome>;
  let store: ConductorStore;

  beforeEach(() => {
    home = decisionHome();
    store = ConductorStore.open(tempStateDir());
    store.addOrder(order({ id: 'ord-a', title: '버튼 고치기', status: 'running' }));
    store.startWorker(
      worker('ord-a', { id: 'wrk-a', kind: 'git-worktree', handle: home.folder('a') }),
    );
  });

  afterEach(() => {
    vi.mocked(readWorkerInfo).mockClear();
    home.cleanup();
    cleanupStateDirs();
  });

  function json(): StatusJson {
    const report = buildStatusReport(runCtx(store), { json: true });
    if (!('json' in report)) throw new Error('JSON 보고서가 아니다');
    return report.json;
  }

  function text(): string[] {
    const report = buildStatusReport(runCtx(store));
    if (!('lines' in report)) throw new Error('텍스트 보고서가 아니다');
    return report.lines;
  }

  it('결정이 없으면 빈 배열이고 텍스트에 줄이 안 붙으며 워커 자리도 안 읽는다', () => {
    const body = json();
    expect(body.decisions).toEqual([]);
    expect(body).not.toHaveProperty('decisionsError');
    expect(text().join('\n')).not.toContain('결정');
    expect(readWorkerInfo).not.toHaveBeenCalled();
  });

  it('주문을 찾을 필요가 없는 명령 승인만 있으면 워커 자리를 안 읽는다', () => {
    home.addCommand();
    expect(json().decisions).toHaveLength(1);
    expect(readWorkerInfo).not.toHaveBeenCalled();
  });

  it('주문에 이어진 결정에는 주문 id와 제목, 상태, 올라온 시각을 싣는다', () => {
    const eye = home.add(home.folder('a'));
    const block = home.addBlocked(home.folder('a'));
    expect(json().decisions).toEqual([
      expect.objectContaining({
        id: eye,
        kind: 'human-eye-check',
        owner: 'ord-a',
        createdAt: '2026-11-01T00:00:00.000Z',
        orderTitle: '버튼 고치기',
        orderStatus: 'running',
        options: expect.any(Array),
        onAnswer: expect.any(Object),
      }),
      expect.objectContaining({
        id: block,
        kind: 'blocked-task',
        owner: 'ord-a',
        createdAt: '2026-11-01T02:00:00.000Z',
      }),
    ]);
    // 항목마다 워커를 다시 훑지 않는다
    expect(readWorkerInfo).toHaveBeenCalledTimes(1);
  });

  it('목록에서 빠지는 done 주문의 결정도 주문 제목과 상태를 싣는다', () => {
    store.updateOrder('ord-a', { status: 'done' });
    home.add(home.folder('a'));
    const body = json();
    expect(body.orders).toEqual([]);
    expect(body.decisions).toEqual([
      expect.objectContaining({
        owner: 'ord-a',
        orderTitle: '버튼 고치기',
        orderStatus: 'done',
      }),
    ]);
  });

  it('주문에 안 이어진 결정은 owner가 null이고 주문 칸이 없다', () => {
    const command = home.addCommand();
    const eye = home.add(home.folder('elsewhere'));
    const { decisions } = json();
    expect(decisions.map((d) => [d['id'], d['owner']])).toEqual([
      [command, null],
      [eye, null],
    ]);
    for (const d of decisions) expect(d).not.toHaveProperty('orderTitle');
  });

  it('텍스트에는 결정마다 종류와 주문, 답하는 명령을 적는다', () => {
    const block = home.addBlocked(home.folder('a'));
    const line = text().at(-1)!;
    expect(line).toContain(`결정: ${block} [막힌 태스크, 주문 ord-a]`);
    expect(line).toContain(`gestalt conductor decision resolve ${block} --choose`);
  });

  it('목록 하나를 못 읽어도 나머지는 싣고 못 읽은 이유를 남긴다', () => {
    const command = home.addCommand();
    home.breakFile();
    const body = json();
    expect(body.decisions.map((d) => d['id'])).toEqual([command]);
    expect(body.decisionsError).toContain('답을 기다리는 사람 확인 목록을 못 읽었어요');
    expect(text().at(-1)).toContain('경고: 답을 기다리는 사람 확인 목록을 못 읽었어요');
  });

  it('목록을 다 못 읽어도 status는 만들어지고 0개라고만 하지 않는다', () => {
    home.breakLists();
    const body = json();
    expect(body.decisions).toEqual([]);
    expect(body.orders).toHaveLength(1);
    for (const what of ['승인을 기다리는 명령', '답을 기다리는 사람 확인', '막힌 태스크'])
      expect(body.decisionsError).toContain(`${what} 목록을 못 읽었어요`);
  });
});
