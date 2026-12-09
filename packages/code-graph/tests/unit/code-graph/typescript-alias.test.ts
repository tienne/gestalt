import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import ts from 'typescript';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { logger } from '#core/core/logger.js';
import { isTypeOnlyImport, typescriptPlugin } from '#code-graph/code-graph/plugins/typescript.js';
import {
  clearAliasCache,
  resolveAliasImport,
} from '#code-graph/code-graph/plugins/typescript-alias.js';
import { EdgeKind, type CodeGraphEdge } from '#code-graph/code-graph/types.js';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, readdirSync: vi.fn(actual.readdirSync) };
});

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
  clearAliasCache(root);
});

afterEach(() => {
  vi.restoreAllMocks();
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

describe('tsconfig를 찾아 올라가는 범위', () => {
  it('자식 tsconfig가 paths: {}로 끄면 부모 별칭을 안 쓴다', () => {
    write('tsconfig.json', '{ "compilerOptions": { "paths": { "@app/*": ["./src/*"] } } }');
    write(
      'pkg/tsconfig.json',
      '{ "extends": "../tsconfig.json", "compilerOptions": { "paths": {} } }',
    );
    write('src/util.ts', 'export {};\n');

    expect(resolveAliasImport('@app/util', join(root, 'pkg/main.ts'))).toBeUndefined();
  });

  it('paths 키가 없는 자식 tsconfig 아래에서는 부모 별칭을 쓴다', () => {
    write('tsconfig.json', '{ "compilerOptions": { "paths": { "@app/*": ["./src/*"] } } }');
    write('tests/tsconfig.json', '{ "compilerOptions": { "strict": true } }');
    const util = write('src/util.ts', 'export {};\n');

    expect(resolveAliasImport('@app/util', join(root, 'tests/main.test.ts'))).toBe(util);
  });

  it('baseUrl만 있으면 비상대 import를 baseUrl 기준으로 푼다', () => {
    write('tsconfig.json', '{ "compilerOptions": { "baseUrl": "./src" } }');
    const util = write('src/lib/util.ts', 'export {};\n');

    expect(resolveAliasImport('lib/util', join(root, 'src/main.ts'))).toBe(util);
    expect(resolveAliasImport('react', join(root, 'src/main.ts'))).toBeUndefined();
  });

  it('files: []와 references만 둔 설정은 paths가 있는 참조 설정을 쓴다', () => {
    write('tsconfig.json', '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }');
    write('tsconfig.app.json', '{ "compilerOptions": { "paths": { "~/*": ["./src/*"] } } }');
    const util = write('src/util.ts', 'export {};\n');

    expect(resolveAliasImport('~/util', join(root, 'src/main.ts'))).toBe(util);
  });

  it('한 단계짜리 비상대 import도 baseUrl 기준으로 푼다', () => {
    write('tsconfig.json', '{ "compilerOptions": { "baseUrl": "./src" } }');
    const util = write('src/util.ts', 'export {};\n');

    expect(resolveAliasImport('util', join(root, 'src/main.ts'))).toBe(util);
  });

  it('이름이 ..로 시작하는 레포 안 파일은 레포 밖으로 보지 않는다', () => {
    write('tsconfig.json', '{ "compilerOptions": { "paths": { "@d/*": ["./*"] } } }');
    const dotted = write('..foo.ts', 'export {};\n');

    expect(resolveAliasImport('@d/..foo', join(root, 'main.ts'))).toBe(dotted);
  });
});

describe('레포 루트 경계', () => {
  it('레포 루트 위의 tsconfig paths는 보지 않는다', () => {
    write('tsconfig.json', '{ "compilerOptions": { "paths": { "@up/*": ["./inner/src/*"] } } }');
    const util = write('inner/src/u.ts', 'export {};\n');
    const from = join(root, 'inner/src/main.ts');

    clearAliasCache(join(root, 'inner'));
    expect(resolveAliasImport('@up/u', from)).toBeUndefined();

    clearAliasCache(root);
    expect(resolveAliasImport('@up/u', from)).toBe(util);
  });

  it('레포 루트 위의 package.json imports는 보지 않는다', () => {
    write('package.json', JSON.stringify({ imports: { '#u': './inner/src/u.ts' } }));
    const util = write('inner/src/u.ts', 'export {};\n');
    const from = join(root, 'inner/src/main.ts');

    clearAliasCache(join(root, 'inner'));
    expect(resolveAliasImport('#u', from)).toBeUndefined();

    clearAliasCache(root);
    expect(resolveAliasImport('#u', from)).toBe(util);
  });

  it('레포 루트 밖을 가리키는 references는 따라가지 않는다', () => {
    write('tsconfig.app.json', '{ "compilerOptions": { "paths": { "~/*": ["./inner/src/*"] } } }');
    write(
      'inner/tsconfig.json',
      '{ "files": [], "references": [{ "path": "../tsconfig.app.json" }] }',
    );
    write('inner/src/util.ts', 'export {};\n');

    clearAliasCache(join(root, 'inner'));
    expect(resolveAliasImport('~/util', join(root, 'inner/src/main.ts'))).toBeUndefined();
  });
});

describe('별칭 키와 대상 고르기', () => {
  it('겹치는 paths 키는 접두가 가장 긴 키를 쓴다', () => {
    write(
      'tsconfig.json',
      '{ "compilerOptions": { "paths": { "@/*": ["./a/*"], "@/lib/*": ["./b/*"] } } }',
    );
    write('a/lib/x.ts', 'export {};\n');
    const b = write('b/x.ts', 'export {};\n');

    expect(resolveAliasImport('@/lib/x', join(root, 'main.ts'))).toBe(b);
  });

  it('paths 대상 배열은 첫 대상이 없으면 다음 대상을 본다', () => {
    write(
      'tsconfig.json',
      '{ "compilerOptions": { "paths": { "@app/*": ["./gen/*", "./src/*"] } } }',
    );
    const util = write('src/util.ts', 'export {};\n');

    expect(resolveAliasImport('@app/util', join(root, 'main.ts'))).toBe(util);
  });

  it('.js, .jsx, .mjs 확장자를 소스 확장자로 바꿔 찾는다', () => {
    write('tsconfig.json', '{ "compilerOptions": { "paths": { "@app/*": ["./src/*"] } } }');
    const a = write('src/a.tsx', 'export {};\n');
    const b = write('src/b.tsx', 'export {};\n');
    const c = write('src/c.mts', 'export {};\n');
    const from = join(root, 'main.ts');

    expect(resolveAliasImport('@app/a.js', from)).toBe(a);
    expect(resolveAliasImport('@app/b.jsx', from)).toBe(b);
    expect(resolveAliasImport('@app/c.mjs', from)).toBe(c);
  });

  it('imports 조건 대상이 파일로 안 풀리면 다음 조건을 본다', () => {
    write(
      'package.json',
      JSON.stringify({
        imports: { '#util': { types: './dist/util.d.ts', default: './src/util.ts' } },
      }),
    );
    const util = write('src/util.ts', 'export {};\n');

    expect(resolveAliasImport('#util', join(root, 'src/main.ts'))).toBe(util);
  });
});

describe('별칭 캐시', () => {
  it('설정을 바꿔도 캐시를 비우기 전에는 옛 결과를, 비운 뒤에는 새 결과를 낸다', () => {
    write('tsconfig.json', '{ "compilerOptions": { "paths": { "@app/*": ["./a/*"] } } }');
    const a = write('a/x.ts', 'export {};\n');
    const b = write('b/x.ts', 'export {};\n');
    const from = join(root, 'main.ts');
    expect(resolveAliasImport('@app/x', from)).toBe(a);

    write('tsconfig.json', '{ "compilerOptions": { "paths": { "@app/*": ["./b/*"] } } }');
    expect(resolveAliasImport('@app/x', from)).toBe(a);

    clearAliasCache(root);
    expect(resolveAliasImport('@app/x', from)).toBe(b);
  });

  it('레포 루트를 정하기 전에는 풀릴 별칭도 undefined다', async () => {
    write('tsconfig.json', '{ "compilerOptions": { "paths": { "@app/*": ["./src/*"] } } }');
    const util = write('src/util.ts', 'export {};\n');
    const from = join(root, 'main.ts');
    vi.resetModules();
    const fresh = await import('#code-graph/code-graph/plugins/typescript-alias.js');

    expect(fresh.resolveAliasImport('@app/util', from)).toBeUndefined();
    fresh.clearAliasCache(root);
    expect(fresh.resolveAliasImport('@app/util', from)).toBe(util);
  });
});

describe('깨지거나 악의적인 설정', () => {
  it('자기 자신을 references에 넣어도 바로 끝나고 imports로 넘어간다', { timeout: 2000 }, () => {
    write('tsconfig.json', '{ "files": [], "references": [{ "path": "./tsconfig.json" }] }');
    write('package.json', JSON.stringify({ imports: { '#u': './src/u.ts' } }));
    const u = write('src/u.ts', 'export {};\n');

    expect(resolveAliasImport('#u', join(root, 'src/main.ts'))).toBe(u);
  });

  it('서로 참조하는 references를 건너 다음 참조 설정을 쓴다', { timeout: 2000 }, () => {
    write(
      'tsconfig.json',
      '{ "files": [], "references": [{ "path": "./a.json" }, { "path": "./c.json" }] }',
    );
    write('a.json', '{ "files": [], "references": [{ "path": "./b.json" }] }');
    write('b.json', '{ "files": [], "references": [{ "path": "./a.json" }] }');
    write('c.json', '{ "compilerOptions": { "paths": { "~/*": ["./src/*"] } } }');
    const util = write('src/util.ts', 'export {};\n');

    expect(resolveAliasImport('~/util', join(root, 'src/main.ts'))).toBe(util);
  });

  it('extends 순환의 결과는 어느 쪽을 먼저 읽어도 같다', () => {
    write(
      'a.json',
      '{ "extends": "./b.json", "compilerOptions": { "paths": { "@a/*": ["./src/*"] } } }',
    );
    write('b.json', '{ "extends": "./a.json" }');
    write('x/tsconfig.json', '{ "extends": "../a.json" }');
    write('y/tsconfig.json', '{ "extends": "../b.json" }');
    const util = write('src/util.ts', 'export {};\n');
    const fromY = join(root, 'y/main.ts');

    const yOnly = resolveAliasImport('@a/util', fromY);
    clearAliasCache(root);
    resolveAliasImport('@a/util', join(root, 'x/main.ts'));
    const yAfterX = resolveAliasImport('@a/util', fromY);

    expect(yOnly).toBe(util);
    expect(yAfterX).toBe(yOnly);
  });

  it('설정을 너무 많이 읽어야 하면 멈추고 경고를 한 번 남긴다', () => {
    const warn = vi.spyOn(logger, 'warn');
    const refs = Array.from({ length: 70 }, (_, i) => ({ path: `./r${i}.json` }));
    write('tsconfig.json', JSON.stringify({ files: [], references: refs }));
    for (let i = 0; i < 69; i++) write(`r${i}.json`, '{}');
    write('r69.json', '{ "compilerOptions": { "paths": { "@r/*": ["./src/*"] } } }');
    const util = write('src/util.ts', 'export {};\n');

    expect(resolveAliasImport('@r/util', join(root, 'src/main.ts'))).toBeUndefined();
    // 제한에 걸린 조회는 캐시하지 않아 다음 조회가 이어서 읽고 푼다
    expect(resolveAliasImport('@r/util', join(root, 'src/main.ts'))).toBe(util);
    // 다른 설정에서 또 제한에 걸려도 경고는 빌드마다 한 번이다
    const otherRefs = Array.from({ length: 70 }, (_, i) => ({ path: `./q${i}.json` }));
    write('other/tsconfig.json', JSON.stringify({ files: [], references: otherRefs }));
    for (let i = 0; i < 70; i++) write(`other/q${i}.json`, '{}');
    expect(resolveAliasImport('@r/util', join(root, 'other/main.ts'))).toBeUndefined();
    const limitWarns = warn.mock.calls.filter(
      ([event]) => event === 'code_graph.tsconfig_load_limit',
    );
    expect(limitWarns).toHaveLength(1);
  });

  it('제한에 걸린 조회는 상위 tsconfig의 별칭으로 넘어가지 않는다', () => {
    write('tsconfig.json', '{ "compilerOptions": { "paths": { "@r/*": ["./wrong/*"] } } }');
    const wrong = write('wrong/util.ts', 'export {};\n');
    const refs = Array.from({ length: 70 }, (_, i) => ({ path: `./r${i}.json` }));
    write('sub/tsconfig.json', JSON.stringify({ files: [], references: refs }));
    for (let i = 0; i < 69; i++) write(`sub/r${i}.json`, '{}');
    write('sub/r69.json', '{ "compilerOptions": { "paths": { "@r/*": ["./src/*"] } } }');
    write('sub/src/util.ts', 'export {};\n');

    expect(resolveAliasImport('@r/util', join(root, 'main.ts'))).toBe(wrong);
    expect(resolveAliasImport('@r/util', join(root, 'sub/src/main.ts'))).toBeUndefined();
  });

  it('읽기 제한은 조회마다 새로 센다', () => {
    const warn = vi.spyOn(logger, 'warn');
    const refs = Array.from({ length: 40 }, (_, i) => ({ path: `./r${i}.json` }));
    for (const pkg of ['a', 'b']) {
      write(`${pkg}/tsconfig.json`, JSON.stringify({ files: [], references: refs }));
      for (let i = 0; i < 39; i++) write(`${pkg}/r${i}.json`, '{}');
      write(`${pkg}/r39.json`, '{ "compilerOptions": { "paths": { "@r/*": ["./src/*"] } } }');
    }
    const a = write('a/src/util.ts', 'export {};\n');
    const b = write('b/src/util.ts', 'export {};\n');

    expect(resolveAliasImport('@r/util', join(root, 'a/src/main.ts'))).toBe(a);
    expect(resolveAliasImport('@r/util', join(root, 'b/src/main.ts'))).toBe(b);
    const limitWarns = warn.mock.calls.filter(
      ([event]) => event === 'code_graph.tsconfig_load_limit',
    );
    expect(limitWarns).toHaveLength(0);
  });

  it('설정끼리 전부 extends해도 바로 끝난다', { timeout: 2000 }, () => {
    const n = 12;
    for (let i = 0; i < n; i++) {
      const parents = Array.from({ length: n }, (_, j) => `./c${j}.json`).filter((_, j) => j !== i);
      const paths = i === 0 ? { compilerOptions: { paths: { '@c/*': ['./src/*'] } } } : {};
      write(`c${i}.json`, JSON.stringify({ extends: parents, ...paths }));
    }
    write('tsconfig.json', '{ "extends": "./c0.json" }');
    const util = write('src/util.ts', 'export {};\n');

    expect(resolveAliasImport('@c/util', join(root, 'main.ts'))).toBe(util);
  });

  it('깊이 제한에 걸린 설정도 얕은 경로로 다시 만나면 끝까지 읽는다', () => {
    write('tsconfig.json', '{ "extends": ["./b1.json", "./x.json"] }');
    for (let i = 1; i < 7; i++) write(`b${i}.json`, `{ "extends": "./b${i + 1}.json" }`);
    write('b7.json', '{ "extends": "./x.json" }');
    write('x.json', '{ "extends": "./p.json" }');
    write('p.json', '{ "compilerOptions": { "paths": { "@p/*": ["./src/*"] } } }');
    const util = write('src/util.ts', 'export {};\n');

    expect(resolveAliasImport('@p/util', join(root, 'main.ts'))).toBe(util);
  });

  it('자기 자신을 여러 번 extends해도 바로 끝난다', { timeout: 2000 }, () => {
    write(
      'tsconfig.json',
      JSON.stringify({
        extends: Array.from({ length: 10 }, () => './tsconfig.json'),
        compilerOptions: { paths: { '@app/*': ['./src/*'] } },
      }),
    );
    const util = write('src/util.ts', 'export {};\n');

    expect(resolveAliasImport('@app/util', join(root, 'main.ts'))).toBe(util);
  });

  it('서로 extends하는 순환도 바로 끝난다', { timeout: 2000 }, () => {
    write(
      'a.json',
      '{ "extends": "./b.json", "compilerOptions": { "paths": { "@a/*": ["./src/*"] } } }',
    );
    write('b.json', '{ "extends": "./a.json" }');
    write('tsconfig.json', '{ "extends": "./a.json" }');
    const util = write('src/util.ts', 'export {};\n');

    expect(resolveAliasImport('@a/util', join(root, 'main.ts'))).toBe(util);
  });

  it('extends 배열이 같은 부모로 모이면 뒤 항목이 앞을 덮는다', () => {
    write('base.json', '{ "compilerOptions": { "baseUrl": "." } }');
    write(
      'b.json',
      '{ "extends": "./base.json", "compilerOptions": { "paths": { "@x/*": ["./b/*"] } } }',
    );
    write(
      'c.json',
      '{ "extends": "./base.json", "compilerOptions": { "paths": { "@x/*": ["./c/*"] } } }',
    );
    write('tsconfig.json', '{ "extends": ["./b.json", "./c.json"] }');
    write('b/y.ts', 'export {};\n');
    const c = write('c/y.ts', 'export {};\n');

    expect(resolveAliasImport('@x/y', join(root, 'main.ts'))).toBe(c);
  });

  it('paths 값이 배열이 아니어도 던지지 않고 다른 엣지는 남긴다', () => {
    write('tsconfig.json', '{ "compilerOptions": { "paths": { "@x/*": 5, "@s/*": "./src/*" } } }');
    write('src/util.ts', 'export {};\n');
    const main = join(root, 'main.ts');

    expect(resolveAliasImport('@x/util', main)).toBeUndefined();
    expect(resolveAliasImport('@s/util', main)).toBeUndefined();
    const edges = importEdges(main, "import '@x/util';\nimport { a } from './a.js';\n");
    expect(targetsOf(edges)).toEqual([join(root, 'a.ts')]);
  });

  it('깨진 JSON 설정은 별칭 없음으로 본다', () => {
    write('tsconfig.json', '{ "compilerOptions": { "paths": ');
    write('package.json', '{ "imports": ');
    expect(resolveAliasImport('#lib/a', join(root, 'main.ts'))).toBeUndefined();
  });

  it('레포 밖으로 풀리는 paths와 imports는 엣지를 만들지 않는다', () => {
    const outside = resolve(root, '..', `outside-${randomUUID()}`);
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'secret.ts'), 'export {};\n');
    const rel = `../${outside.split('/').pop()!}`;
    try {
      write(
        'tsconfig.json',
        JSON.stringify({ compilerOptions: { paths: { '@out/*': [`${rel}/*`] } } }),
      );
      write('package.json', JSON.stringify({ imports: { '#lib/*': './lib/*' } }));
      write('lib/a.ts', 'export {};\n');
      const from = join(root, 'main.ts');

      expect(resolveAliasImport('@out/secret', from)).toBeUndefined();
      expect(resolveAliasImport(`#lib/../${rel}/secret`, from)).toBeUndefined();
      expect(resolveAliasImport('#lib/./a', from)).toBeUndefined();
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('레포 밖이나 node_modules를 가리키는 별칭은 그 디렉토리를 읽지 않는다', () => {
    const outside = resolve(root, '..', `outside-${randomUUID()}`);
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'secret.ts'), 'export {};\n');
    const rel = `../${outside.split('/').pop()!}`;
    try {
      write(
        'tsconfig.json',
        JSON.stringify({
          compilerOptions: {
            paths: { '@out/*': [`${rel}/*`], '@nm/*': ['./node_modules/pkg/*'] },
          },
        }),
      );
      write('node_modules/pkg/a.ts', 'export {};\n');
      const from = join(root, 'main.ts');
      vi.mocked(fs.readdirSync).mockClear();

      expect(resolveAliasImport('@out/secret', from)).toBeUndefined();
      expect(resolveAliasImport('@nm/a', from)).toBeUndefined();
      const readDirs = vi.mocked(fs.readdirSync).mock.calls.map(([dir]) => String(dir));
      expect(readDirs.filter((d) => !d.startsWith(root) || d.includes('node_modules'))).toEqual([]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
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

  // 설치된 TS 버전과 상관없이 두 모양을 다 보는지 확인하려고 노드를 직접 만든다
  function fakeImport(clause: Record<string, unknown>): ts.ImportDeclaration {
    return {
      importClause: {
        namedBindings: { kind: ts.SyntaxKind.NamedImports, elements: [{ isTypeOnly: false }] },
        ...clause,
      },
    } as unknown as ts.ImportDeclaration;
  }

  it('TS 5.8 모양(isTypeOnly만 있음)의 import type을 알아본다', () => {
    expect(isTypeOnlyImport(fakeImport({ isTypeOnly: true }))).toBe(true);
    expect(isTypeOnlyImport(fakeImport({ isTypeOnly: false }))).toBe(false);
  });

  it('phaseModifier만 type으로 채운 import도 알아본다', () => {
    expect(
      isTypeOnlyImport(fakeImport({ isTypeOnly: false, phaseModifier: ts.SyntaxKind.TypeKeyword })),
    ).toBe(true);
  });
});
