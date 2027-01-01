import { isPlainObject } from '#core/core/json-file.js';
import { clipToScreen, orientationOf } from '../tree.js';
import type { Element, ElementRole, Frame, ScreenSize, ScreenTree } from '../types.js';

/**
 * 러너가 보내는 트리. 빈 글자와 기본값은 보내지 않는다.
 * native/ios-runner의 TreeReader.swift가 이 모양으로 만든다.
 * 비밀번호 칸을 가리는 일은 TreeReader.swift 몫이고 여기서는 다시 가리지 않는다.
 */
export interface RunnerNode {
  type: string;
  /** 왼쪽, 위, 너비, 높이 */
  frame: [number, number, number, number];
  label?: string;
  value?: string;
  placeholder?: string;
  enabled?: boolean;
  selected?: boolean;
  children?: RunnerNode[];
}

export interface RunnerTree {
  bundleId: string;
  /** 지금 방향 기준 화면 크기 */
  width: number;
  height: number;
  root: RunnerNode;
}

const ROLES: Record<string, ElementRole> = {
  button: 'button',
  pop_up_button: 'button',
  menu_button: 'button',
  toolbar_button: 'button',
  key: 'button',
  tab: 'button',
  link: 'button',
  icon: 'button',
  menu_item: 'button',
  radio_button: 'radio',
  check_box: 'checkbox',
  switch: 'switch',
  toggle: 'switch',
  slider: 'slider',
  progress_indicator: 'progress',
  activity_indicator: 'progress',
  static_text: 'text',
  text_field: 'text_field',
  secure_text_field: 'text_field',
  search_field: 'text_field',
  text_view: 'text_field',
  image: 'image',
  web_view: 'web_view',
};

const INTERACTIVE: ReadonlySet<ElementRole> = new Set<ElementRole>([
  'button',
  'radio',
  'checkbox',
  'switch',
  'slider',
  'text_field',
]);

const SWITCH_VALUES: Record<string, string> = { '0': 'off', '1': 'on' };

/** 키보드가 이보다 아래까지 내려오면 화면 아래에 붙은 것으로 본다. 세로 화면은 키보드 밑에 여백이 있다 */
const DOCKED_BOTTOM = 0.8;

/** 화면 전체를 덮고 앱 이름을 라벨로 달고 있어서 제목과 라벨이 겹친다 */
const UNNAMED_TYPES: ReadonlySet<string> = new Set(['application', 'window']);

function roleOf({ type }: RunnerNode): ElementRole {
  return ROLES[type] ?? 'other';
}

function isInteractive(node: RunnerNode): boolean {
  return INTERACTIVE.has(roleOf(node));
}

/** 스크롤 막대는 종류가 other로만 나와서 라벨로 가린다. 한 화면에 같은 것이 여러 번 나온다 */
function isScrollBar({ type, label = '', value = '' }: RunnerNode): boolean {
  return type === 'other' && /%$/.test(value) && /스크롤 막대|scroll bar/i.test(label);
}

function childrenOf(node: RunnerNode): RunnerNode[] {
  return (node.children ?? []).filter((child) => !isScrollBar(child));
}

function labelFallback(node: RunnerNode): string | undefined {
  const role = roleOf(node);
  if (role === 'text_field') return node.placeholder;
  return role === 'text' ? node.value : undefined;
}

function ownLabel(node: RunnerNode): string {
  if (UNNAMED_TYPES.has(node.type)) return '';
  return (node.label || labelFallback(node) || '').trim();
}

function descendantsOf(node: RunnerNode): RunnerNode[] {
  return childrenOf(node).flatMap((child) => [child, ...descendantsOf(child)]);
}

/** 따로 누를 수 있는 자손은 자기 요소로 나가므로 라벨을 빌려오지 않는다 */
function passiveLabels(node: RunnerNode): string[] {
  return childrenOf(node).flatMap((child) => {
    if (isInteractive(child)) return [];
    const label = ownLabel(child);
    return [...(label ? [label] : []), ...passiveLabels(child)];
  });
}

function valueOf(node: RunnerNode, role: ElementRole): string | null {
  switch (role) {
    case 'text_field':
      // 웹 페이지의 빈 입력 칸은 안내 글이 값에도 그대로 실린다
      return node.value === node.placeholder ? '' : (node.value ?? '');
    case 'switch':
    case 'checkbox':
      return SWITCH_VALUES[node.value ?? ''] ?? node.value ?? null;
    case 'radio':
      return node.selected || node.value === '1' ? 'on' : 'off';
    case 'button':
      return node.selected ? 'on' : null;
    case 'text':
      return null;
    default:
      return node.value ?? null;
  }
}

function frameOf([x, y, width, height]: RunnerNode['frame']): Frame {
  return { x, y, width, height };
}

type FrameReader = (frame: RunnerNode['frame']) => Frame;

/**
 * iOS 26은 가로 화면에서 키보드 창 안의 좌표를 기기를 세운 기준으로 돌려준다.
 * 그런 창은 가로세로가 뒤바뀐 화면 크기로 나온다. 어느 쪽으로 눕혔는지는 키보드가 화면 아래에 오는 쪽으로 가린다.
 * 키보드가 없으면 방향을 알 수 없어 null을 돌려준다.
 */
function uprightReader(node: RunnerNode, screen: ScreenSize): FrameReader | null {
  const keyboard = descendantsOf(node).find(({ type }) => type === 'keyboard');
  if (!keyboard) return null;
  const [left, , width] = keyboard.frame;
  const bottomIsLeft = left + width / 2 < screen.height / 2;
  return ([x, y, w, h]) =>
    bottomIsLeft
      ? { x: y, y: screen.height - x - w, width: h, height: w }
      : { x: screen.width - y - h, y: x, width: h, height: w };
}

function isUpright({ frame: [x, y, width, height] }: RunnerNode, screen: ScreenSize): boolean {
  return (
    screen.width > screen.height &&
    x === 0 &&
    y === 0 &&
    width === screen.height &&
    height === screen.width
  );
}

function holdsKeyboard(node: RunnerNode): boolean {
  return node.type === 'keyboard' || (node.children ?? []).some(holdsKeyboard);
}

/** 화면 아래에 붙은 키보드와 추천 단어 줄이 시작하는 높이. 키보드가 없거나 떠다니는 작은 키보드면 null */
function keyboardTop(root: RunnerNode, screen: ScreenSize): number | null {
  let read: FrameReader = frameOf;
  let node = root.children?.find(holdsKeyboard);
  while (node) {
    if (isUpright(node, screen)) read = uprightReader(node, screen) ?? read;
    const area = clipToScreen(read(node.frame), screen);
    if (!area) return null;
    if (area.height < screen.height) {
      const docked =
        area.width > screen.width / 2 && area.y + area.height > screen.height * DOCKED_BOTTOM;
      return docked ? area.y : null;
    }
    node = node.children?.find(holdsKeyboard);
  }
  return null;
}

interface View {
  screen: ScreenSize;
  /** 화면에서 키보드에 덮이지 않은 부분. 덮인 요소를 내보내면 그 자리를 누를 때 키보드가 눌린다 */
  visible: ScreenSize;
  read: FrameReader;
}

function collect(node: RunnerNode, view: View, coveredLabel: string, out: Element[]): void {
  const { screen, read } = view;
  if (read === frameOf && isUpright(node, screen)) {
    const upright = uprightReader(node, screen);
    // 좌표를 믿을 수 없는 요소를 내보내면 엉뚱한 곳을 누른다
    if (upright) {
      for (const child of childrenOf(node)) collect(child, { ...view, read: upright }, '', out);
    }
    return;
  }

  const role = roleOf(node);
  const interactive = isInteractive(node);
  const descendants = descendantsOf(node);
  let label = ownLabel(node);
  if (!label && interactive && role !== 'text_field') {
    const borrowed = [...new Set(passiveLabels(node))];
    if (borrowed.length === 1) label = borrowed[0]!;
  }

  // 줄 전체가 스위치로 나오고 실제로 눌리는 스위치가 그 안에 따로 있는 화면이 있다
  const inner =
    role === 'switch'
      ? descendants.find((child) => roleOf(child) === 'switch' && !ownLabel(child))
      : undefined;
  const frame = clipToScreen(read((inner ?? node).frame), view.visible);
  const isContainer = !interactive && role !== 'text';
  const repeated =
    label !== '' &&
    ((!interactive && label === coveredLabel) ||
      (isContainer && descendants.some((child) => ownLabel(child) === label)));
  // 라벨이 없어도 누를 수 있는 자리는 좌표로 누를 수 있게 남긴다. 자손이 대신 나가면 뺀다
  const worthWithoutLabel =
    role === 'text_field' ||
    (interactive && passiveLabels(node).length === 0 && !descendants.some(isInteractive)) ||
    (role === 'web_view' && descendants.length === 0);

  if (frame && !repeated && (label || worthWithoutLabel)) {
    out.push({ label, value: valueOf(node, role), role, frame, enabled: node.enabled ?? true });
  }

  const covered = interactive ? label : coveredLabel;
  for (const child of childrenOf(node)) {
    if (child !== inner) collect(child, view, covered, out);
  }
}

function withoutDuplicates(elements: readonly Element[]): Element[] {
  return [...new Map(elements.map((element) => [JSON.stringify(element), element])).values()];
}

export function treeFromRunner(tree: RunnerTree): ScreenTree {
  const screenSize = { width: tree.width, height: tree.height };
  const elements: Element[] = [];
  const top = keyboardTop(tree.root, screenSize);
  const uncovered = top === null ? screenSize : { ...screenSize, height: top };
  // 앱 전체를 감싼 맨 위 요소는 라벨을 내보내지 않으므로 창부터 읽는다
  for (const child of childrenOf(tree.root)) {
    const visible = holdsKeyboard(child) ? screenSize : uncovered;
    collect(child, { screen: screenSize, visible, read: frameOf }, '', elements);
  }
  return {
    elements: withoutDuplicates(elements),
    screenSize,
    orientation: orientationOf(screenSize),
    foregroundApp: tree.bundleId || null,
    source: 'ios-runner',
  };
}

function isRunnerNode(value: unknown): value is RunnerNode {
  if (!isPlainObject(value)) return false;
  const { type, frame, children } = value;
  return (
    typeof type === 'string' &&
    Array.isArray(frame) &&
    frame.length === 4 &&
    frame.every((edge) => Number.isFinite(edge)) &&
    ['label', 'value', 'placeholder'].every((key) =>
      ['string', 'undefined'].includes(typeof value[key]),
    ) &&
    ['enabled', 'selected'].every((key) => ['boolean', 'undefined'].includes(typeof value[key])) &&
    (children === undefined || (Array.isArray(children) && children.every(isRunnerNode)))
  );
}

export function isRunnerTree(value: unknown): value is RunnerTree {
  return (
    isPlainObject(value) &&
    typeof value['bundleId'] === 'string' &&
    Number(value['width']) > 0 &&
    Number(value['height']) > 0 &&
    isRunnerNode(value['root'])
  );
}
