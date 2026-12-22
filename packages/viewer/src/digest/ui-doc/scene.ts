import type { UiTreeNode } from './tree-js.js';

/** Scene 안쪽 좌표의 폭. 높이는 문서가 고른다 */
export const SCENE_WIDTH = 640;
export const SCENE_HEIGHT = 320;
/** 겹침 검사가 보는 글자 크기(px). css.ts의 `.ud-st-*`가 쓰는 본문, 제목 토큰과 맞춘다 */
const SCENE_TEXT = { small: 14, body: 15, large: 20 } as const;
/** x에 맞춘 자리에 따라 글자가 왼쪽으로 나가는 몫 */
const LEFT_SHARE: Record<string, number> = { start: 0, middle: 0.5, end: 1 };
const NOTE_GAP = 18;
/** 한글은 글자 크기만큼, 나머지는 절반 남짓 차지한다 */
const LATIN_WIDTH = 0.58;
/** 어림한 폭이라 살짝 닿는 것까지 막지 않는다 */
const SLACK = 2;

export const SCENE_SHAPES: readonly string[] = ['Dot', 'Block', 'Line', 'Label'];

export interface SceneIssue {
  code: 'scene_misuse' | 'scene_bounds' | 'scene_overlap';
  line: number;
  where: string;
  message: string;
}

interface TextBox {
  text: string;
  line: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface LinedNode extends UiTreeNode {
  l?: number;
}

const textWidth = (s: string, size: number): number =>
  [...s].reduce((sum, c) => sum + (/[ᄀ-ᇿ⺀-鿿가-힯]/.test(c) ? 1 : LATIN_WIDTH), 0) * size;

const num = (v: unknown, or = 0): number => (typeof v === 'number' ? v : or);

function plainText(nodes: readonly UiTreeNode[]): string {
  return nodes
    .map((n) => {
      if (n.t !== undefined) return String(n.t);
      return `${String(n.p?.value ?? '')}${String(n.p?.unit ?? '')}${plainText(n.ch ?? [])}`;
    })
    .join('');
}

function textBox(
  text: string,
  size: number,
  at: { x: number; y: number; anchor: unknown; line: number },
): TextBox {
  const w = textWidth(text, size);
  const x1 = at.x - w * (LEFT_SHARE[String(at.anchor)] ?? 0.5);
  return { text, line: at.line, x1, x2: x1 + w, y1: at.y - size / 2, y2: at.y + size / 2 };
}

const crosses = (a: TextBox, b: TextBox): boolean =>
  a.x1 + SLACK < b.x2 && b.x1 + SLACK < a.x2 && a.y1 + SLACK < b.y2 && b.y1 + SLACK < a.y2;

/** 그림 하나의 글자가 화면을 벗어나거나 서로 겹치는지 본다. 모델은 그린 결과를 못 보므로 여기서 알려 준다 */
function checkScene(scene: LinedNode): SceneIssue[] {
  const out: SceneIssue[] = [];
  const height = num(scene.p?.height, SCENE_HEIGHT);
  const texts: TextBox[] = [];
  const blocks: TextBox[] = [];
  const add = (code: SceneIssue['code'], line: number, where: string, message: string) =>
    out.push({ code, line, where, message });
  const inside = (name: string, line: number, points: [number, number][]) => {
    const bad = points.find(([x, y]) => x < 0 || y < 0 || x > SCENE_WIDTH || y > height);
    if (bad) {
      add(
        'scene_bounds',
        line,
        `<${name}>`,
        `(${bad.map(Math.round).join(', ')})이 그림 밖이다. x는 0~${SCENE_WIDTH}, y는 0~${height}다`,
      );
    }
  };
  for (const n of (scene.ch ?? []) as LinedNode[]) {
    const p = n.p ?? {};
    const line = n.l ?? 0;
    const x = num(p.x);
    const y = num(p.y);
    if (n.c === 'Dot') {
      const r = num(p.r, 8);
      inside('Dot', line, [
        [x - r, y - r],
        [x + r, y + r],
      ]);
    } else if (n.c === 'Line') {
      inside('Line', line, [
        [num(p.x1), num(p.y1)],
        [num(p.x2), num(p.y2)],
      ]);
    } else if (n.c === 'Block') {
      const w = num(p.w);
      const h = num(p.h);
      inside('Block', line, [
        [x, y],
        [x + w, y + h],
      ]);
      const label = String(p.label ?? '');
      const note = String(p.note ?? '');
      blocks.push({ text: label, line, x1: x, y1: y, x2: x + w, y2: y + h });
      const shift = label && note ? NOTE_GAP / 2 : 0;
      const at = { x: x + w / 2, anchor: 'middle', line };
      const own = [
        ...(label ? [textBox(label, SCENE_TEXT.body, { ...at, y: y + h / 2 - shift })] : []),
        ...(note ? [textBox(note, SCENE_TEXT.small, { ...at, y: y + h / 2 + shift })] : []),
      ];
      for (const t of own) {
        if (t.x2 - t.x1 > w || (own.length > 1 ? NOTE_GAP * 2 : t.y2 - t.y1) > h) {
          add(
            'scene_overlap',
            line,
            '<Block>',
            `"${t.text}"이 ${w}x${h} 상자에 안 들어간다. 글을 줄이거나 상자를 키운다(글 폭 약 ${Math.ceil(t.x2 - t.x1)})`,
          );
        }
      }
      texts.push(...own);
    } else if (n.c === 'Label') {
      const size = SCENE_TEXT[(p.size as keyof typeof SCENE_TEXT) ?? 'body'] ?? SCENE_TEXT.body;
      const t = textBox(plainText(n.ch ?? []), size, { x, y, anchor: p.anchor ?? 'middle', line });
      inside('Label', line, [
        [t.x1, t.y1],
        [t.x2, t.y2],
      ]);
      const cut = blocks.find(
        (b) =>
          crosses(t, b) &&
          (t.x1 + SLACK < b.x1 ||
            t.x2 - SLACK > b.x2 ||
            t.y1 + SLACK < b.y1 ||
            t.y2 - SLACK > b.y2),
      );
      if (cut) add('scene_overlap', line, '<Label>', `"${t.text}"이 상자 테두리에 걸친다`);
      texts.push(t);
    } else {
      add(
        'scene_misuse',
        line,
        n.c ? `<${n.c}>` : '글',
        `Scene 안에는 ${SCENE_SHAPES.join(', ')}만 넣는다`,
      );
    }
  }
  texts.forEach((a, i) => {
    const hit = texts.slice(0, i).find((b) => crosses(a, b));
    if (hit) add('scene_overlap', a.line, '글', `"${a.text}"과 "${hit.text}"이 겹친다`);
  });
  return out;
}

export function sceneIssues(nodes: readonly UiTreeNode[]): SceneIssue[] {
  return (nodes as readonly LinedNode[]).flatMap((n) => {
    if (n.c === 'Scene') return checkScene(n);
    if (n.c && SCENE_SHAPES.includes(n.c)) {
      return [
        {
          code: 'scene_misuse' as const,
          line: n.l ?? 0,
          where: `<${n.c}>`,
          message: '<Scene> 바로 안에만 쓴다',
        },
      ];
    }
    return sceneIssues(n.ch ?? []);
  });
}
