import { describe, it, expect } from 'vitest';
import { fail, failEach, flatFail, formatError } from '../../../src/mcp/tools/tool-failure.js';

describe('fail', () => {
  it('errors 배열에 code와 message 하나를 담는다', () => {
    expect(JSON.stringify(fail('IR_NOT_FOUND', '없다'))).toBe(
      '{"ok":false,"errors":[{"code":"IR_NOT_FOUND","message":"없다"}]}',
    );
  });

  it('extra 칸을 errors 뒤에 넣은 순서대로 붙인다', () => {
    const out = fail('SHARE_BLOCKED', '막혔다', { captureIds: ['c1'], htmlPath: '/a.html' });
    expect(JSON.stringify(out)).toBe(
      '{"ok":false,"errors":[{"code":"SHARE_BLOCKED","message":"막혔다"}],"captureIds":["c1"],"htmlPath":"/a.html"}',
    );
  });
});

describe('failEach', () => {
  it('메시지마다 같은 code로 하나씩 담는다', () => {
    expect(JSON.stringify(failEach('INVALID_DIGEST', ['a', 'b']))).toBe(
      '{"ok":false,"errors":[{"code":"INVALID_DIGEST","message":"a"},{"code":"INVALID_DIGEST","message":"b"}]}',
    );
  });
});

describe('flatFail', () => {
  it('errors 배열 없이 code와 message를 바로 싣는다', () => {
    expect(JSON.stringify(flatFail('NOT_FOUND', '없다'))).toBe(
      '{"ok":false,"code":"NOT_FOUND","message":"없다"}',
    );
  });
});

describe('formatError', () => {
  it('기본은 두 칸 들여쓰기다', () => {
    expect(formatError('boom')).toBe('{\n  "error": "boom"\n}');
  });

  it('compact면 한 줄로 낸다', () => {
    expect(formatError('boom', { compact: true })).toBe('{"error":"boom"}');
  });

  it('extra를 error 뒤에 넣은 순서대로 붙이고 undefined 칸은 뺀다', () => {
    expect(
      formatError('boom', { compact: true, extra: { sessionId: undefined, nextStep: 'x' } }),
    ).toBe('{"error":"boom","nextStep":"x"}');
    expect(formatError('boom', { extra: { sourcePath: 's', targetPath: 't' } })).toBe(
      '{\n  "error": "boom",\n  "sourcePath": "s",\n  "targetPath": "t"\n}',
    );
  });
});

describe('formatError를 다시 내보내는 자리', () => {
  it('formatPlanError는 error, sessionId, nextStep 순서의 한 줄을 낸다', async () => {
    const { PlanRepositoryError } = await import('#core/core/errors.js');
    const { formatPlanError } = await import('../../../src/mcp/tools/execute/utils.js');
    const err = new PlanRepositoryError('계획이 없다', 'plan_step');
    expect(formatPlanError(err, 's1')).toBe(
      JSON.stringify({ error: '계획이 없다', sessionId: 's1', nextStep: 'plan_step' }),
    );
    expect(formatPlanError(err)).toBe(
      JSON.stringify({ error: '계획이 없다', sessionId: undefined, nextStep: 'plan_step' }),
    );
    expect(formatPlanError(new Error('boom'))).toBe(JSON.stringify({ error: 'boom' }, null, 2));
  });

  it('interview-common과 execute/utils는 같은 formatError를 쓴다', async () => {
    const interview = await import('../../../src/mcp/tools/interview-common.js');
    const execute = await import('../../../src/mcp/tools/execute/utils.js');
    expect(interview.formatError).toBe(formatError);
    expect(execute.formatError).toBe(formatError);
  });
});
