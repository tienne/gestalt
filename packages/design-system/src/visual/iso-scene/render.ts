import { esc, frame } from '../render.js';
import {
  boundsOf,
  depthOf,
  pointAlong,
  polyPath,
  project,
  r2,
  roundedRectBase,
  unionBox,
  type Box,
  type Pt,
} from './geometry.js';
import { BADGE_R, layoutScene, MAX_TOKENS, TOKEN_DOT_R, TOKEN_R } from './layout.js';
import { glyphAt, ISO_GLYPHS, type IsoGlyph } from './glyphs.js';
import {
  activeAt,
  COL_PX,
  ISO_FLAVORS,
  ISO_MARKS,
  ISO_STATE_WORDS,
  ISO_TONES,
  labelBox,
  ROW_PX,
  TAG_H,
  tagWidth,
  textWidth,
  whenAttr,
  type IsoMark,
  type IsoSceneData,
  type IsoToken,
  type IsoTone,
  type IsoWhen,
  type PlacedNode,
} from './scene.js';
import type { ShapeOut } from './shapes.js';

/**
 * 아이소메트릭 장면 렌더러. 결과는 다른 시각화와 같은 `frame` 틀 안의 HTML이다.
 * 단계 조건이 붙은 요소는 `data-iso="이름@시작-끝"`을 달고 처음에는 마지막 단계 모습으로 그려 둔다.
 * 그래서 스크립트가 없거나 모션을 줄인 환경에서도 최종 상태가 그대로 보인다. 런타임(ISO_SCENE_JS)은 단계가 바뀔 때 클래스만 바꾼다.
 */

type Gate = readonly [string, IsoWhen | undefined];

function gate(parts: readonly Gate[], k: number): { attr: string; cls: string } {
  const attr = parts
    .map(([name, w]) => whenAttr(name, w))
    .filter(Boolean)
    .join(' ');
  const cls = parts
    .filter(([, w]) => w !== undefined)
    .map(([name, w]) => {
      const on = activeAt(w, k);
      if (name === 'show') return on ? '' : 'iso-hide';
      return on ? `is-${name}` : '';
    })
    .filter(Boolean)
    .join(' ');
  return { attr: attr ? ` data-iso="${attr}"` : '', cls };
}

const toneClass = (t: IsoTone | 'accent' | undefined): string =>
  t !== undefined && ISO_TONES.includes(t) ? `iso-tone-${t}` : 'iso-tone-neutral';

const markClass = (t: IsoMark | undefined): string =>
  t !== undefined && ISO_MARKS.includes(t) ? `iso-mark-${t}` : 'iso-mark-neutral';

const TONE_WORD: Partial<Record<IsoTone | 'accent', string>> = {
  success: '성공',
  warning: '주의',
  danger: '위험',
  info: '정보',
  accent: '진행 중',
};

/** 잉크 테두리와 딱딱한 그림자를 단 알약 이름표 */
function pill(
  x: number,
  y: number,
  text: string,
  o: { cls?: string; glyph?: IsoGlyph; progress?: number; extra?: string } = {},
): string {
  const w = tagWidth(text, !!o.glyph);
  const h = TAG_H + (o.progress !== undefined ? 6 : 0);
  const tx = o.glyph ? 25 : w / 2;
  const bar =
    o.progress !== undefined
      ? `<rect class="iso-bar-track" x="8" y="${TAG_H - 2}" width="${w - 16}" height="3" rx="1.5"/><rect class="iso-bar" x="8" y="${TAG_H - 2}" width="${r2((w - 16) * Math.max(0, Math.min(1, o.progress)))}" height="3" rx="1.5"/>`
      : '';
  return `<g class="iso-tag${o.cls ? ` ${o.cls}` : ''}" transform="translate(${r2(x)} ${r2(y)})"${o.extra ?? ''}><rect class="iso-tag-shadow" x="1.5" y="1.5" width="${w}" height="${h}" rx="${TAG_H / 2}"/><rect class="iso-tag-bg" width="${w}" height="${h}" rx="${TAG_H / 2}"/>${o.glyph ? glyphAt(o.glyph, 15, TAG_H / 2, 13) : ''}<text class="iso-t" x="${r2(tx)}" y="${TAG_H / 2 + 4}"${o.glyph ? '' : ' text-anchor="middle"'}>${esc(text)}</text>${bar}</g>`;
}

function arrowHead(tip: Pt, from: Pt): string {
  const dx = tip[0] - from[0];
  const dy = tip[1] - from[1];
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const bx = tip[0] - ux * 8;
  const by = tip[1] - uy * 8;
  return `<path class="iso-arrow" d="M${r2(tip[0])},${r2(tip[1])} L${r2(bx - uy * 4.5)},${r2(by + ux * 4.5)} L${r2(bx + uy * 4.5)},${r2(by - ux * 4.5)} Z"/>`;
}

const TOKEN_GLYPH: Record<Exclude<IsoToken, 'dot'>, IsoGlyph> = {
  envelope: 'envelope',
  sealed: 'sealed',
  key: 'key',
};

function tokenSvg(t: IsoToken): string {
  if (t === 'dot') return `<circle class="iso-tok-dot" r="${TOKEN_DOT_R}"/>`;
  return `<circle class="iso-tok-bg" r="${TOKEN_R}"/>${glyphAt(TOKEN_GLYPH[t], 0, 0, 13)}`;
}

function badge(cls: string, glyph: IsoGlyph, x: number, y: number): string {
  return `<g class="iso-badge ${cls}"><circle class="iso-badge-bg" cx="${r2(x)}" cy="${r2(y)}" r="${BADGE_R}"/>${glyphAt(glyph, x, y, 13)}</g>`;
}

/** 노드 하나의 도형과 바닥판, 글리프, 상태 배지. 상태 배지는 모두 그려 두고 클래스로 켜고 끈다 */
function nodeLayer(
  p: PlacedNode,
  s: ShapeOut,
  [bx, by]: Pt,
  flavor: IsoSceneData['flavor'],
  k: number,
): string {
  const n = p.node;
  const st = n.state ?? {};
  const g = gate(
    [
      ['show', n.when],
      ['on', st.on],
      ['warn', st.warn],
      ['pwned', st.pwned],
      ['shield', st.shield],
      ['lock', st.lock],
    ],
    k,
  );
  const plate = roundedRectBase(p.cx, p.cy, p.w + 1.4, p.d + 1.4, 0.9).map(([x, y]) =>
    project(x, y, 0),
  );
  const face =
    n.face && s.left.height >= 14 && textWidth(n.face) <= s.left.width - 4
      ? `<text class="iso-t iso-face" transform="${s.left.matrix}" x="${r2(s.left.width / 2)}" y="${r2(s.left.height / 2 + 4)}" text-anchor="middle">${esc(n.face)}</text>`
      : '';
  const glyphSize = flavor === 'dts' ? 26 : 22;
  const glyph = n.glyph
    ? glyphAt(n.glyph, s.top[0], s.top[1] - glyphSize / 2 - 2, glyphSize, 'iso-stand')
    : '';
  const badges =
    badge('iso-b-shield', 'shield', bx, by) +
    badge('iso-b-lock', 'lock', bx, by) +
    badge('iso-b-pwned', 'unlock', bx, by) +
    badge('iso-b-warn', 'warning', bx, by);
  const cls = ['iso-node', toneClass(n.tone), `iso-k-${p.shape}`, g.cls].filter(Boolean).join(' ');
  const name = n.label ?? n.id;
  const states = (Object.keys(ISO_STATE_WORDS) as (keyof typeof ISO_STATE_WORDS)[])
    .filter((key) => st[key] !== undefined && activeAt(st[key], k))
    .map((key) => ISO_STATE_WORDS[key]);
  const aria = states.length ? `${name}, ${states.join(', ')}` : name;
  return `<g class="${cls}"${g.attr} data-id="${esc(n.id)}" data-iso-name="${esc(name)}" role="listitem" aria-label="${esc(aria)}"><path class="iso-plate" d="${polyPath(plate)}"/>${s.svg}${face}${glyph}${badges}</g>`;
}

/** FNV-1a 32비트 시작값과 곱수. 같은 페이지의 장면끼리 패턴 id가 안 겹치게 짧은 해시를 만든다 */
const FNV_OFFSET = 2166136261;
const FNV_PRIME = 16777619;

function hashId(d: IsoSceneData): string {
  let h = FNV_OFFSET;
  const s = `${d.flavor}|${d.title ?? ''}|${d.nodes.map((n) => n.id).join(',')}`;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), FNV_PRIME);
  return `iso${(h >>> 0).toString(36)}`;
}

function miniGlyph(g: IsoGlyph, cls = ''): string {
  return `<svg class="iso-mini${cls ? ` ${cls}` : ''}" viewBox="0 0 24 24" aria-hidden="true">${ISO_GLYPHS[g]}</svg>`;
}

export function isoScene(d: IsoSceneData, id = 'iso-scene'): string {
  const steps = d.steps ?? [];
  const k = steps.length > 1 ? steps.length : Number.MAX_SAFE_INTEGER;
  const { placed, shapes, links: laid, tagBoxes, badgeAt } = layoutScene(d);
  const labelOf = new Map(d.nodes.map((n) => [n.id, n.label ?? n.id]));
  const boxes: Box[] = [];
  for (const s of shapes.values()) boxes.push(boundsOf(s.outline));

  // 연결 라벨은 도형에 가려지지 않게 이름표와 같은 맨 위 층에 그린다
  const linkLabels: string[] = [];
  const links = laid
    .map(({ link: l, index: i, pts, label: lb, lockAt }) => {
      boxes.push(boundsOf(pts));
      const arrow = l.arrow ?? 'end';
      const heads =
        (arrow !== 'none' ? arrowHead(pts[pts.length - 1]!, pts[pts.length - 2]!) : '') +
        (arrow === 'both' ? arrowHead(pts[0]!, pts[1]!) : '');
      const g = gate(
        [
          ['show', l.when],
          ['lock', l.lock],
        ],
        k,
      );
      if (l.label && lb) {
        boxes.push(lb);
        const sg = gate([['show', l.when]], k);
        linkLabels.push(
          `<g class="${['iso-tags', sg.cls].filter(Boolean).join(' ')}"${sg.attr}>${pill(lb.x, lb.y, l.label, { cls: 'iso-tag-link' })}</g>`,
        );
      }
      const lock = l.lock !== undefined ? badge('iso-b-lock', 'lock', lockAt[0], lockAt[1]) : '';
      const toks = (l.tokens ?? []).slice(0, MAX_TOKENS);
      const tokens = toks
        .map((t, j) => {
          const f = (j + 1) / (toks.length + 1);
          const p = pointAlong(pts, f);
          return `<g class="iso-token" data-iso-f="${r2(f)}" transform="translate(${r2(p[0])} ${r2(p[1])})">${tokenSvg(t)}</g>`;
        })
        .join('');
      const cls = ['iso-link', toneClass(l.tone ?? 'neutral'), l.dashed ? 'is-dashed' : '', g.cls]
        .filter(Boolean)
        .join(' ');
      // 연결 톤은 색으로만 갈리므로 톤 뜻을 이름에 같이 적는다
      const tone = l.tone ? TONE_WORD[l.tone] : undefined;
      const aria = [
        l.label ?? `${labelOf.get(l.from) ?? l.from}에서 ${labelOf.get(l.to) ?? l.to}까지`,
        tone,
        l.dashed ? '미정' : undefined,
      ]
        .filter(Boolean)
        .join(', ');
      return `<g class="${cls}"${g.attr} data-link="${i}" role="listitem" aria-label="${esc(aria)}"><path class="iso-link-line" d="${pts.map((p, j) => `${j ? 'L' : 'M'}${r2(p[0])},${r2(p[1])}`).join(' ')}"/>${heads}${tokens}${lock}</g>`;
    })
    .join('');

  // 뒤에서 앞으로 칠한다. x - y가 작을수록 화면 위쪽(먼 쪽)이다
  const order = [...placed].sort(
    (a, b) => depthOf(a.cx, a.cy) - depthOf(b.cx, b.cy) || a.cx + a.cy - (b.cx + b.cy),
  );
  const nodes = order
    .map((p) => nodeLayer(p, shapes.get(p.node.id)!, badgeAt.get(p.node.id)!, d.flavor, k))
    .join('');

  // 이름표와 추가 태그는 도형에 가려지지 않게 맨 위 층에 그린다
  const tags = order
    .map((p) => {
      const n = p.node;
      const st = n.state ?? {};
      const g = gate(
        [
          ['show', n.when],
          ['on', st.on],
          ['warn', st.warn],
          ['pwned', st.pwned],
        ],
        k,
      );
      let out = '';
      if (n.label) {
        const lb = labelBox(p);
        boxes.push(lb);
        out += pill(lb.x, lb.y, n.label, { cls: 'iso-name', progress: n.progress });
      }
      (n.tags ?? []).forEach((t, j) => {
        const box = tagBoxes.get(n.id)![j]!;
        boxes.push(box);
        const tg = gate([['show', t.when]], k);
        out += pill(box.x, box.y, t.text, {
          cls: [markClass(t.tone), tg.cls].filter(Boolean).join(' '),
          glyph: t.glyph,
          extra: tg.attr,
        });
      });
      return out
        ? `<g class="${['iso-tags', g.cls].filter(Boolean).join(' ')}"${g.attr}>${out}</g>`
        : '';
    })
    .join('');

  let panel = '';
  if (d.panel) {
    const pn = d.panel;
    const px = pn.at.col * COL_PX;
    const py = pn.at.row * ROW_PX;
    const lineH = 20;
    const w = Math.ceil(
      Math.max(
        textWidth(pn.title) + 24,
        ...pn.lines.map((l, i) => textWidth(`${i + 1}  ${l.text}`) + 28),
      ),
    );
    const h = 30 + pn.lines.length * lineH + 8;
    boxes.push({ x: px, y: py, w: w + 2, h: h + 2 });
    const g = gate([['show', pn.when]], k);
    const rows = pn.lines
      .map((l, i) => {
        const ly = 30 + i * lineH;
        const mg = l.mark ? gate([['mark', l.mark.when ?? true]], k) : { attr: '', cls: '' };
        const pmark =
          l.mark?.tone === 'success' || l.mark?.tone === 'danger' ? l.mark.tone : 'neutral';
        const markCls = l.mark ? ` iso-pmark-${pmark} ${mg.cls}` : '';
        return `<g class="iso-pline${markCls}"${mg.attr}><rect class="iso-pline-bg" x="6" y="${ly}" width="${w - 12}" height="${lineH - 2}" rx="4"/><text class="iso-t iso-pnum" x="14" y="${ly + 13}">${i + 1}</text><text class="iso-t" x="30" y="${ly + 13}">${esc(l.text)}</text></g>`;
      })
      .join('');
    panel = `<g class="iso-panel ${g.cls}"${g.attr} transform="translate(${px} ${py})"><rect class="iso-tag-shadow" x="2" y="2" width="${w}" height="${h}" rx="8"/><rect class="iso-panel-bg" width="${w}" height="${h}" rx="8"/><text class="iso-t iso-ptitle" x="12" y="19">${esc(pn.title)}</text>${rows}</g>`;
  }

  const vb = unionBox(boxes.length ? boxes : [{ x: 0, y: 0, w: 100, h: 60 }]);
  const pad = 20;
  const x0 = Math.floor(vb.x - pad);
  const y0 = Math.floor(vb.y - pad);
  const vw = Math.ceil(vb.w + pad * 2);
  const vh = Math.ceil(vb.h + pad * 2);
  const pid = hashId(d);
  const grid = `<defs><pattern id="${pid}-grid" width="28" height="14" patternUnits="userSpaceOnUse"><path class="iso-grid-line" d="M0,0 L28,14 M0,14 L28,0"/></pattern></defs><rect class="iso-stage" x="${x0}" y="${y0}" width="${vw}" height="${vh}"/><rect class="iso-grid" x="${x0}" y="${y0}" width="${vw}" height="${vh}" fill="url(#${pid}-grid)"/>`;
  const svg = `<svg class="iso-svg" viewBox="${x0} ${y0} ${vw} ${vh}" style="max-width:${Math.round(vw * 1.3)}px;min-width:${Math.round(vw * 0.8)}px" role="list" aria-label="도형과 연결 목록">${grid}<g class="iso-links">${links}</g><g class="iso-nodes">${nodes}</g><g class="iso-labels">${linkLabels.join('')}${tags}</g>${panel}</svg>`;

  const metrics = d.metrics?.length
    ? `<div class="iso-metrics" aria-live="polite" aria-atomic="false">${d.metrics
        .map((m) => {
          const g = gate([['changed', m.changed]], k);
          const vals =
            m.values && m.values.length === steps.length
              ? ` data-iso-values="${esc(JSON.stringify(m.values))}"`
              : '';
          const value =
            m.values && m.values.length === steps.length ? m.values[m.values.length - 1]! : m.value;
          return `<div class="iso-metric ${markClass(m.tone)} ${g.cls}"${g.attr}>${m.glyph ? miniGlyph(m.glyph) : ''}<span class="iso-m-label">${esc(m.label)}</span><b class="iso-m-value"${vals}>${esc(value)}</b></div>`;
        })
        .join('')}</div>`
    : '';

  const legend = d.legend?.length
    ? `<ul class="iso-legend">${d.legend
        .map(
          (l) =>
            `<li class="${toneClass(l.tone)}">${l.token && l.token !== 'dot' ? miniGlyph(TOKEN_GLYPH[l.token], 'iso-key-glyph') : '<span class="iso-key"></span>'}${esc(l.label)}</li>`,
        )
        .join('')}</ul>`
    : '';

  // 좁은 화면에서는 장면을 줄이지 않고 가로로 스크롤한다. 키보드로도 스크롤하게 초점을 받는다
  // 제목은 figure가 읽으므로 영역과 목록에는 역할만 이름으로 준다. 같은 제목을 세 번 읽지 않게 한다
  const wrap = `<div class="iso-stage-wrap" tabindex="0" role="region" aria-label="장면 가로 스크롤">${svg}</div>`;
  const flavor = ISO_FLAVORS.includes(d.flavor) ? d.flavor : 'dts';
  return frame(id, `${metrics}${wrap}${legend}`, {
    title: d.title,
    caption: d.caption,
    source: d.source,
    steps,
    cls: `iso-scene iso-${flavor}`,
    aria: d.title,
  });
}
