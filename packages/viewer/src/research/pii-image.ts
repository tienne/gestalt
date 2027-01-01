import { execFile } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { PiiRedactor, PiiSpan } from './pii.js';
import { errorMessage } from '#core/core/errors.js';

const execFileAsync = promisify(execFile);
const MAX_SWIFT_OUTPUT_BYTES = 64 * 1024 * 1024;

const visionBoxSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
const ocrTokenSchema = z.object({ start: z.number(), end: z.number(), box: visionBoxSchema });

/** 배경과 다른 색으로 이어진 픽셀 덩어리의 칸. 글자 하나보다 크면 core에 줄 가운데 높이에서 차지한 열 구간이 있다 */
const inkPartSchema = visionBoxSchema.extend({
  core: z.array(z.tuple([z.number(), z.number()])).nullish(),
});
const ocrLineSchema = z.object({
  text: z.string(),
  box: visionBoxSchema,
  confidence: z.number(),
  tokens: z.array(ocrTokenSchema),
  ink: z.array(inkPartSchema).optional(),
});
const ocrResultSchema = z.object({
  width: z.number(),
  height: z.number(),
  languages: z.array(z.string()),
  lines: z.array(ocrLineSchema),
  faces: z.array(visionBoxSchema),
  barcodes: z.array(
    z.object({ payload: z.string().nullish(), symbology: z.string(), box: visionBoxSchema }),
  ),
});

export type VisionBox = z.infer<typeof visionBoxSchema>;
export type OcrToken = z.infer<typeof ocrTokenSchema>;
export type InkPart = z.infer<typeof inkPartSchema>;
export type OcrLine = z.infer<typeof ocrLineSchema>;
export type OcrResult = z.infer<typeof ocrResultSchema>;

export interface PaintItem {
  type: 'text' | 'avatar' | 'barcode';
  /** 가짜 값을 그릴 칸 */
  box: VisionBox;
  /** 배경색으로 지울 칸. 글자 항목에만 있다 */
  cover?: VisionBox;
  text?: string;
}

export interface RedactionPlan {
  items: PaintItem[];
  counts: { text: number; avatars: number; barcodes: number };
}

export type PiiState = 'replaced' | 'none' | 'unchecked';

export interface ImageRedactionResult {
  pii: PiiState;
  outputPath: string;
  counts: RedactionPlan['counts'];
  warnings: string[];
}

function union(boxes: VisionBox[]): VisionBox {
  const x1 = Math.min(...boxes.map((b) => b.x));
  const y1 = Math.min(...boxes.map((b) => b.y));
  const x2 = Math.max(...boxes.map((b) => b.x + b.w));
  const y2 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** 라벨 줄의 값은 같은 행 오른쪽이나 바로 아래 줄에 있다 */
function valueLineFor(label: OcrLine, lines: OcrLine[], labelIdx: number): number {
  const lb = label.box;
  const cy = lb.y + lb.h / 2;
  let best = -1;
  let bestDist = Infinity;
  lines.forEach((cand, i) => {
    if (i === labelIdx) return;
    const cb = cand.box;
    const sameRow =
      Math.abs(cb.y + cb.h / 2 - cy) < Math.max(lb.h, cb.h) * 0.6 && cb.x >= lb.x + lb.w * 0.5;
    const below =
      cb.y >= lb.y + lb.h * 0.8 &&
      cb.y - (lb.y + lb.h) < lb.h * 2.5 &&
      Math.abs(cb.x - lb.x) < Math.max(lb.w, lb.h * 6);
    if (!sameRow && !below) return;
    const dist = sameRow
      ? cb.x - (lb.x + lb.w)
      : (cb.y - (lb.y + lb.h)) * 2 + Math.abs(cb.x - lb.x);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  });
  return best;
}

interface WordBox {
  start: number;
  end: number;
  box: VisionBox;
}

/** 줄을 공백으로 나눈 단어의 칸. Vision이 칸을 안 준 단어는 글자 수 비율로 어림한다 */
function wordBoxes(line: OcrLine): WordBox[] {
  const len = Math.max(1, line.text.length);
  return [...line.text.matchAll(/\S+/g)].map((m) => {
    const start = m.index;
    const end = start + m[0].length;
    const token = line.tokens.find((t) => t.start < end && t.end > start);
    const b = line.box;
    const guess = { x: b.x + (b.w * start) / len, y: b.y, w: (b.w * (end - start)) / len, h: b.h };
    return { start, end, box: token?.box ?? guess };
  });
}

interface InkCluster {
  x0: number;
  x1: number;
  /** 7의 윗변처럼 줄 가운데 높이를 지나지 않아 x0, x1에서 빠진 획까지 넣은 좌우 끝 */
  outer: [number, number];
  /** 글자가 아니라 테두리나 그림처럼 글자보다 큰 덩어리다 */
  solid: boolean;
}

// 줄 높이에 곱하는 비율. 합성 이미지에서 Vision 상자의 오른쪽 끝은 0.3까지 짧고
// 왼쪽 끝은 0.5까지 앞 단어 쪽으로 일찍 시작했다. 단어 사이는 0.3 안팎이고 글자 사이는 대개 0.1 아래다
const WORD_GAP = 0.2;
const CLEAR_WORD_GAP = 0.25;
const NARROW_GLYPH = 0.2;
// 늦게 시작한 상자의 첫 글자는 밖으로 조금만 나간다. 이보다 멀리 나간 획은 앞 단어일 가능성이 커서
// 틈 하한을 WORD_GAP으로 낮춘다. 틈을 못 찾았을 때는 이 안에서 시작한 획만 첫 글자로 보고 덮는다
const OTHER_WORD_OVERSHOOT = 0.3;
const THIN = 0.15;
const RULE_LENGTH = 1.2;
const LINE_OVERSHOOT = 0.25;
const MIN_PAD_RATIO = 0.05;
const STROKE_OVERHANG = 0.3;
// inward와 outward는 상자 끝에서 단어 사이를 찾아볼 거리, reach는 끝 글자가 상자 밖으로 나갈 수 있는 거리다.
// 오른쪽 reach는 재 본 최대 0.3에 여유를 더했다. 줄 높이도 배치에 따라 흔들려서 딱 맞추면 끝 글자를 놓친다
const RIGHT_EDGE = { inward: 0.6, outward: 0.7, reach: 0.4 };
const LEFT_EDGE = { inward: 0.7, outward: 0.5, reach: 0 };
// 끝 글자일 수 있는 획을 이웃으로 남기려면 틈이 하한 이상이면서 단어 안쪽에서 가장 넓은 틈의 이 배수 이상이어야 한다.
// 하한은 CLEAR_WORD_GAP이고 상자 밖으로 멀리 나간 앞 단어는 WORD_GAP이다
const CLEARLY_WIDER = 1.3;
// 단어 경계를 못 찾았을 때 넓히는 폭. 옆 글자가 지워져도 원래 글자가 남는 것보다 낫다
const BLIND_PAD = { left: 0.1, right: 0.5, y: 0.15 };

const MIN_PAD_PX = 2;

function isGlyphOf(line: VisionBox, part: InkPart): boolean {
  const top = Math.max(line.y, part.y);
  const bottom = Math.min(line.y + line.h, part.y + part.h);
  return bottom - top >= part.h / 2;
}

/** 밑줄이나 테두리 가로선처럼 납작하고 긴 덩어리. 모든 열을 채우므로 단어 사이를 찾을 때 뺀다 */
function isRule(line: VisionBox, part: InkPart): boolean {
  return part.h <= line.h * THIN && part.w > line.h * RULE_LENGTH;
}

/** 줄보다 큰 덩어리(버튼 바깥, 사진, 입력창 테두리)인지 본다 */
function isSolid(line: VisionBox, part: InkPart): boolean {
  if (!part.core) return false;
  const over = line.h * LINE_OVERSHOOT;
  const reachesOut = part.y <= line.y - over || part.y + part.h >= line.y + line.h + over;
  return part.h > line.h + over || reachesOut;
}

function inkClusters(line: OcrLine): InkCluster[] {
  const spans: InkCluster[] = [];
  for (const part of line.ink ?? []) {
    if (isRule(line.box, part)) continue;
    const solid = isSolid(line.box, part);
    if (!solid && !isGlyphOf(line.box, part)) continue;
    // 줄 높이보다 넓은 덩어리는 밑줄로 이어진 글자나 테두리일 수 있어 칸 전체가 찼다고 보지 않는다
    const columns = part.core ?? [[part.x, part.x + part.w] as [number, number]];
    for (const [x0, x1] of columns) {
      spans.push({ x0, x1, solid, outer: solid ? [x0, x1] : [part.x, part.x + part.w] });
    }
  }
  spans.sort((a, b) => a.x0 - b.x0);
  const merged: InkCluster[] = [];
  for (const s of spans) {
    const last = merged.at(-1);
    if (last && s.x0 <= last.x1) {
      last.x1 = Math.max(last.x1, s.x1);
      last.solid ||= s.solid;
      last.outer = [Math.min(last.outer[0], s.outer[0]), Math.max(last.outer[1], s.outer[1])];
    } else {
      merged.push({ ...s });
    }
  }
  return merged;
}

interface WordEdge {
  ink: number;
  gap: number;
  outer: number;
}

/**
 * 단어의 오른쪽 끝을 픽셀로 찾는다. 왼쪽 끝은 좌표 부호를 뒤집어 같은 함수로 찾는다.
 * `word`는 그 끝에 있는 단어의 Vision 칸이다. 확실한 단어 사이가 없으면 undefined다
 */
function findEdge(
  clusters: InkCluster[],
  word: { x0: number; x1: number },
  h: number,
  range: typeof RIGHT_EDGE,
): WordEdge | undefined {
  // 끝 글자가 닿을 수 있는 가장 바깥 자리
  const limit = word.x1 + h * range.reach;
  // 좁은 글자도 폭이 있어서 여기보다 앞에서 시작한 획만 끝 글자일 수 있다. 더 바깥에서 시작하면 옆 단어로 본다
  const glyphStartLimit = limit - h * NARROW_GLYPH;
  const gaps = clusters.map((c, i) => {
    const next = clusters[i + 1];
    const width = next ? next.x0 - c.x1 : Infinity;
    return { at: c.x1, width, outer: c.outer[1], isWordEnd: !c.solid && width >= h * WORD_GAP };
  });
  const near = gaps.filter(
    (g) => g.isWordEnd && g.at >= word.x1 - h * range.inward && g.at <= word.x1 + h * range.outward,
  );
  // 좁은 끝 글자가 이웃으로 남지 않게 끝 글자가 닿을 수 있는 거리 안에서 가장 바깥 틈을 고른다
  const best = near.filter((g) => g.at <= limit).at(-1) ?? near[0];
  if (!best) return undefined;

  const outside = clusters.filter((c) => c.x0 >= best.at && c.x0 < limit);
  // 끝 글자가 테두리나 버튼 면에 붙어 한 덩어리가 됐을 수 있다
  if (outside.some((c) => c.solid)) return undefined;
  const maybeLast = outside.filter((c) => c.x0 < glyphStartLimit).at(-1);
  if (maybeLast) {
    // 끝 글자가 상자 밖에 있을 수 있는 쪽에서 바로 뒤에 아이콘이나 테두리가 붙으면 그 앞 틈을 단어 사이로 착각한다
    if (range.reach > 0 && !gaps[clusters.indexOf(maybeLast)]!.isWordEnd) return undefined;
    // 왼쪽 상자는 앞 단어 안에서 시작하는 일이 잦다. OTHER_WORD_OVERSHOOT 넘게 상자 밖으로 나간 획은
    // 앞 단어일 가능성이 커서 고정 하한만 WORD_GAP으로 낮춘다. 단어 안쪽 틈과 견주는 조건은 그대로다
    const isOtherWord =
      range.reach === 0 && outside.every((c) => c.x1 > word.x1 + h * OTHER_WORD_OVERSHOOT);
    const clearGap = isOtherWord ? WORD_GAP : CLEAR_WORD_GAP;
    const inner = gaps.filter((g) => g.at > word.x0 && g.at < best.at);
    const widestInner = Math.max(0, ...inner.map((g) => g.width));
    if (best.width < Math.max(h * clearGap, widestInner * CLEARLY_WIDER)) return undefined;
  }
  return { ink: best.at, gap: best.width, outer: best.outer };
}

const mirror = (c: InkCluster): InkCluster => ({
  x0: -c.x1,
  x1: -c.x0,
  outer: [-c.outer[1], -c.outer[0]],
  solid: c.solid,
});

/** 단어들의 원래 글자를 남김없이 지울 칸과 가짜 값을 그릴 칸을 정한다 */
function coverWords(line: OcrLine, words: WordBox[]): { box: VisionBox; cover: VisionBox } {
  const box = union(words.map((w) => w.box));
  const h = line.box.h;
  const clusters = inkClusters(line);
  const first = words[0]!.box;
  const last = words.at(-1)!.box;
  const right = findEdge(clusters, { x0: last.x, x1: last.x + last.w }, h, RIGHT_EDGE);
  const left = findEdge(
    clusters.map(mirror).reverse(),
    { x0: -(first.x + first.w), x1: -first.x },
    h,
    LEFT_EDGE,
  );

  // 튀어나온 획까지 덮되 옆 단어와의 틈 절반은 넘지 않는다
  const padOf = (e: WordEdge) => {
    const overhang = Math.min(e.outer - e.ink, h * STROKE_OVERHANG);
    const floor = Math.max(MIN_PAD_PX, h * MIN_PAD_RATIO);
    return Math.min(Math.max(floor, overhang), e.gap / 2);
  };
  // 상자보다 먼저 시작한 첫 글자는 상자 앞에서 끝나는 좁은 글자까지 그 시작부터 덮는다. 이때 앞 라벨의 끝 획도
  // 지워질 수 있다. 첫 글자 뒤 틈이 단어 사이만큼 넓으면 위에서 left를 찾은 것으로 끝나 첫 글자가 남는다.
  // 밑줄로 이어진 줄은 outer가 줄 전체라 앞 획에서 멈춘다. 다만 좁은 앞 획은 두 획으로 갈라진 첫 글자의
  // 왼쪽일 수 있어 함께 덮는다. 그래서 라벨 끝의 좁은 획도 지워질 수 있다.
  // 첫 글자가 테두리나 면과 한 덩어리면 BLIND_PAD.left만큼만 넓혀서 그보다 늦은 상자에서는 남을 수 있다
  const firstGlyphStarts = clusters.flatMap((c, i) => {
    if (c.solid || c.x0 >= box.x || c.x0 < box.x - h * OTHER_WORD_OVERSHOOT) return [];
    const start = Math.max(c.outer[0], c.x0 - h * STROKE_OVERHANG) - 1;
    const prev = clusters[i - 1];
    if (!prev || c.outer[0] > prev.x0) return [start];
    const stop = prev.x1 - prev.x0 <= h * NARROW_GLYPH ? prev.x0 - 1 : prev.x1;
    return [Math.max(start, stop)];
  });
  const x0 = left
    ? -left.ink - padOf(left)
    : Math.min(box.x - h * BLIND_PAD.left, ...firstGlyphStarts);
  const x1 = right ? right.ink + padOf(right) : box.x + box.w + h * BLIND_PAD.right;
  const padY = left && right ? 1 : h * BLIND_PAD.y;
  let y0 = box.y - padY;
  let y1 = box.y + box.h + padY;
  for (const part of line.ink ?? []) {
    if (part.x + part.w <= x0 || part.x >= x1) continue;
    if (isRule(line.box, part) || isSolid(line.box, part) || !isGlyphOf(line.box, part)) continue;
    y0 = Math.min(y0, part.y - 1);
    y1 = Math.max(y1, part.y + part.h + 1);
  }

  const textX0 = left ? -left.ink : box.x;
  const textX1 = right ? right.ink : box.x + box.w;
  return {
    box: { x: textX0, y: box.y, w: Math.max(1, textX1 - textX0), h: box.h },
    cover: { x: x0, y: y0, w: Math.max(1, x1 - x0), h: y1 - y0 },
  };
}

interface CoverGroup {
  words: WordBox[];
  spans: PiiSpan[];
}

/** 단어 단위로 지우므로 같은 단어에 걸친 개인정보는 한 항목으로 묶는다. 따로 그리면 서로의 원문을 다시 그린다 */
function groupSpans(line: OcrLine, spans: PiiSpan[]): CoverGroup[] {
  const words = wordBoxes(line);
  const groups: CoverGroup[] = [];
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    const hit = words.filter((w) => w.start < span.end && w.end > span.start);
    const prev = groups.at(-1);
    if (prev && hit[0] && prev.words.includes(hit[0])) {
      prev.spans.push(span);
      prev.words.push(...hit.filter((w) => !prev.words.includes(w)));
    } else if (hit.length > 0) {
      groups.push({ words: hit, spans: [span] });
    }
  }
  return groups;
}

function replacedText(line: OcrLine, group: CoverGroup): string {
  let pos = group.words[0]!.start;
  let out = '';
  for (const span of group.spans) {
    out += line.text.slice(pos, span.start) + span.replacement;
    pos = span.end;
  }
  return out + line.text.slice(pos, Math.max(pos, group.words.at(-1)!.end));
}

/** OCR 결과에서 가려야 할 칸과 그 자리에 그릴 가짜 값을 정한다. 이미지는 건드리지 않는다 */
export function planRedaction(ocr: OcrResult, pii: PiiRedactor): RedactionPlan {
  const items: PaintItem[] = [];
  const counts = { text: 0, avatars: 0, barcodes: 0 };

  const ctxByLine = new Map<number, string>();
  ocr.lines.forEach((line, i) => {
    const kind = pii.labelKindOf(line.text);
    if (!kind) return;
    const target = valueLineFor(line, ocr.lines, i);
    if (target >= 0 && !ctxByLine.has(target)) ctxByLine.set(target, kind);
  });

  ocr.lines.forEach((line, i) => {
    // 라벨 줄에도 "주문자 (홍길동님)"처럼 값이 함께 적힐 수 있다
    const ctx = pii.labelKindOf(line.text) ? null : (ctxByLine.get(i) ?? null);
    const spans = pii.detect(line.text, ctx);
    for (const group of groupSpans(line, spans)) {
      items.push({
        type: 'text',
        ...coverWords(line, group.words),
        text: replacedText(line, group),
      });
      counts.text += group.spans.length;
    }
  });

  for (const face of ocr.faces) {
    items.push({ type: 'avatar', box: face });
    counts.avatars++;
  }
  for (const code of ocr.barcodes) {
    const fake = code.payload ? pii.fakeDigits(code.payload) : undefined;
    items.push({ type: 'barcode', box: code.box, ...(fake ? { text: fake } : {}) });
    counts.barcodes++;
  }
  return { items, counts };
}

export type VisionRunner = (args: string[]) => Promise<string>;

export function swiftRunner(scriptPath: string, timeoutMs = 180_000): VisionRunner {
  const options = { timeout: timeoutMs, maxBuffer: MAX_SWIFT_OUTPUT_BYTES };
  return async (args) => {
    if (args[0] !== 'ocr') {
      const { stdout } = await execFileAsync('swift', [scriptPath, ...args], options);
      return stdout;
    }

    // Vision을 부르면 stdout에 진단 메시지가 섞일 수 있다.
    const dir = mkdtempSync(join(tmpdir(), 'ges-pii-ocr-'));
    const resultPath = join(dir, 'result.json');
    try {
      await execFileAsync('swift', [scriptPath, ...args, resultPath], options);
      if ((await stat(resultPath)).size > MAX_SWIFT_OUTPUT_BYTES) {
        throw new Error('OCR 결과가 허용 크기를 넘었다.');
      }
      const bytes = await readFile(resultPath);
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

let visionProbe: Promise<boolean> | undefined;

/** macOS이고 swift 도구체인이 있을 때만 Vision을 쓸 수 있다. 첫 호출 결과를 프로세스 동안 재사용한다 */
export function isVisionAvailable(): Promise<boolean> {
  visionProbe ??=
    process.platform !== 'darwin'
      ? Promise.resolve(false)
      : execFileAsync('swift', ['--version'], { timeout: 15_000 }).then(
          () => true,
          () => false,
        );
  return visionProbe;
}

export function outputExtFor(inputPath: string, replaced: boolean): string {
  const ext = extname(inputPath).toLowerCase();
  if (!replaced) return ext;
  return ext === '.png' ? '.png' : '.jpg';
}

export interface RedactImageOptions {
  inputPath: string;
  /** 확장자를 뺀 출력 경로. 실제 확장자는 결과의 outputPath에 있다 */
  outputBase: string;
  pii: PiiRedactor;
  run: VisionRunner | undefined;
}

/**
 * 이미지 한 장의 개인정보를 가짜 값으로 바꿔 저장한다.
 * - Vision을 못 쓰면 원본을 그대로 복사하고 `unchecked`로 남긴다
 * - 탐지가 0건이면 원본을 복사하고 `none`이다. 라벨 없는 이름은 못 잡을 수 있어서 보증은 아니다
 */
export async function redactImageFile(opts: RedactImageOptions): Promise<ImageRedactionResult> {
  const warnings: string[] = [];
  const emptyCounts = { text: 0, avatars: 0, barcodes: 0 };
  const copyAs = (replaced: boolean): string => {
    const out = opts.outputBase + outputExtFor(opts.inputPath, replaced);
    copyFileSync(opts.inputPath, out);
    return out;
  };

  if (!opts.run) {
    warnings.push(
      'Vision을 쓸 수 없는 환경이라 개인정보 치환을 못 했다. 캡처는 unchecked로 남고 공유용 HTML 렌더가 막힌다.',
    );
    return { pii: 'unchecked', outputPath: copyAs(false), counts: emptyCounts, warnings };
  }

  let ocr: OcrResult;
  try {
    const result = ocrResultSchema.safeParse(JSON.parse(await opts.run(['ocr', opts.inputPath])));
    if (!result.success) throw new Error('OCR 결과의 형식이 올바르지 않다.');
    ocr = result.data;
  } catch (e) {
    const reason = e instanceof SyntaxError ? 'OCR 결과를 JSON으로 읽을 수 없다.' : errorMessage(e);
    warnings.push(`OCR을 못 돌려 치환을 건너뛰었다: ${reason}`);
    return { pii: 'unchecked', outputPath: copyAs(false), counts: emptyCounts, warnings };
  }

  const plan = planRedaction(ocr, opts.pii);
  if (plan.items.length === 0) {
    return { pii: 'none', outputPath: copyAs(false), counts: plan.counts, warnings };
  }

  const outputPath = opts.outputBase + outputExtFor(opts.inputPath, true);
  const dir = mkdtempSync(join(tmpdir(), 'ges-pii-'));
  try {
    const planPath = join(dir, 'plan.json');
    writeFileSync(planPath, JSON.stringify({ items: plan.items }), { mode: 0o600 });
    await opts.run(['paint', opts.inputPath, planPath, outputPath]);
  } catch (e) {
    warnings.push(`치환 그리기에 실패했다: ${errorMessage(e)}`);
    return { pii: 'unchecked', outputPath: copyAs(false), counts: emptyCounts, warnings };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { pii: 'replaced', outputPath, counts: plan.counts, warnings };
}
