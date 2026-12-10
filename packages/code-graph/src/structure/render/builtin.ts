/**
 * 내장 렌더러. 사용자 렌더러와 똑같이 샌드박스에서 도는 JS 글자로 둔다.
 * 내장이라고 호스트에서 바로 돌면 샌드박스 계약(입력 JSON, 출력 그림)이 내장에만 느슨해져서다.
 * 색은 코드에 적지 않고 입력의 theme으로 받는다
 */

import { RENDERER_TEXT_HELPERS } from './builtin-text.js';
import { STRUCTURE_API_CODE } from './builtin-api.js';
import { STRUCTURE_ER_CODE } from './builtin-er.js';
import { STRUCTURE_POLICY_CODE } from './builtin-policy.js';
import { STRUCTURE_CHIPS_CODE } from './builtin-chips.js';
import { STRUCTURE_BARS_CODE } from './builtin-bars.js';
import { STRUCTURE_TEXT_DIFF_CODE } from './builtin-text-diff.js';
import { STRUCTURE_PACKING_CODE } from './builtin-packing.js';
import { STRUCTURE_GRAPH_CODE } from './builtin-graph.js';
import type { ProjectionModel } from './projection.js';
import type { ExtractorFamily } from '../extractor.js';
import { EXTRACTOR_CATALOG } from '../extractors/catalog.js';

export interface BuiltinRenderer {
  id: string;
  description: string;
  code: string;
}

/**
 * 항목을 종류별 열로 세우고 관계를 곡선으로 잇는다. 바뀐 항목을 열 위쪽에 먼저 둔다.
 * 열 하나가 maxRows를 넘으면 옆 열로 넘기고 전체가 maxItems를 넘으면 남은 개수만 적는다
 */
const STRUCTURE_COLUMNS_CODE = String.raw`
function render(input) {
  var t = input.theme;
  var BOX_W = 220, BOX_H = 24, GAP_Y = 6, COL_GAP = 48, PAD = 24, HEAD = 56, MAX_ROWS = 40, MAX_ITEMS = 600;
  var CHANGE_ORDER = { removed: 0, added: 1, changed: 2 };
  var MARK = { added: '+', removed: '-', changed: '~' };
  function charWidth(ch) { return ch.charCodeAt(0) > 0x2e80 ? 13 : 7; }
  function fit(text, width) {
    var out = '', w = 0;
    for (var i = 0; i < text.length; i++) {
      var cw = charWidth(text[i]);
      if (w + cw > width - 10) return out + '…';
      out += text[i]; w += cw;
    }
    return out;
  }
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function rank(item) { return item.change ? CHANGE_ORDER[item.change] : 3; }

  var kinds = [];
  var byKind = {};
  input.items.forEach(function (item) {
    if (!byKind[item.kind]) { byKind[item.kind] = []; kinds.push(item.kind); }
    byKind[item.kind].push(item);
  });
  kinds.sort(cmp);

  var shapes = [];
  var pos = {};
  var x = PAD;
  var drawn = 0;
  var hidden = 0;
  var maxY = HEAD;
  kinds.forEach(function (kind) {
    var list = byKind[kind].slice().sort(function (a, b) {
      return rank(a) - rank(b) || cmp(a.name, b.name) || cmp(a.id, b.id);
    });
    var room = Math.max(0, MAX_ITEMS - drawn);
    hidden += Math.max(0, list.length - room);
    list = list.slice(0, room);
    if (list.length === 0) return;
    shapes.push({ type: 'text', x: x, y: HEAD - 14, text: fit(kind + ' (' + byKind[kind].length + ')', BOX_W), size: 13, weight: 'bold', fill: t.text });
    list.forEach(function (item, i) {
      var col = Math.floor(i / MAX_ROWS);
      var row = i % MAX_ROWS;
      var bx = x + col * (BOX_W + COL_GAP / 2);
      var by = HEAD + row * (BOX_H + GAP_Y);
      var fill = t.surface, stroke = t.border, text = t.text, dash;
      if (item.change === 'added') { fill = t.addedBg; stroke = t.added; text = t.added; }
      if (item.change === 'removed') { fill = t.removedBg; stroke = t.removed; text = t.removed; dash = '4 3'; }
      if (item.change === 'changed') { fill = t.changedBg; stroke = t.changed; text = t.changed; }
      var rect = { type: 'rect', x: bx, y: by, width: BOX_W, height: BOX_H, rx: 4, fill: fill, stroke: stroke, strokeWidth: 1, item: item.id };
      if (dash) rect.dash = dash;
      shapes.push(rect);
      var label = (item.change ? MARK[item.change] + ' ' : '') + item.name;
      shapes.push({ type: 'text', x: bx + 8, y: by + 16, text: fit(label, BOX_W - 8), size: 12, fill: text, item: item.id });
      pos[item.id] = { x: bx, y: by + BOX_H / 2 };
      maxY = Math.max(maxY, by + BOX_H);
    });
    drawn += list.length;
    var cols = Math.ceil(list.length / MAX_ROWS);
    x += cols * BOX_W + (cols - 1) * (COL_GAP / 2) + COL_GAP;
  });

  var edges = [];
  input.relations.forEach(function (rel) {
    var a = pos[rel.from], b = pos[rel.to];
    if (!a || !b) return;
    var x1 = a.x + BOX_W, y1 = a.y, x2 = b.x, y2 = b.y;
    if (x2 <= x1) { x2 = b.x + BOX_W; x1 = a.x + BOX_W; }
    var bend = Math.max(24, Math.abs(x2 - x1) / 2);
    var stroke = t.line, dash;
    if (rel.change === 'added') stroke = t.added;
    if (rel.change === 'removed') { stroke = t.removed; dash = '4 3'; }
    if (rel.change === 'changed') stroke = t.changed;
    var d = 'M' + x1 + ' ' + y1 + ' C' + (x1 + bend) + ' ' + y1 + ' ' + (x2 + (x2 > x1 ? -bend : bend)) + ' ' + y2 + ' ' + x2 + ' ' + y2;
    var path = { type: 'path', d: d, stroke: stroke, strokeWidth: rel.change ? 1.5 : 1 };
    if (dash) path.dash = dash;
    edges.push(path);
  });

  var width = Math.max(x - COL_GAP + PAD, 360);
  var height = maxY + PAD + (hidden > 0 ? 24 : 0);
  var head = [
    { type: 'text', x: PAD, y: 24, text: fit(input.title, width - PAD * 2), size: 15, weight: 'bold', fill: t.text }
  ];
  if (hidden > 0) head.push({ type: 'text', x: PAD, y: height - 12, text: '+' + hidden + ' items not drawn', size: 12, fill: t.muted });
  return { width: width, height: height, background: t.background, shapes: head.concat(edges, shapes) };
}
`;

/**
 * 리뷰용 그림. 호스트가 정한 묶음(groups)마다 카드 하나를 그린다. 카드 머리에 이름과 변경 개수를 적고
 * 펼친 카드는 바뀐 항목과 영향 받는 항목을, 접은 카드는 대표 몇 개와 남은 개수를 항목 카드로 놓는다.
 * 항목 카드는 위에 종류, 고정폭 이름, 아래 상태 띠로 나눈다. 이름은 자르지 않고 카드 폭에서 줄을 바꾼다.
 * 관계는 선으로 긋지 않고 영향 받은 카드에 까닭으로 적는다. 요약은 바닥 띠에 둔다
 */
const STRUCTURE_GROUPS_CODE =
  RENDERER_TEXT_HELPERS +
  String.raw`
function render(input) {
  var t = input.theme;
  var PAD = 24, GAP = 20, BOX_PAD = 12, ROW_GAP = 6, INDENT = 14, MIN_W = 300, MAX_W = 480, MAX_H = 5800, REPS = 3;
  var NAME = 14, SUB = 11;
  var MARK = { added: '+', removed: '-', changed: '~', renamed: '~' };
  var RANK = { removed: 0, renamed: 1, changed: 2, added: 3 };
  var byId = {};
  input.items.forEach(function (item) { byId[item.id] = item; });
  var groups = input.groups || [];

  function strip(name, head) {
    if (head && name.length > head.length && name.indexOf(head) === 0 && '#./:'.indexOf(name[head.length]) >= 0) {
      return name.slice(head.length + 1);
    }
    return null;
  }
  function short(name, group, item) {
    // 접은 카드는 들여쓰지 않아 부모 줄이 안 보이므로 부모 이름을 떼지 않는다
    var parent = item && item.parent && !group.collapsed ? byId[item.parent] : null;
    var own = parent ? strip(name, parent.name) : null;
    if (own) return own;
    return (group.basis === 'item' ? strip(name, group.name) : null) || name;
  }
  function rank(item) {
    if (topRisk(item.risks)) return -RISK_RANK[topRisk(item.risks)];
    if (item.change) return RANK[item.change];
    return item.affected ? 4 : 5;
  }
  function nameOf(item, group) {
    var name = short(item.name, group, item);
    if (item.change === 'renamed' && item.previousName) name = short(item.previousName, group, item) + ' → ' + name;
    return name;
  }
  function subs(item) {
    var out = [];
    var links = item.links || [];
    if (links.length > 0) {
      var l = links[0], other = byId[l.item];
      var arrow = l.direction === 'out' ? ' → ' : ' ← ';
      out.push({ text: (l.change ? MARK[l.change] + ' ' : '') + l.relation + arrow + (other ? other.name : l.item) + (links.length > 1 ? ' 외 ' + (links.length - 1) : ''), max: 2 });
    } else if (item.change === 'changed' && item.fields && item.fields.length > 0) {
      var f = item.fields[0];
      out.push({ text: fieldDelta(f) + (item.fields.length > 1 ? ' 외 ' + (item.fields.length - 1) : ''), max: 2 });
    }
    (item.risks || []).slice(0, 2).forEach(function (r) {
      out.push({ text: r.reason || r.rule, fill: riskColor(t, r.level), weight: 'bold' });
    });
    return out;
  }

  var natural = MIN_W;
  groups.forEach(function (g) {
    natural = Math.max(natural, textWidth(g.name, NAME, 'mono') + BOX_PAD * 2);
    g.items.forEach(function (id) {
      var item = byId[id];
      if (item) natural = Math.max(natural, textWidth(nameOf(item, g), CARD_NAME, 'mono') + BOX_PAD * 2 + CARD_PAD * 2 + INDENT * Math.max(0, (item.depth || 1) - 1));
    });
  });
  var W = Math.min(MAX_W, Math.ceil(natural));
  var cols = Math.max(1, Math.min(3, groups.length));

  // 잴 때와 그릴 때 두 번 부른다. 열을 고르려면 높이를 먼저 알아야 해서다
  function layoutCard(g, ox, oy) {
    var shapes = [], y = oy;
    var head = changeColors(t, g.change, g.affected);
    var nameLines = wrap((g.change ? MARK[g.change] + ' ' : '') + g.name, W - BOX_PAD * 2, NAME, 'mono');
    var headH = BOX_PAD + nameLines.length * (NAME + 5) + 22;
    shapes.push({ type: 'rect', x: ox, y: oy, width: W, height: headH, rx: 6, fill: g.change ? head.fill : t.surface, stroke: g.change ? head.stroke : t.border, strokeWidth: 1, group: g.id });
    nameLines.forEach(function (line, i) {
      shapes.push({ type: 'text', x: ox + BOX_PAD, y: oy + BOX_PAD + NAME + i * (NAME + 5), text: line, size: NAME, weight: 'bold', font: 'mono', fill: g.change ? head.text : t.text, group: g.id });
    });
    var cx = ox + BOX_PAD, cy = oy + BOX_PAD + nameLines.length * (NAME + 5) + 12;
    if (g.kind) {
      shapes.push({ type: 'text', x: cx, y: cy, text: g.kind, size: SUB, fill: t.muted, group: g.id });
      cx += textWidth(g.kind, SUB) + 10;
    }
    groupCountParts(t, g).forEach(function (p) {
      shapes.push({ type: 'text', x: cx, y: cy, text: p.text, size: SUB + 1, weight: 'bold', fill: p.fill, group: g.id });
      cx += textWidth(p.text, SUB + 1) + 10;
    });
    y = oy + headH + ROW_GAP;
    var rows = g.items.map(function (id) { return byId[id]; }).filter(function (i) { return !!i; });
    var shown = rows;
    if (g.collapsed) {
      shown = rows.slice().sort(function (a, b) { return rank(a) - rank(b); }).slice(0, REPS);
    }
    shown.forEach(function (item) {
      var indent = g.basis === 'item' && !g.collapsed ? INDENT * Math.max(0, (item.depth || 1) - 1) : 0;
      var c = cardLayout(t, item, nameOf(item, g), subs(item), W - BOX_PAD * 2 - indent, 0);
      drawCard(shapes, t, c, ox + BOX_PAD + indent, y);
      y += c.h + ROW_GAP;
    });
    if (rows.length > shown.length) {
      shapes.push({ type: 'text', x: ox + BOX_PAD, y: y + 13, text: '외 ' + (rows.length - shown.length) + '개', size: 13, weight: 'bold', fill: t.muted, group: g.id });
      y += 21;
    }
    return { shapes: shapes, height: y - oy + 6 };
  }

  var colY = [];
  for (var i = 0; i < cols; i++) colY.push(PAD);
  var body = [], dropped = 0;
  groups.forEach(function (g) {
    var h = layoutCard(g, 0, 0).height;
    var col = 0;
    for (var k = 1; k < cols; k++) if (colY[k] < colY[col]) col = k;
    if (colY[col] + h > MAX_H) { dropped++; return; }
    body = body.concat(layoutCard(g, PAD + col * (W + GAP), colY[col]).shapes);
    colY[col] += h + GAP;
  });

  var width = Math.max(PAD * 2 + cols * W + (cols - 1) * GAP, 420);
  var bottom = Math.max.apply(null, colY) - GAP;
  var notes = [];
  var o = input.omitted;
  if (groups.length === 0) notes.push(input.scope === 'review' ? '바뀐 항목이 없어요' : '그릴 항목이 없어요');
  if (dropped > 0) notes.push('묶음 ' + dropped + '개는 그림이 너무 길어 그리지 않았어요');
  if (o && o.groups > 0) notes.push('안 바뀐 묶음 ' + o.groups + '개는 그리지 않았어요');
  var foot = [];
  notes.forEach(function (n, i) {
    foot.push({ type: 'text', x: PAD, y: bottom + 24 + i * 20, text: n, size: 12, fill: t.muted });
  });
  var footY = Math.max(bottom + notes.length * 20 + PAD, PAD + 60);
  var height = footY + FOOT_H;
  var band = footerBand(t, input, width, footY, summaryParts(t, input, groupTotals(groups)));
  return { width: width, height: height, background: t.background, shapes: dotGrid(t, width, footY).concat(body, foot, band) };
}
`;

export const BUILTIN_RENDERERS: readonly BuiltinRenderer[] = [
  {
    id: 'structure-groups',
    description:
      '바뀐 항목과 영향 받는 항목을 묶음 카드로 그린다. 줄이 많은 묶음은 접고 대표 항목과 남은 개수를 적는다',
    code: STRUCTURE_GROUPS_CODE,
  },
  {
    id: 'structure-graph',
    description:
      '묶음을 경계로 감싸고 관계를 화살표로 잇는다. 접힌 묶음은 요약 카드가 되고 안쪽 관계는 카드 쌍마다 하나로 합친다',
    code: STRUCTURE_GRAPH_CODE,
  },
  {
    id: 'structure-api',
    description:
      '공개 API와 라우트를 두 칸 행으로 그린다. 왼쪽에 이름과 상태, 위험 칩을 두고 오른쪽에 시그니처 전후를 알약으로 놓는다',
    code: STRUCTURE_API_CODE,
  },
  {
    id: 'structure-er',
    description:
      'DB 테이블을 카드로 그리고 칸마다 PK, FK, UK를 단다. 외래키는 FK 칸에서 대상 PK 칸으로, enum 타입 칸은 enum 카드로 점선을 긋는다',
    code: STRUCTURE_ER_CODE,
  },
  {
    id: 'structure-policy',
    description:
      '정책마다 절 하나에 규칙 표를 둔다. 행은 정책이 거는 훅이고 효과, 조건, 변경 칸을 칩으로 적는다',
    code: STRUCTURE_POLICY_CODE,
  },
  {
    id: 'structure-chips',
    description:
      '항목마다 카드 하나를 세 열로 쌓는다. 목록 속성과 나가는 관계는 소제목 아래 칩으로, 한 값짜리 속성은 설정 칩으로 적는다',
    code: STRUCTURE_CHIPS_CODE,
  },
  {
    id: 'structure-bars',
    description:
      '숫자 속성을 큰 값부터 가로 막대로 세운다. 바뀐 항목은 이전 값을 점선 윤곽으로 겹치고 차이를 적는다',
    code: STRUCTURE_BARS_CODE,
  },
  {
    id: 'structure-text-diff',
    description:
      '여러 줄 글자 속성을 줄 번호와 함께 줄 단위로 비교한다. 리뷰 범위에서는 바뀐 줄 앞뒤 두 줄만 남기고 접는다. 항목마다 120줄까지 그리고 넘친 지운 줄과 든 줄은 개수만 적는다',
    code: STRUCTURE_TEXT_DIFF_CODE,
  },
  {
    id: 'structure-packing',
    description:
      '부모가 있는 항목을 원 안에 원으로 담는다. 잎 원 넓이는 줄 수나 크기에 비례하고 오른쪽에 바뀐 항목 목록을 둔다',
    code: STRUCTURE_PACKING_CODE,
  },
  {
    id: 'structure-columns',
    description:
      '항목을 종류별 열로 세우고 관계를 곡선으로 잇는다. 추가, 삭제, 변경을 색과 기호로 표시한다',
    code: STRUCTURE_COLUMNS_CODE,
  },
];

/** 리뷰 범위(바뀐 것과 영향 받는 것) 그림의 기본 렌더러 */
export const DEFAULT_RENDERER_ID = 'structure-groups';
/** 전부 그리기(all)와 한 시점 그림의 기본 렌더러 */
export const ALL_SCOPE_RENDERER_ID = 'structure-columns';
/** 포함이 아닌 관계가 있는 그림의 기본 렌더러 */
export const GRAPH_RENDERER_ID = 'structure-graph';
/** 공개 API와 라우트 추출기 묶음(public-api, routes)과 시그니처가 바뀐 리뷰 그림의 기본 렌더러 */
export const API_RENDERER_ID = 'structure-api';
/** DB 스키마 추출기의 기본 렌더러 */
export const ER_RENDERER_ID = 'structure-er';
/** 런타임 보안 정책 추출기의 기본 렌더러 */
export const POLICY_RENDERER_ID = 'structure-policy';
/** 설정 파일 하나가 항목 하나인 추출기의 기본 렌더러 */
export const CHIPS_RENDERER_ID = 'structure-chips';
/** 숫자를 세는 추출기의 기본 렌더러 */
export const BARS_RENDERER_ID = 'structure-bars';
/** 명령 출력처럼 여러 줄 글자를 담는 추출기의 기본 렌더러 */
export const TEXT_DIFF_RENDERER_ID = 'structure-text-diff';
/** 디렉토리 계층을 담는 추출기의 기본 렌더러 */
export const PACKING_RENDERER_ID = 'structure-packing';
const SIGNATURE_FIELD = 'attributes.signature';

/**
 * 추출기 묶음마다 맞는 그림. Projections가 추출기마다 기본 렌더러를 정해 두는 것과 같다.
 * 여기 없는 묶음은 모델 모양을 보고 고른다
 */
const FAMILY_RENDERER: Partial<Record<ExtractorFamily, string>> = {
  'public-api': API_RENDERER_ID,
  routes: API_RENDERER_ID,
  'db-schema': ER_RENDERER_ID,
};
/** 묶음보다 좁게 추출기 하나에 맞춘 그림 */
const EXTRACTOR_RENDERER: Readonly<Record<string, string>> = {
  'tetragon-policies': POLICY_RENDERER_ID,
  'github-agentic-workflows': CHIPS_RENDERER_ID,
  'code-statistics': BARS_RENDERER_ID,
  'command-output': TEXT_DIFF_RENDERER_ID,
  'repository-map': PACKING_RENDERER_ID,
};

/** 내장 추출기의 기본 렌더러. 사용자 추출기나 묶음에 정해 둔 그림이 없으면 undefined */
export function extractorRendererId(extractor: string): string | undefined {
  // 'constructor' 같은 id가 프로토타입 값을 읽지 않게 자기 키만 본다
  const own = Object.hasOwn(EXTRACTOR_RENDERER, extractor)
    ? EXTRACTOR_RENDERER[extractor]
    : undefined;
  if (own) return own;
  const family = EXTRACTOR_CATALOG.find((e) => e.id === extractor)?.family;
  return family && Object.hasOwn(FAMILY_RENDERER, family) ? FAMILY_RENDERER[family] : undefined;
}

/**
 * 렌더러를 안 골랐을 때 고른다. 내장 추출기면 추출기와 묶음에 정해 둔 그림이 먼저다.
 * 그 밖에는 모델을 본다. 포함 관계가 아닌 관계(의존, 호출, 참조)가 하나라도 있으면
 * 화살표가 의미 있으니 그래프로 그린다. 없으면 리뷰 범위는 묶음 카드, 전부 그리기는 열 배치다.
 * 리뷰 범위에서 시그니처 전후가 실린 항목이 있으면 관계보다 시그니처 줄이 먼저 읽혀야 하니 API 그림을 고른다.
 * 포함 관계는 호스트가 parent로 적어 둔 쌍으로 가린다. 사용자 추출기는 묶음을 적어도 모양으로 고른다
 */
export function defaultRendererId(
  model: Pick<ProjectionModel, 'scope' | 'items' | 'relations'> &
    Partial<Pick<ProjectionModel, 'extractor'>>,
): string {
  const own = model.extractor ? extractorRendererId(model.extractor) : undefined;
  if (own) return own;
  if (
    model.scope === 'review' &&
    model.items.some((i) => i.fields?.some((f) => f.field === SIGNATURE_FIELD))
  ) {
    return API_RENDERER_ID;
  }
  const parent = new Map(model.items.map((i) => [i.id, i.parent]));
  const linked = model.relations.some(
    (r) =>
      r.from !== r.to &&
      parent.has(r.from) &&
      parent.has(r.to) &&
      parent.get(r.from) !== r.to &&
      parent.get(r.to) !== r.from,
  );
  if (linked) return GRAPH_RENDERER_ID;
  return model.scope === 'all' ? ALL_SCOPE_RENDERER_ID : DEFAULT_RENDERER_ID;
}
