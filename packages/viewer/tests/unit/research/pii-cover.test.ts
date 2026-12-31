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

const evenly = (start: number, width: number, pitch: number, count: number): Columns =>
  Array.from({ length: count }, (_, i) => [start + i * pitch, start + i * pitch + width]);

/** 줄보다 키가 커서 테두리나 면으로 보는 덩어리 */
const solid = (core: Columns): InkPart => ({
  x: core[0]![0],
  y: 76,
  w: core.at(-1)![1] - core[0]![0],
  h: 70,
  core,
});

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
    // 배경색을 글자 칸 둘레에서 뽑으므로 넓힌 칸이 아니라 획에 맞아야 한다
    expect(item!.box.x).toBe(121);
    expect(right(item!.box)).toBe(418);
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

    const close = line(
      '010-1234-5678 로',
      [
        [118, 418],
        [426, 454],
      ],
      glyphs([...PHONE, [428, 452]]),
    );
    expect(right(planLine(close)[0]!.cover)).toBeLessThan(428);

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

  it('이웃 획과 합쳐진 덩어리는 더 멀리 나온 획의 끝까지 덮는다', () => {
    // 가운데 높이에서 겹친 두 획이 한 덩어리가 됐고 뒤 획은 그 높이 밖에서 426까지 나온다
    const last: InkPart = { x: 395, y: TOP, w: 15, h: 32 };
    const overlapping: InkPart = { x: 380, y: TOP, w: 46, h: 32, core: [[400, 415]] };
    const ink = [...glyphs(PHONE.slice(0, -1)), last, overlapping];
    const [item] = planLine(line('010-1234-5678', [[118, 412]], ink));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(426);
  });

  it.each<[string, number, number, number]>([
    ['멀면 글자 하나 폭만큼만', 490, 420, 429],
    ['가까우면 그 앞까지만', 425, 416, 425],
  ])('튀어나온 획이 길 때 옆 단어가 %s 덮는다', (_name, next, edge, limit) => {
    const joined: InkPart = { x: 110, y: TOP, w: 350, h: 32, core: [[121, 415]] };
    const ink = [joined, ...glyphs([[next, next + 20]])];
    const [item] = planLine(line('010-1234-5678', [[118, edge]], ink));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(415);
    expect(right(item!.cover)).toBeLessThan(limit);
  });

  it('끝 글자 앞 틈이 조금 넓어도 상자 밖의 끝 글자를 이웃으로 보지 않는다', () => {
    const ink = glyphs([...evenly(114, 21, 23, 12), [398, 415]]);
    const [item] = planLine(line('010-1234-5678', [[118, 395]], ink));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(415);
  });

  it('고정폭 글꼴처럼 글자 사이가 넓어도 상자 밖의 끝 글자를 이웃으로 보지 않는다', () => {
    const ink = glyphs(evenly(118, 12, 25, 13));
    const [item] = planLine(line('010-1234-5678', [[116, 411]], ink));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(430);
  });

  it('Vision 상자가 끝 글자 시작에서 끊겨도 그 글자를 덮고 다음 단어는 남긴다', () => {
    const words: [number, number][] = [
      [118, 395],
      [412, 794],
    ];
    const [item] = planLine(line(MAIL_LINE, words, glyphs([...PHONE, ...MAIL])));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(418);
    expect(right(item!.cover)).toBeLessThan(429);
  });

  it('입력창 테두리에 바짝 붙은 글자를 남김없이 덮는다', () => {
    const border = solid([
      [115, 117],
      [420, 422],
    ]);
    const [item] = planLine(line('010-1234-5678', [[118, 417]], [border, ...glyphs(PHONE)]));
    expect(item!.cover!.x).toBeLessThanOrEqual(121);
    expect(right(item!.cover)).toBeGreaterThanOrEqual(418);
  });

  it('끝 글자가 닿을 수 없는 거리의 테두리는 지우지 않는다', () => {
    const border = solid([
      [90, 92],
      [440, 442],
    ]);
    const [item] = planLine(line('010-1234-5678', [[118, 418]], [border, ...glyphs(PHONE)]));
    expect(item!.cover!.x).toBeGreaterThan(92);
    expect(right(item!.cover)).toBeGreaterThanOrEqual(418);
    expect(right(item!.cover)).toBeLessThan(440);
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

  const upTo = (...tail: Columns): Columns => [...evenly(118, 17, 23, 11), ...tail];
  // 끝 글자가 테두리나 면과 한 덩어리이거나 바로 앞에 있고 Vision 상자가 그 언저리에서 끝나는 배치다
  it.each<[string, number, Columns, Columns, number]>([
    ['테두리와 한 덩어리가 된 가는 끝 글자', 406, upTo([371, 398]), [[402, 408]], 406],
    [
      '테두리 바로 앞의 가는 끝 글자',
      406,
      upTo([371, 398]),
      [
        [401, 405],
        [412, 414],
      ],
      405,
    ],
    ['면과 한 덩어리가 된 가는 끝 글자', 400, upTo([371, 396]), [[405, 465]], 411],
    [
      '면 바로 앞의 가는 끝 글자',
      400,
      upTo([371, 396]),
      [
        [405, 411],
        [414, 434],
      ],
      411,
    ],
    ['앞 글자와 벌어진 채 면과 한 덩어리가 된 끝 글자', 398, upTo([371, 388]), [[401, 461]], 410],
    ['상자 밖 면에 붙은 끝 글자', 389, upTo([371, 393]), [[397, 457]], 401],
    ['상자 밖 세로선에 붙은 끝 글자', 387, upTo([371, 393]), [[398, 402]], 402],
  ])('%s까지 덮는다', (_name, edge, columns, core, end) => {
    const ink = [...glyphs(columns), solid(core)];
    const [item] = planLine(line('010-1234-5678', [[118, edge]], ink));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(end);
  });

  it('상자 끝 바로 바깥에서 시작하는 면도 덮는다', () => {
    const ink = [...glyphs(upTo([371, 393])), solid([[404, 464]])];
    const [item] = planLine(line('010-1234-5678', [[118, 389]], ink));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(405);
  });

  it('면과 한 덩어리가 된 첫 글자가 다음 글자와 벌어져 있어도 덮는다', () => {
    const ink = [solid([[80, 130]]), ...glyphs(evenly(142, 17, 23, 12))];
    const [item] = planLine(line('010-1234-5678', [[118, 412]], ink));
    expect(item!.cover!.x).toBeLessThanOrEqual(118);
  });

  it.each<[string, InkPart[]]>([
    ['세로선', [solid([[416, 418]])]],
    ['면', [solid([[416, 476]])]],
    ['글자만 한 아이콘', glyphs([[416, 448]])],
  ])('앞 틈이 넓은 끝 글자 바로 뒤에 %s이 붙어도 그 글자까지 덮는다', (_name, after) => {
    const ink = [...glyphs([...evenly(117, 17, 23, 12), [401, 409]]), ...after];
    const [item] = planLine(line('010-1234-5671', [[118, 399]], ink));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(409);
  });

  it.each([199, 200])('값이 %i에서 시작해 앞 단어와 가까워도 앞 단어는 안 덮는다', (start) => {
    const label: Columns = [
      [121, 150],
      [158, 190],
    ];
    const words: [number, number][] = [
      [120, 182],
      [180, 500],
    ];
    const ink = glyphs([...label, ...evenly(start, 17, 23, 13)]);
    const [item] = planLine(line('전화 010-1234-5671', words, ink));
    expect(item!.cover!.x).toBeGreaterThanOrEqual(190);
    expect(item!.cover!.x).toBeLessThan(start);
  });

  it('값 상자가 라벨 안으로 조금만 들어와도 라벨은 안 덮는다', () => {
    const label: Columns = [
      [121, 150],
      [158, 190],
    ];
    const words: [number, number][] = [
      [120, 165],
      [173, 500],
    ];
    const ink = glyphs([...label, ...evenly(199, 17, 23, 13)]);
    const [item] = planLine(line('전화 010-1234-5671', words, ink));
    expect(item!.cover!.x).toBeGreaterThanOrEqual(190);
    expect(item!.cover!.x).toBeLessThan(199);
  });

  // 이 배치에서는 뒤 단어의 앞부분도 지워진다. 비침을 막으려고 넓게 덮는 쪽을 골랐다
  it('상자가 뒤 단어 쪽으로 길게 끝나도 끝 글자를 덮는다', () => {
    const ink = glyphs([...evenly(118, 17, 23, 13), ...evenly(430, 17, 23, 4)]);
    const words: [number, number][] = [
      [118, 422],
      [430, 516],
    ];
    const [item] = planLine(line('010-1234-5678 abcd', words, ink));
    expect(right(item!.cover)).toBeGreaterThan(430);
  });

  it.each([129, 130, 132, 132.6])(
    '첫 글자 뒤 틈이 넓고 상자가 %d에서 늦게 시작해도 첫 글자를 덮는다',
    (edge) => {
      const ink = glyphs([[120, 142], ...evenly(151.5, 17, 23, 12)]);
      const [item] = planLine(line('010-1234-5678', [[edge, 442]], ink));
      expect(item!.cover!.x).toBeLessThanOrEqual(120);
    },
  );

  it.each([192, 199.5, 200, 204])(
    '밑줄로 이어진 줄에서 상자가 %d에서 시작해도 앞 라벨을 통째로 덮지 않는다',
    (edge) => {
      const core: Columns = [
        [20, 50],
        [58, 90],
        [100, 130],
        [140, 186],
        [190, 194],
        ...evenly(199, 17, 23, 13),
      ];
      const words: [number, number][] = [
        [20, 186],
        [edge, 500],
      ];
      const ink: InkPart[] = [{ x: 20, y: TOP, w: 480, h: 36, core }];
      const [item] = planLine(line('연락전화 010-1234-5678', words, ink));
      expect(item!.cover!.x).toBeGreaterThanOrEqual(186);
      expect(item!.cover!.x).toBeLessThanOrEqual(199);
    },
  );

  // 첫 글자 i(120~126)가 상자 시작 전에 끝나고 앞 단어와의 틈이 좁아 단어 사이를 못 찾는 배치다
  describe.each<[string, (columns: Columns) => InkPart[]]>([
    ['띄어 쓴 줄', glyphs],
    ['밑줄로 이어진 줄', (core) => [{ x: 60, y: TOP, w: 460, h: 36, core }]],
  ])('%s에서', (_name, inkOf) => {
    it.each([127, 130, 132])('상자가 %d에서 시작해 좁은 첫 글자를 지나쳐도 덮는다', (edge) => {
      const ink = inkOf([[60, 85], [88, 113], [120, 126], ...evenly(131, 17, 23, 17)]);
      const words: [number, number][] = [
        [60, 113],
        [edge, 520],
      ];
      const [item] = planLine(line('to ilhong@company.co.kr', words, ink));
      expect(item!.cover!.x).toBeLessThanOrEqual(120);
      expect(item!.cover!.x).toBeGreaterThan(112);
    });
  });

  it('밑줄로 이어진 줄에서 두 획으로 갈라진 첫 글자의 왼쪽 획도 덮는다', () => {
    const core: Columns = [
      [20, 50],
      [58, 90],
      [100, 130],
      [140, 186],
      [190, 194],
      // 첫 글자의 왼쪽 획과 오른쪽 획
      [198, 202],
      [208, 212],
      ...evenly(217, 17, 23, 12),
    ];
    const words: [number, number][] = [
      [20, 194],
      [211, 500],
    ];
    const ink: InkPart[] = [{ x: 20, y: TOP, w: 480, h: 36, core }];
    const [item] = planLine(line('연락전화 010-1234-5678', words, ink));
    expect(item!.cover!.x).toBeLessThanOrEqual(198);
    expect(item!.cover!.x).toBeGreaterThan(194);
  });

  it('틈을 못 찾을 때 멀리서 시작한 앞 글자는 덮지 않는다', () => {
    const ink = glyphs([[121, 145], [150, 190], ...evenly(197, 17, 23, 13)]);
    const [item] = planLine(line('010-1234-5678', [[170, 500]], ink));
    expect(item!.cover!.x).toBeGreaterThan(150);
  });

  it('틈을 못 찾아도 첫 글자의 튀어나온 획까지 덮는다', () => {
    const first: InkPart = { x: 112, y: TOP, w: 30, h: 32, core: [[121, 142]] };
    const label = glyphs([
      [60, 90],
      [95, 116],
    ]);
    const ink = [...label, first, ...glyphs(evenly(148, 17, 23, 12))];
    const [item] = planLine(line('010-1234-5678', [[130, 500]], ink));
    expect(item!.cover!.x).toBeLessThanOrEqual(112);
  });

  it('틈을 못 찾을 때 상자에 걸친 면은 첫 글자로 보지 않는다', () => {
    const ink = [solid([[180, 201]]), ...glyphs(evenly(207, 17, 23, 13))];
    const [item] = planLine(line('010-1234-5678', [[190, 500]], ink));
    expect(item!.cover!.x).toBeGreaterThan(180);
  });

  it.each([121, 123])('Vision 상자가 첫 글자보다 늦은 %i에서 시작해도 그 글자를 덮는다', (edge) => {
    const ink = glyphs([[120, 140], ...evenly(149.5, 17, 23, 12)]);
    const [item] = planLine(line('010-1234-5678', [[edge, 442]], ink));
    expect(item!.cover!.x).toBeLessThanOrEqual(120);
  });

  it('테두리와 한 덩어리가 된 가는 첫 글자까지 덮는다', () => {
    const ink = [solid([[116, 122]]), ...glyphs(evenly(125, 17, 23, 12))];
    const [item] = planLine(line('010-1234-5678', [[118, 418]], ink));
    expect(item!.cover!.x).toBeLessThanOrEqual(118);
  });

  it.each<[string, number, InkPart[]]>([
    ['뒤에 아무것도 없으면', 395, []],
    ['버튼 면이 상자 끝에서 멀면', 398, [solid([[411, 471]])]],
    ['버튼 면이 상자 끝에서 가까우면', 402, [solid([[411, 471]])]],
  ])('Vision 상자 밖의 좁은 끝 글자를 %s 덮는다', (_name, edge, extra) => {
    const ink = [...glyphs([...evenly(121, 21, 23, 11), [374, 395], [405, 409]]), ...extra];
    const [item] = planLine(line('010-1234-5671', [[118, edge]], ink));
    expect(right(item!.cover)).toBeGreaterThanOrEqual(409);
  });

  it('라벨의 좁은 끝 글자가 값 상자 안에 들어와도 라벨은 안 덮는다', () => {
    const value = PHONE.map(([a, b]): [number, number] => [a + 82, b + 82]);
    const label: Columns = [
      [121, 150],
      [154, 180],
      [186, 190],
    ];
    const words: [number, number][] = [
      [120, 182],
      [185, 500],
    ];
    const [item] = planLine(line('전화: 010-1234-5678', words, glyphs([...label, ...value])));
    expect(item!.cover!.x).toBeGreaterThanOrEqual(190);
    expect(item!.cover!.x).toBeLessThan(203);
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
