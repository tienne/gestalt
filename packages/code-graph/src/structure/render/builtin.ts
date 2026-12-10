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

/**
 * 리뷰용 그림. 호스트가 정한 묶음(groups)마다 카드 하나를 그린다. 카드 머리에 이름과 변경 개수를 적고
 * 펼친 카드는 바뀐 항목과 영향 받는 항목을 한 줄씩, 접은 카드는 대표 몇 줄과 남은 개수를 적는다.
 * 이름은 자르지 않고 카드 폭에서 줄을 바꾼다. 관계는 선으로 긋지 않고 영향 받은 줄 아래에 까닭으로 적는다
 */
const STRUCTURE_GROUPS_CODE = String.raw`
function render(input) {
  var t = input.theme;
  var PAD = 24, GAP = 20, CARD_PAD = 12, ROW_GAP = 4, INDENT = 14, MIN_W = 300, MAX_W = 480, MAX_H = 5800, REPS = 3;
  var TITLE = 17, NAME = 14, ROW = 13, SUB = 11;
  var MARK = { added: '+', removed: '-', changed: '~', renamed: '~' };
  var RANK = { removed: 0, renamed: 1, changed: 2, added: 3 };
  var byId = {};
  input.items.forEach(function (item) { byId[item.id] = item; });
  var groups = input.groups || [];

  function charWidth(ch, size) {
    var c = ch.charCodeAt(0);
    if (c > 0x2e80) return size;
    if (c >= 0x41 && c <= 0x5a) return size * 0.68;
    return size * 0.6;
  }
  function textWidth(text, size) {
    var w = 0;
    for (var i = 0; i < text.length; i++) w += charWidth(text[i], size);
    return w;
  }
  function wrap(text, width, size) {
    var lines = [], line = '', w = 0, cut = -1;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i], cw = charWidth(ch, size);
      if (w + cw > width && line.length > 0) {
        if (cut > line.length * 0.5) {
          lines.push(line.slice(0, cut));
          line = line.slice(cut);
        } else {
          lines.push(line);
          line = '';
        }
        w = textWidth(line, size);
        cut = -1;
      }
      line += ch; w += cw;
      if (' /#.:_-'.indexOf(ch) >= 0) cut = line.length;
    }
    if (line.length > 0 || lines.length === 0) lines.push(line);
    return lines;
  }
  function clip(text, width, size) {
    if (textWidth(text, size) <= width) return text;
    var out = '', w = 0, ell = charWidth('…', size);
    for (var i = 0; i < text.length; i++) {
      var cw = charWidth(text[i], size);
      if (w + cw + ell > width) break;
      out += text[i]; w += cw;
    }
    return out + '…';
  }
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
  function show(v) {
    if (v === undefined) return '없음';
    return typeof v === 'string' ? v : JSON.stringify(v);
  }
  function colors(change, affected) {
    if (change === 'added') return { fill: t.addedBg, stroke: t.added, text: t.added };
    if (change === 'removed') return { fill: t.removedBg, stroke: t.removed, text: t.removed };
    if (change === 'changed' || change === 'renamed') return { fill: t.changedBg, stroke: t.changed, text: t.changed };
    if (affected) return { fill: t.background, stroke: t.muted, text: t.text };
    return { fill: t.surface, stroke: t.border, text: t.text };
  }
  function rank(item) {
    if (item.change) return RANK[item.change];
    return item.affected ? 4 : 5;
  }
  function label(item, group) {
    var name = short(item.name, group, item);
    if (item.change === 'renamed' && item.previousName) name = short(item.previousName, group, item) + ' → ' + name;
    return (item.change ? MARK[item.change] : '·') + ' ' + name;
  }
  function isPlain(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }
  function delta(before, after) {
    var out = [];
    if (isPlain(before) && isPlain(after)) {
      Object.keys(after).forEach(function (k) {
        if (!(k in before)) out.push('+' + k);
        else if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
          var inner = typeof before[k] === 'object' && typeof after[k] === 'object' ? delta(before[k], after[k]) : '';
          out.push(inner ? k + ' ' + inner : '~' + k);
        }
      });
      Object.keys(before).forEach(function (k) { if (!(k in after)) out.push('-' + k); });
      return out.join(' ');
    }
    if (Array.isArray(before) && Array.isArray(after)) {
      var b = before.map(function (v) { return show(v); }), a = after.map(function (v) { return show(v); });
      a.forEach(function (v) { if (b.indexOf(v) < 0) out.push('+' + v); });
      b.forEach(function (v) { if (a.indexOf(v) < 0) out.push('-' + v); });
      return out.length > 0 ? out.join(' ') : '순서 바뀜';
    }
    return show(before) + ' → ' + show(after);
  }
  function detail(item) {
    var parts = [item.kind];
    if (item.affected && !item.change) parts.push('영향');
    var links = item.links || [];
    if (links.length > 0) {
      var l = links[0], other = byId[l.item];
      var arrow = l.direction === 'out' ? ' → ' : ' ← ';
      parts.push((l.change ? MARK[l.change] + ' ' : '') + l.relation + arrow + (other ? other.name : l.item) + (links.length > 1 ? ' 외 ' + (links.length - 1) : ''));
    } else if (item.change === 'changed' && item.fields && item.fields.length > 0) {
      var f = item.fields[0];
      parts.push(f.field.replace('attributes.', '') + ' ' + delta(f.before, f.after) + (item.fields.length > 1 ? ' 외 ' + (item.fields.length - 1) : ''));
    }
    return parts.join(' · ');
  }
  function countParts(group) {
    var c = group.counts, out = [];
    if (c.added) out.push({ text: '+' + c.added, fill: t.added });
    if (c.changed) out.push({ text: '~' + c.changed, fill: t.changed });
    if (c.renamed) out.push({ text: '이름 바뀜 ' + c.renamed, fill: t.changed });
    if (c.removed) out.push({ text: '-' + c.removed, fill: t.removed });
    if (c.affected) out.push({ text: '영향 ' + c.affected, fill: t.text });
    if (group.unchanged) out.push({ text: '그대로 ' + group.unchanged, fill: t.muted });
    return out;
  }

  var natural = MIN_W;
  groups.forEach(function (g) {
    natural = Math.max(natural, textWidth(g.name, NAME) + CARD_PAD * 2);
    g.items.forEach(function (id) {
      var item = byId[id];
      if (item) natural = Math.max(natural, textWidth(label(item, g), ROW) + CARD_PAD * 2 + 16 + INDENT * Math.max(0, (item.depth || 1) - 1));
    });
  });
  var W = Math.min(MAX_W, Math.ceil(natural));
  var cols = Math.max(1, Math.min(3, groups.length));

  function layoutCard(g) {
    var shapes = [], y = 0;
    var head = colors(g.change, g.affected);
    var nameLines = wrap((g.change ? MARK[g.change] + ' ' : '') + g.name, W - CARD_PAD * 2, NAME);
    var headH = CARD_PAD + nameLines.length * (NAME + 5) + 22;
    shapes.push({ type: 'rect', x: 0, y: 0, width: W, height: headH, rx: 6, fill: g.change ? head.fill : t.surface, stroke: g.change ? head.stroke : t.border, strokeWidth: 1, group: g.id });
    nameLines.forEach(function (line, i) {
      shapes.push({ type: 'text', x: CARD_PAD, y: CARD_PAD + NAME + i * (NAME + 5), text: line, size: NAME, weight: 'bold', fill: g.change ? head.text : t.text, group: g.id });
    });
    var cx = CARD_PAD, cy = CARD_PAD + nameLines.length * (NAME + 5) + 12;
    if (g.kind) {
      shapes.push({ type: 'text', x: cx, y: cy, text: g.kind, size: SUB, fill: t.muted, group: g.id });
      cx += textWidth(g.kind, SUB) + 10;
    }
    countParts(g).forEach(function (p) {
      shapes.push({ type: 'text', x: cx, y: cy, text: p.text, size: ROW - 1, weight: 'bold', fill: p.fill, group: g.id });
      cx += textWidth(p.text, ROW - 1) + 10;
    });
    y = headH + 6;
    var rows = g.items.map(function (id) { return byId[id]; }).filter(function (i) { return !!i; });
    var shown = rows;
    if (g.collapsed) {
      shown = rows.slice().sort(function (a, b) { return rank(a) - rank(b); }).slice(0, REPS);
    }
    shown.forEach(function (item) {
      var indent = g.basis === 'item' && !g.collapsed ? INDENT * Math.max(0, (item.depth || 1) - 1) : 0;
      var x = CARD_PAD + indent, w = W - CARD_PAD * 2 - indent;
      var c = colors(item.change, item.affected);
      var lines = wrap(label(item, g), w - 16, ROW);
      var subs = wrap(detail(item), w - 16, SUB);
      if (subs.length > 2) subs = [subs[0], clip(subs.slice(1).join(''), w - 16, SUB)];
      var h = 8 + lines.length * (ROW + 4) + subs.length * (SUB + 3) + 3;
      var rect = { type: 'rect', x: x, y: y, width: w, height: h, rx: 4, fill: c.fill, stroke: c.stroke, strokeWidth: 1, item: item.id };
      if (item.affected && !item.change) rect.dash = '4 3';
      if (item.change === 'removed') rect.dash = '2 2';
      shapes.push(rect);
      lines.forEach(function (line, i) {
        shapes.push({ type: 'text', x: x + 8, y: y + 6 + ROW + i * (ROW + 4), text: line, size: ROW, fill: c.text, item: item.id });
      });
      subs.forEach(function (sub, i) {
        shapes.push({ type: 'text', x: x + 8, y: y + 6 + lines.length * (ROW + 4) + SUB + i * (SUB + 3), text: sub, size: SUB, fill: t.muted, item: item.id });
      });
      y += h + ROW_GAP;
    });
    if (rows.length > shown.length) {
      shapes.push({ type: 'text', x: CARD_PAD, y: y + ROW, text: '외 ' + (rows.length - shown.length) + '개', size: ROW, weight: 'bold', fill: t.muted, group: g.id });
      y += ROW + 8;
    }
    return { shapes: shapes, height: y + 6 };
  }

  var TOP = PAD + TITLE + 32;
  var colY = [];
  for (var i = 0; i < cols; i++) colY.push(TOP);
  var body = [], dropped = 0;
  groups.forEach(function (g) {
    var card = layoutCard(g);
    var col = 0;
    for (var k = 1; k < cols; k++) if (colY[k] < colY[col]) col = k;
    if (colY[col] + card.height > MAX_H) { dropped++; return; }
    var ox = PAD + col * (W + GAP), oy = colY[col];
    card.shapes.forEach(function (s) {
      if (s.type === 'rect' || s.type === 'text') { s.x += ox; s.y += oy; }
      body.push(s);
    });
    colY[col] += card.height + GAP;
  });

  var width = Math.max(PAD * 2 + cols * W + (cols - 1) * GAP, 420);
  var bottom = Math.max.apply(null, colY);
  var notes = [];
  var o = input.omitted;
  if (groups.length === 0) notes.push(input.scope === 'review' ? '바뀐 항목이 없어요' : '그릴 항목이 없어요');
  if (dropped > 0) notes.push('묶음 ' + dropped + '개는 그림이 너무 길어 그리지 않았어요');
  if (o && o.groups > 0) notes.push('안 바뀐 묶음 ' + o.groups + '개는 그리지 않았어요');
  var foot = [];
  notes.forEach(function (n, i) {
    foot.push({ type: 'text', x: PAD, y: bottom + 4 + i * 20, text: n, size: ROW - 1, fill: t.muted });
  });
  var height = bottom + (notes.length > 0 ? notes.length * 20 + 8 : 0) + PAD - GAP;
  var total = { added: 0, changed: 0, renamed: 0, removed: 0, affected: 0 };
  groups.forEach(function (g) { for (var k in total) total[k] += g.counts[k]; });
  var summary = [];
  if (total.added) summary.push('추가 ' + total.added);
  if (total.changed) summary.push('수정 ' + total.changed);
  if (total.renamed) summary.push('이름 바뀜 ' + total.renamed);
  if (total.removed) summary.push('삭제 ' + total.removed);
  if (total.affected) summary.push('영향 ' + total.affected);
  if (o && o.items > 0) summary.push('그리지 않은 항목 ' + o.items);
  var head = [{ type: 'text', x: PAD, y: PAD + TITLE, text: clip(input.title, width - PAD * 2, TITLE), size: TITLE, weight: 'bold', fill: t.text }];
  if (summary.length > 0) head.push({ type: 'text', x: PAD, y: PAD + TITLE + 20, text: clip(summary.join(' · '), width - PAD * 2, ROW - 1), size: ROW - 1, fill: t.muted });
  return { width: width, height: Math.max(height, TOP + 40), background: t.background, shapes: head.concat(body, foot) };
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
