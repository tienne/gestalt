import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  answerHumanEyeCheck,
  closeApprovedHumanEyeCheck,
  closeHumanEyeCheck,
  discardHumanEyeCheck,
  expireHumanEyeCheck,
  getHumanEyeCheckBySession,
  humanEyeBackups,
  HumanEyeCheckNotFoundError,
  humanEyeChecksPath,
  humanEyeDecision,
  listHumanEyeChecks,
  upsertHumanEyeCheck,
  type HumanEyeCheckInput,
} from '#engine/execute/human-eye-pending.js';
import {
  listPendingCommands,
  pendingCommandsPath,
  syncPendingCommands,
} from '#engine/execute/command-trust/pending.js';

const ROUND_1 = '2026-01-01T00:00:00.000Z';
const ROUND_2 = '2026-01-02T00:00:00.000Z';
const ANSWERED = { answeredAt: '2026-01-01T01:00:00.000Z', confirmedCommit: 'abc123' };

function input(over: Partial<HumanEyeCheckInput> = {}): HumanEyeCheckInput {
  return {
    sessionId: 's1',
    repoRoot: '/repo',
    worktreePath: '/repo/wt',
    branch: 'feat',
    acIds: ['AC-2'],
    criteria: ['배너가 안 겹친다'],
    requestedAt: ROUND_1,
    ...over,
  };
}

describe('사람 확인 대기 목록', () => {
  let home: string;
  let path: string;

  beforeEach(() => {
    home = resolve('.gestalt-test', `human-eye-${randomUUID()}`);
    mkdirSync(home, { recursive: true });
    path = humanEyeChecksPath({ home });
  });

  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const upsert = (over: Partial<HumanEyeCheckInput> = {}) =>
    upsertHumanEyeCheck(input(over), { home });

  it('같은 세션이 두 번 올려도 항목은 하나고 본인만 읽는 파일에 남는다', () => {
    const first = upsert();
    const second = upsert({ acIds: ['AC-2', 'AC-3'], criteria: ['가', '나'] });
    expect(first.id).toMatch(/^eye-[0-9a-f]{12}$/);
    expect(second).toMatchObject({ id: first.id, createdAt: first.createdAt });
    expect(listHumanEyeChecks({ home })).toEqual([second]);
    expect((statSync(path).mode & 0o777).toString(8)).toBe('600');
    expect((statSync(dirname(path)).mode & 0o777).toString(8)).toBe('700');
  });

  it('올리고 답하고 닫아도 명령 승인 대기 목록과 그 파일은 안 바뀐다', () => {
    syncPendingCommands(
      home,
      {
        add: [{ command: './x.sh', acId: 'AC-1', sessionId: 's1', segments: [], riskPatterns: [] }],
        settled: [],
      },
      { home },
    );
    const commands = listPendingCommands({ home });
    const bytes = readFileSync(pendingCommandsPath({ home }), 'utf-8');
    const { id } = upsert();
    expect(listPendingCommands({ home })).toEqual(commands);
    answerHumanEyeCheck(id, 'approved', ANSWERED, { home });
    closeHumanEyeCheck('s1', { home });
    expect(listHumanEyeChecks({ home })).toEqual([]);
    expect(listPendingCommands({ home })).toEqual(commands);
    expect(readFileSync(pendingCommandsPath({ home }), 'utf-8')).toBe(bytes);
  });

  it('답하면 시각과 커밋이 남고 미응답 목록에서 빠진다', () => {
    const { id } = upsert();
    upsert({ sessionId: 's2' });
    answerHumanEyeCheck(id, 'rejected', ANSWERED, { home });
    expect(getHumanEyeCheckBySession('s1', { home })).toMatchObject({
      answer: 'rejected',
      ...ANSWERED,
    });
    const waiting = listHumanEyeChecks({ home, unansweredOnly: true });
    expect(waiting.map((i) => i.sessionId)).toEqual(['s2']);
    expect(listHumanEyeChecks({ home })).toHaveLength(2);
  });

  it('없는 id와 이미 답한 id는 거절하고 답을 안 바꾼다', () => {
    const { id } = upsert();
    answerHumanEyeCheck(id, 'rejected', ANSWERED, { home });
    for (const target of ['eye-none', id]) {
      expect(() => answerHumanEyeCheck(target, 'approved', ANSWERED, { home })).toThrow(
        HumanEyeCheckNotFoundError,
      );
    }
    expect(getHumanEyeCheckBySession('s1', { home })?.answer).toBe('rejected');
  });

  it('같은 회차를 다시 올리면 답이 남고 회차가 바뀌면 답과 시각, 커밋이 지워진다', () => {
    const { id } = upsert();
    answerHumanEyeCheck(id, 'approved', ANSWERED, { home });
    expect(upsert()).toMatchObject({ answer: 'approved', ...ANSWERED });

    const next = upsert({ requestedAt: ROUND_2 });
    for (const key of ['answer', 'answeredAt', 'confirmedCommit']) {
      expect(next).not.toHaveProperty(key);
    }
    expect(listHumanEyeChecks({ home, unansweredOnly: true })).toEqual([next]);
  });

  it.each([
    ['JSON이 아닌', '{ 깨짐'],
    ['항목 모양이 틀린', JSON.stringify({ version: 1, items: [{ id: 'eye-1' }] })],
    ['버전이 다른', JSON.stringify({ version: 9, items: [] })],
  ])('%s 파일은 읽기만 하는 쪽이 던지고 그대로 둔다', (_name, broken) => {
    upsert();
    writeFileSync(path, broken);
    expect(() => listHumanEyeChecks({ home })).toThrow('사람 확인 대기 목록');
    expect(() => getHumanEyeCheckBySession('s1', { home })).toThrow('사람 확인 대기 목록');
    expect(readFileSync(path, 'utf-8')).toBe(broken);
    expect(humanEyeBackups({ home })).toEqual([]);
  });

  const write = (raw: string): void => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, raw);
  };

  it.each<[string, () => void]>([
    ['answer', () => answerHumanEyeCheck('eye-1', 'approved', ANSWERED, { home })],
    ['close', () => closeHumanEyeCheck('s1', { home })],
    ['expire', () => expireHumanEyeCheck('s1', { home })],
    ['discard', () => discardHumanEyeCheck('eye-1', { home })],
  ])('%s은 깨진 파일을 그대로 두고 던진다', (_name, change) => {
    write('{ 깨짐');
    expect(change).toThrow('읽지 못했어요');
    expect(readFileSync(path, 'utf-8')).toBe('{ 깨짐');
    expect(humanEyeBackups({ home })).toEqual([]);
  });

  it('새 항목을 올리면 깨진 파일을 옆으로 옮기고 옮긴 자리를 알려준다', () => {
    write('{ 깨짐');
    const item = upsert();
    expect(listHumanEyeChecks({ home })).toEqual([item]);
    const [backup, ...rest] = humanEyeBackups({ home });
    expect(rest).toEqual([]);
    expect(readFileSync(backup!, 'utf-8')).toBe('{ 깨짐');
  });

  it.each(['{}', '{"version":1,"items":{}}'])(
    '목록 자리가 배열이 아닌 %s도 새 항목을 올릴 때 옆으로 옮긴다',
    (body) => {
      write(body);
      const item = upsert();
      expect(listHumanEyeChecks({ home })).toEqual([item]);
      expect(humanEyeBackups({ home })).toHaveLength(1);
    },
  );

  it('항목 하나만 깨졌으면 읽히는 항목은 이어 쓴다', () => {
    const kept = upsert({ sessionId: 's0' });
    write(JSON.stringify({ version: 1, items: [kept, { id: 'eye-x' }] }));
    const added = upsert();
    expect(listHumanEyeChecks({ home })).toEqual([kept, added]);
    expect(humanEyeBackups({ home })).toHaveLength(1);
  });

  it('다른 버전이 쓴 파일은 새 항목을 올릴 때도 안 건드린다', () => {
    const newer = JSON.stringify({ version: 99, items: [] });
    write(newer);
    expect(() => upsert()).toThrow('읽지 못했어요');
    expect(readFileSync(path, 'utf-8')).toBe(newer);
    expect(humanEyeBackups({ home })).toEqual([]);
  });

  describe('스펙을 다시 만들어 앞 세션을 버렸을 때', () => {
    const next = { sessionId: 's2', requestedAt: ROUND_2 };
    const ids = () => listHumanEyeChecks({ home }).map((i) => i.sessionId);

    it.each<[string, () => void]>([
      ['거절한', () => void answerHumanEyeCheck(upsert().id, 'rejected', ANSWERED, { home })],
      ['만료된', () => expireHumanEyeCheck(upsert().sessionId, { home })],
      ['답이 없는', () => void upsert()],
    ])('같은 폴더와 AC 문장을 새 세션에서 승인하면 %s 앞 항목이 지워진다', (_name, before) => {
      before();
      answerHumanEyeCheck(upsert(next).id, 'approved', ANSWERED, { home });
      expect(ids()).toEqual(['s2']);
    });

    it('세션에서 바로 받은 승인도 앞 항목을 지운다', () => {
      upsert();
      closeApprovedHumanEyeCheck(upsert(next), { home });
      expect(ids()).toEqual([]);
    });

    it.each<[string, Partial<HumanEyeCheckInput>]>([
      ['폴더가 다르면', { worktreePath: '/repo/other' }],
      ['브랜치가 다르면', { branch: 'other' }],
      ['승인한 문장에 없는 AC가 있으면', { criteria: ['색이 맞다'] }],
    ])('%s 앞 항목이 남는다', (_name, over) => {
      upsert();
      answerHumanEyeCheck(upsert({ ...next, ...over }).id, 'approved', ANSWERED, { home });
      expect(ids()).toEqual(['s1', 's2']);
    });

    it('앞 세션을 뒤늦게 승인해도 새 세션의 거절은 남는다', () => {
      const old = upsert();
      answerHumanEyeCheck(upsert(next).id, 'rejected', ANSWERED, { home });
      answerHumanEyeCheck(old.id, 'approved', ANSWERED, { home });
      expect(ids()).toEqual(['s1', 's2']);
    });

    it('새 세션이 거절되거나 확인 없이 닫히면 앞 항목이 남는다', () => {
      upsert();
      answerHumanEyeCheck(upsert(next).id, 'rejected', ANSWERED, { home });
      closeHumanEyeCheck('s2', { home });
      expect(ids()).toEqual(['s1']);
    });

    it('버린 세션의 항목은 사람이 지울 수 있다', () => {
      const { id } = upsert();
      answerHumanEyeCheck(id, 'rejected', ANSWERED, { home });
      expect(discardHumanEyeCheck(id, { home }).sessionId).toBe('s1');
      expect(ids()).toEqual([]);
      expect(() => discardHumanEyeCheck(id, { home })).toThrow(HumanEyeCheckNotFoundError);
    });
  });

  it('거절한 AC는 다시 물어도 남고 승인하면 지워진다', () => {
    const { id } = upsert();
    answerHumanEyeCheck(id, 'rejected', ANSWERED, { home });
    const asked = upsert({ requestedAt: ROUND_2, acIds: ['AC-2', 'AC-3'], criteria: ['가', '나'] });
    expect(asked).toMatchObject({ rejectedAcIds: ['AC-2'] });
    expect(asked).not.toHaveProperty('answer');
    expireHumanEyeCheck('s1', { home });
    expect(listHumanEyeChecks({ home })[0]).toMatchObject({
      expired: true,
      rejectedAcIds: ['AC-2'],
    });
    upsert({ requestedAt: '2026-01-03T00:00:00.000Z' });
    expect(answerHumanEyeCheck(id, 'approved', ANSWERED, { home })).not.toHaveProperty(
      'rejectedAcIds',
    );
  });

  it('목록이 없을 때 닫으면 폴더를 안 만든다', () => {
    closeHumanEyeCheck('s1', { home });
    expect(existsSync(join(home, 'human-eye'))).toBe(false);
  });

  it('결정에는 AC id와 문장, 작업 폴더가 실리고 제어 문자는 코드로 보인다', () => {
    const decision = humanEyeDecision(
      upsert({ acIds: ['AC-2', 'AC-3'], criteria: ['배너가\n안 겹친다', '색이\u202e맞다'] }),
    );
    expect(decision).toMatchObject({
      kind: 'human-eye-check',
      owner: null,
      options: [{ id: 'approve' }, { id: 'reject' }],
      onAnswer: {
        approve: { name: 'confirm-human-eye', args: { id: decision.id } },
        reject: { name: 'reject-human-eye', args: { id: decision.id } },
      },
    });
    expect(decision.question).toContain('AC-2 배너가 안 겹친다 / AC-3 색이\\u{202e}맞다');
    expect(decision.question).toContain('/repo/wt');
  });
});
