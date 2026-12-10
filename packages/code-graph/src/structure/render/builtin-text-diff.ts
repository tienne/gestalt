import { RENDERER_TEXT_HELPERS } from './builtin-text.js';

/**
 * 텍스트 diff. 명령 출력처럼 여러 줄 글자가 속성인 추출기에 쓴다. GitHub Next Projections의 명령 출력 렌더러처럼 줄 단위로 비교한다.
 * - 항목마다 `$ 명령` 머리를 두고 그 아래 출력을 줄 번호와 함께 적는다
 * - 앞뒤 같은 줄을 떼어 낸 가운데를 줄 단위 최장 공통 부분열로 비교한다. 너무 길면 지운 줄 다음에 든 줄을 통째로 적는다
 * - 리뷰 범위에서는 바뀐 덩어리마다 앞뒤 두 줄만 남기고 나머지는 접는다
 */
export const STRUCTURE_TEXT_DIFF_CODE =
  RENDERER_TEXT_HELPERS +
  String.raw`
function render(input) {
  var t = input.theme;
  var PAD = 24, W = 1080, LINE = 16, NO_W = 34, CTX = 2, PLAIN_MAX = 40, LCS_MAX = 400, MAX_H = 5800, GAP = 22;
  var TEXT_KEYS = ['output', 'stdout', 'stderr', 'text', 'content'];
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function rank(item) { return topRisk(item.risks) ? 0 : item.change ? 1 : 2; }
  function lines(v) { return typeof v === 'string' ? v.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n') : []; }

  // 줄 비교. 결과는 {op: ' '|'+'|'-', text, a, b} 목록이고 a, b는 앞뒤 줄 번호다
  function diffLines(A, B) {
    var head = 0;
    while (head < A.length && head < B.length && A[head] === B[head]) head++;
    var tail = 0;
    while (tail < A.length - head && tail < B.length - head && A[A.length - 1 - tail] === B[B.length - 1 - tail]) tail++;
    var a = A.slice(head, A.length - tail), b = B.slice(head, B.length - tail);
    var out = [], i, j;
    for (i = 0; i < head; i++) out.push({ op: ' ', text: A[i], a: i + 1, b: i + 1 });
    var mid = [];
    if (a.length > LCS_MAX || b.length > LCS_MAX || a.length * b.length > LCS_MAX * LCS_MAX / 4) {
      a.forEach(function (x) { mid.push({ op: '-', text: x }); });
      b.forEach(function (x) { mid.push({ op: '+', text: x }); });
    } else {
      var L = [];
      for (i = 0; i <= a.length; i++) { L.push([]); for (j = 0; j <= b.length; j++) L[i].push(0); }
      for (i = a.length - 1; i >= 0; i--) for (j = b.length - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
      i = 0; j = 0;
      while (i < a.length || j < b.length) {
        if (i < a.length && j < b.length && a[i] === b[j]) { mid.push({ op: ' ', text: a[i] }); i++; j++; }
        else if (i < a.length && (j >= b.length || L[i + 1][j] >= L[i][j + 1])) { mid.push({ op: '-', text: a[i] }); i++; }
        else { mid.push({ op: '+', text: b[j] }); j++; }
      }
    }
    var na = head, nb = head;
    mid.forEach(function (m) {
      if (m.op !== '+') na++;
      if (m.op !== '-') nb++;
      out.push({ op: m.op, text: m.text, a: m.op !== '+' ? na : 0, b: m.op !== '-' ? nb : 0 });
    });
    for (i = 0; i < tail; i++) { na++; nb++; out.push({ op: ' ', text: A[na - 1], a: na, b: nb }); }
    return out;
  }
  // 리뷰 범위에서 바뀐 줄 앞뒤 CTX 줄만 남긴다. 접은 자리는 {fold: n}이다
  function hunks(rows) {
    var keep = rows.map(function () { return false; });
    rows.forEach(function (r, i) {
      if (r.op === ' ') return;
      for (var k = Math.max(0, i - CTX); k <= Math.min(rows.length - 1, i + CTX); k++) keep[k] = true;
    });
    var out = [], skip = 0;
    rows.forEach(function (r, i) {
      if (keep[i]) { if (skip) out.push({ fold: skip }); skip = 0; out.push(r); } else skip++;
    });
    if (skip) out.push({ fold: skip });
    return out;
  }

  var items = input.items.slice().sort(function (a, b) { return rank(a) - rank(b) || cmp(a.name, b.name); });
  var shapes = [], y = PAD, dropped = 0;
  items.forEach(function (it) {
    var part = [], top = y;
    var cc = changeColors(t, it.change, it.affected), risk = topRisk(it.risks), st = statusOf(t, it.change, it.affected);
    var attrs = it.attributes || {};
    var argv = Array.isArray(attrs.argv) ? attrs.argv.map(show).join(' ') : it.name;
    var head = { type: 'text', x: PAD, y: y + 14, text: clip('$ ' + argv, W - PAD * 2 - 160, 13, 'mono'), size: 13, weight: 'bold', font: 'mono', fill: it.change ? cc.text : t.text, item: it.id };
    if (it.change === 'removed') head.strike = true;
    part.push(head);
    var tag = st ? st.text : '';
    if (risk) tag = (tag ? tag + '  ' : '') + '위험 ' + RISK_NAME[risk];
    if (tag) part.push({ type: 'text', x: W - PAD, y: y + 14, text: tag, size: 11, weight: 'bold', fill: risk ? riskColor(t, risk) : st.fill, anchor: 'end', item: it.id });
    y += 22;
    var textKey = TEXT_KEYS.filter(function (k) { return typeof attrs[k] === 'string' || fieldOf(it, k); })[0];
    // 글자 속성 밖의 변경과 위험 이유는 머리 아래 한 줄씩 적는다
    var notes = [];
    if (it.change === 'renamed' && it.previousName) notes.push({ text: '이름 ' + it.previousName + ' → ' + it.name, fill: t.changed });
    (it.fields || []).forEach(function (f) {
      if (f.field === 'attributes.' + textKey) return;
      if (f.field === 'attributes.argv' && Array.isArray(f.before)) notes.push({ text: '이전 명령  $ ' + f.before.map(show).join(' '), fill: t.changed });
      else notes.push({ text: fieldDelta(f), fill: t.changed });
    });
    (it.risks || []).slice(0, 2).forEach(function (r) { notes.push({ text: riskText(r), fill: riskColor(t, r.level) }); });
    notes.forEach(function (n) {
      part.push({ type: 'text', x: PAD, y: y + 12, text: clip(n.text, W - PAD * 2, 11), size: 11, weight: 'bold', fill: n.fill, item: it.id });
      y += 16;
    });
    if (textKey) {
      var f = fieldOf(it, textKey), now = attrs[textKey];
      var before = f ? f.before : it.change === 'added' ? undefined : now;
      var after = f ? f.after : it.change === 'removed' ? undefined : now;
      var rows = diffLines(lines(before), lines(after));
      var changed = rows.some(function (r) { return r.op !== ' '; });
      var shown = changed && input.scope === 'review' ? hunks(rows) : rows;
      var more = 0;
      if (!changed && shown.length > PLAIN_MAX) { more = shown.length - PLAIN_MAX; shown = shown.slice(0, PLAIN_MAX); }
      var boxY = y + 4, ly = boxY + 6;
      var TX = PAD + NO_W * 2 + 22;
      var body = [];
      shown.forEach(function (r) {
        if (r.fold) {
          body.push({ type: 'text', x: TX, y: ly + 12, text: '… 같은 줄 ' + r.fold + '개', size: 11, fill: t.muted, item: it.id });
          ly += LINE;
          return;
        }
        var bg = r.op === '+' ? t.addedBg : r.op === '-' ? t.removedBg : '';
        var fg = r.op === '+' ? t.added : r.op === '-' ? t.removed : t.text;
        if (bg) body.push({ type: 'rect', x: PAD + 1, y: ly, width: W - PAD * 2 - 2, height: LINE, fill: bg, item: it.id });
        if (r.a) body.push({ type: 'text', x: PAD + NO_W - 6, y: ly + 12, text: String(r.a), size: 10, font: 'mono', fill: t.muted, anchor: 'end' });
        if (r.b) body.push({ type: 'text', x: PAD + NO_W * 2 - 6, y: ly + 12, text: String(r.b), size: 10, font: 'mono', fill: t.muted, anchor: 'end' });
        if (r.op !== ' ') body.push({ type: 'text', x: PAD + NO_W * 2 + 6, y: ly + 12, text: r.op, size: 11, weight: 'bold', font: 'mono', fill: fg });
        body.push({ type: 'text', x: TX, y: ly + 12, text: clip(r.text, W - PAD - 10 - TX, 11, 'mono'), size: 11, font: 'mono', fill: fg, item: it.id });
        ly += LINE;
      });
      if (shown.length === 0) {
        body.push({ type: 'text', x: TX, y: ly + 12, text: '출력 없음', size: 11, fill: t.muted, item: it.id });
        ly += LINE;
      }
      if (more) { body.push({ type: 'text', x: TX, y: ly + 12, text: '… ' + more + '줄 더 있어요', size: 11, fill: t.muted, item: it.id }); ly += LINE; }
      ly += 6;
      part.push({ type: 'rect', x: PAD, y: boxY, width: W - PAD * 2, height: ly - boxY, rx: 5, fill: t.surface, stroke: risk ? riskColor(t, risk) : it.change ? cc.stroke : t.border, strokeWidth: 1, item: it.id });
      part.push({ type: 'line', x1: PAD + NO_W * 2 + 2, y1: boxY, x2: PAD + NO_W * 2 + 2, y2: ly, stroke: t.border, strokeWidth: 1 });
      body.forEach(function (s) { part.push(s); });
      y = ly;
    }
    if (y > MAX_H) { dropped++; y = top; return; }
    part.forEach(function (s) { shapes.push(s); });
    y += GAP;
  });
  var bottom = y - GAP;
  var msgs = [];
  if (items.length === 0) msgs.push(input.scope === 'review' ? '바뀐 항목이 없어요' : '그릴 항목이 없어요');
  if (dropped > 0) msgs.push('항목 ' + dropped + '개는 그림이 너무 길어 그리지 않았어요');
  var foot = msgs.map(function (n, i) { return { type: 'text', x: PAD, y: bottom + 24 + i * 20, text: n, size: 12, fill: t.muted }; });
  var footY = Math.max(bottom + msgs.length * 20 + PAD, PAD + 60);
  var band = footerBand(t, input, W, footY, summaryParts(t, input, groupTotals(input.groups || [])));
  return { width: W, height: footY + FOOT_H, background: t.background, shapes: dotGrid(t, W, footY).concat(shapes, foot, band) };
}
`;
