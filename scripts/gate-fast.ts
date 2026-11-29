/**
 * 커밋 전 빠른 검사 (pnpm gate:fast). 바뀐 파일만 보고 캐시를 써서 1분 안에 끝나게 한다.
 *
 * 타입체크 → eslint → prettier → test:related 순서로 돌고 처음 실패한 단계에서 멈춘다.
 * gate를 대신하지 않는다. 빌드와 전체 테스트, contract 테스트는 안 돌므로 푸시 전에는 pnpm gate를 돌린다.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectChangedFiles, parseBaseArg, formatTargets, lintTargets } from './changed-files.js';
import { readVerifyScripts, runRelated, spawnRunner, type CommandRunner } from './test-related.js';

const CACHE_DIR = 'node_modules/.cache/gate-fast';

export function runGateFast(
  files: readonly string[],
  verifyScripts: readonly string[],
  run: CommandRunner,
): number {
  const typecheck = run('pnpm', [
    'exec',
    'tsc',
    '--noEmit',
    '--incremental',
    '--tsBuildInfoFile',
    `${CACHE_DIR}/tsc.tsbuildinfo`,
  ]);
  if (typecheck !== 0) return typecheck;

  const lintFiles = lintTargets(files);
  if (lintFiles.length > 0) {
    const status = run('pnpm', [
      'exec',
      'eslint',
      '--cache',
      '--cache-location',
      `${CACHE_DIR}/eslintcache`,
      '--no-warn-ignored',
      ...lintFiles,
    ]);
    if (status !== 0) return status;
  } else {
    console.error('[gate:fast] eslint에 넘길 파일이 없어 건너뛰어요');
  }

  const formatFiles = formatTargets(files);
  if (formatFiles.length > 0) {
    const status = run('pnpm', [
      'exec',
      'prettier',
      '--check',
      '--cache',
      '--cache-location',
      `${CACHE_DIR}/prettiercache`,
      ...formatFiles,
    ]);
    if (status !== 0) return status;
  } else {
    console.error('[gate:fast] prettier에 넘길 파일이 없어 건너뛰어요');
  }

  return runRelated(files, verifyScripts, run);
}

const __filename = fileURLToPath(import.meta.url);
const isDirectRun = process.argv[1] !== undefined && resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  const cwd = process.cwd();
  const files = collectChangedFiles({ cwd, base: parseBaseArg(process.argv.slice(2)) });
  process.exit(runGateFast(files, readVerifyScripts(cwd), spawnRunner));
}
