import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

interface TargetDefault {
  cache?: boolean;
  dependsOn?: string[];
}

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};
const nx = JSON.parse(readFileSync(join(ROOT, 'nx.json'), 'utf8')) as {
  targetDefaults: Record<string, TargetDefault>;
};

const CACHED = ['typecheck', 'verify:skill-confusion', 'lint', 'format:check', 'build'];
const UNCACHED = ['test', 'test:plugin-install'];

function gateTargets(): string[] {
  const args = (pkg.scripts.gate ?? '').split(/\s+/);
  const start = args.indexOf('-t');
  if (start === -1) return [];
  const rest = args.slice(start + 1);
  const end = rest.findIndex((arg) => arg.startsWith('-'));
  return end === -1 ? rest : rest.slice(0, end);
}

describe('pnpm gate의 Nx 타깃', () => {
  it('검사 일곱 개를 전부 부른다', () => {
    expect([...gateTargets()].sort()).toEqual([...CACHED, ...UNCACHED].sort());
  });

  // Nx는 스크립트가 없는 타깃을 건너뛰고 0으로 끝난다.
  // 스크립트 이름만 바뀌면 그 검사가 gate에서 소리 없이 빠진다
  it('타깃마다 package.json 스크립트가 있다', () => {
    const missing = gateTargets().filter((target) => pkg.scripts[target] === undefined);
    expect(missing).toEqual([]);
  });

  it('nx.json이 타깃마다 캐시 여부를 적어 둔다', () => {
    for (const target of CACHED) {
      expect(nx.targetDefaults[target]?.cache, target).toBe(true);
    }
    for (const target of UNCACHED) {
      expect(nx.targetDefaults[target]?.cache, target).toBe(false);
    }
  });

  it('dist를 띄우는 테스트 타깃은 build 뒤에 돈다', () => {
    for (const target of UNCACHED) {
      expect(nx.targetDefaults[target]?.dependsOn, target).toContain('build');
    }
  });
});
