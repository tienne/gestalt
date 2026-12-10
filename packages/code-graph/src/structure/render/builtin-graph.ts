import { RENDERER_TEXT_HELPERS } from './builtin-text.js';

/**
 * 관계 그래프 그림. githubnext/projections의 graph 렌더러(architecture 프레젠테이션)를 본떠
 * 샌드박스 그림 형식으로 다시 짰다(MIT). 코드는 가져오지 않았고 배치와 접기 규칙만 따랐다.
 *
 * - 호스트가 정한 묶음을 점선 경계로 그리고 그 안에 항목 카드를 포함 순서대로 세운다
 * - 접힌 묶음은 요약 카드 하나가 된다. 안쪽 항목에 걸린 관계는 버리지 않고 카드 쌍마다 화살표 하나로 합친다
 * - 묶음 사이 관계 방향으로 층을 나눠 왼쪽에서 오른쪽으로 세운다. 순환은 DFS로 되돌아가는 관계를 빼고 층을 정한다
 * - 카드가 너무 많거나 그림이 캔버스를 넘으면 안 바뀐 묶음부터 접는다. 묶음 수 상한을 넘으면
 *   바뀐 묶음을 먼저 남기고 관계가 많은 묶음 순으로 채운다
 * - 포함 관계(부모와 자식)는 화살표로 긋지 않는다. 경계와 들여쓰기가 그 관계를 보여준다
 */
export const STRUCTURE_GRAPH_CODE =
  RENDERER_TEXT_HELPERS +
  String.raw`
function render(input) {
  var t = input.theme;
  var PAD = 24, TITLE = 17, NAME = 13, SUB = 11, HEAD = 13;
  var CARD_W = 236, CARD_PAD = 8, BOX_PAD = 10, INDENT = 12, CARD_GAP = 6, BOX_GAP = 26, COL_GAP = 110, INNER_GAP = 56;
  var MAX_CARDS = 220, MAX_NODES = 160, MAX_SIDE = 5800, LOOSE_COLS = 3, MAX_INNER_COLS = 4, WRAP_H = 1500, WRAP_GAP = 64;
  var MARK = { added: '+', removed: '-', changed: '~', renamed: '~' };
  var RANK = { removed: 0, renamed: 1, changed: 2, added: 3 };

  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  var byId = {};
  input.items.forEach(function (item) { byId[item.id] = item; });
  function emptyCounts() { return { added: 0, removed: 0, changed: 0, renamed: 0, affected: 0 }; }
  // 종류로만 묶인 묶음은 경계로 그려도 뜻이 없다. 항목마다 따로 놓아 관계 방향대로 층을 나누게 한다.
  // 너무 크면(전부 그리기의 큰 종류) 묶음 그대로 둔다
  var groups = [];
  (input.groups || []).forEach(function (g) {
    if (g.basis !== 'kind' || g.items.length > MAX_NODES / 2) { groups.push(g); return; }
    g.items.forEach(function (id) {
      var item = byId[id];
      if (!item) return;
      var counts = emptyCounts();
      if (item.change) counts[item.change]++;
      else if (item.affected) counts.affected++;
      groups.push({ id: '@item:' + id, name: item.name, basis: 'single', items: [id], counts: counts, unchanged: 0, collapsed: false });
    });
  });
  var groupById = {};
  var groupOf = {};
  groups.forEach(function (g) {
    groupById[g.id] = g;
    if (g.item) groupOf[g.item] = g.id;
    g.items.forEach(function (id) { groupOf[id] = g.id; });
  });
  input.items.forEach(function (item) {
    if (!groupOf[item.id] && item.group && groupById[item.group]) groupOf[item.id] = item.group;
  });
  function changeTotal(g) { var c = g.counts; return c.added + c.removed + c.changed + c.renamed; }
  function marked(g) { return changeTotal(g) + g.counts.affected; }

  // 포함 관계는 호스트가 parent로 적어 둔 쌍이다. 그 쌍은 화살표로 긋지 않는다
  var rels = input.relations.filter(function (r) {
    var a = byId[r.from], b = byId[r.to];
    if (!a || !b || r.from === r.to) return false;
    return a.parent !== r.to && b.parent !== r.from;
  });
  var relKinds = {};
  rels.forEach(function (r) { relKinds[r.kind] = true; });
  var manyKinds = Object.keys(relKinds).length > 1;

  // 묶음 사이 관계 수. 묶음을 고르고 층을 나누는 데 쓴다
  var degree = {};
  groups.forEach(function (g) { degree[g.id] = 0; });
  rels.forEach(function (r) {
    var ga = groupOf[r.from], gb = groupOf[r.to];
    if (ga && gb && ga !== gb) { degree[ga]++; degree[gb]++; }
  });

  var kept = {}, dropped = 0;
  var ranked = groups.slice().sort(function (a, b) {
    return marked(b) - marked(a) || degree[b.id] - degree[a.id] || cmp(a.name, b.name) || cmp(a.id, b.id);
  });
  ranked.forEach(function (g, i) { if (i < MAX_NODES) kept[g.id] = true; else dropped++; });
  groups = groups.filter(function (g) { return kept[g.id]; });

  var open = {};
  groups.forEach(function (g) { open[g.id] = !g.collapsed; });
  var autoFolded = 0;
  function foldOne() {
    // 안 바뀐 묶음을 먼저 접고 같으면 큰 묶음부터 접는다
    var pick = null;
    groups.forEach(function (g) {
      if (!open[g.id] || g.items.length === 0 || g.basis === 'single') return;
      if (!pick || changeTotal(g) < changeTotal(pick) || (changeTotal(g) === changeTotal(pick) && g.items.length > pick.items.length)) pick = g;
    });
    if (!pick) return false;
    open[pick.id] = false;
    autoFolded++;
    return true;
  }
  function cardCount() {
    var n = 0;
    groups.forEach(function (g) { if (open[g.id]) n += g.items.length; });
    return n;
  }
  while (cardCount() > MAX_CARDS && foldOne()) {}

  function strip(name, head) {
    if (head && name.length > head.length && name.indexOf(head) === 0 && '#./:'.indexOf(name[head.length]) >= 0) {
      return name.slice(head.length + 1);
    }
    return null;
  }
  function short(item, g) {
    var parent = item.parent ? byId[item.parent] : null;
    return (parent ? strip(item.name, parent.name) : null) || (g.basis === 'item' ? strip(item.name, g.name) : null) || item.name;
  }
  function label(item, g) {
    var name = short(item, g);
    if (item.change === 'renamed' && item.previousName) {
      var prev = strip(item.previousName, item.parent && byId[item.parent] ? byId[item.parent].name : '') || item.previousName;
      name = prev + ' → ' + name;
    }
    return (item.change ? MARK[item.change] + ' ' : '') + name;
  }
  function detail(item) {
    var parts = [item.kind];
    if (item.affected && !item.change) parts.push('영향');
    if (item.change === 'changed' && item.fields && item.fields.length > 0) {
      var f = item.fields[0];
      parts.push(f.field.replace('attributes.', '') + ' ' + delta(f.before, f.after) + (item.fields.length > 1 ? ' 외 ' + (item.fields.length - 1) : ''));
    }
    return parts.join(' · ');
  }

  // 화살표 끝. 펼친 묶음은 카드나 머리, 접힌 묶음은 요약 카드 하나다
  function endpoint(id) {
    var gid = groupOf[id];
    if (!gid || !kept[gid]) return null;
    if (!open[gid]) return 'g:' + gid;
    return groupById[gid].item === id ? 'h:' + gid : 'i:' + id;
  }
  function nodeGroup(key) { return key.charAt(0) === 'i' ? groupOf[key.slice(2)] : key.slice(2); }

  function buildEdges() {
    var map = {}, list = [];
    rels.forEach(function (r) {
      var a = endpoint(r.from), b = endpoint(r.to);
      if (!a || !b || a === b) return;
      var key = a + '>' + b;
      var e = map[key];
      if (!e) { e = map[key] = { from: a, to: b, count: 0, changes: {}, kinds: {}, hot: false, risk: '' }; list.push(e); }
      var rr = topRisk(r.risks);
      if (rr && (!e.risk || RISK_RANK[rr] > RISK_RANK[e.risk])) e.risk = rr;
      e.count++;
      e.changes[r.change || 'none'] = true;
      e.kinds[r.kind] = true;
      var fa = byId[r.from], fb = byId[r.to];
      if (r.change || fa.change || fb.change) e.hot = true;
    });
    return list.sort(function (x, y) { return cmp(x.from, y.from) || cmp(x.to, y.to); });
  }

  // 경계 안 관계로 카드 열을 나눈다. 포함 깊이가 섞인 묶음은 들여쓰기가 관계를 보여주니 한 열로 둔다
  function innerLayers(g) {
    var ids = g.items.filter(function (id) { return byId[id]; });
    if (ids.length < 2 || g.basis === 'single') return null;
    var inside = {};
    ids.forEach(function (id) { inside[id] = true; });
    var flat = ids.every(function (id) { return (byId[id].depth || 1) <= 1 || g.basis !== 'item'; });
    if (!flat) return null;
    var succ = {}, any = false;
    ids.forEach(function (id) { succ[id] = []; });
    rels.forEach(function (r) {
      if (inside[r.from] && inside[r.to] && succ[r.from].indexOf(r.to) < 0) { succ[r.from].push(r.to); any = true; }
    });
    if (!any) return null;
    var state = {}, post = [];
    function visit(id) {
      state[id] = 1;
      succ[id].forEach(function (n) { if (!state[n]) visit(n); });
      state[id] = 2;
      post.push(id);
    }
    ids.forEach(function (id) { if (!state[id]) visit(id); });
    var rank = {}, order = {};
    post.forEach(function (id, i) { order[id] = i; });
    post.slice().reverse().forEach(function (id) {
      if (rank[id] === undefined) rank[id] = 0;
      succ[id].forEach(function (n) {
        if (order[n] < order[id]) rank[n] = Math.max(rank[n] === undefined ? 0 : rank[n], rank[id] + 1);
      });
    });
    var layers = {};
    ids.forEach(function (id) { layers[id] = Math.min(rank[id] || 0, MAX_INNER_COLS - 1); });
    return layers;
  }

  function cardOf(item, g, cw, dx, dy) {
    var lines = wrapClip(label(item, g), cw - CARD_PAD * 2, NAME, 2);
    var sub = clip(detail(item), cw - CARD_PAD * 2, SUB);
    var top = item.risks && item.risks[0];
    var risk = top ? clip(riskText(top), cw - CARD_PAD * 2, SUB) : '';
    var h = CARD_PAD + lines.length * (NAME + 4) + SUB + 6 + (risk ? SUB + 4 : 0);
    return { item: item, dx: dx, dy: dy, w: cw, h: h, lines: lines, sub: sub, risk: risk, riskLevel: top ? top.level : '' };
  }

  function measureBox(g) {
    if (g.basis === 'single') {
      var only = cardOf(byId[g.items[0]], g, CARD_W, 0, 0);
      return { group: g, open: true, single: true, w: CARD_W, h: only.h, headH: 0, nameLines: [], cards: [only] };
    }
    var inner = open[g.id] ? innerLayers(g) : null;
    var nCols = 1;
    if (inner) g.items.forEach(function (id) { if (inner[id] !== undefined) nCols = Math.max(nCols, inner[id] + 1); });
    var w = nCols * CARD_W + (nCols - 1) * INNER_GAP + BOX_PAD * 2;
    var nameLines = wrapClip((g.change ? MARK[g.change] + ' ' : '') + g.name, w - BOX_PAD * 2 - 18, HEAD, 2);
    var headH = BOX_PAD + nameLines.length * (HEAD + 4) + SUB + 8;
    var box = { group: g, open: open[g.id], w: w, nameLines: nameLines, headH: headH, cards: [] };
    if (!box.open) {
      box.h = headH + BOX_PAD;
      return box;
    }
    var colY = [];
    for (var c = 0; c < nCols; c++) colY.push(headH + 4);
    g.items.forEach(function (id) {
      var item = byId[id];
      if (!item) return;
      var col = inner ? inner[id] : 0;
      var indent = g.basis === 'item' && !inner ? INDENT * Math.max(0, (item.depth || 1) - 1) : 0;
      indent = Math.min(indent, INDENT * 4);
      var card = cardOf(item, g, CARD_W - indent, BOX_PAD + col * (CARD_W + INNER_GAP) + indent, colY[col]);
      box.cards.push(card);
      colY[col] += card.h + CARD_GAP;
    });
    box.h = Math.max.apply(null, colY) - CARD_GAP + BOX_PAD;
    return box;
  }

  function layout() {
    var edges = buildEdges();
    var succ = {}, pred = {}, linked = {};
    groups.forEach(function (g) { succ[g.id] = []; pred[g.id] = []; });
    edges.forEach(function (e) {
      var ga = nodeGroup(e.from), gb = nodeGroup(e.to);
      if (ga === gb) { linked[ga] = linked[ga] || false; return; }
      if (succ[ga].indexOf(gb) < 0) succ[ga].push(gb);
      if (pred[gb].indexOf(ga) < 0) pred[gb].push(ga);
      linked[ga] = true; linked[gb] = true;
    });
    // 순환이 있으면 DFS로 되돌아가는 관계를 빼고 층을 정한다
    var state = {}, post = [], back = {};
    function visit(id) {
      state[id] = 1;
      succ[id].forEach(function (n) {
        if (state[n] === 1) back[id + '>' + n] = true;
        else if (!state[n]) visit(n);
      });
      state[id] = 2;
      post.push(id);
    }
    groups.forEach(function (g) { if (linked[g.id] && !state[g.id]) visit(g.id); });
    var layer = {};
    post.slice().reverse().forEach(function (id) {
      if (layer[id] === undefined) layer[id] = 0;
      succ[id].forEach(function (n) {
        if (back[id + '>' + n]) return;
        layer[n] = Math.max(layer[n] === undefined ? 0 : layer[n], layer[id] + 1);
      });
    });
    var boxes = {};
    groups.forEach(function (g) { boxes[g.id] = measureBox(g); });
    var maxLayers = Math.max(1, Math.floor((MAX_SIDE - PAD * 2 + COL_GAP) / (CARD_W + BOX_PAD * 2 + COL_GAP)));
    var cols = [], loose = [];
    groups.forEach(function (g) {
      if (!linked[g.id]) { loose.push(g.id); return; }
      var l = Math.min(layer[g.id], maxLayers - 1);
      while (cols.length <= l) cols.push([]);
      cols[l].push(g.id);
    });
    // 이웃 묶음의 평균 자리로 열 안 순서를 맞춰 교차를 줄인다
    var index = {};
    function reindex() { cols.forEach(function (c) { c.forEach(function (id, i) { index[id] = i; }); }); }
    reindex();
    function sweep(c, nbrs) {
      var score = {};
      c.forEach(function (id, i) {
        var ns = nbrs[id].filter(function (n) { return index[n] !== undefined && layer[n] !== layer[id]; });
        score[id] = ns.length === 0 ? i : ns.reduce(function (s, n) { return s + index[n]; }, 0) / ns.length;
      });
      c.sort(function (a, b) { return score[a] - score[b] || index[a] - index[b]; });
    }
    for (var round = 0; round < 3; round++) {
      for (var k = 1; k < cols.length; k++) { sweep(cols[k], pred); reindex(); }
      for (var k2 = cols.length - 2; k2 >= 0; k2--) { sweep(cols[k2], succ); reindex(); }
    }
    var TOP = PAD + TITLE + 44;
    // 한 층이 너무 길면 같은 층 안에서 몇 줄로 나눠 세운다. 폭은 캔버스 안에서만 늘린다
    var stat = cols.map(function (c) {
      var w = 0, h = 0;
      c.forEach(function (id) { w = Math.max(w, boxes[id].w); h += boxes[id].h + BOX_GAP; });
      return { w: w, h: h - BOX_GAP, n: Math.max(1, Math.ceil((h - BOX_GAP) / WRAP_H)) };
    });
    function spanW() {
      return stat.reduce(function (s, st) { return s + st.n * st.w + (st.n - 1) * WRAP_GAP; }, 0) + Math.max(0, stat.length - 1) * COL_GAP;
    }
    while (spanW() > MAX_SIDE - PAD * 2) {
      var widest = -1;
      stat.forEach(function (st, i) { if (st.n > 1 && (widest < 0 || st.h / st.n > stat[widest].h / stat[widest].n)) widest = i; });
      if (widest < 0) break;
      stat[widest].n--;
    }
    var slots = [];
    cols.forEach(function (c, i) {
      var n = stat[i].n, limit = stat[i].h / n, cur = [], acc = 0, made = 0;
      c.forEach(function (id) {
        var add = boxes[id].h + (cur.length > 0 ? BOX_GAP : 0);
        if (cur.length > 0 && made < n - 1 && acc + add > limit + BOX_GAP) { slots.push({ layer: i, ids: cur, h: acc }); made++; cur = []; acc = 0; add = boxes[id].h; }
        cur.push(id); acc += add;
      });
      slots.push({ layer: i, ids: cur, h: acc });
    });
    var x = PAD, tallest = 0;
    slots.forEach(function (s, k) {
      var prev = slots[k - 1];
      if (prev) x += stat[prev.layer].w + (prev.layer === s.layer ? WRAP_GAP : COL_GAP);
      s.x = x;
      tallest = Math.max(tallest, s.h);
    });
    var pos = {};
    slots.forEach(function (s) {
      var y = TOP + Math.max(0, (tallest - s.h) / 2);
      s.ids.forEach(function (id) {
        pos[id] = { x: s.x, y: y, col: s.layer };
        y += boxes[id].h + BOX_GAP;
      });
    });
    if (slots.length > 0) x += stat[slots[slots.length - 1].layer].w;
    var width = Math.max(x + PAD, 480);
    var bottom = TOP + tallest;
    var looseTop = cols.length > 0 ? bottom + BOX_GAP * 2 : TOP;
    if (loose.length > 0) {
      var lw = 0;
      loose.forEach(function (id) { lw = Math.max(lw, boxes[id].w); });
      var per = Math.max(1, Math.min(LOOSE_COLS, loose.length, Math.floor((Math.max(width, lw * LOOSE_COLS) - PAD * 2 + BOX_GAP) / (lw + BOX_GAP))));
      var lh = [];
      for (var q = 0; q < per; q++) lh.push(looseTop + (cols.length > 0 ? 22 : 0));
      loose.forEach(function (id) {
        var col = 0;
        for (var m = 1; m < per; m++) if (lh[m] < lh[col]) col = m;
        pos[id] = { x: PAD + col * (lw + BOX_GAP), y: lh[col], col: -1 };
        lh[col] += boxes[id].h + BOX_GAP;
      });
      width = Math.max(width, PAD * 2 + per * lw + (per - 1) * BOX_GAP);
      bottom = Math.max.apply(null, lh) - BOX_GAP;
    }
    return { edges: edges, boxes: boxes, pos: pos, cols: cols, loose: loose, looseTop: looseTop, width: width, bottom: bottom };
  }

  // 그림이 캔버스를 넘으면 접고, 다 접어도 넘으면 순위가 낮은 묶음부터 뺀다
  function dropOne() {
    for (var i = ranked.length - 1; i >= 0; i--) {
      var g = ranked[i];
      if (!kept[g.id]) continue;
      if (groups.length <= 1) return false;
      delete kept[g.id];
      groups = groups.filter(function (x) { return x.id !== g.id; });
      dropped++;
      return true;
    }
    return false;
  }
  function tooBig(l) { return l.bottom + PAD * 3 > MAX_SIDE || l.width > MAX_SIDE; }
  var L = layout();
  while (tooBig(L) && (foldOne() || dropOne())) L = layout();

  // 화살표 끝의 사각형
  function rectOf(key) {
    var gid = nodeGroup(key), p = L.pos[gid], b = L.boxes[gid];
    if (!p) return null;
    if (key.charAt(0) === 'i') {
      var id = key.slice(2);
      for (var i = 0; i < b.cards.length; i++) {
        var c = b.cards[i];
        if (c.item.id === id) return { x: p.x + c.dx, y: p.y + c.dy, w: c.w, h: c.h, col: p.col, group: gid };
      }
      return null;
    }
    if (key.charAt(0) === 'h') return { x: p.x, y: p.y, w: b.w, h: b.headH, col: p.col, group: gid };
    return { x: p.x, y: p.y, w: b.w, h: b.h, col: p.col, group: gid };
  }

  var ports = {};
  function addPort(key, side, edge, other) {
    var k = key + '|' + side;
    (ports[k] = ports[k] || []).push({ edge: edge, other: other });
  }
  var routes = [];
  L.edges.forEach(function (e) {
    var a = rectOf(e.from), b = rectOf(e.to);
    if (!a || !b) return;
    var sa, sb;
    if (b.x >= a.x + a.w + 20) { sa = 'r'; sb = 'l'; }
    else if (b.x + b.w + 20 <= a.x) { sa = 'l'; sb = 'r'; }
    else { sa = 'r'; sb = 'r'; }
    var r = { e: e, a: a, b: b, sa: sa, sb: sb };
    routes.push(r);
    addPort(e.from, sa, r, b.y + b.h / 2);
    addPort(e.to, sb, r, a.y + a.h / 2);
  });
  Object.keys(ports).sort().forEach(function (k) {
    var list = ports[k].sort(function (p, q) { return p.other - q.other || cmp(p.edge.e.from + p.edge.e.to, q.edge.e.from + q.edge.e.to); });
    list.forEach(function (p, i) {
      var r = p.edge, end = k.slice(0, k.lastIndexOf('|')) === r.e.from ? 'A' : 'B';
      var rect = end === 'A' ? r.a : r.b;
      var y = rect.y + rect.h * (i + 1) / (list.length + 1);
      if (end === 'A') r.yA = y; else r.yB = y;
    });
  });

  function edgeWidth(e) {
    if (e.risk) return 2.2;
    return e.hot ? 1.6 : 1;
  }
  function edgeColor(e) {
    if (e.risk) return { stroke: riskColor(t, e.risk) };
    var ch = Object.keys(e.changes);
    if (ch.length === 1 && ch[0] === 'added') return { stroke: t.added };
    if (ch.length === 1 && ch[0] === 'removed') return { stroke: t.removed, dash: '5 4' };
    if (ch.length === 1 && ch[0] === 'none') return { stroke: e.hot ? t.muted : t.line };
    return { stroke: t.changed };
  }

  var under = [], edgeShapes = [], over = [];
  routes.forEach(function (r, idx) {
    var x1 = r.sa === 'r' ? r.a.x + r.a.w : r.a.x;
    var x2 = r.sb === 'r' ? r.b.x + r.b.w : r.b.x;
    var y1 = r.yA, y2 = r.yB, d, c1x, c2x;
    if (r.sa === 'r' && r.sb === 'l') {
      var dx = Math.max(30, (x2 - x1) / 2);
      c1x = x1 + dx; c2x = x2 - dx;
    } else if (r.sa === 'l' && r.sb === 'r') {
      var bx = Math.max(30, (x1 - x2) / 2);
      c1x = x1 - bx; c2x = x2 + bx;
    } else {
      var reach = Math.max(x1, x2) + 26 + (idx % 4) * 8;
      c1x = reach + (reach - x1) * 0.4; c2x = reach + (reach - x2) * 0.4;
    }
    var head = r.sb === 'l' ? -1 : 1;
    var ex = x2 + head * 7;
    d = 'M' + x1 + ' ' + y1 + ' C' + c1x + ' ' + y1 + ' ' + c2x + ' ' + y2 + ' ' + ex + ' ' + y2;
    var col = edgeColor(r.e);
    var path = { type: 'path', d: d, stroke: col.stroke, strokeWidth: edgeWidth(r.e), fill: 'none' };
    if (col.dash) path.dash = col.dash;
    edgeShapes.push(path);
    edgeShapes.push({ type: 'path', d: 'M' + x2 + ' ' + y2 + ' L' + ex + ' ' + (y2 - 4) + ' L' + ex + ' ' + (y2 + 4) + ' Z', fill: col.stroke });
    var kinds = Object.keys(r.e.kinds).sort();
    var text = (manyKinds ? kinds.join(', ') : '') + (r.e.count > 1 ? (manyKinds ? ' ' : '') + '×' + r.e.count : '');
    if (r.e.risk) text = '위험 ' + RISK_NAME[r.e.risk] + (text ? ' · ' + text : '');
    if (text) {
      var mx = (x1 + 3 * c1x + 3 * c2x + ex) / 8, my = (y1 + y2) / 2;
      var tw = textWidth(text, SUB) + 8;
      over.push({ type: 'rect', x: mx - tw / 2, y: my - SUB + 1, width: tw, height: SUB + 5, rx: 3, fill: t.background });
      over.push({ type: 'text', x: mx, y: my + 2, text: clip(text, 160, SUB), size: SUB, fill: col.stroke, anchor: 'middle' });
    }
  });

  var cards = [];
  groups.forEach(function (g) {
    var p = L.pos[g.id], b = L.boxes[g.id];
    if (!p) return;
    var gc = changeColors(t, g.change, g.affected);
    if (b.single) {
      drawCards(b, p);
      return;
    }
    if (b.open) {
      var frame = { type: 'rect', x: p.x, y: p.y, width: b.w, height: b.h, rx: 8, fill: t.background, stroke: g.change ? gc.stroke : t.border, strokeWidth: 1, dash: '6 4' };
      under.push(frame);
      // 머리 전체를 누를 자리로 쓴다. 틀과 같은 색이라 안 보인다
      var hit = { type: 'rect', x: p.x + 1, y: p.y + 1, width: b.w - 2, height: b.headH - 2, rx: 7, fill: t.background, group: g.id };
      cards.push(hit);
    } else {
      var card = { type: 'rect', x: p.x, y: p.y, width: b.w, height: b.h, rx: 8, fill: g.change ? gc.fill : t.surface, stroke: g.change ? gc.stroke : t.border, strokeWidth: changeTotal(g) > 0 ? 1.5 : 1, group: g.id };
      cards.push(card);
    }
    b.nameLines.forEach(function (line, i) {
      cards.push({ type: 'text', x: p.x + BOX_PAD, y: p.y + BOX_PAD + HEAD + i * (HEAD + 4), text: line, size: HEAD, weight: 'bold', fill: g.change ? gc.text : t.text, group: g.id });
    });
    // 펼치기와 접기 표시. 누르면 Blick이 이 묶음을 펼치거나 접는다
    var ix = p.x + b.w - BOX_PAD - 12, iy = p.y + BOX_PAD;
    cards.push({ type: 'rect', x: ix, y: iy, width: 12, height: 12, rx: 2, fill: t.surface, stroke: t.muted, strokeWidth: 1, group: g.id });
    cards.push({ type: 'line', x1: ix + 3, y1: iy + 6, x2: ix + 9, y2: iy + 6, stroke: t.muted, strokeWidth: 1.2, group: g.id });
    if (!b.open) cards.push({ type: 'line', x1: ix + 6, y1: iy + 3, x2: ix + 6, y2: iy + 9, stroke: t.muted, strokeWidth: 1.2, group: g.id });
    var cx = p.x + BOX_PAD, cy = p.y + BOX_PAD + b.nameLines.length * (HEAD + 4) + SUB;
    var sub = [];
    if (g.kind) sub.push({ text: g.kind, fill: t.muted, weight: 'normal' });
    groupCountParts(t, g).forEach(function (part) { sub.push({ text: part.text, fill: part.fill, weight: 'bold' }); });
    sub.forEach(function (part) {
      if (cx + textWidth(part.text, SUB) > p.x + b.w - BOX_PAD) return;
      cards.push({ type: 'text', x: cx, y: cy, text: part.text, size: SUB, weight: part.weight, fill: part.fill, group: g.id });
      cx += textWidth(part.text, SUB) + 8;
    });
    drawCards(b, p);
  });
  function drawCards(b, p) {
    b.cards.forEach(function (c) {
      var it = c.item, cc = changeColors(t, it.change, it.affected);
      var x = p.x + c.dx, y = p.y + c.dy;
      var rect = { type: 'rect', x: x, y: y, width: c.w, height: c.h, rx: 5, fill: cc.fill, stroke: cc.stroke, strokeWidth: 1, item: it.id };
      if (it.affected && !it.change) rect.dash = '4 3';
      if (it.change === 'removed') rect.dash = '2 2';
      cards.push(rect);
      c.lines.forEach(function (line, i) {
        cards.push({ type: 'text', x: x + CARD_PAD, y: y + CARD_PAD + NAME + i * (NAME + 4) - 2, text: line, size: NAME, fill: cc.text, item: it.id });
      });
      cards.push({ type: 'text', x: x + CARD_PAD, y: y + CARD_PAD + c.lines.length * (NAME + 4) + SUB - 1, text: c.sub, size: SUB, fill: t.muted, item: it.id });
      if (c.risk) {
        cards.push({ type: 'text', x: x + CARD_PAD, y: y + CARD_PAD + c.lines.length * (NAME + 4) + SUB * 2 + 3, text: c.risk, size: SUB, weight: 'bold', fill: riskColor(t, c.riskLevel), item: it.id });
      }
    });
  }

  var width = L.width;
  if (L.loose.length > 0 && L.cols.length > 0) {
    over.push({ type: 'text', x: PAD, y: L.looseTop + 12, text: '관계가 없는 묶음', size: SUB, weight: 'bold', fill: t.muted });
  }

  // 요약 줄. 종류마다 개수와 증감을 적는다
  function tally(list, keyOf) {
    var out = {}, order = [];
    list.forEach(function (x) {
      var k = keyOf(x);
      if (!out[k]) { out[k] = { n: 0, added: 0, removed: 0, changed: 0 }; order.push(k); }
      out[k].n++;
      if (x.change === 'added') out[k].added++;
      else if (x.change === 'removed') out[k].removed++;
      else if (x.change) out[k].changed++;
    });
    return order.sort(cmp).map(function (k) {
      var c = out[k], s = k + ' ' + c.n;
      if (c.added) s += ' +' + c.added;
      if (c.removed) s += ' -' + c.removed;
      if (c.changed) s += ' ~' + c.changed;
      return s;
    });
  }
  var summary = riskTally(input).concat(tally(input.items, function (i) { return i.kind; }), tally(rels, function (r) { return r.kind; }));
  var notes = [];
  var o = input.omitted;
  if (groups.length === 0) notes.push(input.scope === 'review' ? '바뀐 항목이 없어요' : '그릴 항목이 없어요');
  if (o && o.items > 0) notes.push('안 바뀐 항목 ' + o.items + '개와 묶음 ' + o.groups + '개는 그리지 않았어요');
  if (autoFolded > 0) notes.push('그림이 커서 묶음 ' + autoFolded + '개를 접었어요');
  if (dropped > 0) notes.push('묶음 ' + dropped + '개는 수가 많아 그리지 않았어요');
  var foot = [];
  notes.forEach(function (n, i) {
    foot.push({ type: 'text', x: PAD, y: L.bottom + BOX_GAP + 8 + i * 18, text: clip(n, width - PAD * 2, SUB + 1), size: SUB + 1, fill: t.muted });
  });
  var height = L.bottom + BOX_GAP + notes.length * 18 + PAD;
  var head = [{ type: 'text', x: PAD, y: PAD + TITLE, text: clip(input.title, width - PAD * 2, TITLE), size: TITLE, weight: 'bold', fill: t.text }];
  if (summary.length > 0) {
    head.push({ type: 'text', x: PAD, y: PAD + TITLE + 22, text: clip(summary.join(' · '), width - PAD * 2, SUB + 1), size: SUB + 1, fill: t.muted });
  }
  return { width: Math.ceil(width), height: Math.ceil(Math.max(height, PAD + TITLE + 100)), background: t.background, shapes: head.concat(under, edgeShapes, cards, over, foot) };
}
`;
