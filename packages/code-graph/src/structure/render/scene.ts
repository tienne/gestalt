/**
 * 렌더러가 돌려주는 그림 형식. 렌더러는 SVG 문자열을 직접 만들지 않고 도형 목록만 낸다.
 * SVG 글자는 이 파일이 정해 둔 칸만 골라 이스케이프해서 만든다. 렌더러가 `<image href>`나
 * `<script>`, 외부 url()을 넣을 길이 없어서 래스터화(librsvg)와 화면 양쪽에서 파일이나 네트워크를 못 읽는다
 */

/**
 * 도형 하나에 붙는 선택 대상. item은 구조 항목 ID라 Blick이 이 값으로 사용자의 선택을 받는다.
 * group은 묶음 ID라 Blick이 누르면 그 묶음을 펼치거나 접는다
 */
interface ItemRef {
  item?: string;
  group?: string;
}

interface Paint {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  /** stroke-dasharray. 숫자와 공백, 쉼표만 */
  dash?: string;
}

export interface RectShape extends ItemRef, Paint {
  type: 'rect';
  x: number;
  y: number;
  width: number;
  height: number;
  rx?: number;
}

export interface LineShape extends ItemRef, Paint {
  type: 'line';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface PathShape extends ItemRef, Paint {
  type: 'path';
  /** 경로 명령(M, L, C, Q, Z 등)과 숫자만 */
  d: string;
}

export interface CircleShape extends ItemRef, Paint {
  type: 'circle';
  cx: number;
  cy: number;
  r: number;
}

export interface TextShape extends ItemRef {
  type: 'text';
  x: number;
  y: number;
  text: string;
  size?: number;
  fill?: string;
  anchor?: 'start' | 'middle' | 'end';
  weight?: 'normal' | 'bold';
  /** mono면 고정폭 글꼴. 코드 이름과 시그니처에 쓴다 */
  font?: 'sans' | 'mono';
  /** 취소선. 삭제된 이름에 긋는다 */
  strike?: boolean;
}

export type Shape = RectShape | LineShape | PathShape | CircleShape | TextShape;

export interface Scene {
  width: number;
  height: number;
  background?: string;
  shapes: Shape[];
}

/** 캔버스 한 변의 상한(px). PNG 메모리가 변의 제곱으로 늘어서 묶는다 */
export const MAX_SCENE_SIDE = 6000;
/** 도형 수 상한 */
export const MAX_SCENE_SHAPES = 20_000;
const MAX_COORD = 100_000;
const MAX_TEXT = 200;
const MAX_ITEM_ID = 512;
const MAX_PATH = 20_000;
const MAX_FONT = 96;
const MAX_STROKE = 40;

const COLOR = /^(?:#[0-9a-fA-F]{3,8}|none|transparent)$/;
const DASH = /^[\d.\s,]{1,40}$/;
const PATH_D = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]+$/;

export class SceneError extends Error {
  constructor(message: string) {
    super(`렌더러 출력이 그림 형식에 안 맞습니다: ${message}`);
    this.name = 'SceneError';
  }
}

type Raw = Record<string, unknown>;

function num(raw: Raw, key: string, max = MAX_COORD, min = -MAX_COORD): number {
  const v = raw[key];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new SceneError(`${key}는 ${min}~${max} 사이 숫자여야 합니다`);
  }
  return v;
}

function optNum(raw: Raw, key: string, max: number, min = 0): number | undefined {
  return raw[key] === undefined ? undefined : num(raw, key, max, min);
}

function optMatch(raw: Raw, key: string, re: RegExp, maxLen: number): string | undefined {
  const v = raw[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.length > maxLen || !re.test(v)) {
    throw new SceneError(`${key} 값이 허용 형식이 아닙니다`);
  }
  return v;
}

function optRef(raw: Raw, key: 'item' | 'group'): string | undefined {
  const v = raw[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.length === 0 || v.length > MAX_ITEM_ID) {
    throw new SceneError(`${key}는 비지 않은 문자열이어야 합니다`);
  }
  return v;
}

function optItem(raw: Raw): ItemRef {
  const item = optRef(raw, 'item');
  const group = optRef(raw, 'group');
  return { ...(item !== undefined ? { item } : {}), ...(group !== undefined ? { group } : {}) };
}

function paint(raw: Raw): Paint {
  const out: Paint = {};
  const fill = optMatch(raw, 'fill', COLOR, 9);
  const stroke = optMatch(raw, 'stroke', COLOR, 11);
  const strokeWidth = optNum(raw, 'strokeWidth', MAX_STROKE);
  const dash = optMatch(raw, 'dash', DASH, 40);
  if (fill !== undefined) out.fill = fill;
  if (stroke !== undefined) out.stroke = stroke;
  if (strokeWidth !== undefined) out.strokeWidth = strokeWidth;
  if (dash !== undefined) out.dash = dash;
  return out;
}

function parseShape(value: unknown, index: number): Shape {
  if (!value || typeof value !== 'object')
    throw new SceneError(`shapes[${index}]가 객체가 아닙니다`);
  const raw = value as Raw;
  const common = { ...optItem(raw) };
  switch (raw['type']) {
    case 'rect':
      return {
        type: 'rect',
        ...common,
        ...paint(raw),
        x: num(raw, 'x'),
        y: num(raw, 'y'),
        width: num(raw, 'width', MAX_COORD, 0),
        height: num(raw, 'height', MAX_COORD, 0),
        ...(raw['rx'] !== undefined ? { rx: num(raw, 'rx', MAX_COORD, 0) } : {}),
      };
    case 'line':
      return {
        type: 'line',
        ...common,
        ...paint(raw),
        x1: num(raw, 'x1'),
        y1: num(raw, 'y1'),
        x2: num(raw, 'x2'),
        y2: num(raw, 'y2'),
      };
    case 'path': {
      const d = optMatch(raw, 'd', PATH_D, MAX_PATH);
      if (d === undefined) throw new SceneError(`shapes[${index}].d가 없습니다`);
      return { type: 'path', ...common, ...paint(raw), d };
    }
    case 'circle':
      return {
        type: 'circle',
        ...common,
        ...paint(raw),
        cx: num(raw, 'cx'),
        cy: num(raw, 'cy'),
        r: num(raw, 'r', MAX_COORD, 0),
      };
    case 'text': {
      const text = raw['text'];
      if (typeof text !== 'string')
        throw new SceneError(`shapes[${index}].text가 문자열이 아닙니다`);
      const anchor = raw['anchor'];
      const weight = raw['weight'];
      const font = raw['font'];
      const strike = raw['strike'];
      if (anchor !== undefined && anchor !== 'start' && anchor !== 'middle' && anchor !== 'end') {
        throw new SceneError('anchor는 start, middle, end 중 하나입니다');
      }
      if (weight !== undefined && weight !== 'normal' && weight !== 'bold') {
        throw new SceneError('weight는 normal, bold 중 하나입니다');
      }
      if (font !== undefined && font !== 'sans' && font !== 'mono') {
        throw new SceneError('font는 sans, mono 중 하나입니다');
      }
      if (strike !== undefined && typeof strike !== 'boolean') {
        throw new SceneError('strike는 true나 false입니다');
      }
      const size = optNum(raw, 'size', MAX_FONT, 1);
      const fill = optMatch(raw, 'fill', COLOR, 9);
      return {
        type: 'text',
        ...common,
        x: num(raw, 'x'),
        y: num(raw, 'y'),
        text: text.slice(0, MAX_TEXT),
        ...(size !== undefined ? { size } : {}),
        ...(fill !== undefined ? { fill } : {}),
        ...(anchor !== undefined ? { anchor } : {}),
        ...(weight !== undefined ? { weight } : {}),
        ...(font === 'mono' ? { font } : {}),
        ...(strike === true ? { strike } : {}),
      };
    }
    default:
      throw new SceneError(`shapes[${index}].type을 모릅니다`);
  }
}

/** 렌더러가 낸 값을 검사해 그림으로 바꾼다. 정해 둔 칸 밖의 값은 버린다 */
export function parseScene(value: unknown): Scene {
  if (!value || typeof value !== 'object') throw new SceneError('객체가 아닙니다');
  const raw = value as Raw;
  const width = num(raw, 'width', MAX_SCENE_SIDE, 1);
  const height = num(raw, 'height', MAX_SCENE_SIDE, 1);
  const shapes = raw['shapes'];
  if (!Array.isArray(shapes)) throw new SceneError('shapes가 배열이 아닙니다');
  if (shapes.length > MAX_SCENE_SHAPES) {
    throw new SceneError(`도형이 ${MAX_SCENE_SHAPES}개를 넘습니다`);
  }
  const background = optMatch(raw, 'background', COLOR, 9);
  return {
    width: Math.ceil(width),
    height: Math.ceil(height),
    ...(background !== undefined ? { background } : {}),
    shapes: shapes.map(parseShape),
  };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmt(n: number): string {
  // 소수 자릿수를 묶어 같은 그림이 늘 같은 글자가 되게 한다
  return String(Math.round(n * 100) / 100);
}

function attrs(pairs: [string, string | number | undefined][]): string {
  return pairs
    .filter((p): p is [string, string | number] => p[1] !== undefined)
    .map(([k, v]) => ` ${k}="${typeof v === 'number' ? fmt(v) : escapeXml(v)}"`)
    .join('');
}

function paintAttrs(p: Paint): [string, string | number | undefined][] {
  return [
    ['fill', p.fill],
    ['stroke', p.stroke],
    ['stroke-width', p.strokeWidth],
    ['stroke-dasharray', p.dash],
  ];
}

function shapeSvg(s: Shape): string {
  const item: [string, string | undefined] = ['data-item', s.item];
  const group: [string, string | undefined] = ['data-group', s.group];
  switch (s.type) {
    case 'rect':
      return `<rect${attrs([['x', s.x], ['y', s.y], ['width', s.width], ['height', s.height], ['rx', s.rx], ...paintAttrs(s), item, group])}/>`;
    case 'line':
      return `<line${attrs([['x1', s.x1], ['y1', s.y1], ['x2', s.x2], ['y2', s.y2], ...paintAttrs(s), item, group])}/>`;
    case 'path':
      return `<path${attrs([['d', s.d], ...paintAttrs({ fill: 'none', ...s }), item, group])}/>`;
    case 'circle':
      return `<circle${attrs([['cx', s.cx], ['cy', s.cy], ['r', s.r], ...paintAttrs(s), item, group])}/>`;
    case 'text':
      return `<text${attrs([
        ['x', s.x],
        ['y', s.y],
        ['font-size', s.size],
        ['fill', s.fill],
        ['text-anchor', s.anchor],
        ['font-weight', s.weight],
        ['font-family', s.font === 'mono' ? 'monospace' : undefined],
        ['text-decoration', s.strike ? 'line-through' : undefined],
        item,
        group,
      ])}>${escapeXml(s.text)}</text>`;
  }
}

/** 그림을 SVG 글자로 만든다. 같은 그림이면 늘 같은 글자다 */
export function sceneToSvg(scene: Scene): string {
  const { width, height } = scene;
  const bg = scene.background
    ? `<rect x="0" y="0" width="${width}" height="${height}" fill="${escapeXml(scene.background)}"/>`
    : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="sans-serif">` +
    bg +
    scene.shapes.map(shapeSvg).join('') +
    '</svg>'
  );
}

/** 그림에 나온 묶음 ID. 화면이 펼치고 접을 수 있는 대상이다 */
export function sceneGroupIds(scene: Scene): string[] {
  return [...new Set(scene.shapes.flatMap((s) => (s.group ? [s.group] : [])))];
}

/** 그림에 나온 항목 ID. 화면이 고를 수 있는 대상이다 */
export function sceneItemIds(scene: Scene): string[] {
  return [...new Set(scene.shapes.flatMap((s) => (s.item ? [s.item] : [])))];
}
