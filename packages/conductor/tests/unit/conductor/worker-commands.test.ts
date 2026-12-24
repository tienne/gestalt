import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openOrReuse } from '#conductor/conductor/gates.js';
import { ConductorStore } from '#conductor/conductor/store.js';
import {
  assertGateResolveChoice,
  gateList,
  gateResolve,
  handoffSession,
  workerDecision,
  workerReport,
} from '#conductor/conductor/worker-commands.js';
import { runCtx } from './bot-fixtures.js';
import { calls, fakeOrca } from './fake-orca.js';
import { humanEyeHome } from './human-eye-fixtures.js';
import { cleanupStateDirs, order, tempStateDir, worker } from './fixtures.js';

function ctxWith(env: NodeJS.ProcessEnv = {}) {
  const store = ConductorStore.open(tempStateDir());
  return { ...runCtx(store), env };
}

afterEach(() => {
  vi.unstubAllEnvs();
  cleanupStateDirs();
});

describe('workerReport', () => {
  it('보고를 받은 편지함에 넣고 다음 tick에 반영된다고 알린다', () => {
    const ctx = ctxWith();

    const out = workerReport(ctx, {
      worker: 'wrk-1',
      status: 'done',
      summary: '끝났어요',
      ref: ['acme/app#3'],
    });

    expect(out).toEqual({ lines: ['결과를 넘겼어요. 다음 tick에 반영돼요'] });
    const inbox = join(ctx.store.dir, 'inbox');
    const [name] = readdirSync(inbox);
    expect(JSON.parse(readFileSync(join(inbox, name!), 'utf-8'))).toMatchObject({
      workerId: 'wrk-1',
      status: 'done',
      summary: '끝났어요',
      refs: ['acme/app#3'],
    });
  });

  it('json이면 넣은 파일 이름을 돌려준다', () => {
    const ctx = ctxWith();

    const out = workerReport(ctx, {
      worker: 'wrk-1',
      status: 'done',
      summary: '끝',
      json: true,
    }) as {
      json: { queued: string };
    };

    expect(readdirSync(join(ctx.store.dir, 'inbox'))).toEqual([out.json.queued]);
  });

  it('상대 경로 --file은 프로세스 cwd가 아니라 Ctx.cwd 기준으로 읽는다', () => {
    const ctx = ctxWith();
    const cwd = join(ctx.store.dir, 'here');
    mkdirSync(cwd);
    writeFileSync(join(cwd, 'report.json'), JSON.stringify({ summary: '파일에서' }));

    workerReport({ ...ctx, cwd }, { worker: 'wrk-1', status: 'done', file: 'report.json' });

    expect(existsSync('report.json')).toBe(false);
    const inbox = join(ctx.store.dir, 'inbox');
    const [name] = readdirSync(inbox);
    expect(JSON.parse(readFileSync(join(inbox, name!), 'utf-8'))).toMatchObject({
      summary: '파일에서',
    });
  });

  it('세션의 워커 id와 다른 이름이면 편지함을 안 만들고 거절한다', () => {
    const ctx = ctxWith({ GESTALT_CONDUCTOR_WORKER_ID: 'wrk-self' });

    expect(() => workerReport(ctx, { worker: 'wrk-other', status: 'done' })).toThrow(
      '이 세션은 워커 wrk-self라 wrk-other 이름으로 못 남겨요',
    );
    expect(() => readdirSync(join(ctx.store.dir, 'inbox'))).toThrow();
  });
});

describe('handoffSession', () => {
  function handoffCtx(env: NodeJS.ProcessEnv) {
    const ctx = ctxWith(env);
    writeFileSync(join(ctx.store.dir, 'notes.md'), '이어서 할 일');
    return { ...ctx, cwd: resolve(ctx.store.dir) };
  }

  it('launch가 false면 Ctx.env에 Orca가 있어도 안 띄우고 인계 파일과 손으로 넘길 문장을 돌려준다', async () => {
    const dir = resolve(tempStateDir());
    const injected = fakeOrca(dir, 'injected');
    const sessionId = randomUUID();
    const ctx = handoffCtx({ CLAUDE_CODE_SESSION_ID: sessionId, ORCA_CLI_COMMAND: injected.path });

    const out = (await handoffSession(ctx, {
      notesFile: 'notes.md',
      launch: false,
      json: true,
    })) as {
      json: { sessionId: string; file: string; launched: boolean; detail: string };
    };

    expect(out.json).toMatchObject({ sessionId, launched: false });
    expect(out.json.detail).toMatch(/^오르카가 없어요\. 새 Claude Code 세션을 /);
    expect(existsSync(out.json.file)).toBe(true);
    expect(calls(injected.log)).toEqual([]);
    expect(ctx.warn).not.toHaveBeenCalled();
  });

  it('Ctx.env의 Orca로 띄우고 새 탭을 못 찾으면 ctx.warn으로 알린다. process.env의 CLI는 안 부른다', async () => {
    const dir = resolve(tempStateDir());
    const injected = fakeOrca(dir, 'injected', { 'agent launch': { ok: true, result: {} } });
    const ambient = fakeOrca(dir, 'ambient');
    vi.stubEnv('ORCA_CLI_COMMAND', ambient.path);
    const ctx = handoffCtx({
      CLAUDE_CODE_SESSION_ID: randomUUID(),
      ORCA_CLI_COMMAND: injected.path,
    });

    const out = (await handoffSession(ctx, { notesFile: 'notes.md' })) as { lines: string[] };

    expect(out.lines[0]).toMatch(/^인계 파일: /);
    expect(out.lines[1]).toMatch(/^오르카로 .*새 세션을 띄웠어요/);
    expect(calls(injected.log)[0]).toMatch(/^agent launch --agent claude/);
    expect(calls(ambient.log)).toEqual([]);
    expect(ctx.warn).toHaveBeenCalledWith(expect.stringMatching(/^탭 이름 바꾸기: 새 탭을/));
  });

  it('세션 id를 Ctx.env에서도 --session에서도 못 찾으면 거절한다', async () => {
    vi.stubEnv('CLAUDE_CODE_SESSION_ID', randomUUID());

    await expect(handoffSession(handoffCtx({}), { notesFile: 'notes.md' })).rejects.toThrow(
      '이 세션의 id를 몰라요',
    );
  });
});

describe('gateList', () => {
  it('열린 게이트가 없으면 한 줄로 알린다', () => {
    expect(gateList(ctxWith(), {})).toEqual({ lines: ['열린 게이트가 없어요'] });
  });

  it('열린 게이트를 id, 종류, 주문, 이유 순으로 적는다', () => {
    const ctx = ctxWith();
    const o = order({ status: 'running' });
    ctx.store.addOrder(o);
    const { gate } = openOrReuse(ctx.store, {
      type: 'file-overlap',
      orderId: o.id,
      reason: '파일 중첩',
    });

    expect(gateList(ctx, {})).toEqual({
      lines: [`${gate.id}  file-overlap  ${o.id}  파일 중첩`],
    });
    expect(gateList(ctx, { json: true })).toEqual({ json: [gate] });
  });
});

describe('gateResolve 답 플래그', () => {
  it('승인, 거절, 넘겨받기 중 하나만 받는다', () => {
    expect(() => assertGateResolveChoice({})).toThrow(
      '--approve, --reject, --take-over 중 하나만 주세요',
    );
    expect(() => assertGateResolveChoice({ approve: true, reject: true })).toThrow(
      '--approve, --reject, --take-over 중 하나만 주세요',
    );
    expect(() => assertGateResolveChoice({ approve: true })).not.toThrow();
  });

  it('completed-deploy는 미루지 않는 승인에만 쓴다', () => {
    expect(() => assertGateResolveChoice({ reject: true, completedDeploy: 'ord-1' })).toThrow(
      '--completed-deploy',
    );
    expect(() =>
      assertGateResolveChoice({ approve: true, deferDelivery: true, completedDeploy: 'ord-1' }),
    ).toThrow('--completed-deploy');
  });

  it('gateResolve도 같은 확인을 먼저 하고 모르는 게이트는 던진다', async () => {
    const ctx = ctxWith();

    await expect(gateResolve(ctx, 'gate-x', {})).rejects.toThrow('중 하나만 주세요');
    await expect(gateResolve(ctx, 'gate-x', { approve: true })).rejects.toThrow(
      '모르는 게이트예요: gate-x',
    );
  });
});

describe('gateResolve', () => {
  it('워커 없는 게이트를 승인해 닫는다. 전할 워커가 없어 미룬다는 줄은 안 붙는다', async () => {
    const ctx = ctxWith();
    const o = order({ status: 'waiting-gate' });
    ctx.store.addOrder(o);
    const { gate } = openOrReuse(ctx.store, {
      type: 'file-overlap',
      orderId: o.id,
      reason: '중첩',
    });

    const out = await gateResolve(ctx, gate.id, { approve: true, deferDelivery: true });

    expect(out).toEqual({ lines: [`${gate.id}를 승인했어요`] });
    expect(ctx.store.snapshot.gates[gate.id]).toMatchObject({
      status: 'resolved',
      decision: 'approved',
    });
  });

  it('거절은 json이면 닫은 게이트를 싣는다', async () => {
    const ctx = ctxWith();
    const o = order({ status: 'waiting-gate' });
    ctx.store.addOrder(o);
    const { gate } = openOrReuse(ctx.store, {
      type: 'file-overlap',
      orderId: o.id,
      reason: '중첩',
    });

    const out = (await gateResolve(ctx, gate.id, {
      reject: true,
      deferDelivery: true,
      json: true,
    })) as {
      json: { gate: { id: string; decision: string } };
    };

    expect(out.json.gate).toMatchObject({ id: gate.id, decision: 'rejected' });
  });
});

describe('사람 확인이 열린 주문의 merge 게이트', () => {
  let eye: ReturnType<typeof humanEyeHome>;
  beforeEach(() => {
    eye = humanEyeHome();
  });
  afterEach(() => eye.cleanup());

  function mergeGate() {
    const ctx = ctxWith();
    const o = order({ status: 'running', workerId: 'wrk-1' });
    ctx.store.addOrder(o);
    ctx.store.startWorker(worker(o.id, { id: 'wrk-1', kind: 'git-worktree', handle: '/wt/1' }));
    const { gate } = openOrReuse(ctx.store, { type: 'merge', orderId: o.id, reason: '머지' });
    const status = () => ctx.store.snapshot.gates[gate.id]!;
    return { ctx, gate, status };
  }

  it.each([
    [undefined, '아직 열려 있'],
    ['rejected', '고치고 다시 평가'],
  ] as const)('답이 %s면 승인을 이유와 함께 거절하고 게이트를 열어 둔다', async (answer, why) => {
    const { ctx, gate, status } = mergeGate();
    const id = eye.add('/wt/1', answer);
    const approve = gateResolve(ctx, gate.id, { approve: true, deferDelivery: true });
    await expect(approve).rejects.toThrow(id);
    await expect(gateResolve(ctx, gate.id, { approve: true, deferDelivery: true })).rejects.toThrow(
      why,
    );
    expect(status().status).toBe('open');
  });

  it('거절 답은 막지 않는다', async () => {
    const { ctx, gate, status } = mergeGate();
    eye.add('/wt/1');
    await gateResolve(ctx, gate.id, { reject: true, deferDelivery: true });
    expect(status().decision).toBe('rejected');
  });

  it('확인을 승인한 뒤에는 merge 게이트도 승인된다', async () => {
    const { ctx, gate, status } = mergeGate();
    eye.add('/wt/1', 'approved');
    await gateResolve(ctx, gate.id, { approve: true, deferDelivery: true });
    expect(status().decision).toBe('approved');
    expect(ctx.warn).not.toHaveBeenCalled();
  });

  it('목록을 못 읽으면 사람의 승인을 받고 경고만 한다', async () => {
    const { ctx, gate, status } = mergeGate();
    eye.breakFile();
    await gateResolve(ctx, gate.id, { approve: true, deferDelivery: true });
    expect(status().decision).toBe('approved');
    expect(ctx.warn).toHaveBeenCalledWith(expect.stringContaining('읽지 못했어요'));
  });
});

describe('workerDecision', () => {
  it('세션의 워커 id와 다른 이름이면 거절한다', async () => {
    const ctx = ctxWith({ GESTALT_CONDUCTOR_WORKER_ID: 'wrk-self' });

    await expect(workerDecision(ctx, { worker: 'wrk-other', delivery: 'd-1' })).rejects.toThrow(
      '이 세션은 워커 wrk-self라 wrk-other 이름으로 못 남겨요',
    );
  });

  it('결정을 조회한 게이트에 처리 결과 참조를 남긴다', async () => {
    const ctx = ctxWith();
    const o = order({ status: 'running', workerId: 'wrk-1' });
    ctx.store.addOrder(o);
    ctx.store.startWorker(worker(o.id, { id: 'wrk-1' }));
    const { gate } = openOrReuse(ctx.store, {
      type: 'file-overlap',
      orderId: o.id,
      reason: '중첩',
    });
    const at = ctx.store.timestamp();
    ctx.store.append({
      type: 'gate-resolved',
      at,
      gateId: gate.id,
      decision: 'approved',
      receipt: { id: 'dec-1', deliveryId: 'd-1', target: 't', repo: 'acme/app', workerId: 'wrk-1' },
    });
    ctx.store.append({
      type: 'gate-delivery',
      at,
      gateId: gate.id,
      pending: true,
      outcome: 'host-action',
      hostOfferedAt: at,
    });

    const out = await workerDecision(ctx, {
      worker: 'wrk-1',
      delivery: 'd-1',
      report: 'acme/app#9',
    });

    expect(out).toEqual({
      json: {
        deliveryId: 'd-1',
        alreadyReceived: true,
        processing: 'reported',
        workerReport: { at: expect.any(String), workerId: 'wrk-1', ref: 'acme/app#9' },
      },
    });
    expect(ctx.store.snapshot.gates[gate.id]!.workerReport?.ref).toBe('acme/app#9');
  });

  it('모르는 전달 ID면 받을 수 없다고 거절한다', async () => {
    await expect(workerDecision(ctxWith(), { worker: 'wrk-1', delivery: 'd-1' })).rejects.toThrow(
      '이 워커가 받을 수 있는 전달 ID가 아니에요',
    );
  });
});
