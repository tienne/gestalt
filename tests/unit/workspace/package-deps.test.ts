import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { builtinModules } from 'node:module';
import { describe, expect, it } from 'vitest';

// @gestalt/core는 따로 배포하지 않고 @tienne/gestalt에 실려 나간다. 설치하는 쪽은 루트 package.json만 보므로
// core가 쓰는 런타임 의존성은 루트에도 같은 범위로 있어야 한다. 두 곳에 적다 보니 한쪽만 고치면 어긋난다

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const CORE = join(ROOT, 'packages', 'core');

type Manifest = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

function readManifest(dir: string): Manifest {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest;
}

const SPECIFIER_RE = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g;
const BUILTINS = new Set(builtinModules);

/** 상대 경로와 node 내장 모듈, `#` 접두어를 뺀 import를 패키지 이름으로 모은다 */
function importedPackages(dir: string): Set<string> {
  const names = new Set<string>();
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
    const text = readFileSync(join(entry.parentPath, entry.name), 'utf8');
    for (const match of text.matchAll(SPECIFIER_RE)) {
      const spec = match[1]!;
      if (spec.startsWith('.') || spec.startsWith('#') || spec.startsWith('node:')) continue;
      const parts = spec.split('/');
      const name = spec.startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0]!;
      if (!BUILTINS.has(name)) names.add(name);
    }
  }
  return names;
}

describe('@gestalt/core 의존성 선언', () => {
  const core = readManifest(CORE);
  const root = readManifest(ROOT);
  const coreDeps = core.dependencies ?? {};
  const coreDevDeps = core.devDependencies ?? {};

  it('core 소스가 import하는 패키지는 core dependencies에 있다', () => {
    const missing = [...importedPackages(join(CORE, 'src'))].filter((name) => !(name in coreDeps));
    expect(missing).toEqual([]);
  });

  it('core 테스트가 import하는 패키지는 core 의존성에 있다', () => {
    const missing = [...importedPackages(join(CORE, 'tests'))].filter(
      (name) => !(name in coreDeps) && !(name in coreDevDeps),
    );
    expect(missing).toEqual([]);
  });

  it('core dependencies는 루트 dependencies에 같은 범위로 있다', () => {
    const drift = Object.entries(coreDeps)
      .filter(([name, range]) => root.dependencies?.[name] !== range)
      .map(
        ([name, range]) => `${name}: core ${range}, 루트 ${root.dependencies?.[name] ?? '없음'}`,
      );
    expect(drift).toEqual([]);
  });

  it('core devDependencies는 루트 의존성과 같은 범위다', () => {
    const drift = Object.entries(coreDevDeps)
      .filter(
        ([name, range]) => (root.devDependencies?.[name] ?? root.dependencies?.[name]) !== range,
      )
      .map(([name, range]) => `${name}: core ${range}`);
    expect(drift).toEqual([]);
  });
});
