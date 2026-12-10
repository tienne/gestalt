import { RENDERER_TEXT_HELPERS } from './builtin-text.js';

/**
 * 원 채우기. 디렉토리와 파일처럼 부모가 있는 항목을 원 안에 원으로 담는다. GitHub Next Projections의 레포 지도처럼 파일 크기를 원 넓이로 쓴다.
 * - 부모는 item.parent다. 잎 원의 넓이는 lines, 없으면 size에 비례한다
 * - 형제 원은 큰 것부터 놓는다. 이미 놓은 두 원에 함께 닿는 자리 중 안 겹치고 가운데에 가장 가까운 곳을 고른다
 * - 오른쪽에 바뀐 항목 목록을 둔다
 */
export const STRUCTURE_PACKING_CODE =
  RENDERER_TEXT_HELPERS +
  String.raw`
function render(input) {
  var t = input.theme;
  var PAD = 24, D = 840, W = 1220, LIST_X = PAD + D + 28, LIST_W = W - PAD - LIST_X, KIDS = 80, GAP = 1.5, ROW = 30;
  var byId = {};
  input.items.forEach(function (item) { byId[item.id] = item; });
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : undefined; }
  function sizeOf(item, which) {
    var keys = ['lines', 'size'];
    for (var i = 0; i < keys.length; i++) {
      var f = fieldOf(item, keys[i]);
      var v = f ? num(which === 'before' ? f.before : f.after) : num(item.attributes ? item.attributes[keys[i]] : undefined);
      if (v !== undefined) return v;
    }
    return undefined;
  }

  // 부모가 그림에 없으면 맨 위에 둔다
  var root = { id: '', kids: [] }, node = {};
  input.items.forEach(function (it) { node[it.id] = { id: it.id, item: it, kids: [] }; });
  input.items.forEach(function (it) {
    var p = it.parent && node[it.parent] ? node[it.parent] : root;
    p.kids.push(node[it.id]);
  });

  function pack(circles) {
    var placed = [];
    function fits(x, y, r) {
      for (var k = 0; k < placed.length; k++) {
        var q = placed[k], dx = x - q.x, dy = y - q.y, m = r + q.r + GAP;
        if (dx * dx + dy * dy < m * m - 1e-6) return false;
      }
      return true;
    }
    circles.forEach(function (c, n) {
      if (n === 0) { c.x = 0; c.y = 0; placed.push(c); return; }
      if (n === 1) { c.x = placed[0].r + c.r + GAP; c.y = 0; placed.push(c); return; }
      var best = null, bd = Infinity;
      for (var i = 0; i < placed.length; i++) {
        for (var j = i + 1; j < placed.length; j++) {
          var a = placed[i], b = placed[j];
          var dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy);
          var ra = a.r + c.r + GAP, rb = b.r + c.r + GAP;
          if (d === 0 || d > ra + rb || d < Math.abs(ra - rb)) continue;
          var l = (ra * ra - rb * rb + d * d) / (2 * d), h = Math.sqrt(Math.max(0, ra * ra - l * l));
          var mx = a.x + (dx * l) / d, my = a.y + (dy * l) / d;
          for (var s = -1; s <= 1; s += 2) {
            var x = mx - (s * h * dy) / d, y = my + (s * h * dx) / d, dist = x * x + y * y;
            if (dist < bd && fits(x, y, c.r)) { bd = dist; best = { x: x, y: y }; }
          }
        }
      }
      if (!best) {
        var far = 0;
        placed.forEach(function (q) { far = Math.max(far, Math.sqrt(q.x * q.x + q.y * q.y) + q.r); });
        best = { x: far + c.r + GAP, y: 0 };
      }
      c.x = best.x; c.y = best.y;
      placed.push(c);
    });
  }
  // 자식 원을 놓고 감싸는 원을 구한다. 자식 좌표는 부모 가운데 기준이다
  function layout(n) {
    var it = n.item;
    if (n.kids.length === 0) {
      var v = it ? sizeOf(it, it.change === 'removed' ? 'before' : 'after') : undefined;
      n.r = Math.sqrt(Math.max(1, v || 1));
      return;
    }
    n.kids.forEach(layout);
    n.kids.sort(function (a, b) { return b.r - a.r || cmp(a.id, b.id); });
    if (n.kids.length > KIDS) {
      var rest = n.kids.slice(KIDS), area = 0;
      rest.forEach(function (k) { area += k.r * k.r; });
      n.kids = n.kids.slice(0, KIDS).concat([{ id: n.id + '#rest', rest: rest.length, kids: [], r: Math.sqrt(area) }]);
    }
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
    n.kids.forEach(function (k) { draw(k, x + k.x * scale, y + k.y * scale, depth + 1); });
  }
  draw(root, cx0, cy0, 0);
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
  var notes = [];
  if (input.items.length === 0) notes.push(input.scope === 'review' ? '바뀐 항목이 없어요' : '그릴 항목이 없어요');
  var foot = notes.map(function (n, i) { return { type: 'text', x: PAD, y: bottom + 24 + i * 20, text: n, size: 12, fill: t.muted }; });
  var footY = bottom + notes.length * 20 + PAD;
  var band = footerBand(t, input, W, footY, summaryParts(t, input, groupTotals(input.groups || [])));
  return { width: W, height: footY + FOOT_H, background: t.background, shapes: dotGrid(t, W, footY).concat(shapes, labels, list, foot, band) };
}
`;
