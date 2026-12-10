import { RENDERER_TEXT_HELPERS } from './builtin-text.js';

/**
 * 원 채우기. 디렉토리와 파일처럼 부모가 있는 항목을 원 안에 원으로 담는다. GitHub Next Projections의 레포 지도처럼 파일 크기를 원 넓이로 쓴다.
 * - 부모는 item.parent다. 잎 원의 넓이는 lines, 없으면 size에 비례한다
 * - 형제 원은 큰 것부터 놓는다. d3 packSiblings처럼 바깥 사슬의 두 원에 함께 닿는 자리에 놓고 겹침도 사슬 원하고만 본다
 * - 형제가 80개를 넘으면 하위 트리 크기로 먼저 잘라 나머지를 '외 N개' 원 하나로 합친다. 노드가 3,000개를 넘으면 가장 작은 잎부터 합친다
 * - 부모 사슬이 120단을 넘으면 그 아래를 '외 N개' 원 하나로 합친다
 * - 오른쪽에 바뀐 항목 목록을 둔다
 */
export const STRUCTURE_PACKING_CODE =
  RENDERER_TEXT_HELPERS +
  String.raw`
function render(input) {
  var t = input.theme;
  var PAD = 24, D = 840, W = 1220, LIST_X = PAD + D + 28, LIST_W = W - PAD - LIST_X, KIDS = 80, MAX_NODES = 3000, MAX_DEPTH = 120, GAP = 1.5, ROW = 30;
  var byId = dict();
  input.items.forEach(function (item) { byId[item.id] = item; });
  function sizeOf(item, which) {
    var keys = ['lines', 'size'];
    for (var i = 0; i < keys.length; i++) {
      var f = fieldOf(item, keys[i]);
      var v = f ? num(which === 'before' ? f.before : f.after) : num(item.attributes ? item.attributes[keys[i]] : undefined);
      if (v !== undefined) return v;
    }
    return undefined;
  }

  var notes = [];
  // 부모가 그림에 없으면 맨 위에 둔다. 부모를 따라 올라가다 자기로 돌아오는 항목도 root에서 안 닿아 빠지므로 맨 위에 둔다
  var root = { id: '', kids: [] }, node = dict(), looped = 0;
  input.items.forEach(function (it) { node[it.id] = { id: it.id, item: it, kids: [] }; });
  // 부모 사슬을 한 번씩만 따라간다. 1은 지금 따라가는 중, 2는 끝난 항목이다. 따라가다 1을 만나면 거기서부터가 순환이다
  var state = dict(), onLoop = dict();
  input.items.forEach(function (it) {
    var path = [], cur = it.id;
    while (cur && node[cur] && !state[cur]) { state[cur] = 1; path.push(cur); cur = byId[cur].parent; }
    if (cur && node[cur] && state[cur] === 1) {
      for (var i = path.length - 1; i >= 0; i--) { onLoop[path[i]] = true; if (path[i] === cur) break; }
    }
    path.forEach(function (id) { state[id] = 2; });
  });
  input.items.forEach(function (it) {
    var loop = !!onLoop[it.id];
    if (loop) looped++;
    var p = it.parent && node[it.parent] && !loop ? node[it.parent] : root;
    node[it.id].up = p;
    p.kids.push(node[it.id]);
  });
  if (looped > 0) notes.push('부모가 서로 이어진 항목 ' + looped + '개는 맨 위에 두었어요');

  function leafSize(n) {
    if (n.area !== undefined) return Math.max(1, n.area);
    var it = n.item, v = it ? sizeOf(it, it.change === 'removed' ? 'before' : 'after') : undefined;
    return Math.max(1, v || 1);
  }
  // root부터 너비 우선으로 줄 세운다. 뒤에서부터 훑으면 자식이 부모보다 먼저 와서 재귀 없이 하위 트리 합을 구한다
  function walk() {
    var order = [root];
    root.depth = 0;
    for (var i = 0; i < order.length; i++) {
      order[i].kids.forEach(function (k) { k.depth = order[i].depth + 1; order.push(k); });
    }
    return order;
  }
  // 하위 트리의 잎 크기 합(w)과 항목 수(sub). 형제를 자르는 기준이고 합친 원의 넓이와 개수다
  function sums(order) {
    for (var i = order.length - 1; i >= 0; i--) {
      var n = order[i];
      n.w = n.kids.length ? n.kids.reduce(function (s, c) { return s + c.w; }, 0) : leafSize(n);
      n.sub = n.kids.reduce(function (s, c) { return s + (c.rest || (c.item ? 1 : 0)) + c.sub; }, 0);
    }
  }

  // 배치와 그리기는 깊이만큼 재귀하므로 사슬이 너무 깊으면 샌드박스가 버티지 못한다. 상한 아래는 '외 N개' 원 하나로 합친다
  var order = walk(), deep = 0;
  sums(order);
  order.forEach(function (n) {
    if (n.depth !== MAX_DEPTH || n.kids.length === 0) return;
    deep += n.sub;
    n.kids = [{ id: n.id + '#deep', rest: n.sub, kids: [], area: n.w, w: n.w, sub: 0 }];
  });
  if (deep > 0) notes.push('깊이가 ' + MAX_DEPTH + '단을 넘는 항목 ' + deep + '개는 묶어 그렸어요');
  var all = order.filter(function (n) { return n !== root && n.item && n.depth <= MAX_DEPTH; });

  // 노드가 너무 많으면 배치 전에 가장 작은 잎부터 부모별로 하나로 합친다. 잎이 하나뿐인 부모는 합쳐도 줄지 않아서 건너뛴다
  if (all.length > MAX_NODES) {
    var leafCount = dict();
    all.forEach(function (n) { if (n.kids.length === 0) leafCount['#' + n.up.id] = (leafCount['#' + n.up.id] || 0) + 1; });
    var leaves = all.filter(function (n) { return n.kids.length === 0 && leafCount['#' + n.up.id] >= 2; });
    leaves.sort(function (a, b) { return leafSize(a) - leafSize(b) || cmp(a.id, b.id); });
    var cut = dict(), touched = dict(), ups = [], merged = 0;
    for (var li = 0; li < leaves.length && all.length - merged + ups.length > MAX_NODES; li++) {
      var lf = leaves[li], key = '#' + lf.up.id;
      cut[lf.id] = true; merged++;
      if (!touched[key]) { touched[key] = { n: 0, area: 0, first: lf }; ups.push(lf.up); }
      touched[key].n++; touched[key].area += leafSize(lf);
    }
    // 하나만 잘린 부모는 합쳐도 줄지 않으니 되돌린다
    ups = ups.filter(function (p) {
      var tc = touched['#' + p.id];
      if (tc.n > 1) return true;
      delete cut[tc.first.id]; merged--;
      return false;
    });
    ups.forEach(function (p) {
      var tc = touched['#' + p.id];
      p.kids = p.kids.filter(function (k) { return !cut[k.id]; });
      p.kids.push({ id: p.id + '#small', rest: tc.n, kids: [], area: tc.area });
    });
    if (merged > 0) notes.push('항목이 많아 작은 항목 ' + merged + '개를 묶어 그렸어요');
    sums(walk());
  }

  // d3 packSiblings처럼 바깥 사슬(front chain)에 있는 원만 후보와 겹침 검사에 쓴다. GAP은 반지름에 반씩 얹어 둔다
  function place(b, a, c) {
    var dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy, x, y, a2, b2;
    if (d2) {
      a2 = a.r + c.r; a2 *= a2;
      b2 = b.r + c.r; b2 *= b2;
      if (a2 > b2) {
        x = (d2 + b2 - a2) / (2 * d2);
        y = Math.sqrt(Math.max(0, b2 / d2 - x * x));
        c.x = b.x - x * dx - y * dy;
        c.y = b.y - x * dy + y * dx;
      } else {
        x = (d2 + a2 - b2) / (2 * d2);
        y = Math.sqrt(Math.max(0, a2 / d2 - x * x));
        c.x = a.x + x * dx - y * dy;
        c.y = a.y + x * dy + y * dx;
      }
    } else { c.x = a.x + c.r; c.y = a.y; }
  }
  function intersects(a, b) {
    var dr = a.r + b.r - 1e-6, dx = b.x - a.x, dy = b.y - a.y;
    return dr > 0 && dr * dr > dx * dx + dy * dy;
  }
  function score(nd) {
    var a = nd.c, b = nd.next.c, ab = a.r + b.r, dx = (a.x * b.r + b.x * a.r) / ab, dy = (a.y * b.r + b.y * a.r) / ab;
    return dx * dx + dy * dy;
  }
  function pack(circles) {
    var n = circles.length;
    circles.forEach(function (c) { c.r += GAP / 2; });
    if (n > 0) { circles[0].x = 0; circles[0].y = 0; }
    if (n > 1) { circles[0].x = -circles[1].r; circles[1].x = circles[0].r; circles[1].y = 0; }
    if (n > 2) {
      place(circles[1], circles[0], circles[2]);
      var a = { c: circles[0] }, b = { c: circles[1] }, c = { c: circles[2] };
      a.next = c.prev = b; b.next = a.prev = c; c.next = b.prev = a;
      pack: for (var i = 3; i < n; i++) {
        place(a.c, b.c, circles[i]);
        c = { c: circles[i] };
        var j = b.next, k = a.prev, sj = b.c.r, sk = a.c.r;
        do {
          if (sj <= sk) {
            if (intersects(j.c, c.c)) { b = j; a.next = b; b.prev = a; i--; continue pack; }
            sj += j.c.r; j = j.next;
          } else {
            if (intersects(k.c, c.c)) { a = k; a.next = b; b.prev = a; i--; continue pack; }
            sk += k.c.r; k = k.prev;
          }
        } while (j !== k.next);
        c.prev = a; c.next = b; a.next = b.prev = b = c;
        var aa = score(a);
        while ((c = c.next) !== b) {
          var ca = score(c);
          if (ca < aa) { a = c; aa = ca; }
        }
        b = a.next;
      }
    }
    circles.forEach(function (c) { c.r -= GAP / 2; });
  }
  // 자식 원을 놓고 감싸는 원을 구한다. 자식 좌표는 부모 가운데 기준이다
  // 형제가 KIDS개를 넘으면 무게로 먼저 잘라 숨길 하위 트리는 배치하지 않는다
  function layout(n) {
    if (n.kids.length === 0) {
      n.r = Math.sqrt(leafSize(n));
      return;
    }
    var kids = n.kids.slice().sort(function (a, b) { return b.w - a.w || cmp(a.id, b.id); });
    if (kids.length > KIDS) {
      var rest = kids.slice(KIDS), area = 0;
      rest.forEach(function (k) { area += k.w; });
      kids = kids.slice(0, KIDS).concat([{ id: n.id + '#rest', rest: rest.length, kids: [], area: area }]);
    }
    kids.forEach(layout);
    kids.sort(function (a, b) { return b.r - a.r || cmp(a.id, b.id); });
    n.kids = kids;
    pack(n.kids);
    var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    n.kids.forEach(function (k) { x0 = Math.min(x0, k.x - k.r); x1 = Math.max(x1, k.x + k.r); y0 = Math.min(y0, k.y - k.r); y1 = Math.max(y1, k.y + k.r); });
    var cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, R = 0;
    n.kids.forEach(function (k) { k.x -= cx; k.y -= cy; R = Math.max(R, Math.sqrt(k.x * k.x + k.y * k.y) + k.r); });
    // 위쪽 이름 자리를 남기려고 조금 넉넉히 감싼다
    n.r = R * 1.06 + 3;
  }
  layout(root);
  var scale = root.r > 0 ? D / 2 / root.r : 1;
  // 맨 위 원들이 실제로 차지하는 세로 폭만 남긴다. 가로로 늘어선 묶음이면 위아래가 비어서다
  var top = -root.r, low = root.r;
  if (root.kids.length > 0) {
    top = Infinity; low = -Infinity;
    root.kids.forEach(function (k) { top = Math.min(top, k.y - k.r); low = Math.max(low, k.y + k.r); });
  }
  var cx0 = PAD + D / 2, cy0 = PAD - top * scale, mapH = (low - top) * scale;

  var shapes = [], labels = [];
  function circleStyle(it, isDir, depth) {
    if (!it) return { fill: t.surface, stroke: t.border, w: 1 };
    var risk = topRisk(it.risks);
    var s;
    if (it.change === 'added') s = { fill: t.addedBg, stroke: t.added, w: 1.5 };
    else if (it.change === 'removed') s = { fill: t.removedBg, stroke: t.removed, w: 1.5, dash: '4 3' };
    else if (it.change) s = { fill: t.changedBg, stroke: t.changed, w: 1.5 };
    else if (it.affected) s = { fill: isDir ? t.background : t.surface, stroke: t.muted, w: 1, dash: '3 3' };
    else s = { fill: isDir ? (depth % 2 ? t.surface : t.background) : t.surface, stroke: isDir ? t.border : t.line, w: 1 };
    if (risk) { s.stroke = riskColor(t, risk); s.w = 2; }
    return s;
  }
  function draw(n, x, y, depth) {
    var r = n.r * scale, it = n.item, isDir = n.kids.length > 0 || (it && it.kind === 'directory');
    if (n !== root || n.kids.length === 0) {
      var st = circleStyle(it, isDir, depth);
      var c = { type: 'circle', cx: x, cy: y, r: Math.max(r, 1.5), fill: n.rest ? t.background : st.fill, stroke: st.stroke, strokeWidth: st.w };
      if (st.dash || n.rest) c.dash = st.dash || '2 3';
      if (it) c.item = it.id;
      shapes.push(c);
      var name = n.rest ? '외 ' + n.rest + '개' : it ? it.name : '';
      if (isDir && r > 34) {
        labels.push({ type: 'text', x: x, y: y - r + 14, text: clip(name, r * 1.4, 11, 'mono'), size: 11, weight: 'bold', font: 'mono', fill: it && it.change ? changeColors(t, it.change).text : t.muted, anchor: 'middle', item: it ? it.id : undefined });
      } else if (!isDir && r > 20) {
        var lab = { type: 'text', x: x, y: y + 4, text: clip(name, r * 1.8, 10, 'mono'), size: 10, font: 'mono', fill: it && it.change ? changeColors(t, it.change).text : t.text, anchor: 'middle' };
        if (it) lab.item = it.id;
        if (it && it.change === 'removed') lab.strike = true;
        labels.push(lab);
      }
    }
    // 화면에서 점보다 작은 원의 자식까지 그리면 도형 수가 장면 상한을 넘는다
    if (n !== root && r < 2 && n.kids.length > 0) { tiny += n.sub; return; }
    n.kids.forEach(function (k) { draw(k, x + k.x * scale, y + k.y * scale, depth + 1); });
  }
  var tiny = 0;
  draw(root, cx0, cy0, 0);
  if (tiny > 0) notes.push(tiny + '개는 작아서 그리지 않았어요');
  labels.forEach(function (l) { if (!l.item) delete l.item; });

  // 오른쪽 목록. 바뀐 항목을 위험, 변경 순으로 적는다
  var SIGN = { added: '+', removed: '-', changed: '~', renamed: '→' };
  function where(it) { var p = it.attributes && it.attributes.path; return typeof p === 'string' ? p : it.path || it.name; }
  var listed = input.items.filter(function (i) { return i.change || topRisk(i.risks); });
  listed.sort(function (a, b) { return (topRisk(a.risks) ? 0 : 1) - (topRisk(b.risks) ? 0 : 1) || cmp(a.change || '', b.change || '') || cmp(where(a), where(b)); });
  var list = [], ly = PAD;
  list.push({ type: 'text', x: LIST_X, y: ly + 13, text: listed.length > 0 ? '바뀐 항목 ' + listed.length + '개' : '바뀐 항목 없음', size: 13, weight: 'bold', fill: t.text });
  ly += 24;
  var limit = Math.floor((Math.max(mapH, 400) - 40) / ROW), more = 0;
  listed.forEach(function (it, i) {
    if (i >= limit) { more++; return; }
    var cc = changeColors(t, it.change, it.affected), risk = topRisk(it.risks);
    if (it.change) list.push({ type: 'text', x: LIST_X, y: ly + 12, text: SIGN[it.change], size: 14, weight: 'bold', font: 'mono', fill: cc.text, item: it.id });
    var nm = { type: 'text', x: LIST_X + 16, y: ly + 12, text: clip(where(it), LIST_W - 16, 11, 'mono'), size: 11, font: 'mono', fill: it.change ? cc.text : t.text, item: it.id };
    if (it.change === 'removed') nm.strike = true;
    list.push(nm);
    var sub = [];
    if (it.change === 'renamed' && it.previousName) sub.push('이전 ' + it.previousName);
    if (it.change === 'added' || it.change === 'removed') {
      var v = sizeOf(it, it.change === 'removed' ? 'before' : 'after');
      if (v !== undefined) sub.push((it.attributes && num(it.attributes.lines) !== undefined ? '줄 ' : '크기 ') + v);
    } else (it.fields || []).slice(0, 2).forEach(function (f) { sub.push(fieldDelta(f)); });
    if (risk) sub.push('위험 ' + RISK_NAME[risk]);
    if (sub.length > 0) list.push({ type: 'text', x: LIST_X + 16, y: ly + 26, text: clip(sub.join('  '), LIST_W - 16, 10), size: 10, fill: risk ? riskColor(t, risk) : t.muted, item: it.id });
    ly += sub.length > 0 ? ROW + 2 : ROW - 10;
  });
  if (more > 0) { list.push({ type: 'text', x: LIST_X, y: ly + 12, text: '외 ' + more + '개', size: 11, fill: t.muted }); ly += ROW; }

  var bottom = Math.max(PAD + mapH, ly);
  if (input.items.length === 0) notes.push(input.scope === 'review' ? '바뀐 항목이 없어요' : '그릴 항목이 없어요');
  return finishScene(t, input, W, bottom, notes, [shapes, labels, list]);
}
`;
