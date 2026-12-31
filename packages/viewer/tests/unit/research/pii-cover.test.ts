import { describe, expect, it } from 'vitest';
import {
  planRedaction,
  type InkPart,
  type OcrLine,
  type PaintItem,
  type VisionBox,
} from '#viewer/research/pii-image.js';
import { createPiiRedactor } from '#viewer/research/pii.js';

const pii = createPiiRedactor('cover-seed');
const H = 42;
const TOP = 90;

/** 글자 획의 [왼쪽, 오른쪽] 열 */
type Columns = [number, number][];

const glyphs = (columns: Columns): InkPart[] =>
  columns.map(([x0, x1]) => ({ x: x0, y: TOP, w: x1 - x0, h: 32 }));

function line(text: string, words: [number, number][], ink: InkPart[] | undefined): OcrLine {
  const tokens = [...text.matchAll(/\S+/g)].flatMap((m, i) => {
    const word = words[i];
    if (!word) return [];
    const box = { x: word[0], y: TOP, w: word[1] - word[0], h: H };
    return [{ start: m.index, end: m.index + m[0].length, box }];
  });
  const box = { x: words[0]![0], y: TOP, w: words.at(-1)![1] - words[0]![0], h: H };
  return { text, box, confidence: 1, tokens, ...(ink ? { ink } : {}) };
}

function planLine(ocrLine: OcrLine): PaintItem[] {
  return planRedaction(
    { width: 1080, height: 320, languages: [], lines: [ocrLine], faces: [], barcodes: [] },
    pii,
  ).items;
}

const right = (b: VisionBox | undefined) => b!.x + b!.w;

// 시스템 글꼴 42pt `010-1234-5678 hong@example.com`에서 Vision과 픽셀이 준 값이다.
// Vision은 마지막 8(395~418)을 407에서 끊고 다음 단어(430~)를 412에서 시작시켰다
const PHONE: Columns = [
  [121, 144],
  [146, 159],
  [165, 188],
  [192, 206],
  [208, 221],
  [228, 249],
  [251, 273],
  [276, 300],
  [303, 317],
  [321, 343],
  [345, 368],
  [372, 393],
  [395, 418],
];
const MAIL: Columns = [
  [430, 449],
  [453, 474],
  [476, 495],
  [498, 518],
];
const MAIL_LINE = '010-1234-5678 hong@example.com';
const MAIL_WORDS: [number, number][] = [
  [118, 406.8],
  [412, 794],
];

describe('덮을 칸의 좌우 끝', () => {
  it('Vision 상자가 글자 중간에서 끝나도 그 글자 끝까지 덮고 다음 단어는 남긴다', () => {
    const [item] = planLine(line(MAIL_LINE, MAIL_WORDS, glyphs([...PHONE, ...MAIL])));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(419);
    expect(right(item!.cover)).toBeLessThan(429);
    expect(item!.cover!.x).toBeLessThan(121);
  });

  it('Vision 상자가 앞 라벨 안에서 시작해도 라벨 획은 안 덮는다', () => {
    const label: Columns = [
      [121, 150],
      [158, 192],
    ];
    const value = PHONE.map(([a, b]): [number, number] => [a + 82, b + 82]);
    const [item] = planLine(
      line(
        '카드 010-1234-5678',
        [
          [120, 182],
          [186, 500],
        ],
        glyphs([...label, ...value]),
      ),
    );
    expect(item!.cover!.x).toBeGreaterThanOrEqual(192);
    expect(item!.cover!.x).toBeLessThan(203);
    expect(right(item!.cover)).toBeGreaterThanOrEqual(501);
  });

  it('밑줄이 줄 전체를 이어도 단어 사이를 찾는다', () => {
    const underline: InkPart = { x: 121, y: 126, w: 670, h: 3, core: [] };
    const [item] = planLine(
      line(MAIL_LINE, MAIL_WORDS, [...glyphs([...PHONE, ...MAIL]), underline]),
    );
    expect(right(item!.cover)).toBeGreaterThanOrEqual(419);
    expect(right(item!.cover)).toBeLessThan(429);
  });

  it('글자에 바짝 붙은 테두리는 지우지 않는다', () => {
    const border: InkPart = {
      x: 115,
      y: 76,
      w: 309,
      h: 70,
      core: [
        [115, 117],
        [422, 424],
      ],
    };
    const [item] = planLine(line('010-1234-5678', [[118, 417]], [border, ...glyphs(PHONE)]));
    expect(item!.cover!.x).toBeGreaterThanOrEqual(117);
    expect(right(item!.cover)).toBeGreaterThanOrEqual(418);
    expect(right(item!.cover)).toBeLessThanOrEqual(422);
  });

  it.each([
    ['세로선', 424],
    ['버튼 바깥처럼 넓은 면', 458],
  ])('마지막 글자가 %s에 닿아 한 덩어리가 되면 그 글자까지 덮는다', (_name, edge) => {
    // 마지막 글자 앞 틈만 넓어서 그 틈을 단어 사이로 착각하기 쉬운 간격이다
    const even = PHONE.slice(0, -1).map((_, i): [number, number] => [119 + i * 23, 140 + i * 23]);
    const merged: InkPart = { x: 398, y: 76, w: edge - 398, h: 70, core: [[398, edge]] };
    const ink = [...glyphs(even), merged];
    const [item] = planLine(line('010-1234-5678', [[118, 417]], ink));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(418);
  });

  it.each([
    ['획 정보가 없으면', undefined],
    [
      '글자가 배경 그림과 한 덩어리면',
      [{ x: 76, y: 76, w: 760, h: 70, core: [[76, 836]] as Columns }],
    ],
  ])('%s 오른쪽을 넉넉히 넓혀 덮는다', (_name, ink) => {
    const [item] = planLine(line(MAIL_LINE, MAIL_WORDS, ink));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(419);
    expect(item!.cover!.x).toBeLessThanOrEqual(118);
  });
});

describe('덮을 칸의 위아래 끝', () => {
  it('Vision 상자 밖으로 나온 획까지 덮고 옆줄 글자에는 안 끌려간다', () => {
    const ink = glyphs(PHONE);
    ink[12] = { ...ink[12]!, y: TOP - 6, h: H + 11 };
    const nextLine: InkPart = { x: 200, y: TOP + H - 3, w: 20, h: 17 };
    const [item] = planLine(line('010-1234-5678', [[118, 417]], [...ink, nextLine]));
    expect(item!.cover!.y).toBeLessThan(TOP - 6);
    expect(item!.cover!.y + item!.cover!.h).toBeGreaterThan(TOP + H + 5);
    expect(item!.cover!.y + item!.cover!.h).toBeLessThan(TOP + H + 14);
  });
});

describe('단어와 개인정보의 짝', () => {
  it.each(['010-1234-5678/010-9876-5432', 'minsu.kim@company.co.kr,010-1234-5678'])(
    '한 단어에 붙은 개인정보 둘을 한 항목에서 함께 바꾼다: %s',
    (text) => {
      const items = planLine(line(text, [[118, 700]], undefined));
      expect(items).toHaveLength(1);
      expect(items[0]!.text).not.toMatch(/1234|5678|9876|5432|minsu|company/);
    },
  );

  it('Vision이 칸을 안 준 단어도 덮는다', () => {
    const ocrLine = line(
      '010 1234 5678',
      [
        [118, 200],
        [210, 300],
        [310, 418],
      ],
      undefined,
    );
    ocrLine.tokens.pop();
    const [item] = planLine(ocrLine);
    expect(right(item!.cover)).toBeGreaterThanOrEqual(418);
  });
});
