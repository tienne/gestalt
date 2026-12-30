#!/usr/bin/env tsx
/**
 * pnpm gate가 Nx에 넘기는 타깃이 전부 실제로 도는지 Nx를 부르기 전에 확인한다.
 *
 * Nx는 `-t`에 적혔는데 package.json에 스크립트가 없는 타깃을 건너뛰고 0으로 끝난다.
 * 이 확인을 vitest에 두면 test 스크립트 이름이 바뀔 때 test 타깃과 함께 빠진다.
 * 그래서 gate 스크립트가 Nx 앞에서 직접 부른다.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDirectRun } from './lib/cli-entry.js';

const __filename = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(__filename), '..');

export const GATE_TARGETS = [
  'typecheck',
  'verify:skill-confusion',
  'lint',
  'format:check',
  'build',
  'test',
  'test:plugin-install',
];

/**
 * build의 postbuild가 차례로 부르는 검사. gate와 CI는 이 검사를 build 타깃으로만 돈다.
 * postbuild에서 하나가 빠져도 build는 통과하므로 목록과 postbuild를 양쪽으로 맞춰 본다
 */
export const POSTBUILD_VERIFY = [
  'verify:plugin',
  'verify:rules',
  'verify:rule-overlap',
  'verify:output-style',
  'verify:routing',
  'verify:agents',
  'verify:design-tokens',
  'verify:design-hardcode',
  'verify:silent-catch',
  'verify:lint-hygiene',
  'verify:changelog',
  'verify:skill-size',
  'verify:write-guard',
  'verify:device-artifacts',
];

/** gate 스크립트에서 `nx run-many`를 부르는 마지막 명령만 떼어낸다 */
export function nxCommandOf(gateScript: string): string {
  return gateScript.split('&&').at(-1)?.trim() ?? '';
}

/** `-t` 뒤에 적힌 타깃 이름을 다음 옵션 앞까지 모은다 */
export function parseGateTargets(gateScript: string): string[] {
  const args = nxCommandOf(gateScript).split(/\s+/);
  const start = args.indexOf('-t');
  if (start === -1) return [];
  const rest = args.slice(start + 1);
  const end = rest.findIndex((arg) => arg.startsWith('-'));
  return end === -1 ? rest : rest.slice(0, end);
}

export function findGateTargetProblems(scripts: Record<string, string>): string[] {
  const targets = parseGateTargets(scripts.gate ?? '');
  const problems: string[] = [];

  for (const target of GATE_TARGETS) {
    if (!targets.includes(target)) {
      problems.push(`gate 스크립트의 -t 목록에서 빠진 타깃: ${target}`);
    }
  }
  for (const target of targets) {
    if (!GATE_TARGETS.includes(target)) {
      problems.push(
        `GATE_TARGETS에 없는 타깃이 -t 목록에 있다: ${target}. scripts/verify-gate-targets.ts의 GATE_TARGETS에도 더한다`,
      );
    }
    if (scripts[target] === undefined) {
      problems.push(
        `package.json에 스크립트가 없는 타깃: ${target}. Nx가 이 타깃을 건너뛰고 0으로 끝난다`,
      );
    }
  }
  return problems;
}

/** postbuild 단계 중 `pnpm run <이름>` 꼴로 부르는 스크립트 이름을 모은다 */
export function parsePostbuildRuns(postbuild: string): string[] {
  return postbuild
    .split('&&')
    .map((step) => /^pnpm run (\S+)$/.exec(step.trim())?.[1])
    .filter((name): name is string => name !== undefined);
}

export function findPostbuildVerifyProblems(scripts: Record<string, string>): string[] {
  const runs = parsePostbuildRuns(scripts.postbuild ?? '');
  const problems: string[] = [];

  for (const name of POSTBUILD_VERIFY) {
    if (!runs.includes(name)) {
      problems.push(`postbuild에서 빠진 검사: ${name}. gate와 CI에서 이 검사가 안 돈다`);
    }
    if (scripts[name] === undefined) {
      problems.push(`package.json에 스크립트가 없는 검사: ${name}`);
    }
  }
  for (const name of runs) {
    if (name.startsWith('verify:') && !POSTBUILD_VERIFY.includes(name)) {
      problems.push(
        `POSTBUILD_VERIFY에 없는 검사가 postbuild에 있다: ${name}. scripts/verify-gate-targets.ts의 POSTBUILD_VERIFY에도 더한다`,
      );
    }
  }
  return problems;
}

/**
 * 워크스페이스 패키지에 test 스크립트가 없으면 Nx가 그 패키지 test 타깃을 건너뛴다.
 * gate는 루트가 패키지 테스트까지 돌지만 gate 밖의 nx run-many -t test에서는 루트가 패키지 테스트를
 * 빼고 돌아서 그 패키지 테스트가 아예 안 돈다. 패키지 안에서 pnpm test로 따로 돌릴 자리이기도 하다
 */
export function findPackageTestProblems(
  packages: { dir: string; scripts: Record<string, string> }[],
): string[] {
  return packages
    .filter(({ scripts }) => scripts.test === undefined)
    .map(
      ({ dir }) =>
        `${dir}/package.json에 test 스크립트가 없다. gate 밖의 nx run-many -t test가 이 패키지 테스트를 건너뛴다`,
    );
}

/** packages/* 아래 package.json이 있는 디렉토리마다 scripts를 읽는다 */
export function readWorkspacePackages(
  root: string,
): { dir: string; scripts: Record<string, string> }[] {
  const base = join(root, 'packages');
  if (!existsSync(base)) return [];
  return readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(base, entry.name, 'package.json')))
    .map((entry) => {
      const manifest = JSON.parse(readFileSync(join(base, entry.name, 'package.json'), 'utf8')) as {
        scripts?: Record<string, string>;
      };
      return { dir: `packages/${entry.name}`, scripts: manifest.scripts ?? {} };
    });
}

if (isDirectRun(import.meta.url)) {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };
  const problems = [
    ...findGateTargetProblems(pkg.scripts),
    ...findPostbuildVerifyProblems(pkg.scripts),
    ...findPackageTestProblems(readWorkspacePackages(ROOT)),
  ];
  if (problems.length > 0) {
    console.error(`gate 타깃 검사 실패\n\n${problems.map((p) => `  ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log(
    `gate 타깃 검사 통과: ${GATE_TARGETS.length}개 전부 package.json에 스크립트가 있고 postbuild가 검사 ${POSTBUILD_VERIFY.length}개를 부른다`,
  );
}
