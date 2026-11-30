import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { builtinModules } from 'node:module';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// packages/* 워크스페이스 패키지는 따로 배포하지 않고 @tienne/gestalt에 실려 나간다. 설치하는 쪽은 루트 package.json만
// 보므로 패키지가 쓰는 런타임 의존성은 루트에도 같은 범위로 있어야 한다. 두 곳에 적다 보니 한쪽만 고치면 어긋난다

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const PACKAGES = readdirSync(join(ROOT, 'packages'), { withFileTypes: true })
  .filter(
    (entry) =>
      entry.isDirectory() && existsSync(join(ROOT, 'packages', entry.name, 'package.json')),
  )
  .map((entry) => entry.name);

type Manifest = {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

function readManifest(dir: string): Manifest {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest;
}

const BUILTINS = new Set(builtinModules);

/** 상대 경로와 node 내장 모듈, `#` 접두어를 뺀 import를 패키지 이름으로 모은다 */
function importedPackages(dir: string): Set<string> {
  const names = new Set<string>();
  if (!existsSync(dir)) return names;
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
    const text = readFileSync(join(entry.parentPath, entry.name), 'utf8');
    // 문자열이나 주석 안의 import 예시는 빼고 실제 import 문과 동적 import, require만 본다
    for (const { fileName: spec } of ts.preProcessFile(text, true, true).importedFiles) {
      if (spec.startsWith('.') || spec.startsWith('#') || spec.startsWith('node:')) continue;
      const parts = spec.split('/');
      const name = spec.startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0]!;
      if (!BUILTINS.has(name)) names.add(name);
    }
  }
  return names;
}

/** 워크스페이스끼리 잇는 `workspace:` 의존성은 루트에 안 적으므로 범위 비교에서 뺀다 */
function external(deps: Record<string, string>): [string, string][] {
  return Object.entries(deps).filter(([, range]) => !range.startsWith('workspace:'));
}

it('packages 아래 워크스페이스 패키지를 찾는다', () => {
  expect(PACKAGES).toEqual(expect.arrayContaining(['core', 'engine']));
});

describe.each(PACKAGES)('packages/%s 의존성 선언', (dir) => {
  const pkgDir = join(ROOT, 'packages', dir);
  const pkg = readManifest(pkgDir);
  const root = readManifest(ROOT);
  const deps = pkg.dependencies ?? {};
  const devDeps = pkg.devDependencies ?? {};

  it('소스가 import하는 패키지는 dependencies에 있다', () => {
    const missing = [...importedPackages(join(pkgDir, 'src'))].filter((name) => !(name in deps));
    expect(missing).toEqual([]);
  });

  it('테스트가 import하는 패키지는 패키지 의존성에 있다', () => {
    const missing = [...importedPackages(join(pkgDir, 'tests'))].filter(
      (name) => !(name in deps) && !(name in devDeps),
    );
    expect(missing).toEqual([]);
  });

  it('dependencies는 루트 dependencies에 같은 범위로 있다', () => {
    const drift = external(deps)
      .filter(([name, range]) => root.dependencies?.[name] !== range)
      .map(
        ([name, range]) => `${name}: ${dir} ${range}, 루트 ${root.dependencies?.[name] ?? '없음'}`,
      );
    expect(drift).toEqual([]);
  });

  it('devDependencies는 루트 의존성과 같은 범위다', () => {
    const drift = external(devDeps)
      .filter(
        ([name, range]) => (root.devDependencies?.[name] ?? root.dependencies?.[name]) !== range,
      )
      .map(([name, range]) => `${name}: ${dir} ${range}`);
    expect(drift).toEqual([]);
  });
});
