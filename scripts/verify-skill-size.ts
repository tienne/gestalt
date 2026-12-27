#!/usr/bin/env tsx
/**
 * plugin/skills 아래 SKILL.md의 바이트 수를 scripts/skill-size-ratchet.json의 기록과 대조한다.
 * SKILL.md는 스킬을 부를 때 통째로 컨텍스트에 실려서, 조건이 맞을 때만 읽는 글까지 본문에 쌓이면
 * 부를 때마다 그만큼 토큰을 쓴다. 그런 글은 스킬의 references/로 옮긴다.
 *
 * 기록에는 기본 상한(DEFAULT_LIMIT)을 넘는 스킬만 둔다. 기록에 없는 스킬은 기본 상한까지 자유롭게 는다.
 * 기록한 스킬은 기록에서 SLACK까지 벗어나도 통과한다. 그보다 줄면 기록도 내려야 통과한다.
 * 기록은 기준 ref(PR이면 그 PR의 base, 아니면 origin/main)와 한 번 더 비교해 같은 PR에서 올려 넘기는 길을 막는다.
 *
 * 기록을 내릴 때는 `pnpm tsx scripts/verify-skill-size.ts --print`로 지금 크기를 보고 줄어든 스킬의 숫자만 고친다.
 * 출력으로 파일을 덮어썼으면 diff에 줄어든 숫자만 남긴다. 늘어난 줄이 섞이면 기준 ref 비교에서 실패한다.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASELINE_REF, baselineRef, readBaselineList } from './lib/allowlist-ratchet.js';
import { isDirectRun } from './lib/cli-entry.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const RATCHET_PATH = 'scripts/skill-size-ratchet.json';
const SKILLS_DIR = 'plugin/skills';

/** 기록에 없는 스킬이 넘으면 안 되는 바이트 수 */
export const DEFAULT_LIMIT = 20_480;
/** 기록에서 벗어나도 되는 바이트 수. 한 PR이 SKILL.md를 늘리는 폭은 대개(2026-12-27까지 60일 기준 83%) 이 안이다 */
export const SLACK = 4_096;

/** 스킬 이름 → 바이트 수 */
export type Sizes = Record<string, number>;

export function collectSizes(root: string): Sizes {
  const dir = join(root, SKILLS_DIR);
  const sizes: Sizes = {};
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name, 'SKILL.md');
    if (existsSync(path)) sizes[name] = statSync(path).size;
  }
  return sizes;
}

/** 기록 파일의 모양을 본다. 문제가 있으면 크기 비교는 하지 않는다 */
export function findShapeProblems(ratchet: unknown): string[] {
  if (typeof ratchet !== 'object' || ratchet === null || Array.isArray(ratchet)) {
    return [`${RATCHET_PATH}: 스킬 이름을 키로 둔 객체다`];
  }
  return Object.entries(ratchet)
    .filter(([, bytes]) => !Number.isInteger(bytes) || (bytes as number) <= DEFAULT_LIMIT)
    .map(
      ([name]) =>
        `${name}: 기록은 기본 상한(${DEFAULT_LIMIT})보다 큰 정수다. 그 이하인 스킬은 기록에서 지운다`,
    );
}

export function findSizeProblems(sizes: Sizes, ratchet: Sizes): string[] {
  const problems: string[] = [];
  for (const [name, bytes] of Object.entries(sizes)) {
    const recorded = Object.hasOwn(ratchet, name) ? ratchet[name]! : undefined;
    const file = `${SKILLS_DIR}/${name}/SKILL.md`;
    if (recorded === undefined) {
      if (bytes > DEFAULT_LIMIT) {
        problems.push(
          `${file}: ${bytes}바이트로 기본 상한(${DEFAULT_LIMIT})을 넘는다. 조건이 맞을 때만 읽는 절을 references/로 옮긴다`,
        );
      }
    } else if (bytes > recorded + SLACK) {
      problems.push(
        `${file}: ${bytes}바이트로 상한(기록 ${recorded} + 여유 ${SLACK})을 넘는다. 조건이 맞을 때만 읽는 절을 references/로 옮긴다`,
      );
    } else if (bytes < recorded - SLACK) {
      const fix = bytes <= DEFAULT_LIMIT ? '지운다' : `${bytes}로 내린다`;
      problems.push(
        `${file}: ${bytes}바이트로 줄었다. ${RATCHET_PATH}의 기록(${recorded})을 ${fix}`,
      );
    }
  }
  for (const name of Object.keys(ratchet)) {
    if (!Object.hasOwn(sizes, name)) {
      problems.push(`${name}: 없는 스킬이다. ${RATCHET_PATH}에서 지운다`);
    }
  }
  return problems;
}

/**
 * 기록이 기준 ref보다 올랐는지 본다. 기준에 없던 이름은 전체 합계가 안 늘었을 때만 받는다.
 * 큰 스킬의 이름을 바꾸면 옛 이름이 빠진 만큼 새 이름이 들어와 합계가 그대로라 통과한다.
 */
export function findBaselineProblems(ratchet: Sizes, baseline: Sizes, ref: string): string[] {
  const sum = (sizes: Sizes) => Object.values(sizes).reduce((a, b) => a + b, 0);
  const grew = sum(ratchet) > sum(baseline);
  const problems: string[] = [];
  for (const [name, bytes] of Object.entries(ratchet)) {
    if (!Object.hasOwn(baseline, name)) {
      if (grew) problems.push(`${name}: ${ref}에 없던 기록이다. 기록을 더하지 말고 본문을 나눈다`);
    } else if (bytes > baseline[name]!) {
      problems.push(
        `${name}: 기록이 ${bytes}로 ${ref} 기준(${baseline[name]!})보다 크다. 기록을 올리지 말고 본문을 나눈다`,
      );
    }
  }
  return problems;
}

/** 지금 크기로 기록을 만든다. 기본 상한을 넘는 스킬만 싣는다 */
export function toRatchet(sizes: Sizes): Sizes {
  return Object.fromEntries(Object.entries(sizes).filter(([, bytes]) => bytes > DEFAULT_LIMIT));
}

function checkRatchet(root: string, ref: string, sizes: Sizes): string[] {
  const ratchet = JSON.parse(readFileSync(join(root, RATCHET_PATH), 'utf8')) as unknown;
  const shape = findShapeProblems(ratchet);
  if (shape.length > 0) return shape;
  const problems = findSizeProblems(sizes, ratchet as Sizes);
  try {
    const baseline = readBaselineList(root, ref, RATCHET_PATH, '스킬 크기 기준 기록');
    // 기준 ref에 기록 파일이 없는 건 이 검사를 처음 넣는 PR과 그 위에 쌓은 PR뿐이다
    if (baseline !== undefined) {
      problems.push(...findBaselineProblems(ratchet as Sizes, baseline as Sizes, ref));
    }
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }
  return problems;
}

export function run(root: string = ROOT, ref: string = BASELINE_REF): number {
  const sizes = collectSizes(root);
  const problems = checkRatchet(root, ref, sizes);
  if (problems.length > 0) {
    process.stderr.write(`verify:skill-size 실패 ${problems.length}건\n`);
    for (const problem of problems) process.stderr.write(`  - ${problem}\n`);
    return 1;
  }
  const total = Object.values(sizes).reduce((a, b) => a + b, 0);
  process.stdout.write(
    `verify:skill-size 통과: 스킬 ${Object.keys(sizes).length}개, 합계 ${total}바이트\n`,
  );
  return 0;
}

if (isDirectRun(import.meta.url)) {
  const args = process.argv.slice(2);
  const rootArg = args.indexOf('--root');
  const root = rootArg === -1 ? ROOT : resolve(args[rootArg + 1] ?? ROOT);
  if (args.includes('--print')) {
    process.stdout.write(`${JSON.stringify(toRatchet(collectSizes(root)), null, 2)}\n`);
    process.exit(0);
  }
  process.exit(run(root, baselineRef()));
}
