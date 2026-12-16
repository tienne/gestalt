import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { structureModuleExports } from '#code-graph/structure/index.js';
import {
  cleanupTempRepos,
  initGitRepo,
  makeTempRepo,
  removeFiles,
  writeFiles,
} from '../../helpers/structure-repo.js';

afterEach(cleanupTempRepos);

const all = () => true;

function names(root: string, includes: (path: string) => boolean = all, ref?: string): string[] {
  return structureModuleExports(root, { includes, ref }).map((e) => `${e.path}#${e.name}`);
}

describe('structureModuleExports', () => {
  it('진입점에서 안 닿는 파일의 export를 밖에 보이는 이름으로 낸다', () => {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'solo', main: './dist/index.js' }),
      'src/index.ts': 'export const version = 1;\n',
      'src/inner.ts': [
        'function local() {}',
        'const a = 1;',
        '// export const commented = 1;',
        "const text = 'export const quoted = 1;';",
        'export function fail() {}',
        'export class Boom extends Error {}',
        'export interface Opts {\n  cwd: string;\n}',
        'export const { left, right } = { left: 1, right: 2 };',
        'export { a as b };',
        '',
      ].join('\n'),
    });
    initGitRepo(root);

    expect(names(root, (p) => p === 'src/inner.ts')).toEqual([
      'src/inner.ts#fail',
      'src/inner.ts#Boom',
      'src/inner.ts#Opts',
      'src/inner.ts#left',
      'src/inner.ts#right',
      'src/inner.ts#b',
    ]);
  });

  it('이름을 적은 재수출은 내고 export *로 넘겨받은 이름은 원본 파일의 것으로만 낸다', () => {
    const root = makeTempRepo({
      'src/barrel.ts': "export * from './origin';\nexport { named } from './origin';\n",
      'src/origin.ts': 'export const named = 1;\nexport const starred = 2;\n',
    });
    initGitRepo(root);

    expect(names(root, (p) => p === 'src/barrel.ts')).toEqual(['src/barrel.ts#named']);
    expect(names(root)).toContain('src/origin.ts#starred');
  });

  it('테스트와 빌드 산출물, TS나 JS가 아닌 파일은 안 읽는다', () => {
    const root = makeTempRepo({
      'src/a.test.ts': 'export const inTest = 1;\n',
      'tests/helper.ts': 'export const inTests = 1;\n',
      'dist/a.js': 'export const inDist = 1;\n',
      'src/a.py': 'export = 1\n',
      'src/a.mjs': 'export const inJs = 1;\n',
    });
    initGitRepo(root);

    expect(names(root)).toEqual(['src/a.mjs#inJs']);
  });

  it('ref를 주면 그 커밋을, 안 주면 작업 트리를 읽는다', () => {
    const root = makeTempRepo({
      'src/a.ts': 'export const before = 1;\n',
      'src/gone.ts': 'export const gone = 1;\n',
    });
    const base = initGitRepo(root);
    writeFiles(root, {
      'src/a.ts': 'export const after = 1;\n',
      'src/new.ts': 'export const fresh = 1;\n',
    });
    removeFiles(root, ['src/gone.ts']);

    expect(names(root)).toEqual(['src/a.ts#after', 'src/new.ts#fresh']);
    expect(names(root, all, base)).toEqual(['src/a.ts#before', 'src/gone.ts#gone']);
  });

  it('심링크 파일과 심링크로 바뀐 디렉토리 아래 파일은 안 읽는다', () => {
    const outside = resolve('.gestalt-test', `module-exports-outside-${randomUUID()}`);
    mkdirSync(outside, { recursive: true });
    try {
      writeFileSync(join(outside, 'x.ts'), 'export const leaked = 1;\n');
      const root = makeTempRepo({
        'src/real.ts': 'export const real = 1;\n',
        'lib/x.ts': 'export const tracked = 1;\n',
      });
      symlinkSync(join(outside, 'x.ts'), join(root, 'src/out.ts'));
      symlinkSync('real.ts', join(root, 'src/alias.ts'));
      initGitRepo(root);
      rmSync(join(root, 'lib'), { recursive: true });
      symlinkSync(outside, join(root, 'lib'));

      expect(names(root)).toEqual(['src/real.ts#real']);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
