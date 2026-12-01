import { chmodSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { claudeSettingsFiles } from '#conductor/conductor/claude-settings.js';
import { currentSessionId } from '#conductor/conductor/handoff.js';
import { assertCanSpawn, detectOrca, NestedSpawnRefused } from '#conductor/conductor/launcher.js';
import { monitorOrcaCommand } from '#conductor/conductor/monitor.js';
import { resolveStateDir } from '#conductor/conductor/state-dir.js';
import { cleanupStateDirs, tempStateDir } from './fixtures.js';

// 프로세스 환경에 다른 값을 심어 두고 함수가 넘겨받은 env만 읽는지 본다
const SESSION = '11111111-2222-4333-8444-555555555555';

function fakeOrcaBin(): { dir: string; path: string } {
  const dir = resolve(tempStateDir());
  const path = join(dir, 'orca');
  writeFileSync(path, '#!/bin/sh\nexit 0\n');
  chmodSync(path, 0o755);
  return { dir, path };
}

afterEach(() => {
  vi.unstubAllEnvs();
  cleanupStateDirs();
});

describe('env를 받는 함수는 넘겨받은 env만 읽는다', () => {
  it('currentSessionId', () => {
    vi.stubEnv('CLAUDE_CODE_SESSION_ID', SESSION);

    expect(currentSessionId({})).toBeUndefined();
    expect(currentSessionId({ CLAUDE_CODE_SESSION_ID: SESSION })).toBe(SESSION);
  });

  it('assertCanSpawn', () => {
    vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', 'wrk-process');

    expect(() => assertCanSpawn({})).not.toThrow();
    expect(() => assertCanSpawn({ GESTALT_CONDUCTOR_WORKER_ID: 'wrk-ctx' })).toThrow(
      NestedSpawnRefused,
    );
  });

  it('detectOrca는 env의 ORCA_CLI_COMMAND와 PATH만 본다', () => {
    const { dir, path } = fakeOrcaBin();
    vi.stubEnv('ORCA_CLI_COMMAND', path);
    vi.stubEnv('PATH', dir);

    expect(detectOrca({})).toBeUndefined();
    expect(detectOrca({ ORCA_CLI_COMMAND: path })).toBe(path);
    expect(detectOrca({ PATH: dir })).toBe(path);
  });

  it('resolveStateDir는 env의 GESTALT_CONDUCTOR_STATE_DIR를 플래그 다음으로 본다', () => {
    vi.stubEnv('GESTALT_CONDUCTOR_STATE_DIR', '/from-process');

    expect(resolveStateDir(undefined, { stateDir: '/from-config' }, {})).toBe('/from-config');
    expect(
      resolveStateDir(
        undefined,
        { stateDir: '/from-config' },
        { GESTALT_CONDUCTOR_STATE_DIR: '/ctx' },
      ),
    ).toBe('/ctx');
    expect(resolveStateDir('/flag', {}, { GESTALT_CONDUCTOR_STATE_DIR: '/ctx' })).toBe('/flag');
  });

  it('monitorOrcaCommand는 리눅스에서 env의 ORCA_CLI_COMMAND만, 그 밖에서는 detectOrca로 찾는다', () => {
    const { dir, path } = fakeOrcaBin();
    vi.stubEnv('ORCA_CLI_COMMAND', '/process/orca');

    expect(monitorOrcaCommand({}, 'linux')).toBeUndefined();
    expect(monitorOrcaCommand({ ORCA_CLI_COMMAND: '/ctx/orca' }, 'linux')).toBe('/ctx/orca');
    expect(monitorOrcaCommand({ PATH: dir }, 'linux')).toBeUndefined();
    expect(monitorOrcaCommand({ PATH: dir }, 'darwin')).toBe(path);
    expect(monitorOrcaCommand({}, 'darwin')).toBeUndefined();
  });

  it('claudeSettingsFiles는 env의 CLAUDE_CONFIG_DIR로 사용자 설정 자리를 정한다', () => {
    vi.stubEnv('CLAUDE_CONFIG_DIR', '/process-claude');
    const base = { cwd: '/repo', home: '/home-dir', platform: 'win32' as const };

    expect(claudeSettingsFiles({ ...base, env: {} })).toContain(
      join('/home-dir', '.claude', 'settings.json'),
    );
    expect(claudeSettingsFiles({ ...base, env: { CLAUDE_CONFIG_DIR: '/ctx-claude' } })).toContain(
      join('/ctx-claude', 'settings.json'),
    );
    expect(claudeSettingsFiles({ ...base, env: {} })).not.toContain(
      join('/process-claude', 'settings.json'),
    );
  });
});
