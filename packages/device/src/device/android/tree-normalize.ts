import { clipToScreen, orientationOf } from '../tree.js';
import {
  DeviceError,
  type Element,
  type ElementRole,
  type Frame,
  type ScreenSize,
  type ScreenTree,
} from '../types.js';

/** 비밀번호 칸의 글자는 결과로 나가지 않게 이 값으로 바꾼다 */
const MASKED_VALUE = '••••••';

/** adb 덤프와 보조 앱 트리를 이 모양으로 바꾼 뒤 같은 규칙으로 요소를 뽑는다 */
interface RawNode {
  className: string;
  text: string;
  desc: string;
  hint: string;
  frame: Frame | null;
  clickable: boolean;
  checkable: boolean;
  checked: boolean;
  enabled: boolean;
  password: boolean;
  editable: boolean;
  children: RawNode[];
}

/**
 * 보조 앱이 보내는 트리. 빈 글자와 false는 보내지 않는다(enabled만 false일 때 보낸다).
 * native/android-helper의 TreeReader.java가 이 모양으로 만든다.
 */
export interface HelperNode {
  class: string;
  text?: string;
  desc?: string;
  hint?: string;
  /** 왼쪽, 위, 오른쪽, 아래 */
  bounds: [number, number, number, number];
  clickable?: boolean;
  checkable?: boolean;
  checked?: boolean;
  enabled?: boolean;
  password?: boolean;
  editable?: boolean;
  /** true면 text가 사용자가 적은 글이 아니라 안내 글이다 */
  showingHint?: boolean;
  children?: HelperNode[];
}

export interface HelperTree {
  package: string | null;
  /** 지금 방향 기준 화면 크기 */
  width: number;
  height: number;
  root: HelperNode;
}

const ROLE_BY_CLASS: [suffix: RegExp, role: ElementRole][] = [
  [/(?:EditText|AutoCompleteTextView|SearchAutoComplete)$/, 'text_field'],
  [/RadioButton$/, 'radio'],
  [/(?:Switch|SwitchCompat|SwitchMaterial|ToggleButton)$/, 'switch'],
  [/CheckBox$/, 'checkbox'],
  [/(?:SeekBar|RatingBar|Slider)$/, 'slider'],
  [/ProgressBar$/, 'progress'],
  [/WebView$/, 'web_view'],
  [/Button$/, 'button'],
];

function roleOf(node: RawNode): ElementRole {
  if (node.editable) return 'text_field';
  const known = ROLE_BY_CLASS.find(([suffix]) => suffix.test(node.className));
  if (known) return known[1];
  if (node.checkable) return 'checkbox';
  if (node.clickable) return 'button';
  if (/ImageView$|\.Image$/.test(node.className)) return 'image';
  if (/TextView$/.test(node.className) || node.text) return 'text';
  return 'other';
}

function isInteractive(node: RawNode): boolean {
  return node.clickable || node.checkable || roleOf(node) === 'text_field';
}

function ownLabel(node: RawNode): string {
  // 입력 칸이 아닌 클래스에도 비밀번호 표시가 붙을 수 있다
  const text = node.password || roleOf(node) === 'text_field' ? '' : node.text;
  return (node.desc || text || node.hint).trim();
}

/** 따로 누를 수 있는 자손은 자기 요소로 나가므로 라벨을 빌려오지 않는다 */
function passiveLabels(node: RawNode): string[] {
  return node.children.flatMap((child) => {
    if (isInteractive(child)) return [];
    const label = ownLabel(child);
    return [...(label ? [label] : []), ...passiveLabels(child)];
  });
}

function hasInteractiveDescendant(node: RawNode): boolean {
  return node.children.some((child) => isInteractive(child) || hasInteractiveDescendant(child));
}

function valueOf(node: RawNode, role: ElementRole): string | null {
  if (role === 'text_field') {
    if (node.password) return node.text ? MASKED_VALUE : '';
    return node.text;
  }
  if (node.checkable || role === 'switch' || role === 'checkbox' || role === 'radio') {
    return node.checked ? 'on' : 'off';
  }
  return null;
}

function collect(node: RawNode, screen: ScreenSize, coveredLabel: string, out: Element[]): void {
  const role = roleOf(node);
  const interactive = isInteractive(node);
  let label = ownLabel(node);
  if (!label && interactive && role !== 'text_field') {
    const borrowed = [...new Set(passiveLabels(node))];
    if (borrowed.length === 1) label = borrowed[0]!;
  }

  const frame = node.frame && clipToScreen(node.frame, screen);
  // 부모가 이미 같은 라벨로 나갔으면 글자만 있는 자손을 또 싣지 않는다
  const repeated = !interactive && label !== '' && label === coveredLabel;
  // 라벨이 없어도 누를 수 있는 자리는 좌표로 누를 수 있게 남긴다. 자손이 대신 나가면 뺀다
  const worthWithoutLabel =
    role === 'text_field' ||
    node.checkable ||
    (interactive && passiveLabels(node).length === 0 && !hasInteractiveDescendant(node)) ||
    (role === 'web_view' && node.children.length === 0);

  if (frame && !repeated && (label || worthWithoutLabel)) {
    out.push({ label, value: valueOf(node, role), role, frame, enabled: node.enabled });
  }

  const covered = interactive ? label : coveredLabel;
  for (const child of node.children) collect(child, screen, covered, out);
}

function toScreenTree(
  root: RawNode,
  screenSize: ScreenSize,
  foregroundApp: string | null,
  source: ScreenTree['source'],
): ScreenTree {
  const elements: Element[] = [];
  collect(root, screenSize, '', elements);
  return { elements, screenSize, orientation: orientationOf(screenSize), foregroundApp, source };
}

const NAMED_ENTITIES: Record<string, string> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
};

const HEX = 16;
const MAX_CODE_POINT = 0x10ffff;

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, body: string) => {
    if (!body.startsWith('#')) return NAMED_ENTITIES[body] ?? whole;
    const code = /^#x/i.test(body) ? parseInt(body.slice(2), HEX) : Number(body.slice(1));
    return code <= MAX_CODE_POINT ? String.fromCodePoint(code) : whole;
  });
}

function parseAttributes(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(/([\w:-]+)="([^"]*)"/g)) {
    attributes.set(match[1]!, decodeEntities(match[2]!));
  }
  return attributes;
}

function parseBounds(value: string | undefined): Frame | null {
  const match = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(value ?? '');
  if (!match) return null;
  return frameOf([Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])]);
}

function frameOf([left, top, right, bottom]: HelperNode['bounds']): Frame {
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function rawFromAttributes(attributes: Map<string, string>): RawNode {
  const text = attributes.get('text') ?? '';
  const hint = attributes.get('hint') ?? '';
  const className = attributes.get('class') ?? '';
  const flag = (name: string): boolean => attributes.get(name) === 'true';
  return {
    className,
    // 빈 입력 칸은 안내 글이 text에도 그대로 실린다
    text: hint !== '' && text === hint ? '' : text,
    desc: attributes.get('content-desc') ?? '',
    hint,
    frame: parseBounds(attributes.get('bounds')),
    clickable: flag('clickable'),
    checkable: flag('checkable'),
    checked: flag('checked'),
    enabled: attributes.get('enabled') !== 'false',
    password: flag('password'),
    editable: false,
    children: [],
  };
}

export interface AdbDump {
  package: string | null;
  /** 90도씩 몇 번 돌아갔는지. 1과 3이면 가로세로가 바뀐다 */
  rotation: number;
  root: RawNode;
}

/** uiautomator가 만드는 정해진 모양만 읽는다. 일반 XML 파서가 아니다 */
export function parseAdbDump(xml: string): AdbDump {
  const root = rawFromAttributes(new Map());
  const stack: RawNode[] = [root];
  let rotation: number | null = null;
  let packageName: string | null = null;

  for (const match of xml.matchAll(/<(\/?)(hierarchy|node)\b((?:[^"<>]|"[^"]*")*)>/g)) {
    const [, closing, tag, body] = match;
    if (tag === 'hierarchy') {
      if (!closing) rotation = Number(parseAttributes(body!).get('rotation') ?? 0);
      continue;
    }
    if (closing) {
      stack.pop();
      if (stack.length === 0) break;
      continue;
    }
    const attributes = parseAttributes(body!);
    packageName ??= attributes.get('package') || null;
    const node = rawFromAttributes(attributes);
    stack.at(-1)!.children.push(node);
    if (!body!.endsWith('/')) stack.push(node);
  }

  if (rotation === null || !Number.isInteger(rotation) || stack.length !== 1) {
    throw new DeviceError('failed', '화면 덤프를 끝까지 못 읽었어요');
  }
  return { package: packageName, rotation, root };
}

/** naturalSize는 기기를 세웠을 때의 화면 크기(wm size)다 */
export function treeFromAdbDump(xml: string, naturalSize: ScreenSize): ScreenTree {
  const dump = parseAdbDump(xml);
  const screenSize =
    dump.rotation % 2 === 0
      ? naturalSize
      : { width: naturalSize.height, height: naturalSize.width };
  return toScreenTree(dump.root, screenSize, dump.package, 'adb');
}

function rawFromHelper(node: HelperNode): RawNode {
  const text = node.text ?? '';
  return {
    className: node.class,
    text: node.showingHint ? '' : text,
    desc: node.desc ?? '',
    hint: node.hint ?? (node.showingHint ? text : ''),
    frame: frameOf(node.bounds),
    clickable: node.clickable ?? false,
    checkable: node.checkable ?? false,
    checked: node.checked ?? false,
    enabled: node.enabled ?? true,
    password: node.password ?? false,
    editable: node.editable ?? false,
    children: (node.children ?? []).map(rawFromHelper),
  };
}

export function treeFromHelper(tree: HelperTree): ScreenTree {
  return toScreenTree(
    rawFromHelper(tree.root),
    { width: tree.width, height: tree.height },
    tree.package,
    'android-helper',
  );
}
