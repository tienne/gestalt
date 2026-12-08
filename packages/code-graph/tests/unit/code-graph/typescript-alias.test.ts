import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { typescriptPlugin } from '#code-graph/code-graph/plugins/typescript.js';
import {
  clearAliasCache,
  resolveAliasImport,
} from '#code-graph/code-graph/plugins/typescript-alias.js';
import { EdgeKind, type CodeGraphEdge } from '#code-graph/code-graph/types.js';

let root: string;

function write(rel: string, content: string): string {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content);
  return abs;
}

function importEdges(filePath: string, content: string): CodeGraphEdge[] {
  return typescriptPlugin
    .parse(filePath, content)
    .edges.filter((e) => e.kind === EdgeKind.IMPORTS_FROM);
}

function targetsOf(edges: CodeGraphEdge[]): string[] {
  return edges.map((e) => e.targetId.replace(/^file:/, ''));
}

beforeEach(() => {
  root = resolve(process.cwd(), '.gestalt-test', `ts-alias-${randomUUID()}`);
  mkdirSync(root, { recursive: true });
  clearAliasCache();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('별칭 import 해석', () => {
  it('tsconfig paths 별칭을 실제 파일로 푼다 (주석이 든 tsconfig도 읽는다)', () => {
    write(
      'tsconfig.json',
      '{\n  // 별칭\n  "compilerOptions": { "paths": { "@app/*": ["./src/*"] } }\n}\n',
    );
    const util = write('src/lib/util.ts', 'export const x = 1;\n');
    const main = write('src/main.ts', '');

    const edges = importEdges(main, "import { x } from '@app/lib/util.js';\n");

    expect(targetsOf(edges)).toEqual([util]);
  });

  it('extends로 물려받은 paths는 baseUrl 기준으로 푼다', () => {
    write(
      'config/tsconfig.base.json',
      '{ "compilerOptions": { "baseUrl": "..", "paths": { "~/*": ["src/*"] } } }',
    );
    write('tsconfig.json', '{ "extends": "./config/tsconfig.base.json" }');
    const index = write('src/feature/index.ts', 'export {};\n');
    const main = write('src/main.ts', '');

    expect(targetsOf(importEdges(main, "import '~/feature';\n"))).toEqual([index]);
  });

  it('package.json imports 별칭을 실제 파일로 푼다', () => {
    write('package.json', JSON.stringify({ imports: { '#lib/*': './lib/*' } }));
    const a = write('lib/a.ts', 'export const a = 1;\n');
    const main = write('src/main.ts', '');

    expect(targetsOf(importEdges(main, "import { a } from '#lib/a.js';\n"))).toEqual([a]);
  });

  it('imports가 워크스페이스 패키지를 가리키면 node_modules 링크를 따라 원래 위치로 푼다', () => {
    const log = write('packages/core/src/core/log.ts', 'export function log() {}\n');
    write('packages/core/package.json', JSON.stringify({ name: '@ws/core' }));
    write(
      'packages/feature/package.json',
      JSON.stringify({ imports: { '#core/*': '@ws/core/src/*' } }),
    );
    mkdirSync(join(root, 'packages/feature/node_modules/@ws'), { recursive: true });
    symlinkSync('../../../core', join(root, 'packages/feature/node_modules/@ws/core'));
    const main = write('packages/feature/src/main.ts', '');

    expect(targetsOf(importEdges(main, "import { log } from '#core/core/log.js';\n"))).toEqual([
      log,
    ]);
  });

  it('imports 조건 객체는 쓸 수 있는 첫 조건을 따른다', () => {
    write(
      'package.json',
      JSON.stringify({
        imports: { '#util': { types: './src/util.ts', default: './dist/util.js' } },
      }),
    );
    const util = write('src/util.ts', 'export {};\n');
    const main = write('src/main.ts', '');

    expect(targetsOf(importEdges(main, "import '#util';\n"))).toEqual([util]);
  });

  it('외부 패키지와 풀리지 않는 별칭은 지금처럼 엣지를 만들지 않는다', () => {
    write('package.json', JSON.stringify({ imports: { '#lib/*': './lib/*' } }));
    write('node_modules/ext/index.ts', 'export {};\n');
    write('tsconfig.json', '{ "compilerOptions": { "paths": { "*": ["./node_modules/*"] } } }');
    const main = write('src/main.ts', '');

    const edges = importEdges(
      main,
      [
        "import ts from 'typescript';",
        "import { readFileSync } from 'node:fs';",
        "import ext from 'ext';",
        "import { gone } from '#lib/missing.js';",
        "import { nope } from '#nomap/x.js';",
      ].join('\n'),
    );

    expect(edges).toEqual([]);
  });

  it('상대 경로 import는 예전과 같은 경로로 엣지를 만든다', () => {
    const main = join(root, 'src/main.ts');
    expect(targetsOf(importEdges(main, "import { a } from './a.js';\n"))).toEqual([
      join(root, 'src/a.ts'),
    ]);
  });

  it('설정에 없는 이름은 undefined를 돌려준다', () => {
    write('package.json', '{}');
    expect(resolveAliasImport('react', join(root, 'src/main.ts'))).toBeUndefined();
  });
});

describe('타입 전용 import 표시', () => {
  const file = '/repo/src/main.ts';

  function typeOnlyByTarget(content: string): Record<string, boolean> {
    const out: Record<string, boolean> = {};
    for (const e of importEdges(file, content)) {
      out[e.targetId.replace(/^file:\/repo\/src\//, '')] = e.typeOnly === true;
    }
    return out;
  }

  it('import type과 이름이 전부 type인 import에 표시가 붙는다', () => {
    expect(
      typeOnlyByTarget(
        [
          "import type { A } from './a.js';",
          "import { type B, type C } from './b.js';",
          "import type * as ns from './ns.js';",
          "import type D from './d.js';",
        ].join('\n'),
      ),
    ).toEqual({ 'a.ts': true, 'b.ts': true, 'ns.ts': true, 'd.ts': true });
  });

  it('값이 하나라도 섞이거나 부수효과 import면 표시가 없다', () => {
    expect(
      typeOnlyByTarget(
        [
          "import { type A, b } from './mixed.js';",
          "import Def, { type X } from './def.js';",
          "import './side.js';",
          "import {} from './empty.js';",
          "import * as ns from './ns.js';",
        ].join('\n'),
      ),
    ).toEqual({
      'mixed.ts': false,
      'def.ts': false,
      'side.ts': false,
      'empty.ts': false,
      'ns.ts': false,
    });
  });

  it('같은 파일을 타입으로도 값으로도 가져오면 값 import로 남는다', () => {
    const content = "import type { A } from './a.js';\nimport { b } from './a.js';\n";
    const edges = importEdges(file, content);
    expect(edges).toHaveLength(1);
    expect(edges[0]!.typeOnly).toBeUndefined();
  });
});
