import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Extractor } from '#code-graph/structure/extractor.js';
import { genericExtractors } from '#code-graph/structure/families/generic.js';
import { countLines, LANGUAGES, languageOf } from '#code-graph/structure/families/generic-stats.js';
import {
  decodeScipIndex,
  scipToGraph,
  stripSymbolVersion,
} from '#code-graph/structure/families/generic-scip.js';
import { extractAt } from '#code-graph/structure/runner.js';
import { parseDocument } from '#code-graph/structure/serialize.js';
import type { StructureDocument } from '#code-graph/structure/types.js';
import { expectFixtureMatches, extractFixture } from '../../../helpers/structure-fixture.js';

function extractor(id: string): Extractor {
  const ex = genericExtractors.find((e) => e.id === id);
  if (!ex) throw new Error(`${id} 추출기가 없습니다`);
  return ex;
}

async function doc(id: string, options?: Record<string, unknown>): Promise<StructureDocument> {
  return parseDocument(await extractFixture(extractor(id), options ? { options } : undefined));
}

const ids = (d: StructureDocument) => d.items.map((i) => i.id);
const attrs = (d: StructureDocument, id: string) => d.items.find((i) => i.id === id)?.attributes;

describe('범용 묶음', () => {
  it.each(genericExtractors.map((e) => [e.id, e] as const))(
    '%s fixture 출력이 기대 JSON과 같다',
    async (_id, ex) => {
      await expectFixtureMatches(ex);
    },
  );

  it('레포 전체를 세는 둘은 켤 때만 돌고 명령을 받는 둘은 설정이 있어야 돈다', () => {
    for (const id of ['repository-map', 'code-statistics']) {
      expect(extractor(id).isConfigured?.({})).toBe(false);
      expect(extractor(id).isConfigured?.({ enabled: true })).toBe(true);
      expect(extractor(id).isConfigured?.({ include: ['src/**'] })).toBe(true);
    }
    const cmd = extractor('command-output');
    expect(cmd.riskTier).toBe('toolchain');
    expect(cmd.isConfigured?.({})).toBe(false);
    expect(cmd.toolchainCommand?.({ commands: [{ id: 'v', command: ['node', '-v'] }] })).toBe(
      'node',
    );
    const scip = extractor('scip-file-references');
    expect(scip.isConfigured?.({})).toBe(false);
    expect(scip.executesToolchain?.({ index: 'index.scip' })).toBe(false);
    expect(scip.executesToolchain?.({ indexer: ['scip-typescript', 'index'] })).toBe(true);
    expect(scip.toolchainCommand?.({ indexer: ['scip-typescript', 'index'] })).toBe(
      'scip-typescript',
    );
    expect(extractor('renderer-scenarios').riskTier).toBe('read-only');
  });

  describe('repository-map', () => {
    it('폴더를 directory로, 파일을 크기와 줄 수와 함께 file로 잇는다', async () => {
      const d = await doc('repository-map');
      expect(attrs(d, 'file:src/lib/math.ts')).toMatchObject({ lines: 3, size: 70 });
      expect(d.relations.map((r) => r.id)).toContain(
        'contains(directory:src -> directory:src/lib)',
      );
      expect(ids(d)).not.toContain('directory:.');
    });

    it('include로 좁히면 그 밖 파일은 빠진다', async () => {
      const d = await doc('repository-map', { include: ['docs/**'] });
      expect(ids(d)).toEqual(['directory:docs', 'file:docs/guide.md']);
    });
  });

  describe('code-statistics', () => {
    it('기본 제외와 테스트 분류를 따르고 languages로 확장자를 더한다', async () => {
      const d = await doc('code-statistics');
      expect(ids(d)).toEqual([
        'language:Markdown',
        'language:Python',
        'language:TypeScript',
        'language:YAML',
      ]);
      expect(attrs(d, 'language:TypeScript')).toMatchObject({ files: 3, testFiles: 1 });
      expect(ids(d)).not.toContain('language:JavaScript');
    });

    it('defaultExcludes를 끄면 vendor도 센다', async () => {
      const d = await doc('code-statistics', { enabled: true, defaultExcludes: false });
      expect(ids(d)).toContain('language:JavaScript');
    });

    it('모르는 언어 이름은 오류다', async () => {
      await expect(
        doc('code-statistics', { enabled: true, languages: { x: 'Nope' } }),
      ).rejects.toThrow('모르는 언어');
    });

    it('줄마다 코드, 주석, 빈 줄 중 하나로 센다', () => {
      const ts = LANGUAGES['TypeScript']!;
      expect(countLines('a();\n\n// c\n/* x\n y */ b();\n', ts)).toEqual({
        code: 2,
        comment: 2,
        blank: 1,
      });
      expect(countLines('"""doc\nmore\n"""\nx = 1\n', LANGUAGES['Python']!)).toEqual({
        code: 1,
        comment: 3,
        blank: 0,
      });
      expect(languageOf('a/Dockerfile')).toBe('Dockerfile');
      expect(languageOf('a/b.TSX')).toBe('TSX');
      expect(languageOf('a/.env')).toBeUndefined();
    });
  });

  describe('renderer-scenarios', () => {
    it('문서가 시나리오를 담고 before와 after 쌍은 바뀐 개수를 남긴다', async () => {
      const d = await doc('renderer-scenarios');
      const swap = attrs(d, 'scenario:renderers/graph/scenarios.json#swap-dependency');
      expect(swap).toMatchObject({ changes: 4, extractor: 'workspace-dependencies' });
      expect(d.relations.map((r) => r.id)).toContain(
        'contains(scenarios:renderers/graph/scenarios.json -> scenario:renderers/graph/scenarios.json#two-packages)',
      );
    });

    it.each([
      ['모르는 필드', { id: 'a', title: 'a', renderer: 'graph', extraction: 'x.json', extra: 1 }],
      ['절대 경로', { id: 'a', title: 'a', renderer: 'graph', extraction: '/etc/x.json' }],
      ['URL', { id: 'a', title: 'a', renderer: 'graph', extraction: 'https://x/y.json' }],
      ['레포 밖', { id: 'a', title: 'a', renderer: 'graph', extraction: '../../../../x.json' }],
      ['안전하지 않은 ID', { id: '../a', title: 'a', renderer: 'graph', extraction: 'x.json' }],
    ])('%s는 문서 경로를 붙여 오류로 남긴다', async (_label, scenario) => {
      const repo = mkdtempSync(join(tmpdir(), 'gestalt-scenarios-'));
      try {
        mkdirSync(join(repo, 'r'));
        writeFileSync(join(repo, 'r/x.json'), '{"schemaVersion":1,"extractor":"x","items":[]}');
        writeFileSync(join(repo, 'r/scenarios.json'), JSON.stringify({ scenarios: [scenario] }));
        const { report } = await extractAt(repo, { extractors: [extractor('renderer-scenarios')] });
        expect(report.errors.map((e) => e.message).join('\n')).toContain('r/scenarios.json');
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    });
  });

  describe('renderer-scenarios 기본 제외', () => {
    it('테스트 fixture 아래 시나리오는 기본으로 빼고 exclude를 덮어쓰면 읽는다', async () => {
      const repo = mkdtempSync(join(tmpdir(), 'gestalt-scenarios-'));
      try {
        const dir = join(repo, 'tests/fixtures/r');
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'x.json'), '{"schemaVersion":1,"extractor":"x","items":[]}');
        writeFileSync(
          join(dir, 'scenarios.json'),
          JSON.stringify({
            scenarios: [{ id: 'a', title: 'a', renderer: 'graph', extraction: 'x.json' }],
          }),
        );
        const ex = extractor('renderer-scenarios');
        const plain = await extractAt(repo, { extractors: [ex] });
        expect(plain.report.notApplicable).toContain('renderer-scenarios');

        const opted = await extractAt(repo, {
          extractors: [ex],
          overrides: { 'renderer-scenarios': { exclude: ['**/node_modules/**'] } },
        });
        expect(opted.documents[0]?.items.map((i) => i.id)).toContain(
          'scenario:tests/fixtures/r/scenarios.json#a',
        );
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    });
  });

  describe('scip-file-references', () => {
    it('참조하는 파일에서 정의한 파일로 잇고 버전은 기호에서 뗀다', async () => {
      const d = await doc('scip-file-references');
      const rel = d.relations.find(
        (r) => r.id === 'references(file:src/main.ts -> file:src/util.ts)',
      );
      expect(rel?.attributes).toMatchObject({ references: 2, symbolCount: 1 });
      expect(JSON.stringify(d)).not.toContain('1.0.0');
      expect(
        stripSymbolVersion('scip-typescript npm typescript 5.4.2 lib/`lib.es5.d.ts`/String#'),
      ).toBe('scip-typescript npm typescript lib/`lib.es5.d.ts`/String#');
      expect(stripSymbolVersion('local 3')).toBe('local 3');
    });

    it('이 시점에 없는 파일을 가리키는 색인은 낡은 색인으로 보고 던진다', () => {
      const docs = [{ relativePath: 'src/gone.ts', occurrences: [] }];
      expect(() => scipToGraph(docs, '.', new Set(['src/a.ts']))).toThrow('낡은 색인');
    });

    it('끊긴 색인은 던진다', () => {
      expect(() => decodeScipIndex(Uint8Array.from([0x12, 0x05, 0x0a]))).toThrow('끊겼습니다');
    });
  });
});
