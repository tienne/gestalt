import { RENDERER_TEXT_HELPERS } from './builtin-text.js';

/**
 * ER 그림. DB 스키마 추출기에 쓴다. GitHub Next Projections의 ER 렌더러처럼 테이블 하나를 카드 하나로 그린다.
 * - 카드 머리에 테이블 이름, 줄마다 칸 이름과 타입을 적고 PK, FK, UK 표시를 칸 앞에 단다
 * - 외래키는 FK 칸 줄에서 대상 테이블의 PK 줄로 직각선을 긋는다. 대상을 안 그렸으면 줄 아래에 대상을 적는다
 * - 칸 타입이 enum 이름이면 enum 카드까지 점선으로 잇는다
 * - 참조 받는 테이블을 왼쪽 열에, 참조하는 테이블을 오른쪽 열에 둔다. enum은 맨 오른쪽 열이다
 * - 열은 enum 열까지 10개가 한도다. 외래키 사슬이 더 깊으면 남는 테이블을 마지막 테이블 열에 모은다
 * - 테이블 모양은 db-model.ts의 dbToStructure가 정한다(db-table, db-column, db-enum, has-column, references)
 */
export const STRUCTURE_ER_CODE =
  RENDERER_TEXT_HELPERS +
  String.raw`
function render(input) {
  var t = input.theme;
  var PAD = 24, GAP_Y = 28, MIN_W = 220, MAX_W = 380, MAX_H = 5800, REPS = 6, MAX_ROWS = 40;
  var HEAD_H = 34, ROW_H = 22, SUB_H = 14, BADGE_W = 34, CELL_PAD = 10, NAME = 12, TYPE = 11, SUB = 10;
  var TRACK = 8, MIN_GAP = 56, MAX_GAP = 160, MAX_COLS = 10, MAX_WIDTH = 5800;
  // 삭제는 취소선으로 보이므로 기호를 안 붙인다. 붙이면 기호까지 줄이 그어진다
  var MARK = { added: '+', removed: '', changed: '~', renamed: '~' };
  function marked(change, text) { return change && MARK[change] ? MARK[change] + ' ' + text : text; }
  var byId = {};
  input.items.forEach(function (item) { byId[item.id] = item; });
  var groups = input.groups || [];

  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function own(id) { var i = id.indexOf('#'); return i >= 0 ? id.slice(i + 1) : id; }
  function attr(item, key) { return item && item.attributes ? item.attributes[key] : undefined; }
  function list(v) { return Array.isArray(v) ? v : []; }
  function plainType(v) { return typeof v === 'string' ? v.replace(/[^A-Za-z0-9_]/g, '') : ''; }

  // 외래키: 칸 ID → 관계 목록. 여러 칸 외래키는 관계가 첫 칸에서만 나가므로 나머지 칸은 표시만 단다
  var fkOf = {}, fkCols = {};
  input.relations.forEach(function (r) {
    if (r.kind !== 'references') return;
    (fkOf[r.from] = fkOf[r.from] || []).push(r);
    var from = byId[r.from];
    if (from && from.parent) list(attr(r, 'columns')).forEach(function (c) { fkCols[from.parent + '#' + c] = true; });
  });
  var enums = {};
  input.items.forEach(function (item) { if (item.kind === 'db-enum') enums[item.name] = item.id; });

  function keysOf(table, col) {
    var out = [];
    var name = own(col.id);
    if (list(attr(table, 'primaryKey')).indexOf(name) >= 0) out.push('PK');
    if (fkOf[col.id] || fkCols[(table ? table.id : '') + '#' + name]) out.push('FK');
    list(attr(table, 'indexes')).forEach(function (idx) {
      var m = /^unique\s*[^(]*\(([^)]*)\)/.exec(String(idx));
      if (m && m[1].split(',').length === 1 && m[1].trim() === name && out.indexOf('UK') < 0 && out.indexOf('PK') < 0) out.push('UK');
    });
    return out;
  }
  function typeText(col) {
    var type = attr(col, 'type');
    var text = type === undefined ? '' : String(type);
    if (attr(col, 'nullable') === true) text += '?';
    var f = (col.fields || []).filter(function (x) { return x.field === 'attributes.type'; })[0];
    if (col.change === 'changed' && f) return delta(f.before, f.after);
    return text;
  }
  // 줄 아래에 적을 것: 타입 말고 바뀐 속성, 그리지 않은 외래키 대상, 위험 이유
  function subsOf(col, drawnRow) {
    var out = [];
    if (col.change === 'changed') {
      (col.fields || []).forEach(function (f) {
        if (f.field !== 'attributes.type' && out.length < 2) out.push({ text: fieldDelta(f), fill: t.changed });
      });
    }
    (fkOf[col.id] || []).forEach(function (r) {
      if (drawnRow(r)) return;
      var refs = list(attr(r, 'refColumns'));
      var target = byId[r.to];
      out.push({ text: '→ ' + (target ? target.name : own(r.to).replace(/^db-table:/, '')) + (refs.length ? '.' + refs.join(', ') : ''), fill: r.change ? changeColors(t, r.change).text : t.muted });
    });
    (col.risks || []).slice(0, 2).forEach(function (r) { out.push({ text: r.reason || r.rule, fill: riskColor(t, r.level), weight: 'bold' }); });
    return out;
  }
  function rowRank(table, col) {
    var keys = keysOf(table, col);
    if (topRisk(col.risks)) return 0;
    if (col.change) return 1;
    if (keys.indexOf('PK') >= 0) return 2;
    if (keys.indexOf('FK') >= 0) return 3;
    return 4;
  }

  // 카드 목록. 테이블 묶음은 카드 하나, 그 밖 묶음(enum)은 항목마다 카드 하나
  var cards = [];
  groups.forEach(function (g) {
    var table = g.item ? byId[g.item] : null;
    if (table && table.kind === 'db-table') {
      var cols = g.items.map(function (id) { return byId[id]; }).filter(function (i) { return !!i; });
      var cap = g.collapsed ? REPS : MAX_ROWS;
      var shown = cols;
      if (cols.length > cap) {
        shown = cols.slice().sort(function (a, b) { return rowRank(table, a) - rowRank(table, b); }).slice(0, cap);
        shown.sort(function (a, b) { return cols.indexOf(a) - cols.indexOf(b); });
      }
      // g.unchanged는 그린 안 바뀐 줄과 테이블 자신도 센다. 카드 바닥에는 안 그린 칸 수만 적는다
      var plain = cols.filter(function (c) { return !c.change && !c.affected; }).length + (table.change || table.affected ? 0 : 1);
      cards.push({ id: g.id, group: g, item: table, name: g.name, rows: shown, hidden: cols.length - shown.length, unchanged: Math.max(0, g.unchanged - plain), enumCard: false });
      return;
    }
    g.items.forEach(function (id) {
      var item = byId[id];
      if (item) cards.push({ id: item.id, group: g, item: item, name: item.name, rows: [], hidden: 0, unchanged: 0, enumCard: true });
    });
  });

  // 열: 참조 받는 테이블이 왼쪽이다. 테이블 열은 참조하는 대상 열 중 가장 오른쪽 열 + 1이다. 순환은 방문 중인 쪽을 건너뛴다.
  // 사슬이 수백 단이어도 스택이 넘치지 않게 재귀 대신 쌓기 목록으로 깊이 우선으로 돈다
  var cardOf = {}, rowCard = {};
  cards.forEach(function (c) {
    cardOf[c.id] = c;
    if (c.item) cardOf[c.item.id] = c;
    c.rows.forEach(function (r) { rowCard[r.id] = c; });
  });
  var targets = {};
  input.relations.forEach(function (r) {
    if (r.kind !== 'references') return;
    var from = byId[r.from];
    var src = cardOf[r.from] || (from && from.parent ? cardOf[from.parent] : null);
    var dst = cardOf[r.to];
    if (src && dst && src !== dst && !src.enumCard) (targets[src.id] = targets[src.id] || []).push(dst);
  });
  var layerOf = {}, visiting = {};
  function layer(root) {
    if (layerOf[root.id] !== undefined) return;
    var stack = [{ c: root, i: 0, l: 0 }];
    visiting[root.id] = true;
    while (stack.length) {
      var f = stack[stack.length - 1];
      var ts = targets[f.c.id] || [];
      if (f.i < ts.length) {
        var d = ts[f.i++];
        if (layerOf[d.id] !== undefined) f.l = Math.max(f.l, layerOf[d.id] + 1);
        else if (visiting[d.id]) f.l = Math.max(f.l, 1);
        else { visiting[d.id] = true; stack.push({ c: d, i: 0, l: 0 }); }
        continue;
      }
      stack.pop();
      visiting[f.c.id] = false;
      layerOf[f.c.id] = f.l;
      if (stack.length) stack[stack.length - 1].l = Math.max(stack[stack.length - 1].l, f.l + 1);
    }
  }
  var tableCards = cards.filter(function (c) { return !c.enumCard; });
  tableCards.forEach(layer);
  // 열이 많으면 가로가 한도를 넘는다. enum 열 몫을 빼고 남는 테이블 열 끝에 더 깊은 테이블을 모은다
  var tableCols = MAX_COLS - (cards.some(function (c) { return c.enumCard; }) ? 1 : 0), packed = 0;
  tableCards.forEach(function (c) {
    if (layerOf[c.id] > tableCols - 1) { layerOf[c.id] = tableCols - 1; packed++; }
  });
  var nLayers = 0;
  tableCards.forEach(function (c) { nLayers = Math.max(nLayers, layerOf[c.id] + 1); });
  cards.forEach(function (c) { if (c.enumCard) layerOf[c.id] = nLayers; });
  if (cards.some(function (c) { return c.enumCard; })) nLayers++;
  var layers = [];
  for (var li = 0; li < nLayers; li++) layers.push([]);
  cards.forEach(function (c) { layers[layerOf[c.id]].push(c); });

  // 줄 높이와 카드 폭
  function drawnRow(r) { return !!rowCard[r.to] || !!(cardOf[r.to] && !cardOf[r.to].enumCard); }
  function rowLayout(card, col) {
    var subs = subsOf(col, function (r) { return drawnRow(r); });
    return { col: col, keys: keysOf(card.item, col), name: own(col.id), type: typeText(col), subs: subs, h: ROW_H + subs.length * SUB_H };
  }
  function enumRows(item) {
    var vals = list(attr(item, 'values'));
    var f = (item.fields || []).filter(function (x) { return x.field === 'attributes.values'; })[0];
    var before = f ? list(f.before) : vals, after = f ? list(f.after) : vals;
    var out = [];
    after.forEach(function (v) { out.push({ text: String(v), change: f && before.indexOf(v) < 0 ? 'added' : item.change === 'removed' ? 'removed' : null }); });
    before.forEach(function (v) { if (after.indexOf(v) < 0) out.push({ text: String(v), change: 'removed' }); });
    return out;
  }
  function headSubs(card) {
    var out = [];
    var item = card.item;
    if (item && item.change === 'changed') {
      (item.fields || []).forEach(function (f) {
        if (f.field !== 'attributes.values' && out.length < 3) out.push({ text: fieldDelta(f), fill: t.changed });
      });
    }
    if (item) (item.risks || []).slice(0, 2).forEach(function (r) { out.push({ text: r.reason || r.rule, fill: riskColor(t, r.level), weight: 'bold' }); });
    return out;
  }
  cards.forEach(function (c) {
    c.lines = c.enumCard ? enumRows(c.item).map(function (v) { return { value: v, h: ROW_H }; }) : c.rows.map(function (col) { return rowLayout(c, col); });
    c.subs = headSubs(c);
    var w = textWidth(c.name, 13, 'mono') + CELL_PAD * 2 + 80;
    c.lines.forEach(function (l) {
      if (l.value) w = Math.max(w, textWidth(l.value.text, NAME, 'mono') + CELL_PAD * 2 + 16);
      else {
        w = Math.max(w, BADGE_W + CELL_PAD * 2 + textWidth(l.name, NAME, 'mono') + 18 + textWidth(l.type, TYPE, 'mono'));
        l.subs.forEach(function (s) { w = Math.max(w, BADGE_W + CELL_PAD * 2 + textWidth(s.text, SUB)); });
      }
    });
    c.subs.forEach(function (s) { w = Math.max(w, CELL_PAD * 2 + textWidth(s.text, SUB)); });
    c.natural = w;
    var extra = (c.hidden > 0 ? 1 : 0) + (c.unchanged > 0 ? 1 : 0);
    c.h = HEAD_H + c.subs.length * SUB_H + c.lines.reduce(function (s, l) { return s + l.h; }, 0) + extra * ROW_H + 6;
  });

  // 같은 열에서는 참조 대상의 평균 위치 순으로 놓아 선이 덜 엇갈리게 한다
  var order = {};
  layers.forEach(function (cs, li) {
    cs.forEach(function (c) {
      var ts = targets[c.id] || [];
      var known = ts.filter(function (d) { return order[d.id] !== undefined; });
      c.bary = known.length ? known.reduce(function (s, d) { return s + order[d.id]; }, 0) / known.length : -1;
    });
    cs.sort(function (a, b) { return (a.enumCard === b.enumCard ? 0 : a.enumCard ? 1 : -1) || a.bary - b.bary || cmp(a.name, b.name); });
    cs.forEach(function (c, i) { order[c.id] = i; });
  });

  // 선 목록. 칸 줄에서 나가 대상 PK 줄(없으면 카드 머리)로 들어간다
  var edges = [];
  function rowY(card, id) {
    var y = card.y + HEAD_H + card.subs.length * SUB_H;
    for (var i = 0; i < card.lines.length; i++) {
      var l = card.lines[i];
      if (l.col && l.col.id === id) return y + ROW_H / 2;
      y += l.h;
    }
    return null;
  }
  input.relations.forEach(function (r) {
    if (r.kind !== 'references') return;
    var src = rowCard[r.from];
    var dst = cardOf[r.to];
    if (!src || !dst || dst.enumCard) return;
    var refs = list(attr(r, 'refColumns'));
    var pk = list(attr(dst.item, 'primaryKey'));
    var refCol = refs[0] || pk[0];
    edges.push({ rel: r, from: r.from, src: src, dst: dst, to: refCol ? dst.item.id.replace(/^db-table:/, 'db-column:') + '#' + refCol : null, dashed: r.change === 'removed', enumRef: false });
  });
  cards.forEach(function (c) {
    if (c.enumCard) return;
    c.rows.forEach(function (col) {
      var e = enums[plainType(attr(col, 'type'))];
      if (e && cardOf[e]) edges.push({ rel: null, from: col.id, src: c, dst: cardOf[e], to: null, dashed: true, enumRef: true });
    });
  });

  // 세로 배치는 열 폭과 상관없으니 먼저 정한다. 선이 지날 통로를 고르려면 카드 높이 범위가 있어야 해서다
  var colY = layers.map(function () { return PAD; });
  var dropped = 0, drawn = [];
  layers.forEach(function (cs, li) {
    cs.forEach(function (c) {
      if (colY[li] + c.h > MAX_H) { dropped++; c.dropped = true; return; }
      c.y = colY[li];
      colY[li] += c.h + GAP_Y;
      drawn.push(c);
    });
  });
  function clear(y, lo, hi) {
    for (var L = lo; L <= hi; L++) {
      for (var k = 0; k < layers[L].length; k++) {
        var c = layers[L][k];
        if (!c.dropped && y >= c.y - 6 && y <= c.y + c.h + 6) return false;
      }
    }
    return true;
  }

  // 통로 k는 열 k와 k+1 사이다. 열을 둘 넘게 건너는 선은 가로로 지나갈 높이가 카드와 안 겹치는 통로를 고른다
  var gapUse = [];
  for (var gi = 0; gi < Math.max(0, nLayers - 1); gi++) gapUse.push(0);
  var leftUse = 0;
  edges.forEach(function (e) {
    if (e.src.dropped || e.dst.dropped) { e.skip = true; return; }
    e.y1 = rowY(e.src, e.from);
    if (e.y1 === null) { e.skip = true; return; }
    e.y2 = (e.to && rowY(e.dst, e.to)) || e.dst.y + HEAD_H / 2;
    var ls = layerOf[e.src.id], ld = layerOf[e.dst.id];
    if (e.src === e.dst) { e.side = 'self'; return; }
    if (ld < ls) {
      e.side = 'left';
      e.gap = ls - ld < 2 || clear(e.y2, ld + 1, ls - 1) || !clear(e.y1, ld + 1, ls - 1) ? ls - 1 : ld;
    } else if (ld > ls) {
      e.side = 'right';
      e.gap = ld - ls < 2 || clear(e.y2, ls + 1, ld - 1) || !clear(e.y1, ls + 1, ld - 1) ? ls : ld - 1;
    } else {
      e.side = 'same';
      e.gap = ls - 1;
    }
    if (e.gap >= 0) e.track = gapUse[e.gap]++;
    else e.track = leftUse++;
  });
  var widths = layers.map(function (cs) {
    var w = MIN_W;
    cs.forEach(function (c) { w = Math.max(w, c.natural); });
    return Math.min(MAX_W, Math.ceil(w));
  });
  var gaps = gapUse.map(function (n) { return Math.min(MAX_GAP, Math.max(MIN_GAP, (n + 1) * TRACK + 24)); });
  var lead = leftUse > 0 ? Math.min(MAX_GAP, (leftUse + 1) * TRACK + 8) : 0;
  // 폭이 한도를 넘으면 통로부터 MIN_GAP으로 좁히고 그래도 넘으면 카드 폭을 MIN_W 쪽으로 줄인다
  function sum(a) { return a.reduce(function (s, v) { return s + v; }, 0); }
  function span() { return PAD * 2 + lead + sum(widths) + sum(gaps.slice(0, Math.max(0, layers.length - 1))); }
  if (span() > MAX_WIDTH) gaps = gaps.map(function () { return MIN_GAP; });
  if (span() > MAX_WIDTH) {
    var over = span() - MAX_WIDTH, slack = sum(widths.map(function (w) { return w - MIN_W; }));
    if (slack > 0) widths = widths.map(function (w) { return Math.floor(w - (w - MIN_W) * Math.min(1, over / slack)); });
  }
  var xs = [], x = PAD + lead;
  layers.forEach(function (cs, li) { xs.push(x); x += widths[li] + (gaps[li] || 0); });
  var width = Math.max(x + PAD, 420);
  drawn.forEach(function (c) { c.x = xs[layerOf[c.id]]; c.w = widths[layerOf[c.id]]; });
  function trackX(gap, track) {
    if (gap < 0) return PAD + track * TRACK;
    var room = Math.max(TRACK, (gaps[gap] - 24) / Math.max(1, gapUse[gap]));
    return xs[gap] + widths[gap] + 12 + track * Math.min(TRACK, room);
  }

  function edgeColor(e) {
    if (e.enumRef) return t.muted;
    var ch = e.rel && e.rel.change;
    if (ch === 'added') return t.added;
    if (ch === 'removed') return t.removed;
    if (ch === 'changed') return t.changed;
    return t.line;
  }
  var edgeShapes = [];
  edges.forEach(function (e) {
    if (e.skip) return;
    var y1 = e.y1, y2 = e.y2, pts, endX, dir;
    if (e.side === 'self') {
      var sx = e.src.x + e.src.w;
      pts = [[sx, y1], [sx + 14, y1], [sx + 14, y2], [sx, y2]];
      endX = sx; dir = -1;
    } else if (e.side === 'left') {
      var gx = trackX(e.gap, e.track);
      endX = e.dst.x + e.dst.w; dir = -1;
      pts = [[e.src.x, y1], [gx, y1], [gx, y2], [endX, y2]];
    } else if (e.side === 'right') {
      var rx = trackX(e.gap, e.track);
      endX = e.dst.x; dir = 1;
      pts = [[e.src.x + e.src.w, y1], [rx, y1], [rx, y2], [endX, y2]];
    } else {
      var lx = trackX(e.gap, e.track);
      endX = e.dst.x; dir = 1;
      pts = [[e.src.x, y1], [lx, y1], [lx, y2], [endX, y2]];
    }
    var stroke = edgeColor(e);
    var p = { type: 'path', d: orthoPath(pts, 6), stroke: stroke, strokeWidth: e.rel && e.rel.change ? 1.6 : 1.2 };
    if (e.dashed) p.dash = e.enumRef ? '3 3' : '5 3';
    if (e.rel) p.item = e.rel.id;
    edgeShapes.push(p);
    edgeShapes.push({ type: 'circle', cx: pts[0][0], cy: y1, r: 2.5, fill: stroke });
    if (!e.enumRef) {
      var bx = endX - dir * 7;
      edgeShapes.push({ type: 'path', d: 'M' + endX + ' ' + y2 + ' L' + bx + ' ' + (y2 - 4) + ' L' + bx + ' ' + (y2 + 4) + ' Z', fill: stroke });
    }
  });

  function drawCardShape(shapes, c) {
    var item = c.item;
    var head = changeColors(t, item ? item.change : null, item ? item.affected : false);
    var risk = item ? topRisk(item.risks) : null;
    var stroke = risk ? riskColor(t, risk) : item && item.change ? head.stroke : t.border;
    var ref = c.enumCard ? { item: item.id } : { group: c.group.id };
    function tag(s) { if (ref.item) s.item = ref.item; else s.group = ref.group; return s; }
    shapes.push(tag({ type: 'rect', x: c.x, y: c.y, width: c.w, height: c.h, rx: 6, fill: t.surface, stroke: stroke, strokeWidth: risk ? 1.6 : 1 }));
    if (item && item.change) shapes.push(tag({ type: 'rect', x: c.x + 0.5, y: c.y + 0.5, width: c.w - 1, height: HEAD_H - 1, rx: 5.5, fill: head.fill }));
    var title = marked(item && item.change, c.name);
    var ts = tag({ type: 'text', x: c.x + CELL_PAD, y: c.y + 21, text: clip(title, c.w - CELL_PAD * 2 - 70, 13, 'mono'), size: 13, weight: 'bold', font: 'mono', fill: item && item.change ? head.text : t.text });
    if (item && item.change === 'removed') ts.strike = true;
    shapes.push(ts);
    var tail = c.enumCard ? (item.kind === 'db-enum' ? 'enum' : item.kind) : attr(item, 'kind') === 'view' ? 'view' : '';
    var counts = c.enumCard ? [] : groupCountParts(t, c.group).filter(function (p) { return p.text.indexOf('그대로') < 0; });
    var rx = c.x + c.w - CELL_PAD;
    counts.slice().reverse().forEach(function (p) {
      shapes.push(tag({ type: 'text', x: rx, y: c.y + 21, text: p.text, size: 11, weight: 'bold', fill: p.fill, anchor: 'end' }));
      rx -= textWidth(p.text, 11) + 8;
    });
    if (tail) shapes.push(tag({ type: 'text', x: rx, y: c.y + 21, text: tail, size: 11, fill: t.muted, anchor: 'end' }));
    shapes.push(tag({ type: 'line', x1: c.x, y1: c.y + HEAD_H, x2: c.x + c.w, y2: c.y + HEAD_H, stroke: t.border, strokeWidth: 1 }));
    var y = c.y + HEAD_H;
    c.subs.forEach(function (s) {
      var st = tag({ type: 'text', x: c.x + CELL_PAD, y: y + SUB + 2, text: clip(s.text, c.w - CELL_PAD * 2, SUB), size: SUB, fill: s.fill });
      if (s.weight) st.weight = s.weight;
      shapes.push(st);
      y += SUB_H;
    });
    c.lines.forEach(function (l) {
      if (l.value) {
        var v = l.value;
        var vc = v.change ? changeColors(t, v.change) : null;
        if (vc) shapes.push(tag({ type: 'rect', x: c.x + 1, y: y + 1, width: c.w - 2, height: ROW_H - 2, fill: vc.fill }));
        var vt = tag({ type: 'text', x: c.x + CELL_PAD, y: y + 15, text: clip(marked(v.change, v.text), c.w - CELL_PAD * 2, NAME, 'mono'), size: NAME, font: 'mono', fill: vc ? vc.text : t.text });
        if (v.change === 'removed') vt.strike = true;
        shapes.push(vt);
        y += l.h;
        return;
      }
      var col = l.col;
      var cc = col.change ? changeColors(t, col.change, col.affected) : null;
      var cr = topRisk(col.risks);
      if (cc) shapes.push({ type: 'rect', x: c.x + 1, y: y + 1, width: c.w - 2, height: l.h - 2, fill: cc.fill, item: col.id });
      if (cr || col.change) shapes.push({ type: 'rect', x: c.x + 1, y: y + 1, width: 3, height: l.h - 2, fill: cr ? riskColor(t, cr) : cc.stroke, item: col.id });
      l.keys.slice(0, 2).forEach(function (k, i) {
        shapes.push({ type: 'text', x: c.x + CELL_PAD + i * 15, y: y + 14, text: k, size: 9, weight: 'bold', font: 'mono', fill: k === 'PK' ? t.text : t.muted, item: col.id });
      });
      var nx = c.x + CELL_PAD + BADGE_W;
      var typeW = textWidth(l.type, TYPE, 'mono');
      var nameText = clip(marked(col.change, l.name), c.w - CELL_PAD * 2 - BADGE_W - typeW - 12, NAME, 'mono');
      var nt = { type: 'text', x: nx, y: y + 15, text: nameText, size: NAME, font: 'mono', fill: cc ? cc.text : t.text, item: col.id };
      if (l.keys.indexOf('PK') >= 0) nt.weight = 'bold';
      if (col.change === 'removed') nt.strike = true;
      shapes.push(nt);
      shapes.push({ type: 'text', x: c.x + c.w - CELL_PAD, y: y + 15, text: clip(l.type, c.w / 2, TYPE, 'mono'), size: TYPE, font: 'mono', fill: col.change === 'changed' ? t.changed : t.muted, anchor: 'end', item: col.id });
      l.subs.forEach(function (s, i) {
        var st = { type: 'text', x: nx, y: y + ROW_H + i * SUB_H + 8, text: clip(s.text, c.w - CELL_PAD * 2 - BADGE_W, SUB), size: SUB, fill: s.fill, item: col.id };
        if (s.weight) st.weight = s.weight;
        shapes.push(st);
      });
      y += l.h;
      shapes.push({ type: 'line', x1: c.x + 1, y1: y, x2: c.x + c.w - 1, y2: y, stroke: t.border, strokeWidth: 0.5 });
    });
    if (c.hidden > 0) {
      shapes.push(tag({ type: 'text', x: c.x + CELL_PAD, y: y + 15, text: '외 ' + c.hidden + '개', size: 11, weight: 'bold', fill: t.muted }));
      y += ROW_H;
    }
    if (c.unchanged > 0) {
      shapes.push(tag({ type: 'text', x: c.x + CELL_PAD, y: y + 15, text: '그대로 ' + c.unchanged + '개', size: 11, fill: t.muted }));
      y += ROW_H;
    }
  }
  var body = [];
  drawn.forEach(function (c) { drawCardShape(body, c); });

  var bottom = Math.max.apply(null, colY.concat([PAD + GAP_Y])) - GAP_Y;
  var notes = [];
  var o = input.omitted;
  if (cards.length === 0) notes.push(input.scope === 'review' ? '바뀐 항목이 없어요' : '그릴 항목이 없어요');
  if (dropped > 0) notes.push('테이블 ' + dropped + '개는 그림이 너무 길어 그리지 않았어요');
  if (packed > 0) notes.push('외래키 사슬이 깊어 테이블 ' + packed + '개를 마지막 열에 모았어요');
  if (o && o.groups > 0) notes.push('안 바뀐 테이블과 enum ' + o.groups + '개는 그리지 않았어요');
  var foot = [];
  notes.forEach(function (n, i) { foot.push({ type: 'text', x: PAD, y: bottom + 24 + i * 20, text: n, size: 12, fill: t.muted }); });
  var footY = Math.max(bottom + notes.length * 20 + PAD, PAD + 60);
  var band = footerBand(t, input, width, footY, summaryParts(t, input, groupTotals(groups)));
  return { width: width, height: footY + FOOT_H, background: t.background, shapes: dotGrid(t, width, footY).concat(edgeShapes, body, foot, band) };
}
`;
