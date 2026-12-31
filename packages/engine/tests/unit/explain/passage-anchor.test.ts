import { describe, expect, it } from 'vitest';
import { anchorFiles, validatePassageAnchors } from '#engine/explain/index.js';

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

  it('줄 수 안의 범위는 통과시킨다', () => {
    const r = validatePassageAnchors(good, { lineCounts: { 'src/get.ts': 10 } });
    expect(r).toEqual({ ok: true, anchors: good });
  });

  it('파일 끝을 넘는 범위와 없는 파일을 모두 모아 알린다', () => {
    const r = validatePassageAnchors(
      [
        { id: 'b', passage: '먼저 캐시를 본다', file: 'src/get.ts', lines: { start: 9, end: 12 } },
        { id: 'c', passage: '먼저 캐시를 본다', file: 'src/none.ts', lines: { start: 1, end: 1 } },
      ],
      { lineCounts: { 'src/get.ts': 10 } },
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toHaveLength(2);
    expect(r.errors[0]).toContain('파일 줄 수 10');
    expect(r.errors[1]).toContain('src/none.ts');
  });

  it('Object 기본 속성 이름의 파일을 줄 수 목록에 있는 것으로 치지 않는다', () => {
    const r = validatePassageAnchors(
      [{ id: 'a', passage: 'p', file: 'constructor', lines: { start: 1, end: 1 } }],
      { lineCounts: {} },
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors[0]).toContain('constructor 파일을 찾지 못했어요');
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

  it('빠진 줄 번호와 틀린 타입, 모르는 키를 한국어로 알린다', () => {
    const r = validatePassageAnchors([
      { id: 'a', passage: 'p', file: 'a.ts', lines: { start: 1 }, extra: 1 },
      { id: 'b', passage: 1, file: 'a.ts', lines: { start: '1', end: 1, col: 2 } },
      { id: 'c', passage: 'p', file: 'a.ts', lines: 3 },
    ]);
    expect(r).toEqual({
      ok: false,
      errors: [
        '1번째 짝의 lines.end: 빠졌어요',
        '1번째 짝의 항목: id, passage, file, lines, note 말고 다른 키는 받지 않아요',
        '2번째 짝의 passage: 문자열이어야 해요',
        '2번째 짝의 lines.start: 숫자여야 해요',
        '2번째 짝의 lines: start와 end 말고 다른 키는 받지 않아요',
        '3번째 짝의 lines: { start, end } 꼴이어야 해요',
      ],
    });
  });
});
