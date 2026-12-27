import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadConfig,
  postDeployChecksSchema,
  _deepMerge,
  _buildEnvConfig,
} from '#core/core/config.js';

// ─── Helpers ────────────────────────────────────────────────────

/** Temporarily change CWD to a given directory for the duration of the callback. */
function withCwd<T>(dir: string, fn: () => T): T {
  const original = process.cwd();
  process.chdir(dir);
  try {
    return fn();
  } finally {
    process.chdir(original);
  }
}

/** Create a unique temp directory under os.tmpdir(). */
function makeTmpDir(prefix: string): string {
  const dir = join(tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

// ─── Env isolation ──────────────────────────────────────────────

const GESTALT_ENV_KEYS = [
  'ANTHROPIC_API_KEY',
  'GESTALT_MODEL',
  'GESTALT_RESOLUTION_THRESHOLD',
  'GESTALT_MAX_ROUNDS',
  'GESTALT_DB_PATH',
  'GESTALT_SKILLS_DIR',
  'GESTALT_AGENTS_DIR',
  'GESTALT_ROLE_AGENTS_DIR',
  'GESTALT_REVIEW_AGENTS_DIR',
  'GESTALT_PERSONAS_DIR',
  'GESTALT_RESEARCH_SOURCES_DIR',
  'GESTALT_LOG_LEVEL',
  'GESTALT_CLIENT',
  'GESTALT_REASONING_MODEL',
  'GESTALT_REASONING_MODEL_FALLBACK',
  'GESTALT_DRIFT_THRESHOLD',
  'GESTALT_EVOLVE_SUCCESS_THRESHOLD',
  'GESTALT_EVOLVE_GOAL_ALIGNMENT_THRESHOLD',
  'GESTALT_TASK_BREAKER_THRESHOLD',
  'GESTALT_TASK_BASELINE',
  'GESTALT_NOTIFICATIONS',
  'GESTALT_LLM_FRUGAL_PROVIDER',
  'GESTALT_LLM_FRUGAL_API_KEY',
  'GESTALT_LLM_FRUGAL_BASE_URL',
  'GESTALT_LLM_FRUGAL_MODEL',
  'GESTALT_LLM_STANDARD_PROVIDER',
  'GESTALT_LLM_STANDARD_API_KEY',
  'GESTALT_LLM_STANDARD_BASE_URL',
  'GESTALT_LLM_STANDARD_MODEL',
  'GESTALT_LLM_FRONTIER_PROVIDER',
  'GESTALT_LLM_FRONTIER_API_KEY',
  'GESTALT_LLM_FRONTIER_BASE_URL',
  'GESTALT_LLM_FRONTIER_MODEL',
] as const;

let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv = {};
  for (const key of GESTALT_ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of GESTALT_ENV_KEYS) {
    const saved = savedEnv[key];
    if (saved === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = saved;
    }
  }
});

// ─── Shared opts ────────────────────────────────────────────────

/** Skip .env + gestalt.json for pure unit tests */
const isolatedOpts = { skipDotEnv: true, skipGestaltJson: true };

// ─── Default Values ─────────────────────────────────────────────

describe('loadConfig — default values', () => {
  it('returns empty string for llm.apiKey when no env is set', () => {
    const config = loadConfig({}, isolatedOpts);
    expect(config.llm.apiKey).toBe('');
  });

  it('returns default model', () => {
    const config = loadConfig({}, isolatedOpts);
    expect(config.llm.model).toBe('claude-sonnet-5');
  });

  it('returns default interview settings', () => {
    const config = loadConfig({}, isolatedOpts);
    expect(config.interview.resolutionThreshold).toBe(0.8);
    expect(config.interview.maxRounds).toBe(15);
  });

  it('returns default execute thresholds', () => {
    const config = loadConfig({}, isolatedOpts);
    expect(config.execute.driftThreshold).toBe(0.6);
    expect(config.execute.successThreshold).toBe(0.85);
    expect(config.execute.goalAlignmentThreshold).toBe(0.8);
    expect(config.execute.taskBreakerThreshold).toBe(3);
  });

  it('returns default logLevel = info', () => {
    const config = loadConfig({}, isolatedOpts);
    expect(config.logLevel).toBe('info');
  });

  it('returns default notifications = false', () => {
    const config = loadConfig({}, isolatedOpts);
    expect(config.notifications).toBe(false);
  });

  it('returns default client = claude-code', () => {
    const config = loadConfig({}, isolatedOpts);
    expect(config.client).toBe('claude-code');
  });

  it('returns default reasoningModel = fable and fallback = opus', () => {
    const config = loadConfig({}, isolatedOpts);
    expect(config.reasoningModel).toBe('fable');
    expect(config.reasoningModelFallback).toBe('opus');
  });

  it('머지 뒤 결과는 14일 동안 보고 자동으로 모은다', () => {
    const config = loadConfig({}, isolatedOpts);
    expect(config.outcome).toEqual({ reworkWindowDays: 14, autoCollect: true });
  });
});

// ─── gestalt.json Parsing ───────────────────────────────────────

describe('loadConfig — gestalt.json parsing', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir('gestalt-config-test');
  });

  afterEach(() => {
    if (existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('reads llm.apiKey from gestalt.json', () => {
    writeFileSync(
      join(tmpDir, 'gestalt.json'),
      JSON.stringify({ llm: { apiKey: 'from-json-key' } }),
    );
    const config = withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    expect(config.llm.apiKey).toBe('from-json-key');
  });

  it('reads interview thresholds from gestalt.json', () => {
    writeFileSync(
      join(tmpDir, 'gestalt.json'),
      JSON.stringify({ interview: { resolutionThreshold: 0.6, maxRounds: 8 } }),
    );
    const config = withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    expect(config.interview.resolutionThreshold).toBe(0.6);
    expect(config.interview.maxRounds).toBe(8);
  });

  it('reads execute thresholds from gestalt.json', () => {
    writeFileSync(
      join(tmpDir, 'gestalt.json'),
      JSON.stringify({
        execute: {
          driftThreshold: 0.4,
          successThreshold: 0.9,
          goalAlignmentThreshold: 0.75,
        },
      }),
    );
    const config = withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    expect(config.execute.driftThreshold).toBe(0.4);
    expect(config.execute.successThreshold).toBe(0.9);
    expect(config.execute.goalAlignmentThreshold).toBe(0.75);
  });

  it('strips $schema key from gestalt.json without error', () => {
    writeFileSync(
      join(tmpDir, 'gestalt.json'),
      JSON.stringify({ $schema: './schema.json', logLevel: 'debug' }),
    );
    const config = withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    expect(config.logLevel).toBe('debug');
  });

  it('reads dbPath from gestalt.json', () => {
    const customDbPath = join(tmpDir, 'custom.db');
    writeFileSync(join(tmpDir, 'gestalt.json'), JSON.stringify({ dbPath: customDbPath }));
    const config = withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    expect(config.dbPath).toBe(customDbPath);
  });

  it('reads client grok from gestalt.json', () => {
    writeFileSync(join(tmpDir, 'gestalt.json'), JSON.stringify({ client: 'grok' }));
    const config = withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    expect(config.client).toBe('grok');
  });
});

// ─── Environment Variable Priority ──────────────────────────────

describe('loadConfig — environment variable priority', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir('gestalt-env-test');
  });

  afterEach(() => {
    if (existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('env var ANTHROPIC_API_KEY overrides gestalt.json', () => {
    writeFileSync(join(tmpDir, 'gestalt.json'), JSON.stringify({ llm: { apiKey: 'from-json' } }));
    process.env['ANTHROPIC_API_KEY'] = 'from-env';
    const config = withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    expect(config.llm.apiKey).toBe('from-env');
  });

  it('env var GESTALT_RESOLUTION_THRESHOLD overrides gestalt.json', () => {
    writeFileSync(
      join(tmpDir, 'gestalt.json'),
      JSON.stringify({ interview: { resolutionThreshold: 0.5 } }),
    );
    process.env['GESTALT_RESOLUTION_THRESHOLD'] = '0.7';
    const config = withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    expect(config.interview.resolutionThreshold).toBe(0.7);
  });

  it('code override takes highest priority over env and gestalt.json', () => {
    writeFileSync(join(tmpDir, 'gestalt.json'), JSON.stringify({ llm: { apiKey: 'from-json' } }));
    process.env['ANTHROPIC_API_KEY'] = 'from-env';
    const config = withCwd(tmpDir, () =>
      loadConfig({ llm: { apiKey: 'from-override' } }, { skipDotEnv: true }),
    );
    expect(config.llm.apiKey).toBe('from-override');
  });

  it('code override logLevel beats env var', () => {
    process.env['GESTALT_LOG_LEVEL'] = 'warn';
    const config = loadConfig({ logLevel: 'debug' }, isolatedOpts);
    expect(config.logLevel).toBe('debug');
  });

  it('code override execute threshold beats env var', () => {
    process.env['GESTALT_DRIFT_THRESHOLD'] = '0.5';
    const config = loadConfig({ execute: { driftThreshold: 0.9 } }, isolatedOpts);
    expect(config.execute.driftThreshold).toBe(0.9);
  });

  it('env var GESTALT_MODEL sets llm.model', () => {
    process.env['GESTALT_MODEL'] = 'claude-3-opus-20240229';
    const config = loadConfig({}, isolatedOpts);
    expect(config.llm.model).toBe('claude-3-opus-20240229');
  });

  it('env var GESTALT_REASONING_MODEL overrides reasoningModel', () => {
    process.env['GESTALT_REASONING_MODEL'] = 'sonnet';
    const config = loadConfig({}, isolatedOpts);
    expect(config.reasoningModel).toBe('sonnet');
  });

  it('env var GESTALT_REASONING_MODEL_FALLBACK overrides reasoningModelFallback', () => {
    process.env['GESTALT_REASONING_MODEL_FALLBACK'] = 'haiku';
    const config = loadConfig({}, isolatedOpts);
    expect(config.reasoningModelFallback).toBe('haiku');
  });

  it('invalid GESTALT_REASONING_MODEL falls back to default fable', () => {
    process.env['GESTALT_REASONING_MODEL'] = '  ';
    const config = loadConfig({}, isolatedOpts);
    expect(config.reasoningModel).toBe('fable');
    expect(config.reasoningModelFallback).toBe('opus');
  });

  it('env var GESTALT_NOTIFICATIONS=true sets notifications boolean', () => {
    process.env['GESTALT_NOTIFICATIONS'] = 'true';
    const config = loadConfig({}, isolatedOpts);
    expect(config.notifications).toBe(true);
  });

  it('env var GESTALT_NOTIFICATIONS=false sets notifications=false', () => {
    process.env['GESTALT_NOTIFICATIONS'] = 'false';
    const config = loadConfig({}, isolatedOpts);
    expect(config.notifications).toBe(false);
  });

  it('tier env vars set llm tier config (frugal)', () => {
    process.env['GESTALT_LLM_FRUGAL_PROVIDER'] = 'openai';
    process.env['GESTALT_LLM_FRUGAL_MODEL'] = 'gpt-4o-mini';
    const config = loadConfig({}, isolatedOpts);
    expect(config.llm.frugal?.provider).toBe('openai');
    expect(config.llm.frugal?.model).toBe('gpt-4o-mini');
  });

  it('tier env vars set llm tier config (frontier)', () => {
    process.env['GESTALT_LLM_FRONTIER_PROVIDER'] = 'anthropic';
    process.env['GESTALT_LLM_FRONTIER_MODEL'] = 'claude-opus-4-5';
    process.env['GESTALT_LLM_FRONTIER_API_KEY'] = 'sk-frontier-key';
    const config = loadConfig({}, isolatedOpts);
    expect(config.llm.frontier?.provider).toBe('anthropic');
    expect(config.llm.frontier?.model).toBe('claude-opus-4-5');
    expect(config.llm.frontier?.apiKey).toBe('sk-frontier-key');
  });

  it('env var GESTALT_CLIENT=grok overrides gestalt.json claude-code', () => {
    writeFileSync(join(tmpDir, 'gestalt.json'), JSON.stringify({ client: 'claude-code' }));
    process.env['GESTALT_CLIENT'] = 'grok';
    const config = withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    expect(config.client).toBe('grok');
  });

  it('env var GESTALT_CLIENT=gemini warns and falls back to default claude-code', () => {
    process.env['GESTALT_CLIENT'] = 'gemini';
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const config = loadConfig({}, isolatedOpts);
    expect(config.client).toBe('claude-code');
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('Warning'));
    consoleSpy.mockRestore();
  });
});

// ─── Missing gestalt.json Fallback ──────────────────────────────

describe('loadConfig — missing gestalt.json fallback', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir('gestalt-no-json-test');
  });

  afterEach(() => {
    if (existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('falls back to defaults when gestalt.json does not exist', () => {
    // tmpDir has no gestalt.json
    const config = withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    expect(config.llm.apiKey).toBe('');
    expect(config.interview.resolutionThreshold).toBe(0.8);
    expect(config.logLevel).toBe('info');
  });

  it('does not throw when gestalt.json is absent', () => {
    expect(() => {
      withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    }).not.toThrow();
  });
});

// ─── Invalid / Malformed JSON Fallback ──────────────────────────

describe('loadConfig — invalid JSON fallback', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir('gestalt-bad-json-test');
  });

  afterEach(() => {
    if (existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('falls back to defaults when gestalt.json contains invalid JSON', () => {
    writeFileSync(join(tmpDir, 'gestalt.json'), '{ invalid json !!');
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const config = withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    consoleSpy.mockRestore();
    expect(config.llm.apiKey).toBe('');
    expect(config.interview.resolutionThreshold).toBe(0.8);
  });

  it('logs a warning when gestalt.json fails to parse', () => {
    writeFileSync(join(tmpDir, 'gestalt.json'), '<<<bad>>>');
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('Warning'));
    consoleSpy.mockRestore();
  });

  it('falls back gracefully when gestalt.json contains invalid field values', () => {
    writeFileSync(
      join(tmpDir, 'gestalt.json'),
      JSON.stringify({ interview: { resolutionThreshold: 999 } }), // > max 1
    );
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const config = withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    consoleSpy.mockRestore();
    // Invalid threshold falls back to default
    expect(config.interview.resolutionThreshold).toBe(0.8);
  });
});

// ─── Priority Order Summary ──────────────────────────────────────

describe('loadConfig — full priority chain', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir('gestalt-priority-test');
  });

  afterEach(() => {
    if (existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('priority: code override > env > gestalt.json > default', () => {
    // gestalt.json sets resolutionThreshold=0.5
    writeFileSync(
      join(tmpDir, 'gestalt.json'),
      JSON.stringify({ interview: { resolutionThreshold: 0.5 } }),
    );
    // env sets resolutionThreshold=0.65
    process.env['GESTALT_RESOLUTION_THRESHOLD'] = '0.65';
    // code override sets resolutionThreshold=0.9
    const config = withCwd(tmpDir, () =>
      loadConfig({ interview: { resolutionThreshold: 0.9 } }, { skipDotEnv: true }),
    );
    expect(config.interview.resolutionThreshold).toBe(0.9);
  });

  it('priority: env > gestalt.json (no code override)', () => {
    writeFileSync(
      join(tmpDir, 'gestalt.json'),
      JSON.stringify({ interview: { resolutionThreshold: 0.5 } }),
    );
    process.env['GESTALT_RESOLUTION_THRESHOLD'] = '0.65';
    const config = withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    expect(config.interview.resolutionThreshold).toBe(0.65);
  });

  it('priority: gestalt.json > default (no env, no override)', () => {
    writeFileSync(
      join(tmpDir, 'gestalt.json'),
      JSON.stringify({ interview: { resolutionThreshold: 0.55 } }),
    );
    const config = withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    expect(config.interview.resolutionThreshold).toBe(0.55);
  });
});

// ─── _deepMerge unit tests ──────────────────────────────────────

describe('_deepMerge', () => {
  it('merges nested objects deeply', () => {
    const target = { a: { b: 1, c: 2 }, d: 3 };
    const source = { a: { b: 10 }, e: 5 };
    const result = _deepMerge(target, source);
    expect(result).toEqual({ a: { b: 10, c: 2 }, d: 3, e: 5 });
  });

  it('replaces arrays (does not merge them)', () => {
    const target = { items: [1, 2, 3] };
    const source = { items: [9] };
    const result = _deepMerge(target, source);
    expect(result).toEqual({ items: [9] });
  });

  it('does not mutate the target object', () => {
    const target = { a: { b: 1 } };
    const source = { a: { b: 99 } };
    _deepMerge(target, source);
    expect(target.a.b).toBe(1);
  });

  it('skips undefined source values (preserves target)', () => {
    const target = { x: 42 };
    const source = { x: undefined };
    const result = _deepMerge(target, source);
    expect(result.x).toBe(42);
  });

  it('adds new keys from source', () => {
    const target = { a: 1 };
    const source = { b: 2 };
    const result = _deepMerge(target, source);
    expect(result).toEqual({ a: 1, b: 2 });
  });
});

// ─── _buildEnvConfig unit tests ─────────────────────────────────

describe('_buildEnvConfig', () => {
  it('returns empty object when no GESTALT env vars are set', () => {
    const result = _buildEnvConfig();
    expect(result).toEqual({});
  });

  it('maps ANTHROPIC_API_KEY to llm.apiKey', () => {
    process.env['ANTHROPIC_API_KEY'] = 'sk-test';
    const result = _buildEnvConfig();
    expect((result['llm'] as Record<string, unknown>)['apiKey']).toBe('sk-test');
  });

  it('maps GESTALT_MAX_ROUNDS to interview.maxRounds as number', () => {
    process.env['GESTALT_MAX_ROUNDS'] = '20';
    const result = _buildEnvConfig();
    expect((result['interview'] as Record<string, unknown>)['maxRounds']).toBe(20);
  });

  it('maps GESTALT_DB_PATH to dbPath', () => {
    process.env['GESTALT_DB_PATH'] = '/custom/path.db';
    const result = _buildEnvConfig();
    expect(result['dbPath']).toBe('/custom/path.db');
  });

  it('maps GESTALT_PERSONAS_DIR to personasDir', () => {
    process.env['GESTALT_PERSONAS_DIR'] = '/custom/personas';
    const result = _buildEnvConfig();
    expect(result['personasDir']).toBe('/custom/personas');
  });

  it('maps GESTALT_RESEARCH_SOURCES_DIR to researchSourcesDir', () => {
    process.env['GESTALT_RESEARCH_SOURCES_DIR'] = '/custom/research-sources';
    const result = _buildEnvConfig();
    expect(result['researchSourcesDir']).toBe('/custom/research-sources');
  });
});

// ─── personasDir resolution ─────────────────────────────────────

describe('loadConfig — personasDir', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir('gestalt-personas-test');
  });

  afterEach(() => {
    if (existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('env var GESTALT_PERSONAS_DIR overrides default (absolute path passes through)', () => {
    const abs = join(tmpDir, 'my-personas');
    mkdirSync(abs, { recursive: true });
    process.env['GESTALT_PERSONAS_DIR'] = abs;
    const config = loadConfig({}, isolatedOpts);
    expect(config.personasDir).toBe(abs);
  });

  it('env var GESTALT_PERSONAS_DIR overrides gestalt.json', () => {
    const fromEnv = join(tmpDir, 'env-personas');
    mkdirSync(fromEnv, { recursive: true });
    writeFileSync(
      join(tmpDir, 'gestalt.json'),
      JSON.stringify({ personasDir: join(tmpDir, 'json-personas') }),
    );
    process.env['GESTALT_PERSONAS_DIR'] = fromEnv;
    const config = withCwd(tmpDir, () => loadConfig({}, { skipDotEnv: true }));
    expect(config.personasDir).toBe(fromEnv);
  });
});

// ─── postDeployChecks ───────────────────────────────────────────

describe('postDeployChecks 기본값과 범위, 틀린 블록에서도 loadConfig 유지', () => {
  const stage = { command: 'pnpm health:stage' };
  const pathsOf = (block: unknown) => {
    const r = postDeployChecksSchema.safeParse(block);
    return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
  };

  it('비운 값은 기본값으로 채우고 환경별 덮어쓰기는 적은 것만 남긴다', () => {
    expect(postDeployChecksSchema.parse({ environments: { stage } })).toEqual({
      durationSec: 1800,
      intervalSec: 300,
      failureThreshold: 2,
      timeoutSec: 60,
      environments: { stage },
    });
    expect(postDeployChecksSchema.parse({}).environments).toEqual({});
  });

  it.each([
    [{ durationSec: 60, intervalSec: 60, failureThreshold: 1, timeoutSec: 5 }],
    [{ durationSec: 86_400, intervalSec: 3600, failureThreshold: 10, timeoutSec: 120 }],
  ])('범위의 양 끝 값은 받는다: %j', (values) => {
    expect(postDeployChecksSchema.parse(values)).toMatchObject(values);
  });

  it.each([
    ['timeoutSec 상한', { timeoutSec: 121 }, 'timeoutSec'],
    ['timeoutSec 하한', { timeoutSec: 4 }, 'timeoutSec'],
    ['durationSec 하한', { durationSec: 59, intervalSec: 59 }, 'durationSec'],
    ['durationSec 상한', { durationSec: 86_401 }, 'durationSec'],
    ['intervalSec 하한', { intervalSec: 59 }, 'intervalSec'],
    ['intervalSec 상한', { durationSec: 7200, intervalSec: 3601 }, 'intervalSec'],
    ['failureThreshold 하한', { failureThreshold: 0 }, 'failureThreshold'],
    ['failureThreshold 상한', { failureThreshold: 11 }, 'failureThreshold'],
    ['정수가 아닌 값', { timeoutSec: 5.5 }, 'timeoutSec'],
    ['intervalSec이 durationSec보다 크다', { durationSec: 120, intervalSec: 121 }, 'intervalSec'],
    [
      '덮어쓴 durationSec이 공통 intervalSec보다 작다',
      { environments: { prod: { command: 'x', durationSec: 120 } } },
      'environments.prod.intervalSec',
    ],
    [
      '줄바꿈이 든 명령',
      { environments: { stage: { command: 'a\nb' } } },
      'environments.stage.command',
    ],
    ['빈 명령', { environments: { stage: { command: '' } } }, 'environments.stage.command'],
    [
      '긴 명령',
      { environments: { stage: { command: 'x'.repeat(501) } } },
      'environments.stage.command',
    ],
    ['명령이 없는 환경', { environments: { stage: {} } }, 'environments.stage.command'],
    ['모르는 환경', { environments: { qa: stage } }, 'environments'],
    ['오타가 난 공통 칸', { timeout: 10 }, ''],
    [
      '오타가 난 환경 칸',
      { environments: { stage: { command: 'x', timeout: 10 } } },
      'environments.stage',
    ],
  ])('%s면 거절하고 틀린 칸을 알린다', (_label, block, path) => {
    expect(pathsOf(block)).toContain(path);
  });

  it.each([
    ['durationSec 하한', { durationSec: 59, intervalSec: 59 }, 'durationSec'],
    ['durationSec 상한', { durationSec: 86_401 }, 'durationSec'],
    ['intervalSec 하한', { intervalSec: 59 }, 'intervalSec'],
    ['intervalSec 상한', { durationSec: 7200, intervalSec: 3601 }, 'intervalSec'],
    ['failureThreshold 하한', { failureThreshold: 0 }, 'failureThreshold'],
    ['failureThreshold 상한', { failureThreshold: 11 }, 'failureThreshold'],
    ['timeoutSec 하한', { timeoutSec: 4 }, 'timeoutSec'],
    ['timeoutSec 상한', { timeoutSec: 121 }, 'timeoutSec'],
  ])('환경에서 덮어쓴 값도 같은 범위로 거절한다: %s', (_label, values, field) => {
    const block = { environments: { stage: { ...stage, ...values } } };
    expect(pathsOf(block)).toContain(`environments.stage.${field}`);
  });

  it('공통 값끼리 맞으면 환경에서 두 값을 함께 덮어써도 받는다', () => {
    const block = { environments: { prod: { command: 'x', durationSec: 120, intervalSec: 60 } } };
    expect(pathsOf(block)).toEqual([]);
  });

  it.each([
    ['명령이 없다', { environments: { stage: {} } }],
    ['범위를 벗어났다', { timeoutSec: 121, environments: { stage } }],
    ['객체가 아니다', 'pnpm health'],
  ])('블록이 틀려도(%s) loadConfig는 나머지 설정을 돌려준다', (_label, postDeployChecks) => {
    const dir = makeTmpDir('gestalt-post-deploy-test');
    try {
      writeFileSync(
        join(dir, 'gestalt.json'),
        JSON.stringify({ trustedCommands: ['make verify'], postDeployChecks }),
      );
      const config = withCwd(dir, () => loadConfig({}, { skipDotEnv: true }));
      expect(config.trustedCommands).toEqual(['make verify']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
