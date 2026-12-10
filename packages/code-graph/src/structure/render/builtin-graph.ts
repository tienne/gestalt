import { RENDERER_TEXT_HELPERS } from './builtin-text.js';

/**
 * 관계 그래프 그림. githubnext/projections의 graph 렌더러(architecture 프레젠테이션)를 본떠
 * 샌드박스 그림 형식으로 다시 짰다(MIT). 코드는 가져오지 않았고 배치와 접기 규칙만 따랐다.
 *
 * - 호스트가 정한 묶음을 점선 경계로 그리고 그 안에 항목 카드를 포함 순서대로 세운다
 * - 접힌 묶음은 요약 카드 하나가 된다. 안쪽 항목에 걸린 관계는 버리지 않고 카드 쌍마다 화살표 하나로 합친다
 * - 묶음 사이 관계 방향으로 층을 나눠 위에서 아래로 쌓는다. 순환은 DFS로 되돌아가는 관계를 빼고 층을 정한다
 * - 선은 직각으로 꺾는다. 행 사이 통로에서 가로로 달리고 같은 카드에서 나가는 선은 한 가로선을 같이 써서 갈라진다.
 *   여러 층을 건너뛰는 선은 사이 행의 빈틈으로 내려가 카드를 지나지 않는다
 * - 카드가 너무 많거나 그림이 캔버스를 넘으면 안 바뀐 묶음부터 접는다. 묶음 수 상한을 넘으면
 *   바뀐 묶음을 먼저 남기고 관계가 많은 묶음 순으로 채운다
 * - 포함 관계(부모와 자식)는 화살표로 긋지 않는다. 경계와 들여쓰기가 그 관계를 보여준다
 */
export const STRUCTURE_GRAPH_CODE =
  RENDERER_TEXT_HELPERS +
  String.raw`
function render(input) {
  var t = input.theme;
  var PAD = 24, SUB = 11, HEAD = 13;
  var CARD_W = 236, BOX_PAD = 10, INDENT = 12, CARD_GAP = 6, BOX_GAP = 26, GAP_X = 56, SIDE = 44;
  var INNER_GAP_X = 28, INNER_GAP_Y = 40, INNER_PER_ROW = 4, MAX_INNER_ROWS = 4;
  var CH_MIN = 56, CH_EDGE = 22, TRACK = 9, LANE0 = 10, LANE_STEP = 5, MAX_LANE = 3;
  var MAX_CARDS = 220, MAX_NODES = 160, MAX_SIDE = 5800, LOOSE_COLS = 3, WRAP_W = 1500;
  var MARK = { added: '+', removed: '-', changed: '~', renamed: '~' };
  var RANK = { removed: 0, renamed: 1, changed: 2, added: 3 };

  var byId = dict();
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
  var groupById = dict();
  var groupOf = dict();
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
  var relKinds = dict();
  rels.forEach(function (r) { relKinds[r.kind] = true; });
  var manyKinds = Object.keys(relKinds).length > 1;

  // 묶음 안 관계는 다시 배치해도 그대로다. 배치마다 전체 관계를 훑지 않게 한 번만 모은다
  var relsFrom = dict();
  rels.forEach(function (r) { (relsFrom[r.from] = relsFrom[r.from] || []).push(r.to); });
  var innerRels = dict();
  groups.forEach(function (g) {
    var inside = dict(), seen = dict(), list = [];
    g.items.forEach(function (id) { if (byId[id]) inside[id] = true; });
    g.items.forEach(function (id) {
      if (!inside[id] || seen[id] || !relsFrom[id]) return;
      seen[id] = dict();
      relsFrom[id].forEach(function (to) {
        if (!inside[to] || seen[id][to]) return;
        seen[id][to] = true;
        list.push({ from: id, to: to });
      });
    });
    innerRels[g.id] = list;
  });

  // 묶음 사이 관계 수. 묶음을 고르고 층을 나누는 데 쓴다
  var degree = dict();
  groups.forEach(function (g) { degree[g.id] = 0; });
  rels.forEach(function (r) {
    var ga = groupOf[r.from], gb = groupOf[r.to];
    if (ga && gb && ga !== gb) { degree[ga]++; degree[gb]++; }
  });

  var kept = dict(), dropped = 0;
  var ranked = groups.slice().sort(function (a, b) {
    return marked(b) - marked(a) || degree[b.id] - degree[a.id] || cmp(a.name, b.name) || cmp(a.id, b.id);
  });
  ranked.forEach(function (g, i) { if (i < MAX_NODES) kept[g.id] = true; else dropped++; });
  groups = groups.filter(function (g) { return kept[g.id]; });

  var open = dict();
  groups.forEach(function (g) { open[g.id] = !g.collapsed; });
  // 자동으로 접은 묶음을 id로 들고 있다가 끝에 그림에 남은 것만 센다. 나중에 빠진 묶음이 '그리지 않았어요'와 겹쳐 세지지 않게 한다
  var autoFoldedIds = dict();
  function foldOne() {
    // 안 바뀐 묶음을 먼저 접고 같으면 큰 묶음부터 접는다
    var pick = null;
    groups.forEach(function (g) {
      if (!open[g.id] || g.items.length === 0 || g.basis === 'single') return;
      if (!pick || changeTotal(g) < changeTotal(pick) || (changeTotal(g) === changeTotal(pick) && g.items.length > pick.items.length)) pick = g;
    });
    if (!pick) return false;
    open[pick.id] = false;
    autoFoldedIds[pick.id] = true;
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
    return name;
  }
  function subs(item) {
    var out = [];
    if (item.change === 'changed' && item.fields && item.fields.length > 0) {
      var f = item.fields[0];
      out.push({ text: fieldDelta(f) + (item.fields.length > 1 ? ' 외 ' + (item.fields.length - 1) : '') });
    }
    var top = item.risks && item.risks[0];
    if (top) out.push({ text: top.reason || top.rule, fill: riskColor(t, top.level), weight: 'bold' });
    return out;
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
    var map = dict(), list = [];
    rels.forEach(function (r) {
      var a = endpoint(r.from), b = endpoint(r.to);
      if (!a || !b || a === b) return;
      var key = a + '>' + b;
      var e = map[key];
      if (!e) { e = map[key] = { from: a, to: b, count: 0, changes: dict(), kinds: dict(), hot: false, risk: '' }; list.push(e); }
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

  // 경계 안 관계로 카드 행을 나눈다. 포함 깊이가 섞인 묶음은 들여쓰기가 관계를 보여주니 한 열로 둔다
  function innerLayers(g) {
    var ids = g.items.filter(function (id) { return byId[id]; });
    if (ids.length < 2 || g.basis === 'single') return null;
    var flat = ids.every(function (id) { return (byId[id].depth || 1) <= 1 || g.basis !== 'item'; });
    if (!flat) return null;
    if (innerRels[g.id].length === 0) return null;
    var succ = dict();
    ids.forEach(function (id) { succ[id] = []; });
    innerRels[g.id].forEach(function (r) { succ[r.from].push(r.to); });
    var state = dict(), post = [];
    function visit(id) {
      state[id] = 1;
      succ[id].forEach(function (n) { if (!state[n]) visit(n); });
      state[id] = 2;
      post.push(id);
    }
    ids.forEach(function (id) { if (!state[id]) visit(id); });
    var rank = dict(), order = dict();
    post.forEach(function (id, i) { order[id] = i; });
    post.slice().reverse().forEach(function (id) {
      if (rank[id] === undefined) rank[id] = 0;
      succ[id].forEach(function (n) {
        if (order[n] < order[id]) rank[n] = Math.max(rank[n] === undefined ? 0 : rank[n], rank[id] + 1);
      });
    });
    var layers = dict();
    ids.forEach(function (id) { layers[id] = Math.min(rank[id] || 0, MAX_INNER_ROWS - 1); });
    return layers;
  }

  function cardOf(item, g, cw, dx, dy) {
    var c = cardLayout(t, item, label(item, g), subs(item), cw, 2);
    c.dx = dx; c.dy = dy;
    return c;
  }

  function measureBox(g) {
    if (g.basis === 'single') {
      var only = cardOf(byId[g.items[0]], g, CARD_W, 0, 0);
      return { group: g, open: true, single: true, w: CARD_W, h: only.h, headH: 0, nameLines: [], cards: [only] };
    }
    var inner = open[g.id] ? innerLayers(g) : null;
    // 경계 안 관계가 있으면 층마다 한 행. 한 행에 카드가 많으면 다음 행으로 넘긴다
    var lines = [];
    if (inner) {
      var byLayer = [];
      g.items.forEach(function (id) {
        if (inner[id] === undefined) return;
        while (byLayer.length <= inner[id]) byLayer.push([]);
        byLayer[inner[id]].push(id);
      });
      byLayer.forEach(function (ids) {
        for (var i = 0; i < ids.length; i += INNER_PER_ROW) lines.push(ids.slice(i, i + INNER_PER_ROW));
      });
    }
    var nCols = 1;
    lines.forEach(function (l) { nCols = Math.max(nCols, l.length); });
    var w = nCols * CARD_W + (nCols - 1) * INNER_GAP_X + BOX_PAD * 2;
    var nameLines = wrapClip((g.change ? MARK[g.change] + ' ' : '') + g.name, w - BOX_PAD * 2 - 18, HEAD, 2, 'mono');
    var headH = BOX_PAD + nameLines.length * (HEAD + 4) + SUB + 8;
    var box = { group: g, open: open[g.id], w: w, nameLines: nameLines, headH: headH, cards: [], rowBottoms: [] };
    if (!box.open) {
      box.h = headH + BOX_PAD;
      return box;
    }
    var y = headH + 4;
    if (inner) {
      lines.forEach(function (ids, r) {
        var rowH = 0;
        ids.forEach(function (id, j) {
          var card = cardOf(byId[id], g, CARD_W, BOX_PAD + j * (CARD_W + INNER_GAP_X), y);
          card.irow = r;
          box.cards.push(card);
          rowH = Math.max(rowH, card.h);
        });
        box.rowBottoms.push(y + rowH);
        y += rowH + INNER_GAP_Y;
      });
      box.h = y - INNER_GAP_Y + BOX_PAD;
      return box;
    }
    g.items.forEach(function (id) {
      var item = byId[id];
      if (!item) return;
      var indent = g.basis === 'item' ? Math.min(INDENT * Math.max(0, (item.depth || 1) - 1), INDENT * 4) : 0;
      var card = cardOf(item, g, CARD_W - indent, BOX_PAD + indent, y);
      box.cards.push(card);
      y += card.h + CARD_GAP;
    });
    box.h = y - CARD_GAP + BOX_PAD;
    return box;
  }

  // 상자 크기는 묶음과 펼침 여부로만 정해진다. 접기를 되풀이할 때 다시 재지 않는다
  var boxCache = dict();
  function boxOf(g) {
    var key = g.id + (open[g.id] ? ':o' : ':c');
    return boxCache[key] || (boxCache[key] = measureBox(g));
  }

  // 화살표 끝의 사각형. side면 카드 옆으로 나가 경계 밖 통로를 탄다
  function rectIn(key, pos, boxes) {
    var gid = nodeGroup(key), p = pos[gid], b = boxes[gid];
    if (!p) return null;
    if (key.charAt(0) === 'i') {
      var id = key.slice(2);
      for (var i = 0; i < b.cards.length; i++) {
        var c = b.cards[i];
        if (c.item.id === id) {
          return { x: p.x + c.dx, y: p.y + c.dy, w: c.w, h: c.h, group: gid, side: !b.single, irow: c.irow, box: { x: p.x, y: p.y, w: b.w } };
        }
      }
      return null;
    }
    if (key.charAt(0) === 'h') return { x: p.x, y: p.y, w: b.w, h: b.headH, group: gid, side: true, box: { x: p.x, y: p.y, w: b.w } };
    return { x: p.x, y: p.y, w: b.w, h: b.h, group: gid, side: false, box: { x: p.x, y: p.y, w: b.w } };
  }

  function layout() {
    var edges = buildEdges();
    var succ = dict(), pred = dict(), linked = dict();
    groups.forEach(function (g) { succ[g.id] = []; pred[g.id] = []; });
    edges.forEach(function (e) {
      var ga = nodeGroup(e.from), gb = nodeGroup(e.to);
      if (ga === gb) { linked[ga] = linked[ga] || false; return; }
      if (succ[ga].indexOf(gb) < 0) succ[ga].push(gb);
      if (pred[gb].indexOf(ga) < 0) pred[gb].push(ga);
      linked[ga] = true; linked[gb] = true;
    });
    // 순환이 있으면 DFS로 되돌아가는 관계를 빼고 층을 정한다
    var state = dict(), post = [], back = dict();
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
    var layer = dict();
    post.slice().reverse().forEach(function (id) {
      if (layer[id] === undefined) layer[id] = 0;
      succ[id].forEach(function (n) {
        if (back[id + '>' + n]) return;
        layer[n] = Math.max(layer[n] === undefined ? 0 : layer[n], layer[id] + 1);
      });
    });
    var boxes = dict();
    groups.forEach(function (g) { boxes[g.id] = boxOf(g); });
    var layers = [], loose = [];
    groups.forEach(function (g) {
      if (!linked[g.id]) { loose.push(g.id); return; }
      while (layers.length <= layer[g.id]) layers.push([]);
      layers[layer[g.id]].push(g.id);
    });
    // 이웃 묶음의 평균 자리로 층 안 순서를 맞춰 교차를 줄인다
    var index = dict();
    // 한 층을 정렬하면 그 층의 자리만 바뀐다. 층마다 전체를 다시 매기면 층이 많을 때 층 수의 제곱으로 느려진다
    function reindex(c) { c.forEach(function (id, i) { index[id] = i; }); }
    layers.forEach(function (c) { reindex(c); });
    function sweep(c, nbrs) {
      var score = dict();
      c.forEach(function (id, i) {
        var ns = nbrs[id].filter(function (n) { return index[n] !== undefined && layer[n] !== layer[id]; });
        score[id] = ns.length === 0 ? i : ns.reduce(function (s, n) { return s + index[n]; }, 0) / ns.length;
      });
      c.sort(function (a, b) { return score[a] - score[b] || index[a] - index[b]; });
    }
    for (var round = 0; round < 3; round++) {
      for (var k = 1; k < layers.length; k++) { sweep(layers[k], pred); reindex(layers[k]); }
      for (var k2 = layers.length - 2; k2 >= 0; k2--) { sweep(layers[k2], succ); reindex(layers[k2]); }
    }
    // 층마다 한 행. 행이 너무 넓으면 같은 층을 몇 행으로 나눈다
    var rows = [];
    layers.forEach(function (ids) {
      var cur = [], w = 0;
      ids.forEach(function (id) {
        var add = boxes[id].w + (cur.length > 0 ? GAP_X : 0);
        if (cur.length > 0 && w + add > WRAP_W) { rows.push({ ids: cur, w: w }); cur = []; w = 0; add = boxes[id].w; }
        cur.push(id); w += add;
      });
      if (cur.length > 0) rows.push({ ids: cur, w: w });
    });
    var contentW = 0;
    rows.forEach(function (r) { contentW = Math.max(contentW, r.w); });
    var pos = dict(), rowOf = dict();
    rows.forEach(function (r, i) {
      var x = SIDE + (contentW - r.w) / 2;
      r.h = 0;
      r.ids.forEach(function (id) {
        rowOf[id] = i;
        pos[id] = { x: x, y: 0 };
        x += boxes[id].w + GAP_X;
        r.h = Math.max(r.h, boxes[id].h);
      });
    });
    // 행 사이 통로마다 가로선 자리를 나눈다. 한 카드에서 나가는 선은 출발점과 가로선 자리 하나를 같이 쓰다가
    // 통로의 가로선에서 도착 카드 쪽으로 갈라진다. 선마다 자리를 주면 통로가 선 수만큼 높아진다
    var chans = rows.map(function () { return { keys: [], at: {} }; });
    function use(c, key, x) {
      var ch = chans[c];
      if (!ch || ch.at[key] !== undefined) return;
      ch.at[key] = -1;
      ch.keys.push({ key: key, x: x });
    }
    function midX(key) { var r = rectIn(key, pos, boxes); return r ? r.x + r.w / 2 : 0; }
    edges.forEach(function (e) {
      var ga = nodeGroup(e.from), gb = nodeGroup(e.to);
      if (ga === gb) return;
      var ra = rowOf[ga], rb = rowOf[gb];
      if (rb >= ra) {
        use(ra, 'S:' + e.from, midX(e.from));
        if (rb > ra + 1) use(rb - 1, 'T:' + e.to, midX(e.to));
      } else {
        use(ra - 1, 'U:' + e.from, midX(e.from));
        if (rb < ra - 1) use(rb, 'V:' + e.to, midX(e.to));
      }
    });
    var y = PAD;
    rows.forEach(function (r, i) {
      r.y = y;
      r.ids.forEach(function (id) { pos[id].y = y; });
      var ch = chans[i], n = ch.keys.length;
      ch.h = n > 0 ? Math.max(CH_MIN, CH_EDGE * 2 + (n - 1) * TRACK) : i < rows.length - 1 ? CH_MIN : 0;
      ch.top = y + r.h;
      ch.keys.sort(function (a, b) { return a.x - b.x || cmp(a.key, b.key); });
      ch.keys.forEach(function (k, j) { ch.at[k.key] = ch.top + (ch.h - (n - 1) * TRACK) / 2 + j * TRACK; });
      y += r.h + ch.h;
    });
    var width = Math.max(contentW + SIDE * 2, 480);
    var bottom = rows.length > 0 ? y : PAD;
    var looseTop = rows.length > 0 ? bottom + BOX_GAP : PAD;
    if (loose.length > 0) {
      var lw = 0;
      loose.forEach(function (id) { lw = Math.max(lw, boxes[id].w); });
      var per = Math.max(1, Math.min(LOOSE_COLS, loose.length, Math.floor((Math.max(width, lw * LOOSE_COLS) - PAD * 2 + BOX_GAP) / (lw + BOX_GAP))));
      var lh = [];
      for (var q = 0; q < per; q++) lh.push(looseTop + (rows.length > 0 ? 22 : 0));
      loose.forEach(function (id) {
        var col = 0;
        for (var m = 1; m < per; m++) if (lh[m] < lh[col]) col = m;
        pos[id] = { x: PAD + col * (lw + BOX_GAP), y: lh[col] };
        lh[col] += boxes[id].h + BOX_GAP;
      });
      width = Math.max(width, PAD * 2 + per * lw + (per - 1) * BOX_GAP);
      bottom = Math.max.apply(null, lh) - BOX_GAP;
    }
    return { edges: edges, boxes: boxes, pos: pos, rows: rows, rowOf: rowOf, chans: chans, loose: loose, looseTop: looseTop, width: width, bottom: bottom };
  }

  // 그림이 캔버스를 넘으면 접고, 접을 게 없으면 순위가 낮은 묶음을 하나 뺀다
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
  // 하나 접을 때마다 다시 배치하면 묶음이 많을 때 샌드박스 시간을 넘긴다. 넘친 길이만큼 몇 개를 한꺼번에 접는다.
  // 그래도 안 줄면 남은 묶음을 다 접고 남길 묶음 수를 고른다
  var FOLD_PX = 200, MAX_PASSES = 20;
  var L = layout();
  for (var pass = 0; pass < MAX_PASSES && tooBig(L); pass++) {
    var over = Math.max(L.bottom + PAD * 3, L.width) - MAX_SIDE;
    var want = Math.max(1, Math.ceil(over / FOLD_PX)), did = false;
    for (var f = 0; f < want && foldOne(); f++) did = true;
    if (!did && !dropOne()) break;
    L = layout();
  }
  if (tooBig(L)) {
    while (foldOne()) {}
    L = layout();
  }
  if (tooBig(L)) {
    // 다 접어도 넘치면 순위가 높은 묶음부터 몇 개를 남길지 이분 탐색으로 고른다. 하나씩 빼며 배치하면 묶음 수만큼 배치를 다시 돈다
    var keepList = ranked.filter(function (g) { return kept[g.id]; }), base = groups.slice();
    var keepTop = function (k) {
      kept = dict();
      keepList.slice(0, k).forEach(function (g) { kept[g.id] = true; });
      groups = base.filter(function (g) { return kept[g.id]; });
      return layout();
    };
    var lo = 1, hi = keepList.length - 1, best = 1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (tooBig(keepTop(mid))) hi = mid - 1; else { best = mid; lo = mid + 1; }
    }
    L = keepTop(best);
    dropped += keepList.length - best;
  }
  function rectOf(key) { return rectIn(key, L.pos, L.boxes); }

  // 여러 층을 건너뛰는 선이 카드를 지나지 않도록 사이 행들의 빈틈에서 세로 통로를 고른다
  var gapUse = dict();
  function gapX(lo, hi, want) {
    var cand = [];
    for (var r = lo; r <= hi; r++) {
      var ids = L.rows[r].ids;
      ids.forEach(function (id, i) {
        var p = L.pos[id], b = L.boxes[id];
        if (i === 0) cand.push(p.x - GAP_X / 2);
        var next = ids[i + 1];
        cand.push(next ? (p.x + b.w + L.pos[next].x) / 2 : p.x + b.w + GAP_X / 2);
      });
    }
    var best = null;
    cand.forEach(function (c) {
      for (var r = lo; r <= hi; r++) {
        var hit = L.rows[r].ids.some(function (id) { var p = L.pos[id]; return c > p.x - 4 && c < p.x + L.boxes[id].w + 4; });
        if (hit) return;
      }
      if (best === null || Math.abs(c - want) < Math.abs(best - want)) best = c;
    });
    if (best === null) best = SIDE / 2;
    var n = gapUse[best] || 0;
    gapUse[best] = n + 1;
    return best + (n % 2 === 0 ? 1 : -1) * Math.ceil(n / 2) * LANE_STEP;
  }

  // 위아래 포트는 반대쪽 끝의 x 순서로, 옆 통로는 카드 높이 순서로 자리를 나눈다
  var routes = [], ports = dict(), lanes = dict();
  function addTo(map, k, v) { (map[k] = map[k] || []).push(v); }
  L.edges.forEach(function (e) {
    var a = rectOf(e.from), b = rectOf(e.to);
    if (!a || !b) return;
    var r = { e: e, a: a, b: b };
    var ga = a.group, gb = b.group;
    if (ga === gb) {
      r.inner = a.irow !== undefined && b.irow !== undefined && b.irow > a.irow;
      if (r.inner) {
        addTo(ports, e.from + '|b', { r: r, end: 'A', other: b.x + b.w / 2 });
        addTo(ports, e.to + '|t', { r: r, end: 'B', other: a.x + a.w / 2 });
      } else {
        addTo(lanes, ga + '|in', { r: r, end: 'A', y: a.y });
      }
      routes.push(r);
      return;
    }
    var ra = L.rowOf[ga], rb = L.rowOf[gb];
    r.dir = rb > ra ? 'down' : rb === ra ? 'same' : 'up';
    var acx = a.box.x + a.box.w / 2, bcx = b.box.x + b.box.w / 2;
    if (a.side) {
      r.laneA = bcx >= acx ? 'R' : 'L';
      addTo(lanes, ga + '|' + r.laneA, { r: r, end: 'A', y: a.y });
    } else {
      addTo(ports, e.from + '|' + (r.dir === 'up' ? 't' : 'b'), { r: r, end: 'A', other: b.x + b.w / 2 });
    }
    if (b.side) {
      r.laneB = acx >= bcx ? 'R' : 'L';
      addTo(lanes, gb + '|' + r.laneB, { r: r, end: 'B', y: b.y });
    } else {
      addTo(ports, e.to + '|' + (r.dir === 'down' ? 't' : 'b'), { r: r, end: 'B', other: a.x + a.w / 2 });
    }
    routes.push(r);
  });
  // 나가는 선은 한 점에서 같이 출발해 통로의 가로선에서 갈라진다. 들어오는 선은 저마다 자리를 받는다
  Object.keys(ports).sort().forEach(function (k) {
    var slots = [], out = null;
    ports[k].forEach(function (p) {
      if (p.end === 'A') {
        if (!out) { out = { list: [], other: 0 }; slots.push(out); }
        out.list.push(p);
        out.other += (p.other - out.other) / out.list.length;
      } else {
        slots.push({ list: [p], other: p.other, key: p.r.e.from + p.r.e.to });
      }
    });
    slots.sort(function (p, q) { return p.other - q.other || cmp(p.key || '', q.key || ''); });
    slots.forEach(function (slot, i) {
      slot.list.forEach(function (p) {
        var rect = p.end === 'A' ? p.r.a : p.r.b;
        p.r['x' + p.end] = rect.x + rect.w * (i + 1) / (slots.length + 1);
      });
    });
  });
  Object.keys(lanes).sort().forEach(function (k) {
    var list = lanes[k].sort(function (p, q) { return p.y - q.y || cmp(p.r.e.from + p.r.e.to, q.r.e.from + q.r.e.to); });
    var side = k.slice(k.lastIndexOf('|') + 1);
    list.forEach(function (p, i) {
      var box = (p.end === 'A' ? p.r.a : p.r.b).box, off = LANE0 + Math.min(i, MAX_LANE) * LANE_STEP;
      if (side === 'in') p.r.xIn = off;
      else p.r['x' + p.end] = side === 'R' ? box.x + box.w + off : box.x - off;
    });
  });

  function trackY(c, key) { return L.chans[c].at[key]; }

  // 경계 안 행 사이에도 출발 카드마다 가로선 자리를 따로 준다
  var innerTracks = dict();
  function innerUse(gid, c, key, x) {
    var k = gid + '|' + c;
    var list = innerTracks[k] = innerTracks[k] || [];
    if (!list.some(function (v) { return v.key === key; })) list.push({ key: key, x: x });
  }
  routes.forEach(function (r) {
    if (!r.inner) return;
    innerUse(r.a.group, r.a.irow, 'S:' + r.e.from, r.xA);
    if (r.b.irow > r.a.irow + 1) innerUse(r.a.group, r.b.irow - 1, 'T:' + r.e.to, r.xB);
  });
  function innerY(gid, c, key) {
    var list = innerTracks[gid + '|' + c].slice().sort(function (p, q) { return p.x - q.x || cmp(p.key, q.key); });
    var step = Math.min(TRACK, (INNER_GAP_Y - 16) / Math.max(1, list.length - 1));
    var j = 0;
    list.forEach(function (v, i) { if (v.key === key) j = i; });
    return L.pos[gid].y + L.boxes[gid].rowBottoms[c] + INNER_GAP_Y / 2 + (j - (list.length - 1) / 2) * step;
  }
  // 경계 안에서 여러 행을 건너뛰는 선은 사이 행의 카드 틈으로 내려간다
  function innerGapX(gid, lo, hi, want) {
    var b = L.boxes[gid], p = L.pos[gid], cand = [], best = null;
    b.cards.forEach(function (c) {
      if (c.irow >= lo && c.irow <= hi) cand.push(p.x + c.dx + c.w + INNER_GAP_X / 2);
    });
    cand.push(p.x + BOX_PAD / 2);
    cand.forEach(function (x) {
      var hit = b.cards.some(function (c) { return c.irow >= lo && c.irow <= hi && x > p.x + c.dx - 2 && x < p.x + c.dx + c.w + 2; });
      if (hit) return;
      if (best === null || Math.abs(x - want) < Math.abs(best - want)) best = x;
    });
    return best === null ? p.x + BOX_PAD / 2 : best;
  }
  function routePoints(r) {
    var a = r.a, b = r.b, pts = [];
    var acy = a.y + a.h / 2, bcy = b.y + b.h / 2;
    if (r.inner) {
      var my = innerY(a.group, a.irow, 'S:' + r.e.from);
      var ipts = [[r.xA, a.y + a.h], [r.xA, my]];
      if (b.irow > a.irow + 1) {
        var gx = innerGapX(a.group, a.irow + 1, b.irow - 1, (r.xA + r.xB) / 2), ty = innerY(a.group, b.irow - 1, 'T:' + r.e.to);
        ipts.push([gx, my], [gx, ty], [r.xB, ty]);
      } else {
        ipts.push([r.xB, my]);
      }
      ipts.push([r.xB, b.y]);
      return { pts: ipts, dir: 'down' };
    }
    if (r.xIn !== undefined) {
      var xr = Math.max(a.x + a.w, b.x + b.w) + r.xIn;
      return { pts: [[a.x + a.w, acy], [xr, acy], [xr, bcy], [b.x + b.w, bcy]], dir: 'left' };
    }
    var ra = L.rowOf[a.group], rb = L.rowOf[b.group];
    var y1 = r.dir === 'up' ? trackY(ra - 1, 'U:' + r.e.from) : trackY(ra, 'S:' + r.e.from);
    if (a.side) pts.push([r.laneA === 'R' ? a.x + a.w : a.x, acy], [r.xA, acy]);
    else pts.push([r.xA, r.dir === 'up' ? a.y : a.y + a.h]);
    pts.push([r.xA, y1]);
    if (r.dir === 'down' && rb > ra + 1) {
      var g1 = gapX(ra + 1, rb - 1, (r.xA + r.xB) / 2), y2 = trackY(rb - 1, 'T:' + r.e.to);
      pts.push([g1, y1], [g1, y2], [r.xB, y2]);
    } else if (r.dir === 'up' && rb < ra - 1) {
      var g2 = gapX(rb + 1, ra - 1, (r.xA + r.xB) / 2), y3 = trackY(rb, 'V:' + r.e.to);
      pts.push([g2, y1], [g2, y3], [r.xB, y3]);
    } else {
      pts.push([r.xB, y1]);
    }
    if (b.side) {
      pts.push([r.xB, bcy], [r.laneB === 'R' ? b.x + b.w : b.x, bcy]);
      return { pts: pts, dir: r.laneB === 'R' ? 'left' : 'right' };
    }
    pts.push([r.xB, r.dir === 'down' ? b.y : b.y + b.h]);
    return { pts: pts, dir: r.dir === 'down' ? 'down' : 'up' };
  }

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
  function weight(r) { return r.e.risk ? 2 : r.e.hot ? 1 : 0; }

  // 이름표는 끝에서 가까운 충분히 긴 마디 가운데에 둔다
  function labelPoint(pts) {
    for (var i = pts.length - 1; i > 0; i--) {
      var p = pts[i - 1], q = pts[i];
      if (Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) >= 34) return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    }
    var m = pts[Math.floor(pts.length / 2)];
    return [m[0], m[1]];
  }

  var under = [], edgeShapes = [], over = [];
  var STEP = { down: [0, 1], up: [0, -1], left: [-1, 0], right: [1, 0] };
  routes.slice().sort(function (p, q) { return weight(p) - weight(q); }).forEach(function (r) {
    var plan = routePoints(r), pts = plan.pts, s = STEP[plan.dir];
    var end = pts[pts.length - 1];
    var base = [end[0] - s[0] * 7, end[1] - s[1] * 7];
    var col = edgeColor(r.e);
    var path = { type: 'path', d: orthoPath(pts.slice(0, -1).concat([base]), 6), stroke: col.stroke, strokeWidth: edgeWidth(r.e), fill: 'none' };
    if (col.dash) path.dash = col.dash;
    edgeShapes.push(path);
    edgeShapes.push({ type: 'path', d: 'M' + end[0] + ' ' + end[1] + ' L' + (base[0] - s[1] * 4) + ' ' + (base[1] - s[0] * 4) + ' L' + (base[0] + s[1] * 4) + ' ' + (base[1] + s[0] * 4) + ' Z', fill: col.stroke });
    var kinds = Object.keys(r.e.kinds).sort();
    var text = (manyKinds ? kinds.join(', ') : '') + (r.e.count > 1 ? (manyKinds ? ' ' : '') + '×' + r.e.count : '');
    if (r.e.risk) text = '위험 ' + RISK_NAME[r.e.risk] + (text ? ' · ' + text : '');
    if (text) {
      var at = labelPoint(pts);
      var tw = textWidth(text, SUB) + 8;
      over.push({ type: 'rect', x: at[0] - tw / 2, y: at[1] - SUB + 1, width: tw, height: SUB + 5, rx: 3, fill: t.background });
      over.push({ type: 'text', x: at[0], y: at[1] + 2, text: clip(text, 160, SUB), size: SUB, fill: col.stroke, anchor: 'middle' });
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
      cards.push({ type: 'text', x: p.x + BOX_PAD, y: p.y + BOX_PAD + HEAD + i * (HEAD + 4), text: line, size: HEAD, weight: 'bold', font: 'mono', fill: g.change ? gc.text : t.text, group: g.id });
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
    b.cards.forEach(function (c) { drawCard(cards, t, c, p.x + c.dx, p.y + c.dy); });
  }

  var width = L.width;
  if (L.loose.length > 0 && L.rows.length > 0) {
    over.push({ type: 'text', x: PAD, y: L.looseTop + 12, text: '관계가 없는 묶음', size: SUB, weight: 'bold', fill: t.muted });
  }

  // 바닥 띠 뒤쪽에 관계 종류마다 개수와 증감을 적는다
  function tally(list, keyOf) {
    var out = dict(), order = [];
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
      return { text: s, fill: t.muted };
    });
  }
  var summary = summaryParts(t, input, groupTotals(input.groups || [])).concat(tally(rels, function (r) { return r.kind; }));
  var notes = [];
  var o = input.omitted;
  if (groups.length === 0) notes.push(input.scope === 'review' ? '바뀐 항목이 없어요' : '그릴 항목이 없어요');
  if (o && o.groups > 0) notes.push('안 바뀐 묶음 ' + o.groups + '개는 그리지 않았어요');
  var autoFolded = groups.filter(function (g) { return autoFoldedIds[g.id]; }).length;
  if (autoFolded > 0) notes.push('그림이 커서 묶음 ' + autoFolded + '개를 접었어요');
  if (dropped > 0) notes.push('묶음 ' + dropped + '개는 수가 많아 그리지 않았어요');
  // finishScene을 안 쓴다. 바닥 띠에 관계 종류 집계가 붙고 메모 간격과 최소 높이(PAD + 80)도 다르다
  var foot = [];
  notes.forEach(function (n, i) {
    foot.push({ type: 'text', x: PAD, y: L.bottom + BOX_GAP + 8 + i * 18, text: clip(n, width - PAD * 2, SUB + 1), size: SUB + 1, fill: t.muted });
  });
  var footY = Math.ceil(Math.max(L.bottom + BOX_GAP + notes.length * 18 + PAD - BOX_GAP / 2, PAD + 80));
  width = Math.ceil(width);
  var band = footerBand(t, input, width, footY, summary);
  return { width: width, height: footY + FOOT_H, background: t.background, shapes: dotGrid(t, width, footY).concat(under, edgeShapes, cards, over, foot, band) };
}
`;
