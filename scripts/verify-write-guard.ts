#!/usr/bin/env tsx
/**
 * plugin/write-guard의 내용이 기준 ref와 달라졌으면 그 플러그인 버전도 올랐는지 본다.
 *
 * Codex는 같은 버전이면 새 내용을 받아 오지 않는다. 버전을 안 올리고 배포하면 옛 훅이 그대로 돈다.
 * 반대로 내용이 한 글자라도 바뀌면 사용자가 훅을 다시 승인할 때까지 차단이 꺼진다. 그래서 이 버전은
 * gestalt 릴리스 버전을 따라가지 않고 sync-version.ts도 이 폴더를 안 건드린다.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baselineRef, readBaselineList } from './lib/allowlist-ratchet.js';
import { isDirectRun } from './lib/cli-entry.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const GUARD_DIR = 'plugin/write-guard';
export const GUARD_MANIFEST = `${GUARD_DIR}/.codex-plugin/plugin.json`;

function parseVersion(value: unknown): number[] | undefined {
  const version =
    typeof value === 'object' && value !== null ? (value as { version?: unknown }).version : value;
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) return undefined;
  return version.split('.').map(Number);
}

function isNewer(next: number[], prev: number[]): boolean {
  const i = next.findIndex((part, index) => part !== prev[index]);
  return i !== -1 && next[i]! > prev[i]!;
}

/** changed는 갈라진 자리와 다른 파일, bases는 이 버전보다 높아야 하는 매니페스트다. 폴더가 없던 기준은 undefined다 */
export function findVersionProblems(
  changed: string[],
  manifest: unknown,
  bases: unknown[],
): string[] {
  const next = parseVersion(manifest);
  if (!next) return [`${GUARD_MANIFEST}: version은 1.2.3 꼴이다`];
  if (changed.length === 0) return [];
  const blocking = bases
    .filter((base) => base !== undefined)
    .map((base) => ({ base, version: parseVersion(base) }))
    .find(({ version }) => !version || !isNewer(next, version));
  if (!blocking) return [];
  return [
    `${GUARD_DIR}의 내용이 바뀌었는데 버전 ${next.join('.')}이 기준 버전 ${blocking.version?.join('.') ?? '(못 읽음)'}보다 높지 않다. ${GUARD_MANIFEST}의 version을 올린다(바뀐 파일: ${changed.join(', ')})`,
  ];
}

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-c', 'core.fsmonitor=false', '-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** main이 앞서 나가 이 폴더를 고쳤을 때 안 고친 브랜치가 걸리지 않게 바뀐 파일은 갈라진 자리와 비교해 고른다 */
function comparePoint(root: string, ref: string): string {
  try {
    return git(root, ['merge-base', ref, 'HEAD']);
  } catch {
    // CI의 얕은 체크아웃에는 갈라진 자리가 없다. PR CI는 base를 합친 커밋에서 돌아 ref와 바로 비교해도 된다
    return ref;
  }
}

export function run(root: string = ROOT, ref: string = baselineRef()): number {
  const problems: string[] = [];
  try {
    // 기준 ref가 없으면 여기서 받아 온다. 이 브랜치의 버전이 main이 먼저 올린 버전과 같으면 합친 뒤 내용만 바뀌므로 이 버전보다도 높아야 한다
    const latest = readBaselineList(root, ref, GUARD_MANIFEST, '차단 훅 플러그인의 기준 버전');
    const base = comparePoint(root, ref);
    const changed = [
      git(root, ['diff', '--name-only', base, '--', GUARD_DIR]),
      git(root, ['ls-files', '--others', '--exclude-standard', '--', GUARD_DIR]),
    ]
      .flatMap((out) => out.split('\n'))
      .filter(Boolean);
    problems.push(
      ...findVersionProblems(
        changed,
        JSON.parse(readFileSync(join(root, GUARD_MANIFEST), 'utf8')),
        [readBaselineList(root, base, GUARD_MANIFEST, '차단 훅 플러그인의 기준 버전'), latest],
      ),
    );
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }
  if (problems.length > 0) {
    process.stderr.write(`verify:write-guard 실패\n`);
    for (const problem of problems) process.stderr.write(`  - ${problem}\n`);
    return 1;
  }
  process.stdout.write('verify:write-guard 통과\n');
  return 0;
}

if (isDirectRun(import.meta.url)) process.exit(run());
