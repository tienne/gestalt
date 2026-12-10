/**
 * 내장 렌더러. 사용자 렌더러와 똑같이 샌드박스에서 도는 JS 글자로 둔다.
 * 내장이라고 호스트에서 바로 돌면 샌드박스 계약(입력 JSON, 출력 그림)이 내장에만 느슨해져서다.
 * 색은 코드에 적지 않고 입력의 theme으로 받는다
 */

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

export const BUILTIN_RENDERERS: readonly BuiltinRenderer[] = [
  {
    id: 'structure-columns',
    description:
      '항목을 종류별 열로 세우고 관계를 곡선으로 잇는다. 추가, 삭제, 변경을 색과 기호로 표시한다',
    code: STRUCTURE_COLUMNS_CODE,
  },
];

export const DEFAULT_RENDERER_ID = 'structure-columns';
