import { describe, expect, it } from 'vitest';
import { runGateFast } from '../../scripts/gate-fast.js';

function recorder(fail: (line: string) => number = () => 0) {
  const calls: string[] = [];
  const run = (command: string, args: readonly string[]) => {
    const line = [command, ...args].join(' ');
    calls.push(line);
    return fail(line);
  };
  return { calls, run };
}

const TSC = 'pnpm exec tsc --noEmit --incremental --tsBuildInfoFile';
const ESLINT = 'pnpm exec eslint --cache';
const PRETTIER = 'pnpm exec prettier --check --cache';

describe('runGateFast', () => {
  it('타입체크, eslint, prettier, test:related 순서로 돌고 바뀐 파일만 넘긴다', () => {
    const { calls, run } = recorder();
    expect(runGateFast(['README.md', 'src/a.ts'], [], run)).toBe(0);
    expect(calls).toHaveLength(4);
    expect(calls[0]!).toContain(TSC);
    expect(calls[1]!).toContain(ESLINT);
    expect(calls[1]!.endsWith('--no-warn-ignored src/a.ts')).toBe(true);
    expect(calls[2]!).toContain(PRETTIER);
    expect(calls[2]!.endsWith(' src/a.ts')).toBe(true);
    expect(calls[3]!).toBe(
      'pnpm exec vitest related --run --passWithNoTests --project unit src/a.ts',
    );
  });

  it('넘길 파일이 없는 단계는 건너뛴다', () => {
    const { calls, run } = recorder();
    expect(runGateFast([], ['verify:a'], run)).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]!).toContain(TSC);
  });

  it('eslint만 받는 파일은 prettier에 안 넘긴다', () => {
    const { calls, run } = recorder();
    expect(runGateFast(['bin/gestalt.ts'], [], run)).toBe(0);
    expect(calls.map((line) => line.split(' ')[2])).toEqual(['tsc', 'eslint', 'vitest']);
  });

  it('plugin md만 바뀌면 타입체크 뒤 플러그인 검사를 돈다', () => {
    const { calls, run } = recorder();
    expect(runGateFast(['plugin/skills/a/SKILL.md'], ['verify:a'], run)).toBe(0);
    expect(calls.slice(1)).toEqual([
      'pnpm run verify:a',
      'pnpm exec vitest run --project unit tests/unit/skills/ tests/unit/agent/ packages/engine/tests/unit/skills/',
    ]);
  });

  it('처음 실패한 단계의 종료 코드로 멈춘다', () => {
    const { calls, run } = recorder((line) => (line.includes(' eslint ') ? 1 : 0));
    expect(runGateFast(['src/a.ts'], [], run)).toBe(1);
    expect(calls).toHaveLength(2);
  });
});
