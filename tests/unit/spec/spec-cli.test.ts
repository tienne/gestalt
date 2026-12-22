import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ok } from '#core/core/result.js';
import type { InterviewSession } from '#core/core/types.js';
import { InterviewEngine } from '#engine/interview/engine.js';
import { SpecGenerator } from '#engine/spec/generator.js';
import { specCommand } from '../../../src/cli/commands/spec.js';
import { makeSpec } from '../../helpers/execute-fixture.js';

describe('gestalt spec 명령의 warnings', () => {
  let cwd: string;
  let dir: string;

  beforeEach(() => {
    cwd = process.cwd();
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'gestalt-spec-cli-')));
    // 스펙 기록이 이 폴더의 메모리에 남게 한다. package.json이 레포 루트 표시다
    writeFileSync(join(dir, 'package.json'), '{}');
    process.chdir(dir);
    vi.stubEnv('GESTALT_HOME', dir);
    vi.stubEnv('GESTALT_DB_PATH', join(dir, 'events.db'));
    vi.stubEnv('ANTHROPIC_API_KEY', 'fake-key');
  });

  afterEach(() => {
    process.chdir(cwd);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('서버가 고친 AC는 stderr로 알리고 스펙 JSON에는 넣지 않는다', async () => {
    const spec = makeSpec();
    const session = { sessionId: 's', topic: '주제', rounds: [] } as unknown as InterviewSession;
    vi.spyOn(InterviewEngine.prototype, 'getSession').mockReturnValue(session);
    vi.spyOn(SpecGenerator.prototype, 'generate').mockResolvedValue(
      ok({ spec, warnings: ['AC-1: 고쳤어요'] }),
    );
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});

    await specCommand('s', {});

    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('AC-1: 고쳤어요'));
    const printed = stdout.mock.calls.map(([line]) => String(line));
    expect(JSON.parse(printed.find((line) => line.startsWith('{'))!)).toEqual(spec);
    expect(printed.join('\n')).not.toContain('고쳤어요');
  });
});
