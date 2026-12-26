import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { PassthroughReviewEngine } from '#engine/review/passthrough-engine.js';
import { handleReviewPassthrough } from '../../../src/mcp/tools/review-passthrough.js';
import type { ExecuteInput } from '../../../src/mcp/schemas.js';
import { createExecuteFixture } from '../../helpers/execute-fixture.js';

// process.env를 통째로 바꾸는 테스트가 같은 워커에서 먼저 돌면 TMPDIR을 바꿔도 tmpdir()이 안 따라온다
const movedTemp = vi.hoisted(() => ({ dir: undefined as string | undefined }));
vi.mock('node:os', async (importOriginal) => {
  const os = await importOriginal<typeof import('node:os')>();
  return { ...os, tmpdir: () => movedTemp.dir ?? os.tmpdir() };
});

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const TSX_BIN = join(ROOT, 'node_modules', '.bin', 'tsx');
const moduleUrl = (path: string) => JSON.stringify(pathToFileURL(join(ROOT, path)).href);

async function runScript(dir: string, body: string, args: string[] = []): Promise<unknown> {
  const script = join(dir, 'script.mjs');
  writeFileSync(script, body);
  const { stdout } = await promisify(execFile)(TSX_BIN, [script, ...args], { cwd: dir });
  return JSON.parse(stdout);
}

const dataModule = (code: string) =>
  JSON.stringify(`data:text/javascript,${encodeURIComponent(code)}`);
const VITEST_STUB = dataModule(`const noop = () => {};
  export { noop as beforeAll, noop as beforeEach, noop as afterEach, noop as afterAll };
  export const vi = new Proxy({}, { get: () => noop });`);
// vitest는 테스트 워커 밖에서 import하면 던진다. 빈 함수로 바꿔 끼워 setup 파일의 나머지를 그대로 실행한다
const STUB_VITEST = `(await import('node:module')).register(${dataModule(
  `export const resolve = (specifier, context, next) =>
    specifier === 'vitest' ? { url: ${VITEST_STUB}, shortCircuit: true } : next(specifier, context);`,
)});`;

const PACKAGES = readdirSync(join(ROOT, 'packages'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);
const CONFIG_NAME = /^vitest(\..+)?\.config\.ts$/;

function vitestConfigs(): string[] {
  const dirs = ['', ...PACKAGES.map((name) => join('packages', name))];
  return dirs.flatMap((dir) =>
    readdirSync(join(ROOT, dir))
      .filter((name) => CONFIG_NAME.test(name))
      .map((name) => join(dir, name)),
  );
}

interface ProjectConfig {
  extends?: boolean;
  test: { setupFiles?: string[]; projects?: ProjectConfig[] };
}

/** 설정의 프로젝트마다 실제로 도는 setup 파일 주소. 프로젝트가 없으면 설정 자신이 하나다 */
async function setupFilesOf(file: string): Promise<string[][]> {
  const path = join(ROOT, file);
  const { test } = ((await import(path)) as { default: ProjectConfig }).default;
  const projects = test.projects ?? [{ extends: true, test: {} }];
  return projects.map((project) =>
    [...(project.extends ? (test.setupFiles ?? []) : []), ...(project.test.setupFiles ?? [])].map(
      (setup) => pathToFileURL(resolve(dirname(path), setup)).href,
    ),
  );
}

// 진짜 레포에 써 보며 확인할 수는 없다. 임시 폴더를 한 칸 안쪽으로 옮겨 그 옆을 실제 레포로 친다
describe('테스트와 실제 기록 파일의 격리', () => {
  let root: string;
  let temp: string;
  let repo: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'gestalt-isolation-'));
    temp = join(root, 'tmp');
    repo = join(root, 'repo');
    mkdirSync(temp);
    mkdirSync(repo);
    execFileSync('git', ['init', '-q'], { cwd: repo });
  });

  afterEach(() => {
    movedTemp.dir = undefined;
    rmSync(root, { recursive: true, force: true });
  });

  it('모든 테스트 설정과 하위 프로세스가 실제 기록 파일에 쓰지 못한다', async () => {
    const configs = vitestConfigs();
    expect(configs).toEqual(
      expect.arrayContaining([
        'vitest.config.ts',
        'vitest.plugin-install.config.ts',
        ...PACKAGES.map((name) => `packages/${name}/vitest.config.ts`),
      ]),
    );

    const setups = Object.fromEntries(
      await Promise.all(configs.map(async (file) => [file, await setupFilesOf(file)] as const)),
    );
    const guards = (await runScript(
      root,
      `${STUB_VITEST}
      const guards = {};
      for (const [file, projects] of Object.entries(JSON.parse(process.argv[2]))) {
        guards[file] = [];
        for (const setups of projects) {
          delete process.env.GESTALT_TEST_WRITE_GUARD;
          // 여러 설정이 같은 파일을 쓴다. 주소를 다르게 줘야 매번 다시 실행된다
          for (const setup of setups) await import(setup + '?' + file + guards[file].length);
          guards[file].push(process.env.GESTALT_TEST_WRITE_GUARD ?? null);
        }
      }
      console.log(JSON.stringify(guards));`,
      [JSON.stringify(setups)],
    )) as Record<string, (string | null)[]>;
    for (const file of configs) {
      expect(guards[file]!.length, file).toBeGreaterThan(0);
      expect(new Set(guards[file]), file).toEqual(new Set(['1']));
    }

    // 환경을 따로 안 넘긴 하위 프로세스다. 이 워커가 켠 가드를 물려받아야 막힌다
    const errors = await runScript(
      root,
      `process.env.TMPDIR = process.argv[2];
      const { ProjectMemoryStore } = await import(${moduleUrl('packages/core/src/memory/project-memory-store.ts')});
      const { updateOutcomeFile } = await import(${moduleUrl('packages/core/src/memory/outcome/store.ts')});
      const { outcomeFilePath } = await import(${moduleUrl('packages/core/src/memory/outcome/path.ts')});
      const errors = [];
      const attempt = (write) => { try { write(); errors.push(null); } catch (e) { errors.push(e.message); } };
      attempt(() => new ProjectMemoryStore(process.argv[3]).addSpec({ specId: 's', goal: 'g', createdAt: '', sourceType: 'text' }));
      attempt(() => updateOutcomeFile(outcomeFilePath(process.argv[3]), () => {}));
      console.log(JSON.stringify(errors));`,
      [temp, repo],
    );
    expect(errors).toEqual([
      expect.stringContaining('실제 기록 파일'),
      expect.stringContaining('실제 기록 파일'),
    ]);
    expect(existsSync(join(repo, '.gestalt'))).toBe(false);
  }, 60_000);

  it('쓰기 예외를 로그로만 넘기는 도구 호출도 파일을 안 만든다', async () => {
    const fx = createExecuteFixture('test-isolation');
    try {
      movedTemp.dir = temp;
      const { sessionId } = fx.plannedSession();

      const started = await fx.call({ action: 'execute_start', sessionId, cwd: repo });
      expect(started['status']).toBe('executing');

      const reviewEngine = new PassthroughReviewEngine(fx.store);
      const review = (input: Partial<ExecuteInput>) =>
        JSON.parse(
          handleReviewPassthrough(reviewEngine, fx.engine, undefined, input as ExecuteInput),
        ) as Record<string, unknown>;
      const { reviewSessionId } = review({
        action: 'review_start',
        sessionId,
        repoRoot: repo,
        changedFiles: ['a.ts'],
      });
      const reviewed = review({
        action: 'review_consensus',
        reviewSessionId: reviewSessionId as string,
        cwd: repo,
        reviewConsensus: {
          mergedIssues: [],
          approvedBy: [],
          blockedBy: [],
          summary: '합의 요약',
          overallApproved: true,
        },
      });
      expect(reviewed['error']).toBeUndefined();

      expect(existsSync(join(repo, '.gestalt', 'outcomes.json'))).toBe(false);
      expect(existsSync(join(repo, '.gestalt', 'memory.json'))).toBe(false);
    } finally {
      fx.close();
    }
  });
});
