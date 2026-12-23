import { afterEach, describe, expect, it } from 'vitest';
import type { Extractor } from '#code-graph/structure/extractor.js';
import { structureRisk } from '#code-graph/structure/index.js';
import { assessStructureRisk } from '#code-graph/structure/risk-assessment.js';
import { DEFAULT_RULES_PATH, parseRulesFile } from '#code-graph/structure/rules-file.js';
import { STRUCTURE_CONFIG_PATH } from '#code-graph/structure/user-extractor.js';
import {
  cleanupTempRepos,
  commitAll,
  git,
  initGitRepo,
  makeTempRepo,
  removeFiles,
  writeFiles,
} from '../../helpers/structure-repo.js';

afterEach(cleanupTempRepos);

const SENSITIVE = `sensitivePaths:
  - name: payments
    paths: ['src/pay/**', '**/*.payment.txt']
    level: high
    reason: 결제 흐름
  - name: copy
    paths: ['copy/**']
    level: low
`;

/** 내장 추출기가 하나도 안 맞는 레포 */
function plainRepo(files: Record<string, string> = {}): { root: string; base: string } {
  const root = makeTempRepo({
    'src/pay/charge.txt': 'charge\n'.repeat(20),
    'notes.txt': 'n',
    ...files,
  });
  return { root, base: initGitRepo(root) };
}

/** 공개 API를 내는 패키지. 지우면 기본 규칙 public-api-removed(high)에 걸린다 */
function libRepo(files: Record<string, string> = {}): { root: string; base: string } {
  return plainRepo({
    'package.json': JSON.stringify({ name: '@acme/lib', exports: './src/index.ts' }),
    'src/index.ts': 'export const keep = 1;\nexport const legacy = 2;\n',
    ...files,
  });
}

function change(root: string, files: Record<string, string>, removed: string[] = []): string {
  writeFiles(root, files);
  removeFiles(root, removed);
  return commitAll(root, 'change');
}

const riskOf = async (root: string, base: string, head?: string) =>
  (await structureRisk(root, { base, head, noCache: true })).risk;

describe('sensitivePaths 절', () => {
  it('이름과 글롭 목록, 등급, 이유를 읽는다', () => {
    expect(parseRulesFile(SENSITIVE).sensitivePaths).toEqual([
      {
        name: 'payments',
        paths: ['src/pay/**', '**/*.payment.txt'],
        level: 'high',
        reason: '결제 흐름',
      },
      { name: 'copy', paths: ['copy/**'], level: 'low', reason: undefined },
    ]);
  });

  it.each([
    ['paths가 없다', '{ name: a, level: high }'],
    ['paths가 문자열이다', '{ name: a, paths: "src/**", level: high }'],
    ['paths가 비었다', '{ name: a, paths: [], level: high }'],
    ['빈 글롭이 있다', '{ name: a, paths: [""], level: high }'],
    ['등급이 틀렸다', '{ name: a, paths: ["a"], level: critical }'],
    ['등급이 없다', '{ name: a, paths: ["a"] }'],
    ['모르는 칸이 있다', '{ name: a, paths: ["a"], level: high, when: "true" }'],
  ])('%s면 오류다', (_label, entry) => {
    expect(() => parseRulesFile(`sensitivePaths:\n  - ${entry}\n`)).toThrow();
  });

  it('이름이 겹치면 오류다', () => {
    const entry = '  - { name: dup, paths: ["a"], level: high }\n';
    expect(() => parseRulesFile(`sensitivePaths:\n${entry}${entry}`)).toThrow('dup');
  });
});

describe('민감 경로 등급', () => {
  it('구조가 안 바뀌어도 맞는 파일이 바뀌면 등급과 이유가 나온다', async () => {
    const { root, base } = plainRepo({ [DEFAULT_RULES_PATH]: SENSITIVE });
    const head = change(root, { 'src/pay/charge.txt': 'changed' });

    expect(await riskOf(root, base, head)).toEqual({
      level: 'high',
      reasons: [
        {
          rule: 'payments',
          level: 'high',
          source: 'sensitive-path',
          reason: '결제 흐름',
          targets: ['src/pay/charge.txt'],
          count: 1,
        },
      ],
      baseSha: base,
      headSha: head,
      rulesChangedInPr: false,
      skippedExtractors: [],
    });
  });

  it('민감 경로 밖으로 옮긴 파일은 옛 경로로, 안으로 옮긴 파일은 새 경로로 걸린다', async () => {
    const { root, base } = plainRepo({ [DEFAULT_RULES_PATH]: SENSITIVE });
    git(root, ['mv', 'src/pay/charge.txt', 'moved.txt']);
    const out = commitAll(root, 'move out');
    expect((await riskOf(root, base, out)).reasons[0]).toMatchObject({
      rule: 'payments',
      targets: ['src/pay/charge.txt'],
    });

    git(root, ['mv', 'moved.txt', 'src/pay/back.txt']);
    const back = commitAll(root, 'move in');
    expect((await riskOf(root, out, back)).reasons[0]).toMatchObject({
      rule: 'payments',
      targets: ['src/pay/back.txt'],
    });
  });

  it('한글 경로도 글롭에 걸린다', async () => {
    const { root, base } = plainRepo({ [DEFAULT_RULES_PATH]: SENSITIVE });
    const head = change(root, { 'src/pay/환불.txt': 'x' });
    expect((await riskOf(root, base, head)).reasons[0]!.targets).toEqual(['src/pay/환불.txt']);
  });

  it('작업 트리와 비교하면 커밋 안 한 새 파일도 본다', async () => {
    const { root, base } = plainRepo({ [DEFAULT_RULES_PATH]: SENSITIVE });
    writeFiles(root, { 'src/pay/new.txt': 'x' });
    expect(await riskOf(root, base)).toMatchObject({ level: 'high', headSha: 'worktree' });
  });

  it('절이 없으면 결제나 로그인처럼 보이는 경로도 안 걸린다', async () => {
    const { root, base } = plainRepo();
    const head = change(root, {
      'src/pay/charge.txt': 'x',
      'src/auth/login.txt': 'x',
      'src/payment/card.txt': 'x',
    });
    expect(await riskOf(root, base, head)).toMatchObject({ level: 'none', reasons: [] });
  });

  it('많이 걸리면 자리는 앞에서 다섯만 싣고 전체 수를 남긴다', async () => {
    const { root, base } = plainRepo({ [DEFAULT_RULES_PATH]: SENSITIVE });
    const files = Array.from({ length: 7 }, (_, i) => [`src/pay/f${i}.txt`, 'x']);
    const head = change(root, Object.fromEntries(files) as Record<string, string>);
    const [hit] = (await riskOf(root, base, head)).reasons;
    expect(hit!.targets).toHaveLength(5);
    expect(hit!.count).toBe(7);
  });
});

describe('최종 등급', () => {
  it('구조 위험과 민감 경로 중 높은 쪽이고 이유는 둘 다 남는다', async () => {
    const { root, base } = libRepo({ [DEFAULT_RULES_PATH]: SENSITIVE });
    const head = change(root, {
      'copy/hello.txt': 'x',
      'src/index.ts': 'export const keep = 1;\n',
    });
    const result = await structureRisk(root, { base, head, noCache: true });
    expect(result.risk.level).toBe('high');
    expect(result.risk.reasons.map((r) => [r.rule, r.source])).toEqual([
      ['public-api-removed', 'structure'],
      ['copy', 'sensitive-path'],
    ]);
    expect(result.summary?.riskLevel).toBe('high');
  });

  it('맞는 추출기가 없고 민감 경로에도 안 걸리면 none이고 요약은 없다', async () => {
    const { root, base } = plainRepo();
    const head = change(root, { 'notes.txt': 'changed' });
    const result = await structureRisk(root, { base, head, noCache: true });
    expect(result.risk).toMatchObject({ level: 'none', reasons: [] });
    expect(result.risk.unknownCause).toBeUndefined();
    expect(result.summary).toBeUndefined();
  });

  it('신뢰가 없어 건너뛴 추출기는 unknown으로 안 치고 이름을 남긴다', async () => {
    const config = JSON.stringify({
      userExtractors: [{ id: 'lists', sources: ['*.txt'], command: ['node', 'x.cjs'] }],
    });
    const { root, base } = plainRepo({ [STRUCTURE_CONFIG_PATH]: config });
    const head = change(root, { 'notes.txt': 'changed' });
    const risk = await riskOf(root, base, head);
    expect(risk.level).toBe('none');
    expect(risk.skippedExtractors).toEqual([
      expect.objectContaining({ id: 'lists', reason: 'untrusted' }),
    ]);
  });
});

describe('등급을 못 구한 경우', () => {
  it('base의 규칙 파일이 깨졌으면 head에서 고쳤어도 unknown이다', async () => {
    const { root, base } = plainRepo({ [DEFAULT_RULES_PATH]: 'nope: []\n' });
    const head = change(root, { [DEFAULT_RULES_PATH]: SENSITIVE });
    const risk = await riskOf(root, base, head);
    expect(risk.level).toBe('unknown');
    expect(risk.unknownCause).toContain('nope');
  });

  it('head의 규칙 파일이 깨진 것은 등급에 영향이 없다', async () => {
    const { root, base } = plainRepo();
    const head = change(root, { [DEFAULT_RULES_PATH]: 'nope: []\n' });
    expect(await riskOf(root, base, head)).toMatchObject({ level: 'none', rulesChangedInPr: true });
  });

  it('커밋을 못 읽으면 어느 쪽인지 적는다', async () => {
    const { root, base } = plainRepo();
    const missing = '0'.repeat(39) + '1';
    expect((await riskOf(root, base, missing)).unknownCause).toMatch(/^head 커밋을 못 읽었다/);
    expect((await riskOf(root, missing, base)).unknownCause).toMatch(/^base 커밋을 못 읽었다/);
  });

  it('추출이 실패하면 unknown이고 걸린 민감 경로는 그대로 남는다', async () => {
    const { root, base } = plainRepo({ [DEFAULT_RULES_PATH]: SENSITIVE });
    const head = change(root, { 'src/pay/charge.txt': 'changed' });
    const broken: Extractor = {
      id: 'broken',
      family: 'generic',
      riskTier: 'read-only',
      description: 'broken',
      sources: ['**/*.txt'],
      version: 1,
      extract() {
        throw new Error('parser exploded');
      },
    };
    const { risk } = await assessStructureRisk(root, {
      base,
      head,
      run: () => ({ extractors: [broken] }),
    });
    expect(risk.level).toBe('unknown');
    expect(risk.unknownCause).toContain('broken: parser exploded');
    expect(risk.reasons.map((r) => r.rule)).toEqual(['payments']);
  });
});

describe('검사받는 변경이 자기 등급을 낮추지 못한다', () => {
  it.each([
    ['절을 지워도', 'version: 1\n'],
    ['등급을 낮춰도', SENSITIVE.replace('level: high', 'level: low')],
    ['파일을 지워도', undefined],
  ])('민감 경로 %s base 규칙으로 매기고 고쳤다고 표시한다', async (_label, rules) => {
    const { root, base } = plainRepo({ [DEFAULT_RULES_PATH]: SENSITIVE });
    const head = change(
      root,
      {
        'src/pay/charge.txt': 'x',
        ...(rules === undefined ? {} : { [DEFAULT_RULES_PATH]: rules }),
      },
      rules === undefined ? [DEFAULT_RULES_PATH] : [],
    );
    expect(await riskOf(root, base, head)).toMatchObject({
      level: 'high',
      rulesChangedInPr: true,
    });
  });

  it('위험 규칙을 전부 꺼도 base 규칙으로 매긴다', async () => {
    const { root, base } = libRepo();
    const head = change(root, {
      [DEFAULT_RULES_PATH]: 'risks: []\n',
      'src/index.ts': 'export const keep = 1;\n',
    });
    const risk = await riskOf(root, base, head);
    expect(risk).toMatchObject({ level: 'high', rulesChangedInPr: true });
    expect(risk.reasons[0]!.rule).toBe('public-api-removed');
  });

  it('추출기 등록 파일로 볼 파일을 좁혀도 base 등록으로 뽑는다', async () => {
    const { root, base } = libRepo();
    const head = change(root, {
      [STRUCTURE_CONFIG_PATH]: JSON.stringify({
        extractors: { 'ts-public-api': { sources: ['nowhere/**'] } },
      }),
      'src/index.ts': 'export const keep = 1;\n',
    });
    expect((await riskOf(root, base, head)).level).toBe('high');
  });
});
