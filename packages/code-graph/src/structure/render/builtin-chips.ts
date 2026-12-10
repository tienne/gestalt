import { RENDERER_TEXT_HELPERS } from './builtin-text.js';

/**
 * 칩 카드. 설정 파일 하나가 항목 하나인 추출기(에이전트 워크플로)에 쓴다. GitHub Next Projections의 워크플로 카드처럼 항목마다 카드 하나를 둔다.
 * - 카드 머리에 이름과 상태, 경로, 이 항목을 묶는 쪽(들어오는 관계)을 적는다
 * - 목록 속성은 소제목 아래 칩으로, 한 값짜리 속성은 맨 아래 설정 칩으로 늘어놓는다. 바뀐 값만 변경 색을 칠한다
 * - 나가는 관계는 관계 종류를 소제목으로 삼아 대상 이름을 칩으로 단다
 * - 카드는 세 열 벽돌 쌓기로 놓는다. 가장 낮은 열에 다음 카드를 올린다
 */
export const STRUCTURE_CHIPS_CODE =
  RENDERER_TEXT_HELPERS +
  String.raw`
function render(input) {
  var t = input.theme;
  var PAD = 24, COLS = 3, GAP = 16, W = 1080, IN = 12, MAX_H = 5800;
  var CW = Math.floor((W - PAD * 2 - GAP * (COLS - 1)) / COLS);
  var LABEL = { triggers: 'Triggers', tools: 'Tools', bash: 'Bash', githubToolsets: 'GitHub toolsets', mcpServers: 'MCP 서버', network: 'Network',
    permissions: 'Permissions', safeOutputs: 'Safe outputs', secrets: 'Secrets', deprecated: '낡은 설정', imports: 'Imports' };
  var FIRST = ['triggers', 'tools', 'bash', 'githubToolsets', 'mcpServers', 'network', 'permissions', 'safeOutputs', 'secrets'];
  var byId = {};
  input.items.forEach(function (item) { byId[item.id] = item; });
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function rank(item) { return topRisk(item.risks) ? 0 : item.change ? 1 : 2; }

  var outRel = {}, inRel = {}, target = {};
  input.relations.forEach(function (r) {
    if (!byId[r.from] || !byId[r.to]) return;
    (outRel[r.from] = outRel[r.from] || []).push(r);
    (inRel[r.to] = inRel[r.to] || []).push(r);
    target[r.to] = true;
  });
  // 카드로 세울 항목. 워크플로가 있으면 워크플로만, 없으면 관계의 대상이 아닌 항목, 그것도 없으면 전부다
  var cards = input.items.filter(function (i) { return i.kind === 'workflow'; });
  if (cards.length === 0) cards = input.items.filter(function (i) { return !target[i.id]; });
  if (cards.length === 0) cards = input.items.slice();
  var onCard = {};
  cards.forEach(function (c) { onCard[c.id] = true; });
  // 어느 카드에도 안 붙은 항목은 남은 항목 카드로 모은다
  var linked = {};
  cards.forEach(function (c) {
    (outRel[c.id] || []).forEach(function (r) { linked[r.to] = true; });
    (inRel[c.id] || []).forEach(function (r) { linked[r.from] = true; });
  });
  var loose = input.items.filter(function (i) { return !onCard[i.id] && !linked[i.id]; });
  cards.sort(function (a, b) { return rank(a) - rank(b) || cmp(a.name, b.name); });

  function keysOf(item) {
    var keys = Object.keys(item.attributes || {});
    (item.fields || []).forEach(function (f) {
      var k = f.field.replace('attributes.', '');
      if (f.field.indexOf('attributes.') === 0 && keys.indexOf(k) < 0) keys.push(k);
    });
    return keys.sort(function (a, b) {
      var ia = FIRST.indexOf(a), ib = FIRST.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || cmp(a, b);
    });
  }
  function isList(item, k) {
    var f = fieldOf(item, k), v = item.attributes ? item.attributes[k] : undefined;
    return Array.isArray(v) || (f && (Array.isArray(f.before) || Array.isArray(f.after)));
  }
  function scalarChip(item, k) {
    var f = fieldOf(item, k);
    if (f) {
      if (f.before === undefined) return { text: k + ' ' + show(f.after), change: 'added' };
      if (f.after === undefined) return { text: k + ' ' + show(f.before), change: 'removed' };
      return { text: k + ' ' + show(f.before) + ' → ' + show(f.after), change: 'changed' };
    }
    return { text: k + ' ' + show(item.attributes[k]), change: item.change === 'removed' ? 'removed' : null };
  }
  function relChip(r, end) {
    var other = byId[r[end]];
    return { text: other ? other.name : r[end], change: r.change || (other && other.change === 'removed' ? 'removed' : null) };
  }

  // 카드 하나를 x=0, y=0 기준으로 짓는다. 높이를 재야 열에 놓을 수 있어서다
  function buildCard(item) {
    var s = [], y = IN, inner = CW - IN * 2;
    var cc = changeColors(t, item.change, item.affected), risk = topRisk(item.risks);
    var st = statusOf(t, item.change, item.affected);
    var name = item.change === 'renamed' && item.previousName ? item.previousName + ' → ' + item.name : item.name;
    var room = inner - (st ? textWidth(st.text, 11) + 8 : 0);
    wrapClip(name, room, 13, 2, 'mono').forEach(function (l, i) {
      var tx = { type: 'text', x: IN, y: y + 13, text: l, size: 13, weight: 'bold', font: 'mono', fill: item.change ? cc.text : t.text, item: item.id };
      if (item.change === 'removed') tx.strike = true;
      s.push(tx);
      if (i === 0 && st) s.push({ type: 'text', x: CW - IN, y: y + 12, text: st.text, size: 11, weight: 'bold', fill: st.fill, anchor: 'end', item: item.id });
      y += 17;
    });
    var sub = [item.kind !== 'workflow' ? item.kind : '', item.path || ''].filter(function (x) { return !!x; }).join('  ');
    if (sub) { s.push({ type: 'text', x: IN, y: y + 11, text: clip(sub, inner, 11), size: 11, fill: t.muted, item: item.id }); y += 16; }
    // 이 항목을 묶는 쪽. 들어오는 관계의 출발 항목 이름을 종류와 함께 적는다
    var by = {};
    (inRel[item.id] || []).forEach(function (r) { (by[r.kind] = by[r.kind] || []).push(r); });
    Object.keys(by).sort(cmp).forEach(function (k) {
      var lab = (byId[by[k][0].from] || {}).kind || k;
      s.push({ type: 'text', x: IN, y: y + 13, text: lab, size: 11, fill: t.muted, item: item.id });
      var lw = textWidth(lab, 11) + 8;
      var f = chipFlow(t, by[k].map(function (r) { return relChip(r, 'from'); }), IN + lw, y, inner - lw, { item: item.id });
      f.shapes.forEach(function (x) { s.push(x); });
      y += f.h + 4;
    });
    (item.risks || []).slice(0, 2).forEach(function (r) {
      wrapClip(riskText(r), inner, 11, 2).forEach(function (l) {
        s.push({ type: 'text', x: IN, y: y + 12, text: l, size: 11, weight: 'bold', fill: riskColor(t, r.level), item: item.id });
        y += 15;
      });
    });
    function section(label, chips) {
      if (chips.length === 0) return;
      // 새로 든 카드는 카드 색이 이미 추가를 말하니 칩마다 + 를 다시 달지 않는다
      if (item.change === 'added') chips = chips.map(function (c) { return { text: c.text, change: null }; });
      y += 6;
      s.push({ type: 'line', x1: IN, y1: y, x2: CW - IN, y2: y, stroke: t.border, strokeWidth: 1 });
      y += 6;
      s.push({ type: 'text', x: IN, y: y + 11, text: label, size: 11, weight: 'bold', fill: t.muted, item: item.id });
      y += 16;
      var f = chipFlow(t, chips, IN, y, inner, { item: item.id });
      f.shapes.forEach(function (x) { s.push(x); });
      y += f.h;
    }
    var scalars = [];
    keysOf(item).forEach(function (k) {
      if (isList(item, k)) section(LABEL[k] || k, listDelta(item, k));
      else scalars.push(scalarChip(item, k));
    });
    var outBy = {};
    (outRel[item.id] || []).forEach(function (r) { (outBy[r.kind] = outBy[r.kind] || []).push(r); });
    Object.keys(outBy).sort(cmp).forEach(function (k) {
      section(LABEL[k] || k, outBy[k].map(function (r) { return relChip(r, 'to'); }));
    });
    section('설정', scalars);
    y += IN;
    var box = { type: 'rect', x: 0, y: 0, width: CW, height: y, rx: 6, fill: item.change ? cc.fill : t.background,
      stroke: risk ? riskColor(t, risk) : cc.stroke, strokeWidth: risk || item.change ? 1.5 : 1, item: item.id };
    if (item.affected && !item.change) box.dash = '4 3';
    return { h: y, shapes: [box].concat(s) };
  }
  function looseCard() {
    var s = [], y = IN, inner = CW - IN * 2;
    s.push({ type: 'text', x: IN, y: y + 13, text: '카드 밖 항목', size: 13, weight: 'bold', fill: t.text });
    y += 20;
    var f = chipFlow(t, loose.map(function (i) { return { text: i.kind + ' ' + i.name, change: i.change || null }; }), IN, y, inner, null);
    f.shapes.forEach(function (x) { s.push(x); });
    y += f.h + IN;
    return { h: y, shapes: [{ type: 'rect', x: 0, y: 0, width: CW, height: y, rx: 6, fill: t.background, stroke: t.border, strokeWidth: 1 }].concat(s) };
  }

  var built = cards.map(buildCard);
  if (loose.length > 0) built.push(looseCard());
  var colY = [];
  for (var c = 0; c < COLS; c++) colY.push(PAD);
  var body = [], dropped = 0;
  built.forEach(function (b) {
    var col = 0;
    for (var i = 1; i < COLS; i++) if (colY[i] < colY[col]) col = i;
    if (colY[col] + b.h > MAX_H) { dropped++; return; }
    var dx = PAD + col * (CW + GAP), dy = colY[col];
    b.shapes.forEach(function (sh) {
      var o = {};
      for (var k in sh) o[k] = sh[k];
      if ('x' in o) o.x += dx;
      if ('y' in o) o.y += dy;
      if ('x1' in o) { o.x1 += dx; o.x2 += dx; o.y1 += dy; o.y2 += dy; }
      body.push(o);
    });
    colY[col] += b.h + GAP;
  });
  var bottom = Math.max.apply(null, colY) - GAP;
  var notes = [];
  if (built.length === 0) notes.push(input.scope === 'review' ? '바뀐 항목이 없어요' : '그릴 항목이 없어요');
  if (dropped > 0) notes.push('카드 ' + dropped + '개는 그림이 너무 길어 그리지 않았어요');
  var foot = notes.map(function (n, i) { return { type: 'text', x: PAD, y: bottom + 24 + i * 20, text: n, size: 12, fill: t.muted }; });
  var footY = Math.max(bottom + notes.length * 20 + PAD, PAD + 60);
  var band = footerBand(t, input, W, footY, summaryParts(t, input, groupTotals(input.groups || [])));
  return { width: W, height: footY + FOOT_H, background: t.background, shapes: dotGrid(t, W, footY).concat(body, foot, band) };
}
`;
