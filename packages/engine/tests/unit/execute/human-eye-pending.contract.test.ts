import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listHumanEyeChecks } from '#engine/execute/human-eye-pending.js';

const WRITES_PER_PROCESS = 15;
const SCRIPT = `
import { upsertHumanEyeCheck } from ${JSON.stringify(resolve('packages/engine/src/execute/human-eye-pending.ts'))};
const [prefix, home] = process.argv.slice(-2);
for (let i = 0; i < ${WRITES_PER_PROCESS}; i++) {
  upsertHumanEyeCheck(
    {
      sessionId: prefix + i,
      repoRoot: '/repo',
      worktreePath: '/repo/' + prefix,
      acIds: ['AC-1'],
      criteria: ['가'],
      requestedAt: '2026-01-01T00:00:00.000Z',
    },
    { home },
  );
}
`;

function runWriter(prefix: string, home: string): Promise<number | null> {
  return new Promise((done, fail) => {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', SCRIPT, prefix, home],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    );
    child.on('error', fail);
    child.on('close', done);
  });
}

describe('사람 확인 대기 목록의 동시 쓰기', { timeout: 60_000 }, () => {
  const home = resolve('.gestalt-test', `human-eye-race-${randomUUID()}`);

  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('두 프로세스가 동시에 올려도 파일이 안 깨지고 항목이 모두 남는다', async () => {
    mkdirSync(home, { recursive: true });
    expect(await Promise.all([runWriter('a', home), runWriter('b', home)])).toEqual([0, 0]);
    const sessions = listHumanEyeChecks({ home }).map((i) => i.sessionId);
    const expected = ['a', 'b'].flatMap((p) =>
      Array.from({ length: WRITES_PER_PROCESS }, (_, i) => `${p}${i}`),
    );
    expect(sessions.sort()).toEqual(expected.sort());
  });
});
