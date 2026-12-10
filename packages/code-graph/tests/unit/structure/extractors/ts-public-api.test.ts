import { afterEach, describe, expect, it } from 'vitest';
import { checkDeterminismAt } from '#code-graph/structure/determinism.js';
import { diffStructure } from '#code-graph/structure/diff.js';
import { tsPublicApiExtractor } from '#code-graph/structure/extractors/ts-public-api.js';
import { extractAt } from '#code-graph/structure/runner.js';
import { parseDocument } from '#code-graph/structure/serialize.js';
import type { StructureDocument } from '#code-graph/structure/types.js';
import {
  expectFixtureMatches,
  extractFixture,
  fixtureDeterminism,
  fixtureRepo,
} from '../../../helpers/structure-fixture.js';
import { cleanupTempRepos, makeTempRepo, writeFiles } from '../../../helpers/structure-repo.js';

afterEach(cleanupTempRepos);

async function fixtureDoc(): Promise<StructureDocument> {
  return parseDocument(await extractFixture(tsPublicApiExtractor));
}

function attrs(doc: StructureDocument, id: string): Record<string, unknown> | undefined {
  return doc.items.find((i) => i.id === id)?.attributes as Record<string, unknown> | undefined;
}

describe('ts-public-api 추출기', () => {
  it('fixture 출력이 기대 JSON과 같다', async () => {
    await expectFixtureMatches(tsPublicApiExtractor);
  });

  it('exports 맵의 진입점을 소스 파일로 옮기고 와일드카드는 뺀다', async () => {
    const doc = await fixtureDoc();
    const entries = doc.items
      .filter((i) => i.kind === 'ts-entry')
      .map((i) => `${i.name} ${i.path}`);
    expect(entries).toEqual([
      '@acme/app packages/app/src/index.ts',
      '@acme/lib packages/lib/src/index.ts',
      '@acme/lib/math packages/lib/src/math.ts',
      'acme-root src/index.ts',
    ]);
  });

  it('함수 오버로드는 구현 시그니처를 빼고 합친다', async () => {
    const add = attrs(await fixtureDoc(), 'ts-export:@acme/lib#add');
    expect(add).toEqual({
      kind: 'function',
      signature:
        'function add(a: number, b: number): number ; function add(a: string, b: string): string',
    });
  });

  it('클래스는 private 멤버와 본문, 초깃값을 뺀다', async () => {
    const counter = attrs(await fixtureDoc(), 'ts-export:@acme/lib#Counter');
    expect(counter?.['signature']).not.toMatch(/secret|hidden|this\.count/);
    expect(counter?.['signature']).toContain('increment(by = 1): number');
  });

  it('export *는 명시 내보내기에 밀리고 default를 안 넘긴다', async () => {
    const doc = await fixtureDoc();
    expect(attrs(doc, 'ts-export:@acme/lib#add')?.['kind']).toBe('function');
    expect(attrs(doc, 'ts-export:@acme/lib#fromStar')).toBeDefined();
    expect(attrs(doc, 'ts-export:@acme/lib#default')).toBeUndefined();
  });

  it('워크스페이스 패키지를 거친 re-export와 레포 밖 모듈을 가른다', async () => {
    const doc = await fixtureDoc();
    expect(attrs(doc, 'ts-export:acme-root#add')?.['kind']).toBe('function');
    expect(attrs(doc, 'ts-export:acme-root#default')?.['signature']).toContain('startApp');
    expect(attrs(doc, 'ts-export:@acme/lib#read')).toEqual({
      kind: 're-export',
      signature: "readFile from 'node:fs'",
    });
  });

  it('구현만 바꾸면 비교 결과가 비고 시그니처를 바꾸면 수정으로 나온다', async () => {
    const files = {
      'package.json': JSON.stringify({ name: 'solo', main: './dist/index.js' }),
      'src/index.ts': 'export function f(a: number): number {\n  return a;\n}\n',
    };
    const root = makeTempRepo(files);
    const run = async () =>
      (await extractAt(root, { extractors: [tsPublicApiExtractor] })).documents[0]!;
    const before = await run();

    writeFiles(root, {
      'src/index.ts': '// 주석\nexport function f(a: number): number {\n  return a * 2;\n}\n',
    });
    expect(diffStructure(before, await run()).modified).toEqual([]);

    writeFiles(root, {
      'src/index.ts': 'export function f(a: string): number {\n  return 1;\n}\n',
    });
    const diff = diffStructure(before, await run());
    expect(diff.modified.map((c) => c.id)).toEqual(['ts-export:solo#f']);
  });

  it('인터페이스와 객체 타입 별칭의 필드를 선택 여부와 함께 따로 담는다', async () => {
    const doc = await fixtureDoc();
    expect(attrs(doc, 'ts-export:@acme/lib#Circle')).toEqual({
      kind: 'interface',
      signature: 'interface Circle { }',
    });
    expect(attrs(doc, 'ts-field:@acme/lib#Circle#label')).toEqual({
      kind: 'property',
      optional: true,
      readonly: false,
      signature: 'label?: string',
    });
    expect(attrs(doc, 'ts-field:@acme/lib#Circle#kind')?.['readonly']).toBe(true);
    expect(attrs(doc, 'ts-field:@acme/lib#Circle#area')?.['kind']).toBe('method');
    expect(attrs(doc, 'ts-field:@acme/lib#Point#z')?.['optional']).toBe(true);
    // 병합 선언의 필드는 한 인터페이스로 모인다
    expect(attrs(doc, 'ts-field:@acme/lib#Options#retries')?.['optional']).toBe(false);
    expect(attrs(doc, 'ts-field:@acme/lib#Options#verbose')?.['optional']).toBe(true);
    // 유니온 같은 별칭은 필드로 안 나눈다
    expect(attrs(doc, 'ts-export:@acme/lib#Shape')?.['signature']).toBe(
      'type Shape = Circle | Square',
    );
    expect(doc.relations.map((r) => r.id)).toContain(
      'has-field(ts-export:@acme/lib#Circle -> ts-field:@acme/lib#Circle#label)',
    );
  });

  it('필드를 더하면 인터페이스 수정이 아니라 필드 추가로 나온다', async () => {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'solo', main: './dist/index.js' }),
      'src/index.ts': 'export interface Opts {\n  a: string;\n}\n',
    });
    const run = async () =>
      (await extractAt(root, { extractors: [tsPublicApiExtractor] })).documents[0]!;
    const before = await run();
    writeFiles(root, {
      'src/index.ts': 'export interface Opts {\n  a: string;\n  b?: number;\n}\n',
    });
    const diff = diffStructure(before, await run());
    expect(diff.modified).toEqual([]);
    expect(diff.added.map((i) => i.id)).toEqual(['ts-field:solo#Opts#b']);
  });

  it('determinism check를 통과한다', async () => {
    const [report] = await fixtureDeterminism([tsPublicApiExtractor]);
    expect(report!.ok).toBe(true);
  });
});

describe('ts-public-api의 Nx 라이브러리 진입점', () => {
  it('package.json 없는 라이브러리를 tsconfig paths와 project.json으로 찾는다', async () => {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ name: 'acme', private: true }),
      'tsconfig.base.json': `{
        // Nx가 만드는 꼴. 주석과 끝 쉼표를 받는다
        "compilerOptions": {
          "baseUrl": ".",
          "paths": {
            "@acme/util": ["libs/util/src/index.ts"],
            "@acme/ui": ["libs/ui/src/index.ts"],
            "@acme/*": ["libs/*/src/index.ts"],
          },
        },
      }`,
      'libs/util/project.json': JSON.stringify({
        name: 'util',
        projectType: 'library',
        sourceRoot: 'libs/util/src',
      }),
      'libs/util/src/index.ts': "export * from './lib/format';\n",
      'libs/util/src/lib/format.ts':
        'export function format(v: number): string {\n  return String(v);\n}\n',
      'libs/ui/src/index.ts':
        "export { format as fmt } from '@acme/util';\nexport const Button = 'button';\n",
      'libs/data/project.json': JSON.stringify({ name: 'data', projectType: 'library' }),
      'libs/data/src/index.ts': 'export type Row = { id: string };\n',
      'apps/web/project.json': JSON.stringify({ name: 'web', projectType: 'application' }),
      'apps/web/src/index.ts': 'export const app = 1;\n',
    });
    const { documents, report } = await extractAt(root, { extractors: [tsPublicApiExtractor] });
    expect(report.errors).toEqual([]);
    const doc = documents[0]!;
    const entries = doc.items.filter((i) => i.kind === 'ts-entry');
    expect(entries.map((e) => [e.name, e.attributes['via']])).toEqual([
      ['@acme/ui', 'tsconfig-paths'],
      ['@acme/util', 'tsconfig-paths'],
      ['data', 'project.json'],
    ]);
    const exports = doc.items.filter((i) => i.kind === 'ts-export').map((i) => i.name);
    expect(exports).toEqual(['@acme/ui#Button', '@acme/ui#fmt', '@acme/util#format', 'data#Row']);
    const fmt = doc.items.find((i) => i.name === '@acme/ui#fmt');
    expect(fmt?.path).toBe('libs/util/src/lib/format.ts');
  });
});

describe('ts-public-api의 Nx 워크스페이스 fixture', () => {
  const NX = 'ts-public-api-nx';

  it('fixture 출력이 기대 JSON과 같다', async () => {
    await expectFixtureMatches(tsPublicApiExtractor, undefined, NX);
  });

  it('workspace에 앱 하나만 있어도 paths와 project.json의 라이브러리를 전부 진입점으로 본다', async () => {
    const doc = parseDocument(await extractFixture(tsPublicApiExtractor, undefined, NX));
    const entries = doc.items.filter((i) => i.kind === 'ts-entry');
    expect(entries.map((e) => [e.name, e.attributes['via'], e.attributes['resolved']])).toEqual([
      ['@acme/api-client', 'tsconfig-paths', true],
      ['@acme/domain/auth', 'tsconfig-paths', true],
      ['@acme/domain/auth/mocks', 'tsconfig-paths', true],
      ['@acme/removed', 'tsconfig-paths', false],
      ['@acme/socket/definition', 'tsconfig-paths', true],
      ['@acme/ui', 'tsconfig-paths', true],
      ['legacy', 'project.json', true],
      ['socket', 'project.json', true],
    ]);
    const exports = doc.items.filter((i) => i.kind === 'ts-export').map((i) => i.name);
    expect(exports).toContain('@acme/domain/auth#RequestOptions');
    expect(exports).toContain('@acme/socket/definition#SocketMessage');
    expect(exports).toContain('@acme/ui#Button');
    expect(exports.some((n) => n.startsWith('@acme/app'))).toBe(false);
    expect(
      doc.items.find((i) => i.name === '@acme/ui#ButtonProps.disabled')?.attributes,
    ).toMatchObject({
      optional: true,
    });
  });

  it('determinism check를 통과한다', async () => {
    const report = await checkDeterminismAt(fixtureRepo(NX), {
      extractors: [tsPublicApiExtractor],
    });
    expect(report.ok).toBe(true);
  });
});
