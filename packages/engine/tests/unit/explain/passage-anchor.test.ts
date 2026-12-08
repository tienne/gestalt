import { describe, expect, it } from 'vitest';
import { anchorFiles, normalizePassage, validatePassageAnchors } from '#engine/explain/index.js';

const EXPLANATION = `요청이 오면 먼저 캐시를 본다.
캐시에 없을 때만
데이터베이스에 묻는다.`;

const good = [
  {
    id: 'cache',
    passage: '먼저 캐시를 본다',
    file: 'src/get.ts',
    lines: { start: 3, end: 5 },
    note: '캐시 키는 사용자 id',
  },
  {
    id: 'db',
    passage: '캐시에 없을 때만 데이터베이스에 묻는다',
    file: 'src/get.ts',
    lines: { start: 7, end: 7 },
  },
];

describe('validatePassageAnchors', () => {
  it('배열과 { anchors } 꼴을 둘 다 받는다', () => {
    const a = validatePassageAnchors(good);
    const b = validatePassageAnchors({ anchors: good });
    expect(a.ok && a.anchors.map((x) => x.id)).toEqual(['cache', 'db']);
    expect(b.ok && b.anchors.length).toBe(2);
  });

  it('줄바꿈이 끼어 있어도 설명본의 구절을 찾는다', () => {
    const r = validatePassageAnchors(good, {
      explanation: EXPLANATION,
      lineCounts: { 'src/get.ts': 10 },
    });
    expect(r).toEqual({ ok: true, anchors: good });
  });

  it('설명본에 없는 구절과 파일 끝을 넘는 범위, 없는 파일을 모두 모아 알린다', () => {
    const r = validatePassageAnchors(
      [
        { id: 'a', passage: '없는 문장', file: 'src/get.ts', lines: { start: 1, end: 2 } },
        { id: 'b', passage: '먼저 캐시를 본다', file: 'src/get.ts', lines: { start: 9, end: 12 } },
        { id: 'c', passage: '먼저 캐시를 본다', file: 'src/none.ts', lines: { start: 1, end: 1 } },
      ],
      { explanation: EXPLANATION, lineCounts: { 'src/get.ts': 10 } },
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toHaveLength(3);
    expect(r.errors[0]).toContain('설명본에 없는 구절');
    expect(r.errors[1]).toContain('파일 줄 수 10');
    expect(r.errors[2]).toContain('src/none.ts');
  });

  it('겹치는 id와 거꾸로 된 범위, 0번 줄을 막는다', () => {
    const r = validatePassageAnchors([
      { id: 'x', passage: 'p', file: 'a.ts', lines: { start: 5, end: 2 } },
      { id: 'x', passage: 'p', file: 'a.ts', lines: { start: 1, end: 1 } },
      { id: 'y', passage: 'p', file: 'a.ts', lines: { start: 0, end: 1 } },
    ]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join('\n')).toMatch(/시작 줄 5이 끝 줄 2보다 뒤/);
    expect(r.errors.join('\n')).toMatch(/id가 앞 짝과 겹쳐요/);
    expect(r.errors.join('\n')).toMatch(/3번째 짝의 lines\.start: 1 이상이어야 해요/);
  });

  it('절대 경로와 레포 밖 경로를 받지 않는다', () => {
    for (const file of ['/etc/passwd', '../secret.ts', 'src/../../x.ts', 'C:\\x.ts']) {
      const r = validatePassageAnchors([
        { id: 'a', passage: 'p', file, lines: { start: 1, end: 1 } },
      ]);
      expect(r.ok, file).toBe(false);
    }
  });

  it('빈 묶음과 모르는 키, 잘못된 id를 막는다', () => {
    expect(validatePassageAnchors([]).ok).toBe(false);
    expect(validatePassageAnchors('nope').ok).toBe(false);
    expect(
      validatePassageAnchors([
        { id: 'a', passage: 'p', file: 'a.ts', lines: { start: 1, end: 1 }, color: 'red' },
      ]).ok,
    ).toBe(false);
    expect(
      validatePassageAnchors([
        { id: 'a b', passage: 'p', file: 'a.ts', lines: { start: 1, end: 1 } },
      ]).ok,
    ).toBe(false);
  });
});

describe('normalizePassage', () => {
  it('공백과 줄바꿈을 한 칸으로 줄인다', () => {
    expect(normalizePassage('  a\n\t b  c ')).toBe('a b c');
  });
});

describe('anchorFiles', () => {
  it('다듬은 파일 이름을 겹치지 않게 돌려주고 밖을 가리키는 경로는 뺀다', () => {
    expect(
      anchorFiles({
        anchors: [
          { file: ' src/a.ts ' },
          { file: 'src/a.ts' },
          { file: '../x.ts' },
          { file: '/etc/passwd' },
          { file: 3 },
          null,
          { file: 'src/b.ts' },
        ],
      }),
    ).toEqual(['src/a.ts', 'src/b.ts']);
    expect(anchorFiles('nope')).toEqual([]);
  });

  it('빠진 줄 번호와 모르는 키를 한국어로 알린다', () => {
    const r = validatePassageAnchors([
      { id: 'a', passage: 'p', file: 'a.ts', lines: { start: 1 }, extra: 1 },
    ]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join('\n')).toMatch(/lines\.end: 빠졌어요/);
    expect(r.errors.join('\n')).toMatch(/다른 키는 받지 않아요/);
  });
});
