import { RENDERER_TEXT_HELPERS } from './builtin-text.js';

/**
 * 가로 막대. 항목마다 숫자 속성을 세는 추출기(코드 통계)에 쓴다. GitHub Next Projections의 언어 통계처럼 큰 값부터 막대를 세운다.
 * - 기준 값은 code, 없으면 lines, 그것도 없으면 처음 나온 숫자 속성이다
 * - 바뀐 항목은 이전 값을 점선 윤곽으로, 지금 값을 채운 막대로 겹쳐 그리고 차이를 적는다
 * - 막대 아래에 파일, 주석, 빈 줄, 테스트 숫자를 적는다
 */
export const STRUCTURE_BARS_CODE =
  RENDERER_TEXT_HELPERS +
  String.raw`
function render(input) {
  var t = input.theme;
  var PAD = 24, W = 1080, NAME_W = 200, VAL_W = 150, ROW = 46, BAR_H = 16, MAX_H = 5800;
  var BW = W - PAD * 2 - NAME_W - VAL_W;
  var LABEL = { code: '코드 줄', lines: '줄', bytes: '바이트', files: '파일', comment: '주석', blank: '빈 줄', testCode: '테스트 코드 줄', testFiles: '테스트 파일' };
  var SIDE = ['files', 'comment', 'blank', 'testCode'];
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : undefined; }
  // 속성 값의 앞뒤. 바뀌지 않았으면 둘이 같다
  function pair(item, key) {
    var f = fieldOf(item, key), now = num(item.attributes ? item.attributes[key] : undefined);
    if (f) return { before: num(f.before), after: num(f.after) };
    if (item.change === 'added') return { before: undefined, after: now };
    if (item.change === 'removed') return { before: now, after: undefined };
    return { before: now, after: now };
  }
  function has(key) { return input.items.some(function (i) { var p = pair(i, key); return (p.before || 0) > 0 || (p.after || 0) > 0; }); }
  var metric = has('code') ? 'code' : has('lines') ? 'lines' : '';
  if (!metric) {
    input.items.some(function (i) {
      return Object.keys(i.attributes || {}).sort(cmp).some(function (k) { if (num(i.attributes[k]) !== undefined) { metric = k; return true; } return false; });
    });
  }
  function fmt(n) {
    var s = String(Math.round(n)), out = '';
    for (var i = 0; i < s.length; i++) { if (i > 0 && (s.length - i) % 3 === 0 && s[i - 1] !== '-') out += ','; out += s[i]; }
    return out;
  }
  function signed(n) { return (n > 0 ? '+' : n < 0 ? '-' : '±') + fmt(Math.abs(n)); }

  var rows = input.items.map(function (i) {
    var p = metric ? pair(i, metric) : { before: undefined, after: undefined };
    return { item: i, before: p.before, after: p.after, key: p.after !== undefined ? p.after : p.before || 0 };
  });
  rows.sort(function (a, b) { return b.key - a.key || cmp(a.item.name, b.item.name); });
  var max = 0, totalB = 0, totalA = 0;
  rows.forEach(function (r) {
    max = Math.max(max, r.before || 0, r.after || 0);
    totalB += r.before || 0; totalA += r.after || 0;
  });
  function len(v) { return max > 0 && v ? Math.max(2, (v / max) * BW) : 0; }

  var shapes = [], y = PAD;
  var head = (LABEL[metric] || metric || '값') + ' 기준';
  shapes.push({ type: 'text', x: PAD, y: y + 14, text: head, size: 14, weight: 'bold', fill: t.text });
  // 리뷰 범위는 바뀐 항목만 실으니 합계 대신 바뀐 몫의 합만 적는다
  var total = input.scope === 'review' ? '합계 변화 ' + signed(totalA - totalB)
    : totalA !== totalB ? '합계 ' + fmt(totalB) + ' → ' + fmt(totalA) + ' (' + signed(totalA - totalB) + ')' : '합계 ' + fmt(totalA);
  shapes.push({ type: 'text', x: W - PAD, y: y + 14, text: total, size: 12, weight: 'bold', fill: totalA !== totalB ? t.changed : t.muted, anchor: 'end' });
  y += 26;
  shapes.push({ type: 'line', x1: PAD, y1: y, x2: W - PAD, y2: y, stroke: t.line, strokeWidth: 1.5 });
  y += 10;
  var dropped = 0;
  rows.forEach(function (r) {
    var it = r.item;
    if (y + ROW > MAX_H) { dropped++; return; }
    var cc = changeColors(t, it.change, it.affected), risk = topRisk(it.risks);
    var nm = { type: 'text', x: PAD, y: y + 13, text: clip(it.name, NAME_W - 12, 12, 'mono'), size: 12, weight: 'bold', font: 'mono', fill: it.change ? cc.text : t.text, item: it.id };
    if (it.change === 'removed') nm.strike = true;
    shapes.push(nm);
    var st = statusOf(t, it.change, it.affected);
    var tag = st ? st.text : '';
    if (risk) tag = (tag ? tag + '  ' : '') + '위험 ' + RISK_NAME[risk];
    if (tag) shapes.push({ type: 'text', x: PAD, y: y + 30, text: tag, size: 11, weight: 'bold', fill: risk ? riskColor(t, risk) : st.fill, item: it.id });
    var bx = PAD + NAME_W, by = y + 2;
    // 두 값이 겹치는 몫은 회색으로 깔고 늘어난 몫은 추가 색으로 채운다. 줄어든 몫은 점선 윤곽만 남긴다
    var b = r.before || 0, a = r.after || 0, low = Math.min(b, a);
    if (it.change === 'added') { if (a > 0) shapes.push({ type: 'rect', x: bx, y: by, width: len(a), height: BAR_H, rx: 3, fill: t.added, item: it.id }); }
    else if (it.change === 'removed') { if (b > 0) shapes.push({ type: 'rect', x: bx, y: by, width: len(b), height: BAR_H, rx: 3, fill: t.removedBg, stroke: t.removed, strokeWidth: 1.2, dash: '4 3', item: it.id }); }
    else {
      if (low > 0) shapes.push({ type: 'rect', x: bx, y: by, width: len(low), height: BAR_H, rx: 3, fill: t.line, item: it.id });
      if (a > b) shapes.push({ type: 'rect', x: bx + len(b), y: by, width: len(a) - len(b), height: BAR_H, rx: 3, fill: t.added, item: it.id });
      if (b > a) shapes.push({ type: 'rect', x: bx + len(a), y: by, width: len(b) - len(a), height: BAR_H, rx: 3, fill: t.removedBg, stroke: t.removed, strokeWidth: 1.2, dash: '4 3', item: it.id });
    }
    var vx = PAD + NAME_W + BW + 12;
    var cur = r.after !== undefined ? r.after : r.before;
    var vt = { type: 'text', x: vx, y: y + 14, text: fmt(cur || 0), size: 12, weight: 'bold', font: 'mono', fill: t.text, item: it.id };
    if (it.change === 'removed') { vt.strike = true; vt.fill = t.removed; }
    shapes.push(vt);
    if (r.before !== undefined && r.after !== undefined && r.before !== r.after) {
      var d = r.after - r.before;
      shapes.push({ type: 'text', x: vx + textWidth(vt.text, 12, 'mono') + 8, y: y + 14, text: signed(d), size: 12, weight: 'bold', font: 'mono', fill: d > 0 ? t.added : t.removed, item: it.id });
    }
    // 막대 아래 보조 숫자. 바뀐 값은 앞뒤를 같이 적는다
    var side = [];
    SIDE.concat(metric === 'lines' ? [] : ['lines']).forEach(function (k) {
      if (k === metric) return;
      var p = pair(it, k);
      if (p.before === undefined && p.after === undefined) return;
      if (p.before !== undefined && p.after !== undefined && p.before !== p.after) side.push({ text: (LABEL[k] || k) + ' ' + fmt(p.before) + '→' + fmt(p.after), fill: t.changed });
      else if ((p.after !== undefined ? p.after : p.before) > 0) side.push({ text: (LABEL[k] || k) + ' ' + fmt(p.after !== undefined ? p.after : p.before), fill: t.muted });
    });
    var sx = bx;
    side.forEach(function (s) {
      var w = textWidth(s.text, 11);
      if (sx + w > bx + BW) return;
      shapes.push({ type: 'text', x: sx, y: y + 32, text: s.text, size: 11, fill: s.fill, item: it.id });
      sx += w + 14;
    });
    if (risk) {
      var rr = (it.risks || []).filter(function (x) { return x.level === risk; })[0];
      if (rr && sx < bx + BW - 80) shapes.push({ type: 'text', x: sx, y: y + 32, text: clip(rr.reason || rr.rule, bx + BW - sx, 11), size: 11, weight: 'bold', fill: riskColor(t, risk), item: it.id });
    }
    y += ROW;
  });
  var notes = [];
  if (rows.length === 0) notes.push(input.scope === 'review' ? '바뀐 항목이 없어요' : '그릴 항목이 없어요');
  else if (!metric) notes.push('막대로 그릴 숫자 속성이 없어요');
  if (dropped > 0) notes.push('항목 ' + dropped + '개는 그림이 너무 길어 그리지 않았어요');
  var foot = notes.map(function (n, i) { return { type: 'text', x: PAD, y: y + 18 + i * 20, text: n, size: 12, fill: t.muted }; });
  var footY = y + notes.length * 20 + PAD;
  var band = footerBand(t, input, W, footY, summaryParts(t, input, groupTotals(input.groups || [])));
  return { width: W, height: footY + FOOT_H, background: t.background, shapes: dotGrid(t, W, footY).concat(shapes, foot, band) };
}
`;
