import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { StructureDocument, StructureItem } from '#code-graph/structure/types.js';
import { compileComparisonRules } from '#code-graph/structure/comparison-rules.js';
import { diffStructure } from '#code-graph/structure/diff.js';
import {
  ALL_SCOPE_RENDERER_ID,
  BARS_RENDERER_ID,
  CHIPS_RENDERER_ID,
  DEFAULT_RENDERER_ID,
  ER_RENDERER_ID,
  POLICY_RENDERER_ID,
  TEXT_DIFF_RENDERER_ID,
  defaultRendererId,
  extractorRendererId,
  projectionFromDiff,
  projectionFromDocument,
  type ProjectionModel,
} from '#code-graph/structure/render/index.js';
import { docOf, draw, item, rel, texts } from './render-scale-helpers.js';

const FIXTURES = join(import.meta.dirname, '../../fixtures/structure');

function fixture(path: string): StructureDocument {
  return JSON.parse(
    readFileSync(join(FIXTURES, path, 'expected.json'), 'utf8'),
  ) as StructureDocument;
}

// 고칠 항목 하나의 속성을 바꾼 이전 문서. 지금 문서와 비교하면 그 항목이 수정으로 잡힌다
function changedFrom(
  after: StructureDocument,
  id: string,
  attributes: StructureItem['attributes'],
): StructureDocument {
  return {
    ...after,
    items: after.items.map((i) =>
      i.id === id ? { ...i, attributes: { ...i.attributes, ...attributes } } : i,
    ),
  };
}

function diffOf(
  before: StructureDocument,
  after: StructureDocument,
  family: string,
  scope: ProjectionModel['scope'],
) {
  const rules = compileComparisonRules(undefined, { [after.extractor]: family as never });
  return projectionFromDiff(diffStructure(before, after, rules), after, 'fx', scope);
}

function numbered(prefix: string, n: number): string {
  return Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`).join('\n');
}

describe('텍스트 diff 줄 상한', () => {
  const after = fixture('generic/command-output');
  const HEADS = ['$ node print.mjs summary', '$ node print.mjs version'];

  function withOutput(doc: StructureDocument, prefix: string, n: number): StructureDocument {
    return {
      ...doc,
      items: doc.items.map((i) => ({
        ...i,
        attributes: { ...i.attributes, output: numbered(prefix, n) },
      })),
    };
  }

  it.each(['all', 'review'] as const)(
    '바뀐 줄이 400개씩인 항목 둘을 다 그리고 넘친 줄은 개수만 적는다 (%s)',
    async (scope) => {
      const before = withOutput(after, 'old', 400);
      const now = withOutput(after, 'new', 400);
      const all = texts(await draw(diffOf(before, now, 'generic', scope), TEXT_DIFF_RENDERER_ID));
      expect(all).toEqual(expect.arrayContaining(HEADS));
      expect(all.some((x) => x.startsWith('… 지운 줄'))).toBe(true);
      expect(all.some((x) => x.startsWith('… 추가한 줄'))).toBe(true);
      expect(all.some((x) => x.includes('그리지 않았어요'))).toBe(false);
    },
  );

  it('지운 줄 201개와 추가한 줄 201개면 둘 다 일부를 보인다', async () => {
    const before = changedFrom(after, 'command:summary', { output: numbered('old', 201) });
    const now = changedFrom(after, 'command:summary', { output: numbered('new', 201) });
    const all = texts(await draw(diffOf(before, now, 'generic', 'all'), TEXT_DIFF_RENDERER_ID));
    expect(all).toEqual(expect.arrayContaining(['-', '+', 'old 1', 'new 1']));
    expect(all.some((x) => x.startsWith('… 지운 줄'))).toBe(true);
    expect(all.some((x) => x.startsWith('… 추가한 줄'))).toBe(true);
  });

  it('출력이 빈 항목도 그린다', async () => {
    const empty = changedFrom(after, 'command:summary', { output: '' });
    const all = texts(
      await draw(projectionFromDocument(empty, 'fx', 'all'), TEXT_DIFF_RENDERER_ID),
    );
    expect(all).toContain('출력 없음');
    const scene = await draw(diffOf(after, empty, 'generic', 'review'), TEXT_DIFF_RENDERER_ID);
    expect(texts(scene)).toContain('files: 3');
  });
});

describe('ER 열 한도', () => {
  // t0 ← t1 ← … 처럼 테이블마다 바로 앞 테이블을 참조하는 외래키 사슬
  function chain(n: number): StructureDocument {
    const items: StructureItem[] = [];
    const relations: ReturnType<typeof rel>[] = [];
    for (let i = 0; i < n; i++) {
      const table = `db-table:t${i}`;
      items.push({ ...item(table, 'db-table', { primaryKey: ['id'] }), name: `t${i}` });
      items.push(item(`db-column:t${i}#id`, 'db-column', { type: 'Int' }));
      relations.push(rel('has-column', table, `db-column:t${i}#id`));
      if (i > 0) {
        items.push(item(`db-column:t${i}#ref`, 'db-column', { type: 'Int' }));
        relations.push(rel('has-column', table, `db-column:t${i}#ref`));
        relations.push(rel('references', `db-column:t${i}#ref`, `db-table:t${i - 1}`));
      }
    }
    return docOf(items, relations, 'prisma-schema');
  }

  it.each([30, 800])('외래키 사슬 %i단도 폭 6000 안에 그린다', async (n) => {
    const scene = await draw(projectionFromDocument(chain(n), 'db', 'all'), ER_RENDERER_ID);
    expect(scene.width).toBeLessThanOrEqual(6000);
    expect(texts(scene)).toContain(`외래키 사슬이 깊어 테이블 ${n - 10}개를 마지막 열에 모았어요`);
  });
});

describe('추출기 id로 고르는 렌더러', () => {
  it('프로토타입 이름이나 모르는 id는 모델 모양으로 고른다', () => {
    for (const extractor of ['constructor', 'toString', '__proto__', 'unknown']) {
      expect(extractorRendererId(extractor)).toBeUndefined();
      expect(defaultRendererId({ scope: 'all', items: [], relations: [], extractor })).toBe(
        ALL_SCOPE_RENDERER_ID,
      );
      expect(defaultRendererId({ scope: 'review', items: [], relations: [], extractor })).toBe(
        DEFAULT_RENDERER_ID,
      );
    }
  });
});

describe('높이 한도를 넘는 항목', () => {
  const N = 400;
  const many = <T>(f: (i: number) => T) => Array.from({ length: N }, (_, i) => f(i));

  it('막대는 넘친 항목 수를 적는다', async () => {
    const doc = docOf(
      many((i) => ({ ...item(`language:L${i}`, 'language', { code: N - i, files: 1 }) })),
      [],
      'code-statistics',
    );
    const all = texts(await draw(projectionFromDocument(doc, 'fx', 'all'), BARS_RENDERER_ID));
    expect(all.some((x) => /^항목 \d+개는 그림이 너무 길어 그리지 않았어요$/.test(x))).toBe(true);
  });

  it('칩 카드는 넘친 카드 수를 적는다', async () => {
    const doc = docOf(
      many((i) =>
        item(`workflow:w${i}`, 'workflow', {
          engine: 'claude',
          triggers: ['daily', 'push'],
          permissions: ['read-all'],
        }),
      ),
      [],
      'github-agentic-workflows',
    );
    const all = texts(await draw(projectionFromDocument(doc, 'fx', 'all'), CHIPS_RENDERER_ID));
    expect(all.some((x) => /^카드 \d+개는 그림이 너무 길어 그리지 않았어요$/.test(x))).toBe(true);
  });

  it('정책 표는 넘친 절 수를 적는다', async () => {
    const doc = docOf(
      many((i) => item(`policy:p${i}`, 'policy', { podSelector: ['app=api'] })),
      [],
      'tetragon-policies',
    );
    const all = texts(await draw(projectionFromDocument(doc, 'fx', 'all'), POLICY_RENDERER_ID));
    expect(all.some((x) => /^절 \d+개는 그림이 너무 길어 그리지 않았어요$/.test(x))).toBe(true);
  });

  it('텍스트 diff는 넘친 항목 수를 적고 높이를 넘기지 않는다', async () => {
    const doc = docOf(
      many((i) =>
        item(`command:c${i}`, 'command', { argv: ['echo', `${i}`], output: numbered('line', 40) }),
      ),
      [],
      'command-output',
    );
    const scene = await draw(projectionFromDocument(doc, 'fx', 'all'), TEXT_DIFF_RENDERER_ID);
    expect(
      texts(scene).some((x) => /^항목 \d+개는 그림이 너무 길어 그리지 않았어요$/.test(x)),
    ).toBe(true);
    expect(scene.height).toBeLessThanOrEqual(6000);
  });

  it('ER은 넘친 테이블 수를 적고 높이를 넘기지 않는다', async () => {
    const items = many((i) => item(`db-table:t${i}`, 'db-table', { primaryKey: ['id'] })).concat(
      many((i) => item(`db-column:t${i}#id`, 'db-column', { type: 'Int' })),
    );
    const relations = many((i) => rel('has-column', `db-table:t${i}`, `db-column:t${i}#id`));
    const scene = await draw(
      projectionFromDocument(docOf(items, relations, 'prisma-schema'), 'db', 'all'),
      ER_RENDERER_ID,
    );
    expect(
      texts(scene).some((x) => /^테이블 \d+개는 그림이 너무 길어 그리지 않았어요$/.test(x)),
    ).toBe(true);
    expect(scene.height).toBeLessThanOrEqual(6000);
  });
});

describe('id가 Object.prototype 이름인 항목', () => {
  const NAMES = ['constructor', '__proto__', 'toString'];

  it.each([
    [CHIPS_RENDERER_ID, 'workflow', 'github-agentic-workflows', { engine: 'claude' }],
    [POLICY_RENDERER_ID, 'policy', 'tetragon-policies', { podSelector: ['app=api'] }],
    [ER_RENDERER_ID, 'db-table', 'prisma-schema', { primaryKey: ['id'] }],
  ] as const)('%s는 이름 그대로 그린다', async (id, kind, extractor, attributes) => {
    const doc = docOf(
      NAMES.map((n) => item(n, kind, { ...attributes })),
      [],
      extractor,
    );
    const all = texts(await draw(projectionFromDocument(doc, 'fx', 'all'), id));
    for (const n of NAMES) expect(all.some((x) => x.includes(n))).toBe(true);
  });
});
