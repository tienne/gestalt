import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConductorStore } from '#conductor/conductor/store.js';
import { loadConfig } from '#core/core/config.js';
import { EVOLVE_MAX_CONTEXTUAL } from '#core/core/constants.js';
import type { Decision } from '#core/core/decision.js';
import type {
  AcceptanceCriterionInput,
  EvaluationResult,
  EvidenceItemInput,
} from '#core/core/types.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import {
  listPendingCommands,
  pendingCommandsPath,
  syncPendingCommands,
} from '#engine/execute/command-trust/pending.js';
import {
  answerHumanEyeCheck,
  getHumanEyeCheckBySession,
  humanEyeCheckId,
  humanEyeChecksPath,
  listHumanEyeChecks,
} from '#engine/execute/human-eye-pending.js';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import {
  createRepo,
  type FixtureRepo,
  git,
  PNPM_PACKAGE_JSON,
} from '../../../packages/engine/tests/unit/execute/command-trust/fixture-repo.js';
import { botChatEnv } from '../../../packages/conductor/tests/unit/conductor/fake-orca.js';
import { order, worker } from '../../../packages/conductor/tests/unit/conductor/fixtures.js';
import { InterviewEngine } from '#engine/interview/engine.js';
import { handleExecutePassthrough } from '../../../src/mcp/tools/execute-passthrough.js';
import { handleStatus } from '../../../src/mcp/tools/status.js';
import { executeInputSchema, type ExecuteInput } from '../../../src/mcp/schemas.js';
import {
  createExecuteFixture,
  type ExecuteFixture,
  makeSpec,
  makeTask,
  RecordingAdapter,
} from '../../helpers/execute-fixture.js';
import { FIXTURE_EVIDENCE } from '../../helpers/evidence.js';

interface Reply {
  status?: string;
  error?: string;
  message?: string;
  hint?: string;
  stage?: string;
  nextAction?: string;
  humanEyeChecks?: { acId: string; criterion: string }[];
  waitingAcIds?: string[];
  impactedTaskIds?: string[];
  decisions?: Decision[];
  warnings?: string[];
  terminationReason?: string;
  selfGraded?: boolean;
  evaluationResult?: EvaluationResult;
  structuralContext?: {
    commands: { name: string; command: string }[];
    acChecks: { acId: string; run: string }[];
  };
}

const PLAIN: AcceptanceCriterionInput = { criterion: '저장이 된다', verifyBy: 'manual' };
const LOOK: AcceptanceCriterionInput = {
  criterion: '버튼 색이 시안과 같다',
  verifyBy: 'manual',
  humanEye: true,
};
const MOTION: AcceptanceCriterionInput = {
  criterion: '모달이 부드럽게 열린다',
  verifyBy: 'manual',
  humanEye: true,
};
const LATERAL_PERSONAS = ['multistability', 'simplicity', 'reification', 'invariance'] as const;
/** 테스트를 돌리는 세션이 워커나 봇이어도 결과가 같게 비운다 */
const CALLER_ENV = [
  'ORCA_AGENT_SESSION_ID',
  'ORCA_AGENT_SESSION_TOOL_TOKEN',
  'ORCA_STRUCTURED_SESSION',
  'GESTALT_CONDUCTOR_WORKER_ID',
  'GESTALT_CONDUCTOR_STATE_DIR',
];
const OLD_ERROR = 'humanVerdicts must be submitted together with evaluationResult';

describe('사람이 눈으로 볼 AC의 평가', { timeout: 30_000 }, () => {
  let repo: FixtureRepo;
  let fx: ExecuteFixture;
  let home: string;
  let previousHome: string | undefined;

  beforeEach(() => {
    previousHome = process.env['GESTALT_HOME'];
    home = resolve('.gestalt-test', `human-eye-${randomUUID()}`);
    mkdirSync(home, { recursive: true });
    process.env['GESTALT_HOME'] = home;
    for (const name of CALLER_ENV) vi.stubEnv(name, undefined);
    repo = createRepo({ 'package.json': PNPM_PACKAGE_JSON, 'pnpm-lock.yaml': '' });
    git(repo.root, 'remote', 'add', 'origin', 'https://github.com/acme/fixture.git');
    repo.commit('init');
    fx = createExecuteFixture('human-eye');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fx.close();
    repo.cleanup();
    rmSync(home, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env['GESTALT_HOME'];
    else process.env['GESTALT_HOME'] = previousHome;
  });

  function call(input: Record<string, unknown> & { action: ExecuteInput['action'] }) {
    return fx.call<Reply>(executeInputSchema.parse({ cwd: repo.root, ...input }));
  }

  async function executing(acs: AcceptanceCriterionInput[] = [PLAIN, LOOK]): Promise<string> {
    const tasks = acs.map((_, i) => makeTask(`task-${i}`, [], i));
    const { sessionId } = fx.plannedSession(tasks, makeSpec(acs), repo.root);
    const capture = await fx.engine.captureBaseline(sessionId, repo.root);
    const started = fx.engine.startExecution(sessionId, capture);
    if (!started.ok) throw started.error;
    return sessionId;
  }

  interface Judged {
    overallScore?: number;
    goalAlignment?: number;
    unmet?: string[];
    exitCode?: number;
    /** 기본 근거 대신 낼 AC별 근거 */
    evidence?: Record<string, EvidenceItemInput[]>;
    grader?: EvaluationResult['grader'];
  }

  /** 평가를 처음부터 끝까지 돌리고 마지막 응답을 돌려준다 */
  async function evaluate(sessionId: string, judged: Judged = {}): Promise<Reply> {
    const first = await call({ action: 'evaluate', sessionId });
    const { commands, acChecks } = first.structuralContext!;
    await call({
      action: 'evaluate',
      sessionId,
      structuralResult: {
        commands: commands.map((c) => ({ ...c, exitCode: 0, output: 'ok' })),
        allPassed: true,
        acChecks: acChecks.map(({ acId, run }) => ({
          acId,
          run,
          exitCode: judged.exitCode ?? 0,
          output: '',
        })),
      },
    });
    return submitVerdicts(sessionId, judged);
  }

  function submitVerdicts(sessionId: string, judged: Judged = {}): Promise<Reply> {
    const { spec } = fx.engine.getSession(sessionId);
    return call({
      action: 'evaluate',
      sessionId,
      evaluationResult: {
        verifications: spec.acceptanceCriteria.map((ac, acIndex) => ({
          acIndex,
          acId: ac.id,
          satisfied: !judged.unmet?.includes(ac.id),
          evidence: judged.evidence?.[ac.id] ?? FIXTURE_EVIDENCE,
          gaps: judged.unmet?.includes(ac.id) ? ['덜 됐다'] : [],
        })),
        overallScore: judged.overallScore ?? 1,
        goalAlignment: judged.goalAlignment ?? 1,
        recommendations: [],
        ...(judged.grader ? { grader: judged.grader } : {}),
      },
    });
  }

  const answer = (sessionId: string, verdicts: Record<string, boolean>, humanPresent = true) =>
    call({
      action: 'evaluate',
      sessionId,
      humanPresent,
      humanVerdicts: Object.entries(verdicts).map(([acId, passed]) => ({ acId, passed })),
    });

  const count = (sessionId: string, type: EventType) =>
    fx.store.replay('execute', sessionId).filter((e) => e.eventType === type).length;

  const succeeded = (sessionId: string) =>
    fx.engine.meetsSuccessCondition(fx.engine.getSession(sessionId));

  describe('근거 확인', () => {
    const NOTE: EvidenceItemInput = { kind: 'note', text: '시안과 나란히 봤다' };
    const WRONG: EvidenceItemInput = { kind: 'code', file: 'none.ts', line: 1, excerpt: 'no file' };

    it('눈으로 볼 AC는 note만 있어도 사람에게 묻는다', async () => {
      const sessionId = await executing();
      const res = await evaluate(sessionId, { evidence: { 'AC-2': [NOTE] } });
      expect(res.status).toBe('awaiting_human_check');
      expect(res.evaluationResult!.verifications[1]).toMatchObject({ satisfied: true });
    });

    it('틀린 근거로 돌려보낸 제출은 사람에게 묻지 않고 두 번째에도 틀리면 미충족으로 끝난다', async () => {
      const sessionId = await executing();
      const judged = { evidence: { 'AC-2': [NOTE, WRONG] } };
      const first = await evaluate(sessionId, judged);
      expect(first.status).toBe('evidence_rejected');
      expect(listHumanEyeChecks()).toEqual([]);
      expect(count(sessionId, EventType.EXECUTE_HUMAN_EYE_REQUESTED)).toBe(0);

      const second = await submitVerdicts(sessionId, judged);
      expect(second).toMatchObject({ status: 'completed', nextAction: 'evolve' });
      expect(listHumanEyeChecks()).toEqual([]);
      expect(succeeded(sessionId)).toBe(false);
    });
  });

  describe('채점자 선언', () => {
    it.each([
      [{ mode: 'subagent' }, false],
      [{ mode: 'same_session', reason: '서브에이전트 도구가 없다' }, true],
    ] as const)('%o 선언이 대기 중에도, 사람이 답한 뒤에도 남는다', async (grader, selfGraded) => {
      for (const passed of [true, false]) {
        const sessionId = await executing();
        const waiting = await evaluate(sessionId, { grader });
        expect(waiting).toMatchObject({ status: 'awaiting_human_check', selfGraded });
        expect(waiting.hint!.includes('구현한 세션이 직접')).toBe(selfGraded);

        const answered = await answer(sessionId, { 'AC-2': passed });
        expect(answered).toMatchObject({ status: 'completed', selfGraded });
        const restored = new PassthroughExecuteEngine(fx.store).getSession(sessionId);
        expect(restored.evaluationResult).toMatchObject({ grader, selfGraded });
      }
    });
  });

  describe('대기 결과', () => {
    it('나머지 조건이 모두 맞으면 성공도 evolve도 아닌 대기를 돌려준다', async () => {
      const sessionId = await executing();
      const res = await evaluate(sessionId);

      expect(res).toMatchObject({
        status: 'awaiting_human_check',
        nextAction: 'evaluate',
        humanEyeChecks: [{ acId: 'AC-2', criterion: '버튼 색이 시안과 같다' }],
        waitingAcIds: ['AC-2'],
      });
      expect(res.decisions).toHaveLength(1);
      expect(res.decisions![0]).toMatchObject({
        id: humanEyeCheckId(sessionId),
        kind: 'human-eye-check',
      });
      expect(res).not.toHaveProperty('warnings');
      expect(succeeded(sessionId)).toBe(false);
    });

    it('대기 목록에는 세션당 항목 하나에 평가한 작업 폴더와 브랜치를 적는다', async () => {
      const sessionId = await executing([PLAIN, LOOK, MOTION]);
      await evaluate(sessionId);

      const items = listHumanEyeChecks();
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        sessionId,
        acIds: ['AC-2', 'AC-3'],
        criteria: ['버튼 색이 시안과 같다', '모달이 부드럽게 열린다'],
        branch: git(repo.root, 'rev-parse', '--abbrev-ref', 'HEAD').trim(),
      });
      expect(realpathSync(items[0]!.worktreePath)).toBe(realpathSync(repo.root));
    });

    it('명령 승인 대기 목록과 파일은 그대로다', async () => {
      syncPendingCommands(repo.root, {
        add: [
          {
            command: './smoke.sh',
            acId: 'AC-1',
            sessionId: 's1',
            segments: ['./smoke.sh'],
            riskPatterns: [],
          },
        ],
        settled: [],
      });
      const before = JSON.stringify(listPendingCommands());
      const sessionId = await executing();
      const waiting = await evaluate(sessionId);
      expect(waiting.decisions!.map((d) => d.kind)).toEqual([
        'human-eye-check',
        'command-approval',
      ]);
      await answer(sessionId, { 'AC-2': true });

      expect(JSON.stringify(listPendingCommands())).toBe(before);
      expect(pendingCommandsPath()).not.toBe(humanEyeChecksPath());
    });

    it.each<[string, Judged]>([
      ['점수가 기준보다 낮으면', { overallScore: 0.8 }],
      ['goalAlignment가 기준보다 낮으면', { goalAlignment: 0.7 }],
      ['명령 검사가 실패하면', { exitCode: 1 }],
    ])('%s 묻지 않고 evolve로 간다', async (_name, judged) => {
      const sessionId = await executing([
        { criterion: '빌드된다', verifyBy: 'command', check: { run: 'pnpm build' } },
        LOOK,
      ]);
      const res = await evaluate(sessionId, judged);

      expect(res).toMatchObject({ status: 'completed', nextAction: 'evolve' });
      expect(res).not.toHaveProperty('humanEyeChecks');
      expect(listHumanEyeChecks()).toEqual([]);
      expect(fx.engine.getSession(sessionId).humanEyeCheck).toBeUndefined();
    });

    it('표시한 AC 하나가 미충족이면 나머지도 묻지 않고 evolve로 간다', async () => {
      const sessionId = await executing([PLAIN, LOOK, MOTION]);
      const res = await evaluate(sessionId, { unmet: ['AC-2'], overallScore: 0.95 });
      expect(res.nextAction).toBe('evolve');
      expect(res).not.toHaveProperty('waitingAcIds');
      expect(getHumanEyeCheckBySession(sessionId)).toBeUndefined();
    });

    it('총점과 goalAlignment, 명령 검사가 다 통과해도 표시한 AC가 미충족이면 성공이 아니라 evolve다', async () => {
      const sessionId = await executing([
        { criterion: '빌드된다', verifyBy: 'command', check: { run: 'pnpm build' } },
        LOOK,
      ]);
      const res = await evaluate(sessionId, { unmet: ['AC-2'], overallScore: 0.9 });

      expect(res).toMatchObject({ status: 'completed', nextAction: 'evolve' });
      expect(res.hint).toContain('AC-2');
      expect(res).not.toHaveProperty('waitingAcIds');
      expect(listHumanEyeChecks()).toEqual([]);
      expect(succeeded(sessionId)).toBe(false);

      await call({ action: 'evolve', sessionId });
      const patched = await call({ action: 'evolve_patch', sessionId, specPatch: {} });
      expect(patched.impactedTaskIds).toEqual(['task-1']);
    });

    it('대기 기록을 평가 완료보다 먼저 남긴다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      const types = fx.store.replay('execute', sessionId).map((e) => e.eventType);
      const requested = types.indexOf(EventType.EXECUTE_HUMAN_EYE_REQUESTED);
      expect(requested).toBeGreaterThan(-1);
      expect(requested).toBeLessThan(types.indexOf(EventType.EXECUTE_EVALUATION_COMPLETED));
    });

    it('설정에서 바꾼 기준값을 넘기면 묻고 답이 없으면 성공이 아니다', async () => {
      fx.close();
      fx = createExecuteFixture('human-eye', undefined, {
        ...loadConfig().execute,
        successThreshold: 0.7,
        goalAlignmentThreshold: 0.6,
      });
      const sessionId = await executing();
      const res = await evaluate(sessionId, { overallScore: 0.75, goalAlignment: 0.65 });
      expect(res.status).toBe('awaiting_human_check');
      expect(succeeded(sessionId)).toBe(false);
    });

    it('표시가 없는 스펙은 지금처럼 성공하고 파일을 만들지 않는다', async () => {
      const sessionId = await executing([PLAIN]);
      const res = await evaluate(sessionId);
      expect(res.status).toBe('completed');
      expect(res).not.toHaveProperty('nextAction');
      expect(() => realpathSync(humanEyeChecksPath())).toThrow('ENOENT');
    });

    it('대기 목록에 못 적어도 평가는 저장하고 경고로 알린다', async () => {
      const sessionId = await executing();
      // 폴더 자리에 파일이 있으면 목록을 만들 수 없다
      const dir = dirname(humanEyeChecksPath());
      mkdirSync(dirname(dir), { recursive: true });
      writeFileSync(dir, '');
      const res = await evaluate(sessionId);

      expect(res.status).toBe('awaiting_human_check');
      expect(res.warnings!.join()).toContain('사람 확인 대기 목록');
      expect(fx.engine.getSession(sessionId).evaluationResult?.overallScore).toBe(1);
      expect(succeeded(sessionId)).toBe(false);
    });

    it('대기 중에 evolve로 패치하면 그 AC는 고칠 목록이 아니라 waitingAcIds에 나온다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      const evolved = await call({ action: 'evolve', sessionId });
      expect(evolved.terminationReason).toBeUndefined();
      const patched = await call({ action: 'evolve_patch', sessionId, specPatch: {} });
      expect(patched.waitingAcIds).toEqual(['AC-2']);
      expect(patched.impactedTaskIds).toEqual([]);
    });

    it('개선 횟수를 다 쓴 세션도 기다리는 동안에는 관점 전환이나 사람 게이트로 안 넘어간다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      for (let i = 0; i < EVOLVE_MAX_CONTEXTUAL; i += 1) {
        await call({ action: 'evolve', sessionId });
        await call({ action: 'evolve_patch', sessionId, specPatch: {} });
        await evaluate(sessionId);
      }
      expect(await call({ action: 'evolve', sessionId })).toMatchObject({ stage: 'evolve' });

      await answer(sessionId, { 'AC-2': true });
      expect(succeeded(sessionId)).toBe(true);
    });

    it.each([
      ['관점이 남았어도', []],
      ['관점을 다 썼어도', [...LATERAL_PERSONAS]],
    ])('%s 기다리는 동안 부른 evolve_lateral은 시작하지 않는다', async (_name, tried) => {
      const sessionId = await executing();
      await evaluate(sessionId);
      fx.engine.getSession(sessionId).lateralTriedPersonas = tried;

      expect(await call({ action: 'evolve_lateral', sessionId })).toMatchObject({
        status: 'awaiting_human_check',
        nextAction: 'evaluate',
        waitingAcIds: ['AC-2'],
      });
      await answer(sessionId, { 'AC-2': true });
      expect(succeeded(sessionId)).toBe(true);
    });

    it('상태 조회에 기다리는 AC가 나온다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      const status = (): { summary: string; session: { humanEyeCheck?: unknown } } =>
        JSON.parse(
          handleStatus(
            new InterviewEngine({ chat: vi.fn() }, fx.store),
            { sessionId, sessionType: 'execute' },
            fx.store,
            undefined,
            fx.engine,
          ),
        );
      expect(status().summary).toContain('사람 확인 대기(AC-2)');
      expect(status().session.humanEyeCheck).toMatchObject({ status: 'waiting', acIds: ['AC-2'] });

      await answer(sessionId, { 'AC-2': false });
      expect(status().summary).toContain('사람이 거절함(AC-2)');
    });
  });

  describe('세션에서 받은 답', () => {
    it('모두 통과면 평가를 다시 시작하지 않고 성공한다', async () => {
      const sessionId = await executing([PLAIN, LOOK, MOTION]);
      await evaluate(sessionId);
      const types = [
        EventType.EVALUATE_STRUCTURAL_STARTED,
        EventType.EVALUATE_CONTEXTUAL_STARTED,
        EventType.EXECUTE_EVALUATION_COMPLETED,
      ];
      const before = types.map((t) => count(sessionId, t));

      const res = await answer(sessionId, { 'AC-2': true, 'AC-3': true });

      expect(res.status).toBe('completed');
      expect(res).not.toHaveProperty('nextAction');
      expect(res.hint).toContain('구현 완료');
      expect(types.map((t) => count(sessionId, t))).toEqual(before);
      expect(listHumanEyeChecks()).toEqual([]);
      expect(fx.engine.getSession(sessionId).humanEyeCheck).toMatchObject({
        status: 'confirmed',
        confirmedCommit: git(repo.root, 'rev-parse', 'HEAD').trim(),
      });
    });

    it('하나라도 아니면 성공이 아니고 그 AC만 고칠 목록에 넣는다', async () => {
      const sessionId = await executing([PLAIN, LOOK, MOTION]);
      await evaluate(sessionId);
      const res = await answer(sessionId, { 'AC-2': true, 'AC-3': false });

      expect(res).toMatchObject({ status: 'completed', nextAction: 'evolve' });
      expect(res.hint).toContain('AC-3');
      expect(succeeded(sessionId)).toBe(false);
      // 새 평가에서 승인받을 때까지 컨덕터가 머지를 막게 남긴다
      expect(listHumanEyeChecks().map((i) => i.answer)).toEqual(['rejected']);

      await call({ action: 'evolve', sessionId });
      const patched = await call({ action: 'evolve_patch', sessionId, specPatch: {} });
      expect(patched.impactedTaskIds).toEqual(['task-2']);
      expect(patched).not.toHaveProperty('waitingAcIds');
    });

    it.each<[string, Record<string, boolean>, string]>([
      ['빠진 AC가 있으면', { 'AC-2': true }, 'AC-3: missing human verdict'],
      [
        '대기에 없는 AC를 가리키면',
        { 'AC-1': true, 'AC-2': true, 'AC-3': true },
        'AC-1: not waiting for a human verdict',
      ],
    ])('%s 거절하고 대기를 남긴다', async (_name, verdicts, message) => {
      const sessionId = await executing([PLAIN, LOOK, MOTION]);
      await evaluate(sessionId);
      const res = await answer(sessionId, verdicts);
      expect(res.error ?? res.message).toContain(message);
      expect(fx.engine.getSession(sessionId).humanEyeCheck?.status).toBe('waiting');
    });

    it('워커 환경에서 보낸 판정은 안 받고 대기를 남긴다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', 'wrk-1');
      const res = await answer(sessionId, { 'AC-2': true });

      expect(res.status).toBe('awaiting_human_check');
      expect(res.warnings![0]).toContain('humanVerdicts를 받지 않았어요');
      expect(succeeded(sessionId)).toBe(false);
      expect(listHumanEyeChecks({ unansweredOnly: true })).toHaveLength(1);
    });

    it.each([
      ['모두 승인한', true, '--approve'],
      ['일부만 거절한', false, '--reject'],
    ])('봇 채팅에서 %s 판정은 안 받고 다시 부를 명령을 안내한다', async (_name, motion, flag) => {
      const sessionId = await executing([PLAIN, LOOK, MOTION]);
      await evaluate(sessionId);
      for (const [name, value] of Object.entries(botChatEnv(home))) vi.stubEnv(name, value);
      const res = await answer(sessionId, { 'AC-2': true, 'AC-3': motion });

      expect(res.status).toBe('awaiting_human_check');
      expect(res.warnings![0]).toContain('봇 채팅');
      expect(res.warnings![0]).toContain(
        `운영자 터미널에서 \`gestalt conductor decision resolve ${humanEyeCheckId(sessionId)} ${flag}\``,
      );
      expect(res.warnings![0]).not.toContain('commands pending');
      expect(succeeded(sessionId)).toBe(false);
    });

    it('다른 폴더에서 불러도 워커가 쓰는 워크트리의 세션이면 판정을 안 받는다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      const stateDir = resolve(home, 'conductor');
      vi.stubEnv('GESTALT_CONDUCTOR_STATE_DIR', stateDir);
      const store = ConductorStore.open(stateDir);
      store.addOrder(order({ id: 'ord-1' }));
      store.startWorker(worker('ord-1', { kind: 'git-worktree', handle: repo.root }));
      const res = await call({
        action: 'evaluate',
        sessionId,
        cwd: home,
        humanPresent: true,
        humanVerdicts: [{ acId: 'AC-2', passed: true }],
      });

      expect(res.status).toBe('awaiting_human_check');
      expect(res.warnings![0]).toContain('워커가 쓰는 워크트리');
      expect(succeeded(sessionId)).toBe(false);
    });

    it('대기가 없는 세션에 판정만 보내면 지금과 같은 오류다', async () => {
      const fresh = await executing();
      const reply = await answer(fresh, { 'AC-2': true });
      expect(JSON.stringify(reply)).toContain(OLD_ERROR);
      expect(count(fresh, EventType.EVALUATE_STRUCTURAL_STARTED)).toBe(0);

      await evaluate(fresh);
      await answer(fresh, { 'AC-2': true });
      expect(JSON.stringify(await answer(fresh, { 'AC-2': true }))).toContain(OLD_ERROR);
      expect(JSON.stringify(await answer('missing', { 'AC-2': true }))).toContain(OLD_ERROR);
    });

    it.each<[string, boolean, boolean]>([
      ['워크트리를 배정받은 세션이', true, true],
      ['사람이 없다고 한 호출이', false, false],
    ])('%s 보낸 판정은 쓰지 않고 대기를 남긴다', async (_name, assigned, humanPresent) => {
      const sessionId = await executing();
      await evaluate(sessionId);
      if (assigned) fx.engine.getSession(sessionId).assignedWorktree = repo.root;

      const res = await answer(sessionId, { 'AC-2': true }, humanPresent);

      expect(res.status).toBe('awaiting_human_check');
      expect(res.waitingAcIds).toEqual(['AC-2']);
      expect(succeeded(sessionId)).toBe(false);
      expect(listHumanEyeChecks({ unansweredOnly: true })).toHaveLength(1);
    });

    it('빈 판정이고 답도 없으면 대기를 남기고 사라진 항목은 다시 올린다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      const [item] = listHumanEyeChecks();
      rmSync(humanEyeChecksPath());

      const res = await answer(sessionId, {});

      expect(res.status).toBe('awaiting_human_check');
      expect(listHumanEyeChecks().map((i) => [i.id, i.requestedAt])).toEqual([
        [item!.id, item!.requestedAt],
      ]);
    });

    it('대기 목록이 깨져 있으면 이번 항목을 다시 올리고 알린다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      writeFileSync(humanEyeChecksPath(), '{ 깨짐');

      const res = await answer(sessionId, {});

      expect(res.status).toBe('awaiting_human_check');
      expect(res.warnings!.join()).toContain('읽지 못했어요');
      expect(listHumanEyeChecks()).toHaveLength(1);
    });
  });

  describe('목록에 적힌 답', () => {
    /** 다른 프로세스가 같은 DB로 연 엔진에서 답을 반영한다 */
    async function reflectElsewhere(sessionId: string) {
      const store = new EventStore(fx.dbPath);
      const engine = new PassthroughExecuteEngine(store);
      try {
        const reply = JSON.parse(
          await handleExecutePassthrough(
            engine,
            { action: 'evaluate', sessionId, cwd: repo.root, humanVerdicts: [] } as ExecuteInput,
            new RecordingAdapter(),
          ),
        ) as Reply;
        const session = engine.getSession(sessionId);
        return { reply, session, success: engine.meetsSuccessCondition(session) };
      } finally {
        store.close();
      }
    }

    it('승인이면 다른 프로세스에서 재평가 없이 성공하고 다시 읽어도 같다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      answerHumanEyeCheck(humanEyeCheckId(sessionId), 'approved', {
        answeredAt: '2026-01-01T00:00:00.000Z',
        confirmedCommit: 'abc123',
      });

      const { reply, session, success } = await reflectElsewhere(sessionId);

      expect(reply.status).toBe('completed');
      expect(reply).not.toHaveProperty('nextAction');
      expect(success).toBe(true);
      expect(session.humanEyeCheck).toMatchObject({
        status: 'confirmed',
        answeredAt: '2026-01-01T00:00:00.000Z',
        confirmedCommit: 'abc123',
      });
      expect(count(sessionId, EventType.EVALUATE_STRUCTURAL_STARTED)).toBe(1);
      expect(listHumanEyeChecks()).toEqual([]);
      expect(fx.engine.getSession(sessionId).humanEyeCheck).toEqual(session.humanEyeCheck);
      expect(succeeded(sessionId)).toBe(true);
    });

    it('거절이면 묶인 AC가 모두 미충족이 되고 고칠 목록에 나온다', async () => {
      const sessionId = await executing([PLAIN, LOOK, MOTION]);
      await evaluate(sessionId);
      answerHumanEyeCheck(humanEyeCheckId(sessionId), 'rejected', {
        answeredAt: '2026-01-01T00:00:00.000Z',
      });

      const { reply, session, success } = await reflectElsewhere(sessionId);

      expect(reply.nextAction).toBe('evolve');
      expect(success).toBe(false);
      expect(session.humanEyeCheck).toMatchObject({
        status: 'rejected',
        failedAcIds: ['AC-2', 'AC-3'],
      });
      const unmet = session.evaluationResult!.verifications.filter((v) => !v.satisfied);
      expect(unmet.map((v) => [v.acId, v.gaps[0]])).toEqual([
        ['AC-2', '사람이 확인하고 거절했다'],
        ['AC-3', '사람이 확인하고 거절했다'],
      ]);
      expect(fx.engine.getSession(sessionId).evaluationResult).toEqual(session.evaluationResult);
      expect(listHumanEyeChecks().map((i) => i.answer)).toEqual(['rejected']);

      await call({ action: 'evolve', sessionId });
      const patched = await call({ action: 'evolve_patch', sessionId, specPatch: {} });
      expect(patched.impactedTaskIds).toEqual(['task-1', 'task-2']);
      expect(patched).not.toHaveProperty('waitingAcIds');
    });

    it('앞 평가의 질문에 적힌 승인은 이번 평가의 답으로 쓰지 않는다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      const { requestedAt } = getHumanEyeCheckBySession(sessionId)!;
      const old = readFileSync(humanEyeChecksPath(), 'utf-8').replace(
        `"requestedAt": "${requestedAt}"`,
        '"requestedAt": "2000-01-01T00:00:00.000Z", "answer": "approved"',
      );
      expect(old).toContain('2000-01-01');
      writeFileSync(humanEyeChecksPath(), old);

      expect((await answer(sessionId, {}, false)).status).toBe('awaiting_human_check');
      expect(succeeded(sessionId)).toBe(false);
      const restored = getHumanEyeCheckBySession(sessionId)!;
      expect(restored.requestedAt).toBe(requestedAt);
      expect(restored).not.toHaveProperty('answer');
    });

    it('목록의 답이 세션이 보낸 판정보다 먼저다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      answerHumanEyeCheck(humanEyeCheckId(sessionId), 'rejected', { answeredAt: 't' });
      expect((await answer(sessionId, { 'AC-2': true })).nextAction).toBe('evolve');
    });
  });

  describe('다음 평가', () => {
    async function reject(sessionId: string, verdicts: Record<string, boolean>) {
      await answer(sessionId, verdicts);
      await call({ action: 'evolve', sessionId });
      await call({ action: 'evolve_patch', sessionId, specPatch: {} });
    }

    it('거절 뒤 새 평가는 다시 묻고 승인받아야 성공한다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      await reject(sessionId, { 'AC-2': false });

      const again = await evaluate(sessionId);
      expect(again.status).toBe('awaiting_human_check');
      const items = listHumanEyeChecks();
      expect(items).toHaveLength(1);
      expect(items[0]).not.toHaveProperty('answer');

      await answer(sessionId, { 'AC-2': true });
      expect(succeeded(sessionId)).toBe(true);
    });

    it('거절한 AC가 여전히 미충족이면 점수가 높아도 거절이 이어진다', async () => {
      const sessionId = await executing([PLAIN, LOOK, MOTION]);
      await evaluate(sessionId);
      await reject(sessionId, { 'AC-2': false, 'AC-3': true });

      const again = await evaluate(sessionId, { unmet: ['AC-2'], overallScore: 0.95 });

      expect(again.nextAction).toBe('evolve');
      expect(succeeded(sessionId)).toBe(false);
      expect(listHumanEyeChecks().map((i) => i.answer)).toEqual(['rejected']);
    });

    it('거절 뒤 다시 물었는데 답 없이 또 평가해 미충족이면 거절이 이어진다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      await reject(sessionId, { 'AC-2': false });
      expect((await evaluate(sessionId)).status).toBe('awaiting_human_check');
      await call({ action: 'evolve', sessionId });
      await call({ action: 'evolve_patch', sessionId, specPatch: {} });

      const again = await evaluate(sessionId, { unmet: ['AC-2'], overallScore: 0.95 });
      expect(again.nextAction).toBe('evolve');
      expect(succeeded(sessionId)).toBe(false);
      // 답은 지난 회차에서 무효가 됐지만 거절한 AC는 남아 머지를 막는다
      expect(listHumanEyeChecks()).toMatchObject([{ expired: true, rejectedAcIds: ['AC-2'] }]);
    });

    it.each([undefined, 'approved' as const])(
      '다시 평가하면 앞 질문과 승인(%s)은 무효고 점수 미달로 끝나도 답할 수 없는 채 남는다',
      async (given) => {
        const sessionId = await executing();
        await evaluate(sessionId);
        const id = humanEyeCheckId(sessionId);
        if (given) answerHumanEyeCheck(id, given, { answeredAt: 't', confirmedCommit: 'abc123' });
        await call({ action: 'evolve', sessionId });
        await call({ action: 'evolve_patch', sessionId, specPatch: {} });

        const again = await evaluate(sessionId, { overallScore: 0.5 });

        expect(again.nextAction).toBe('evolve');
        const [item, ...rest] = listHumanEyeChecks();
        expect(rest).toEqual([]);
        expect(item).toMatchObject({ id, expired: true });
        expect(item).not.toHaveProperty('answer');
        expect(item).not.toHaveProperty('confirmedCommit');
        expect(listHumanEyeChecks({ unansweredOnly: true })).toEqual([]);
        expect(() => answerHumanEyeCheck(id, 'approved', { answeredAt: 't' })).toThrow();
      },
    );

    it('만료된 질문은 다음 평가가 조건을 채우면 새 질문으로 바뀐다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      for (const overallScore of [0.5, 1]) {
        await call({ action: 'evolve', sessionId });
        await call({ action: 'evolve_patch', sessionId, specPatch: {} });
        await evaluate(sessionId, { overallScore });
      }
      const [item] = listHumanEyeChecks({ unansweredOnly: true });
      expect(item).not.toHaveProperty('expired');
      await answer(sessionId, { 'AC-2': true });
      expect(succeeded(sessionId)).toBe(true);
    });

    it('거절한 AC는 evolve로 못 빼고 같은 id로 문장만 고칠 수 있다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      await answer(sessionId, { 'AC-2': false });
      await call({ action: 'evolve', sessionId });
      const patch = (acceptanceCriteria: AcceptanceCriterionInput[]) =>
        call({ action: 'evolve_patch', sessionId, specPatch: { acceptanceCriteria } });

      const dropped = await patch([{ ...PLAIN, id: 'AC-1' }]);
      expect(dropped.error ?? dropped.message).toContain('AC-2 still needs a person');
      const unmarked = await patch([
        { ...PLAIN, id: 'AC-1' },
        { id: 'AC-2', criterion: LOOK.criterion, verifyBy: 'test', check: 'a.test.ts > 색' },
      ]);
      expect(unmarked.error ?? unmarked.message).toContain('AC-2 still needs a person');
      expect(listHumanEyeChecks().map((i) => i.answer)).toEqual(['rejected']);

      const reworded = await patch([
        { ...PLAIN, id: 'AC-1' },
        { ...LOOK, id: 'AC-2', criterion: '버튼 색이 새 시안과 같다' },
      ]);
      expect(reworded.impactedTaskIds).toEqual(['task-1']);
    });

    it.each<[string, Judged]>([
      ['미충족으로 채점돼', { overallScore: 0.9, unmet: ['AC-2'] }],
      ['점수가 모자라', { overallScore: 0.5 }],
    ])('%s 아직 묻지 않은 AC도 evolve로 못 뺀다', async (_name, judged) => {
      const sessionId = await executing();
      expect((await evaluate(sessionId, judged)).nextAction).toBe('evolve');
      await call({ action: 'evolve', sessionId });
      const patch = (...rest: AcceptanceCriterionInput[]) =>
        call({
          action: 'evolve_patch',
          sessionId,
          specPatch: { acceptanceCriteria: [{ ...PLAIN, id: 'AC-1' }, ...rest] },
        });

      for (const rest of [
        [],
        ['버튼 색이 새 시안과 같다'],
        [{ criterion: '버튼 색이 새 시안과 같다', verifyBy: 'manual' as const }],
        [
          {
            id: 'AC-2',
            criterion: LOOK.criterion,
            verifyBy: 'test' as const,
            check: 'a.test.ts > 색',
          },
        ],
      ]) {
        const refused = await patch(...rest);
        expect(refused.error ?? refused.message).toContain('AC-2 still needs a person');
      }
      const reworded = await patch({ ...LOOK, id: 'AC-2', criterion: '버튼 색이 새 시안과 같다' });
      expect(reworded.impactedTaskIds).toContain('task-1');
    });

    it('대기 목록이 지워져도 세션이 기억한 거절이 이어진다', async () => {
      const sessionId = await executing();
      await evaluate(sessionId);
      await reject(sessionId, { 'AC-2': false });
      rmSync(humanEyeChecksPath());

      const again = await evaluate(sessionId, { unmet: ['AC-2'], overallScore: 0.95 });

      expect(again.nextAction).toBe('evolve');
      expect(succeeded(sessionId)).toBe(false);
      expect(listHumanEyeChecks()).toMatchObject([{ answer: 'rejected', acIds: ['AC-2'] }]);
      expect(fx.engine.getSession(sessionId).rejectedHumanEyeAcIds).toEqual(['AC-2']);
      const store = new EventStore(fx.dbPath);
      const replayed = new PassthroughExecuteEngine(store).getSession(sessionId);
      expect(replayed.rejectedHumanEyeAcIds).toEqual(['AC-2']);
      store.close();
    });

    it('같은 폴더의 새 세션을 평가 응답으로 바로 승인하면 앞 세션의 거절도 지워진다', async () => {
      const old = await executing();
      await evaluate(old);
      await answer(old, { 'AC-2': false });
      const next = await executing();
      await evaluate(next);
      expect(listHumanEyeChecks()).toHaveLength(2);

      await answer(next, { 'AC-2': true });

      expect(succeeded(next)).toBe(true);
      expect(listHumanEyeChecks()).toEqual([]);
    });

    describe('물은 뒤 브랜치를 바꾸고 답하면', () => {
      const checkout = (...args: string[]) => {
        git(repo.root, 'checkout', ...args);
        // 폴더별 브랜치 캐시(5초)를 넘긴다
        vi.setSystemTime(Date.now() + 6_000);
      };

      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
      });
      afterEach(() => {
        vi.useRealTimers();
      });

      async function rejectedThenAskedOnOther(): Promise<{ old: string; next: string }> {
        checkout('-b', 'work-a');
        const old = await executing();
        await evaluate(old);
        await answer(old, { 'AC-2': false });
        checkout('-b', 'work-b');
        const next = await executing();
        await evaluate(next);
        checkout('work-a');
        return { old, next };
      }

      it('승인해도 바꾼 브랜치의 거절이 남는다', async () => {
        const { old, next } = await rejectedThenAskedOnOther();
        await answer(next, { 'AC-2': true });

        expect(succeeded(next)).toBe(true);
        expect(listHumanEyeChecks()).toMatchObject([
          { sessionId: old, answer: 'rejected', branch: 'work-a' },
        ]);
      });

      it('거절하면 물었던 브랜치로 남는다', async () => {
        const { next } = await rejectedThenAskedOnOther();
        await answer(next, { 'AC-2': false });

        expect(getHumanEyeCheckBySession(next)).toMatchObject({
          answer: 'rejected',
          branch: 'work-b',
        });
      });
    });
  });

  it('확인 뒤 커밋만 늘면 확인과 확인한 커밋이 그대로다', async () => {
    const sessionId = await executing();
    await evaluate(sessionId);
    await answer(sessionId, { 'AC-2': true });
    const confirmed = fx.engine.getSession(sessionId).humanEyeCheck;
    writeFileSync(resolve(repo.root, 'b.txt'), 'b');
    repo.commit('review');

    expect(fx.engine.getSession(sessionId).humanEyeCheck).toEqual(confirmed);
    expect(confirmed!.confirmedCommit).not.toBe(git(repo.root, 'rev-parse', 'HEAD').trim());
    expect(succeeded(sessionId)).toBe(true);
  });
});
