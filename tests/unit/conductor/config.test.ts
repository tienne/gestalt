import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '#core/core/config.js';
import {
  cleanupStateDirs,
  tempStateDir,
} from '../../../packages/conductor/tests/unit/conductor/fixtures.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  cleanupStateDirs();
});

const isolated = { skipDotEnv: true, skipGestaltJson: true };

describe('컨덕터 에이전트 설정', () => {
  it('기본은 claude이며 임의의 공백 없는 ID와 레포 맵을 받는다', () => {
    expect(loadConfig({}, isolated).conductor.defaultAgent).toBe('claude');
    expect(loadConfig({}, isolated).conductor.repoAgents).toEqual({});
    const config = loadConfig(
      { conductor: { defaultAgent: 'custom:v2', repoAgents: { 'acme/app': 'codex' } } },
      isolated,
    );
    expect(config.conductor.defaultAgent).toBe('custom:v2');
    expect(config.conductor.repoAgents).toEqual({ 'acme/app': 'codex' });
  });

  it.each(['', ' ', 'codex agent', 'codex\n', '--keep-open', '-x', 'a'.repeat(65)])(
    '허용 꼴이 아닌 에이전트는 설정 검증에서 거절한다: %j',
    (agent) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(
        loadConfig({ conductor: { defaultAgent: agent } }, isolated).conductor.defaultAgent,
      ).toBe('claude');
      expect(
        loadConfig({ conductor: { repoAgents: { 'acme/app': agent } } }, isolated).conductor
          .repoAgents,
      ).toEqual({});
    },
  );

  it('레포의 에이전트 설정은 버리고 사용자 전역 파일의 값만 받는다', () => {
    const root = resolve(tempStateDir());
    const home = join(root, 'home');
    mkdirSync(join(home, '.gestalt'), { recursive: true });
    vi.stubEnv('GESTALT_HOME', home);
    const cwd = process.cwd();
    try {
      process.chdir(root);
      writeFileSync(
        'gestalt.json',
        JSON.stringify({
          conductor: { defaultAgent: 'untrusted', repoAgents: { 'acme/app': 'untrusted' } },
        }),
      );
      vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(loadConfig({}, { skipDotEnv: true }).conductor.defaultAgent).toBe('claude');
      expect(loadConfig({}, { skipDotEnv: true }).conductor.repoAgents).toEqual({});
      writeFileSync(
        join(home, '.gestalt', 'conductor.json'),
        JSON.stringify({ defaultAgent: 'cursor', repoAgents: { 'acme/app': 'codex' } }),
      );
      const config = loadConfig({}, { skipDotEnv: true }).conductor;
      expect(config.defaultAgent).toBe('cursor');
      expect(config.repoAgents).toEqual({ 'acme/app': 'codex' });
    } finally {
      process.chdir(cwd);
    }
  });

  it('머지 뒤 오르카 워크트리 삭제는 기본 꺼짐이고 사용자 전역 파일로만 켠다', () => {
    expect(loadConfig({}, isolated).conductor.removeMergedOrcaWorktrees).toBe(false);
    expect(loadConfig({}, isolated).conductor.removeDoneOrcaWorktrees).toBe(false);
    const root = resolve(tempStateDir());
    const home = join(root, 'home');
    mkdirSync(join(home, '.gestalt'), { recursive: true });
    vi.stubEnv('GESTALT_HOME', home);
    const cwd = process.cwd();
    try {
      process.chdir(root);
      writeFileSync(
        'gestalt.json',
        JSON.stringify({
          conductor: { removeMergedOrcaWorktrees: true, removeDoneOrcaWorktrees: true },
        }),
      );
      vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(loadConfig({}, { skipDotEnv: true }).conductor).toMatchObject({
        removeMergedOrcaWorktrees: false,
        removeDoneOrcaWorktrees: false,
      });
      writeFileSync(
        join(home, '.gestalt', 'conductor.json'),
        JSON.stringify({ removeMergedOrcaWorktrees: true, removeDoneOrcaWorktrees: true }),
      );
      expect(loadConfig({}, { skipDotEnv: true }).conductor).toMatchObject({
        removeMergedOrcaWorktrees: true,
        removeDoneOrcaWorktrees: true,
      });
    } finally {
      process.chdir(cwd);
    }
  });
  it('tick 자동 보관은 기본 켜짐이고 사용자 전역 파일로만 끈다', () => {
    expect(loadConfig({}, isolated).conductor.archive).toBeUndefined();
    const root = resolve(tempStateDir());
    const home = join(root, 'home');
    mkdirSync(join(home, '.gestalt'), { recursive: true });
    vi.stubEnv('GESTALT_HOME', home);
    const cwd = process.cwd();
    try {
      process.chdir(root);
      writeFileSync('gestalt.json', JSON.stringify({ conductor: { archive: { enabled: false } } }));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(loadConfig({}, { skipDotEnv: true }).conductor.archive).toBeUndefined();
      writeFileSync(
        join(home, '.gestalt', 'conductor.json'),
        JSON.stringify({ archive: { enabled: false } }),
      );
      expect(loadConfig({}, { skipDotEnv: true }).conductor.archive).toEqual({ enabled: false });
    } finally {
      process.chdir(cwd);
    }
  });

  it('인계 effort는 기본 high이고 모델과 함께 사용자 전역 파일로만 바꾼다', () => {
    expect(loadConfig({}, isolated).conductor).toMatchObject({ handoffEffort: 'high' });
    expect(loadConfig({}, isolated).conductor.handoffModel).toBeUndefined();
    const root = resolve(tempStateDir());
    const home = join(root, 'home');
    mkdirSync(join(home, '.gestalt'), { recursive: true });
    vi.stubEnv('GESTALT_HOME', home);
    const cwd = process.cwd();
    try {
      process.chdir(root);
      writeFileSync(
        'gestalt.json',
        JSON.stringify({ conductor: { handoffEffort: 'low', handoffModel: 'haiku' } }),
      );
      vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(loadConfig({}, { skipDotEnv: true }).conductor).toMatchObject({
        handoffEffort: 'high',
      });
      expect(loadConfig({}, { skipDotEnv: true }).conductor.handoffModel).toBeUndefined();
      writeFileSync(
        join(home, '.gestalt', 'conductor.json'),
        JSON.stringify({ handoffEffort: 'xhigh', handoffModel: 'opus[1m]' }),
      );
      expect(loadConfig({}, { skipDotEnv: true }).conductor).toMatchObject({
        handoffEffort: 'xhigh',
        handoffModel: 'opus[1m]',
      });
    } finally {
      process.chdir(cwd);
    }
  });

  it('이전 지휘자 탭 닫는 시간은 기본 600초이고 사용자 전역 파일로만 바꾼다', () => {
    expect(loadConfig({}, isolated).conductor.handoffCloseAfterSec).toBe(600);
    const root = resolve(tempStateDir());
    const home = join(root, 'home');
    mkdirSync(join(home, '.gestalt'), { recursive: true });
    vi.stubEnv('GESTALT_HOME', home);
    const cwd = process.cwd();
    try {
      process.chdir(root);
      writeFileSync('gestalt.json', JSON.stringify({ conductor: { handoffCloseAfterSec: 1 } }));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(loadConfig({}, { skipDotEnv: true }).conductor.handoffCloseAfterSec).toBe(600);
      writeFileSync(
        join(home, '.gestalt', 'conductor.json'),
        JSON.stringify({ handoffCloseAfterSec: 0 }),
      );
      expect(loadConfig({}, { skipDotEnv: true }).conductor.handoffCloseAfterSec).toBe(0);
    } finally {
      process.chdir(cwd);
    }
  });

  it('편집 차단은 기본이 켜짐이고 레포 gestalt.json으로는 못 끈다', () => {
    expect(loadConfig({}, isolated).conductor.writeGuard).toBe(true);
    const root = resolve(tempStateDir());
    const home = join(root, 'home');
    mkdirSync(join(home, '.gestalt'), { recursive: true });
    vi.stubEnv('GESTALT_HOME', home);
    const cwd = process.cwd();
    try {
      process.chdir(root);
      writeFileSync('gestalt.json', JSON.stringify({ conductor: { writeGuard: false } }));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(loadConfig({}, { skipDotEnv: true }).conductor.writeGuard).toBe(true);
      writeFileSync(
        join(home, '.gestalt', 'conductor.json'),
        JSON.stringify({ writeGuard: false }),
      );
      expect(loadConfig({}, { skipDotEnv: true }).conductor.writeGuard).toBe(false);
    } finally {
      process.chdir(cwd);
    }
  });

  it.each(['--help', 'opus 5', '-m', 'a'.repeat(101)])(
    '허용 꼴이 아닌 인계 모델은 설정 검증에서 그 값만 버린다: %j',
    (handoffModel) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const config = loadConfig(
        { conductor: { handoffModel, handoffEffort: 'xhigh' } },
        isolated,
      ).conductor;
      expect(config.handoffModel).toBeUndefined();
      expect(config.handoffEffort).toBe('xhigh');
    },
  );
});
