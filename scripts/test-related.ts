/**
 * 바뀐 파일과 관련된 테스트만 돈다 (pnpm test:related).
 *
 * 코드 파일은 vitest related로 import 그래프를 따라 테스트를 고른다.
 * plugin/ 아래 md는 import 그래프에 안 걸리므로 verify:* 스크립트와 스킬, 에이전트 테스트를 돈다.
 * vitest는 unit 프로젝트만 돈다. 하위 프로세스를 띄우는 contract 테스트는 빠지므로
 * 푸시 전 검사는 여전히 pnpm gate다.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  collectChangedFiles,
  parseBaseArg,
  PLUGIN_DOC_TEST_DIRS,
  planRelatedRun,
} from './changed-files.js';

/** 명령을 돌리고 종료 코드를 돌려준다 */
export type CommandRunner = (command: string, args: readonly string[]) => number;

export const spawnRunner: CommandRunner = (command, args) => {
  console.error(`\n$ ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
};

const UNIT_ONLY = ['--project', 'unit'];

/** dist/plugin을 plugin/과 대조하는 검사라 빌드 없이 돌리면 늘 실패한다. build의 postbuild가 돈다 */
const BUILD_OUTPUT_VERIFY = new Set(['verify:plugin']);

/** package.json scripts에서 verify:로 시작하는 이름을 적힌 순서대로 고른다. 빌드 산출물을 보는 검사는 뺀다 */
export function verifyScriptNames(scripts: Readonly<Record<string, string>>): string[] {
  return Object.keys(scripts).filter(
    (name) => name.startsWith('verify:') && !BUILD_OUTPUT_VERIFY.has(name),
  );
}

export function runRelated(
  files: readonly string[],
  verifyScripts: readonly string[],
  run: CommandRunner,
): number {
  if (files.length === 0) {
    console.error('[test:related] 바뀐 파일이 없어 건너뛰어요');
    return 0;
  }
  const plan = planRelatedRun(files);
  if (plan.relatedTargets.length === 0 && !plan.runPluginChecks) {
    console.error('[test:related] 테스트와 이어지는 파일이 없어 건너뛰어요');
    return 0;
  }

  if (plan.relatedTargets.length > 0) {
    const status = run('pnpm', [
      'exec',
      'vitest',
      'related',
      '--run',
      '--passWithNoTests',
      ...UNIT_ONLY,
      ...plan.relatedTargets,
    ]);
    if (status !== 0) return status;
  }

  if (plan.runPluginChecks) {
    for (const name of verifyScripts) {
      const status = run('pnpm', ['run', name]);
      if (status !== 0) return status;
    }
    const status = run('pnpm', ['exec', 'vitest', 'run', ...UNIT_ONLY, ...PLUGIN_DOC_TEST_DIRS]);
    if (status !== 0) return status;
  }
  return 0;
}

export function readVerifyScripts(cwd: string): string[] {
  const pkg = JSON.parse(readFileSync(resolve(cwd, 'package.json'), 'utf-8')) as {
    scripts?: Record<string, string>;
  };
  return verifyScriptNames(pkg.scripts ?? {});
}

const __filename = fileURLToPath(import.meta.url);
const isDirectRun = process.argv[1] !== undefined && resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  const cwd = process.cwd();
  const files = collectChangedFiles({ cwd, base: parseBaseArg(process.argv.slice(2)) });
  process.exit(runRelated(files, readVerifyScripts(cwd), spawnRunner));
}
