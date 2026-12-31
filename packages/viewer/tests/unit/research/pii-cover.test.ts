import { describe, expect, it } from 'vitest';
import {
  planRedaction,
  type InkPart,
  type OcrLine,
  type RedactionPlan,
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

function redactLine(ocrLine: OcrLine): RedactionPlan {
  return planRedaction(
    { width: 1080, height: 320, languages: [], lines: [ocrLine], faces: [], barcodes: [] },
    pii,
  );
}

const planLine = (ocrLine: OcrLine) => redactLine(ocrLine).items;

const right = (b: VisionBox | undefined) => b!.x + b!.w;
const bottom = (b: VisionBox | undefined) => b!.y + b!.h;

/** 같은 폭의 글자 `count`개를 `step` 간격으로 놓는다 */
const evenly = (start: number, width: number, step: number, count: number): Columns =>
  Array.from({ length: count }, (_, i) => [start + i * step, start + i * step + width]);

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

  it.each<[string, InkPart]>([
    ['밑줄', { x: 121, y: 126, w: 670, h: 3, core: [] }],
    ['취소선', { x: 121, y: 110, w: 670, h: 3, core: [[121, 791]] }],
  ])('%s이 줄 전체를 이어도 단어 사이를 찾는다', (_name, rule) => {
    const [item] = planLine(line(MAIL_LINE, MAIL_WORDS, [...glyphs([...PHONE, ...MAIL]), rule]));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(419);
    expect(right(item!.cover)).toBeLessThan(421);
  });

  it('상자 안쪽과 바깥쪽에 비슷한 틈이 있으면 끝 글자를 덮는 바깥쪽을 고른다', () => {
    const ink = glyphs([...PHONE.slice(0, -1), [395, 414], [425, 432], [446, 470]]);
    const words: [number, number][] = [
      [118, 407],
      [420, 480],
    ];
    const [item] = planLine(line('010-1234-5678 1a', words, ink));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(415);
    expect(right(item!.cover)).toBeLessThan(425);
  });

  it('단어 안쪽 틈보다 뚜렷이 넓지 않은 틈 뒤의 끝 글자를 이웃으로 보지 않는다', () => {
    const ink = glyphs([...evenly(121, 20, 30, 8), [371, 395], [405, 418], [420, 440], [443, 470]]);
    const words: [number, number][] = [
      [118, 417],
      [420, 480],
    ];
    const [item] = planLine(line('010-1234-5678 ab', words, ink));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(418);
  });

  it('Vision 상자 밖에서 시작하는 좁은 끝 글자도 덮고 다음 단어는 남긴다', () => {
    const ink = glyphs([...evenly(121, 15, 24, 11), [388, 397], [406, 412], [422, 440]]);
    const words: [number, number][] = [
      [118, 400],
      [414, 790],
    ];
    const [item] = planLine(line(MAIL_LINE, words, ink));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(413);
    expect(right(item!.cover)).toBeLessThan(422);
  });

  it('한 글자짜리 옆 단어는 덮지 않는다', () => {
    const after = line(
      '010-1234-5678 로',
      [
        [118, 418],
        [428, 456],
      ],
      glyphs([...PHONE, [430, 454]]),
    );
    expect(right(planLine(after)[0]!.cover)).toBeLessThan(430);

    const before = line(
      'T 010-1234-5678',
      [
        [84, 110],
        [115, 418],
      ],
      glyphs([[85, 109], ...PHONE]),
    );
    expect(planLine(before)[0]!.cover!.x).toBeGreaterThan(109);
  });

  it('이어진 글자에서 가운데 높이보다 튀어나온 획까지 덮는다', () => {
    // 7의 윗변처럼 줄 가운데 띠에는 안 걸리는 획이 덩어리의 좌우 끝에 있다
    const joined: InkPart = { x: 110, y: TOP, w: 316, h: 32, core: [[121, 415]] };
    const text = 'Tel 010-7777-7777 hong';
    const words: [number, number][] = [
      [40, 90],
      [118, 420],
      [445, 520],
    ];
    const neighbors = glyphs([
      [40, 85],
      [450, 470],
    ]);
    const [item] = planLine(line(text, words, [joined, ...neighbors]));
    expect(item!.cover!.x).toBeLessThanOrEqual(110);
    expect(item!.cover!.x).toBeGreaterThan(85);
    expect(right(item!.cover)).toBeGreaterThanOrEqual(426);
    expect(right(item!.cover)).toBeLessThan(450);
  });

  it('글자에 바짝 붙은 테두리는 지우지 않는다', () => {
    const border: InkPart = {
      x: 115,
      y: 76,
      w: 307,
      h: 70,
      core: [
        [115, 117],
        [420, 422],
      ],
    };
    const [item] = planLine(line('010-1234-5678', [[118, 417]], [border, ...glyphs(PHONE)]));
    expect(item!.cover!.x).toBeGreaterThanOrEqual(117);
    expect(right(item!.cover)).toBeGreaterThanOrEqual(418);
    expect(right(item!.cover)).toBeLessThanOrEqual(420);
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

  const face = { y: 76, w: 60, h: 70 };
  // 앞 글자는 388에서 끝나고 폭 21인 끝 글자가 버튼 면과 한 덩어리다
  it.each([
    [398, 398],
    [398, 402],
    [398, 406],
    [392, 395],
  ])('%i에서 시작한 끝 글자가 버튼 면에 붙고 상자가 %i에서 끝나도 덮는다', (start, edge) => {
    const merged: InkPart = { ...face, x: start, core: [[start, start + 60]] };
    const ink = [...glyphs(evenly(114, 21, 23, 12)), merged];
    const [item] = planLine(line('010-1234-5678', [[118, edge]], ink));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(start + 21);
  });

  it('버튼 면에 붙은 첫 글자도 덮는다', () => {
    // 첫 글자가 121에서 시작하고 버튼 면은 그 왼쪽에 붙어 142까지 한 덩어리다
    const ink = [
      { ...face, x: 82, core: [[82, 142]] as Columns },
      ...glyphs(evenly(146, 21, 23, 12)),
    ];
    for (const start of [101, 110, 120]) {
      const [item] = planLine(line('010-1234-5678', [[start, 424]], ink));
      expect(item!.cover!.x).toBeLessThanOrEqual(121);
    }
  });

  it.each([
    ['획 정보가 없으면', undefined],
    [
      '글자가 배경 그림과 한 덩어리면',
      [{ x: 76, y: 76, w: 760, h: 70, core: [[76, 836]] as Columns }],
    ],
  ])('%s 상자를 넉넉히 넓혀 덮는다', (_name, ink) => {
    const [item] = planLine(line(MAIL_LINE, MAIL_WORDS, ink));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(419);
    expect(item!.cover!.x).toBeLessThanOrEqual(118);
    expect(item!.cover!.y).toBeLessThanOrEqual(TOP - H * 0.14);
    expect(bottom(item!.cover)).toBeGreaterThanOrEqual(TOP + H * 1.14);
  });
});

describe('덮을 칸의 위아래 끝', () => {
  it('Vision 상자 밖으로 나온 획까지 덮고 아랫줄 글자까지는 칸을 넓히지 않는다', () => {
    const ink = glyphs(PHONE);
    ink[12] = { ...ink[12]!, y: TOP - 6, h: H + 11 };
    const nextLine: InkPart = { x: 200, y: TOP + H - 3, w: 20, h: 17 };
    const [item] = planLine(line('010-1234-5678', [[118, 417]], [...ink, nextLine]));
    expect(item!.cover!.y).toBeLessThan(TOP - 6);
    expect(bottom(item!.cover)).toBeGreaterThan(TOP + H + 5);
    expect(bottom(item!.cover)).toBeLessThan(TOP + H + 14);
  });
});

describe('단어와 개인정보의 짝', () => {
  it.each([
    ['010-1234-5678/010-9876-5432', /^010-0000-\d{4}\/010-0000-\d{4}$/],
    ['minsu.kim@company.co.kr,010-1234-5678', /^[^@\s,]+@example\.com,010-0000-\d{4}$/],
  ])('한 단어에 붙은 개인정보 둘을 한 항목에서 함께 바꾼다: %s', (text, replaced) => {
    const { items, counts } = redactLine(line(text, [[118, 700]], undefined));
    expect(items).toHaveLength(1);
    expect(items[0]!.text).toMatch(replaced);
    expect(items[0]!.text).not.toMatch(/minsu|company/);
    expect(counts.text).toBe(2);
  });

  it('개인정보 뒤에 붙은 글자는 그대로 다시 그린다', () => {
    const [item] = planLine(line('010-1234-5678입니다', [[118, 520]], undefined));
    expect(item!.text).toMatch(/^010-0000-\d{4}입니다$/);
  });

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
