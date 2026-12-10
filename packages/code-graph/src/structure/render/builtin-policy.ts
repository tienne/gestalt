import { RENDERER_TEXT_HELPERS } from './builtin-text.js';

/**
 * 정책 표. 런타임 보안 정책(Tetragon) 추출기에 쓴다. GitHub Next Projections의 정책 렌더러처럼 정책마다 절 하나에 표를 둔다.
 * - 절 머리에 정책 이름과 범위, 적용 대상을 적고 그 아래 열 머리(규칙, 효과, 조건, 변경)를 둔다
 * - 행은 정책이 거는 훅 하나다. 바뀐 행은 행 전체를 변경 색으로 칠하고 왼쪽에 `+ ~ -` 기호를 둔다
 * - 정책에 안 걸린 항목(워크로드)은 맨 아래 절에 이름, 속성, 걸린 정책으로 적는다
 * - 모양은 tetragon-policies 추출기가 정한다(policy, hook, workload, hooks, applies-to)
 */
export const STRUCTURE_POLICY_CODE =
  RENDERER_TEXT_HELPERS +
  String.raw`
function render(input) {
  var t = input.theme;
  var PAD = 24, W = 1080, MARK_W = 22, RULE_W = 300, EFFECT_W = 170, MATCH_W = 300, CELL = 10, GAP = 26, MAX_H = 5800;
  var NAME = 12, SUB = 11, LINE = 17;
  var SIGN = { added: '+', removed: '-', changed: '~', renamed: '~' };
  var byId = {};
  input.items.forEach(function (item) { byId[item.id] = item; });
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function attr(item, key) { return item.attributes ? item.attributes[key] : undefined; }
  function rank(item) { return topRisk(item.risks) ? 0 : item.change ? 1 : 2; }

  var hooksOf = {}, targetsOf = {}, appliedBy = {}, owned = {};
  input.relations.forEach(function (r) {
    if (!byId[r.from] || !byId[r.to]) return;
    if (r.kind === 'hooks') { (hooksOf[r.from] = hooksOf[r.from] || []).push(r); owned[r.to] = true; }
    if (r.kind === 'applies-to') {
      (targetsOf[r.from] = targetsOf[r.from] || []).push(r);
      (appliedBy[r.to] = appliedBy[r.to] || []).push(r);
    }
  });
  var policies = input.items.filter(function (i) { return i.kind === 'policy' || hooksOf[i.id]; });
  policies.sort(function (a, b) { return rank(a) - rank(b) || cmp(a.name, b.name); });
  var isPolicy = {};
  policies.forEach(function (p) { isPolicy[p.id] = true; });
  var rest = input.items.filter(function (i) { return !isPolicy[i.id] && !owned[i.id]; });
  rest.sort(function (a, b) { return rank(a) - rank(b) || cmp(a.kind, b.kind) || cmp(a.name, b.name); });

  var X_RULE = PAD + MARK_W, X_EFFECT = X_RULE + RULE_W, X_MATCH = X_EFFECT + EFFECT_W, X_CHANGE = X_MATCH + MATCH_W;
  var CHANGE_W = W - PAD - X_CHANGE;

  function changeLines(item) {
    var out = [];
    var st = statusOf(t, item.change, item.affected);
    if (item.change === 'changed' || item.change === 'renamed') {
      (item.fields || []).slice(0, 3).forEach(function (f) {
        wrapClip(fieldDelta(f), CHANGE_W - CELL * 2, SUB, 2).forEach(function (l) { out.push({ text: l, fill: t.changed }); });
      });
    } else if (st) {
      out.push({ text: st.text, fill: st.fill, weight: 'bold' });
    }
    (item.risks || []).slice(0, 2).forEach(function (r) {
      wrapClip(r.reason || r.rule, CHANGE_W - CELL * 2, SUB, 2).forEach(function (l) { out.push({ text: l, fill: riskColor(t, r.level), weight: 'bold' }); });
    });
    return out;
  }
  function textCell(lines, x, y, ref) {
    return lines.map(function (l, i) {
      var s = { type: 'text', x: x, y: y + 14 + i * LINE, text: l.text, size: l.size || SUB, fill: l.fill || t.text, item: ref };
      if (l.weight) s.weight = l.weight;
      if (l.font) s.font = l.font;
      if (l.strike) s.strike = true;
      return s;
    });
  }
  // 행 하나를 그린다. 칸마다 높이를 재서 가장 높은 칸에 맞춘다
  function row(shapes, item, cells, y) {
    var parts = [];
    var h = 0;
    cells.forEach(function (c) {
      if (c.chips) {
        var f = chipFlow(t, c.chips, c.x + CELL, y + 6, c.w - CELL * 2, { item: item.id });
        parts.push(f.shapes);
        h = Math.max(h, f.h + 12);
      } else {
        parts.push(textCell(c.lines, c.x + CELL, y, item.id));
        h = Math.max(h, c.lines.length * LINE + 8);
      }
    });
    h = Math.max(h, 30);
    var col = item.change ? changeColors(t, item.change) : null;
    var risk = topRisk(item.risks);
    if (col) shapes.push({ type: 'rect', x: PAD, y: y, width: W - PAD * 2, height: h, fill: col.fill, item: item.id });
    if (risk || col) shapes.push({ type: 'rect', x: PAD, y: y, width: 3, height: h, fill: risk ? riskColor(t, risk) : col.stroke, item: item.id });
    if (item.change) shapes.push({ type: 'text', x: PAD + 9, y: y + 19, text: SIGN[item.change], size: 14, weight: 'bold', font: 'mono', fill: col.text, item: item.id });
    parts.forEach(function (p) { p.forEach(function (s) { shapes.push(s); }); });
    shapes.push({ type: 'line', x1: PAD, y1: y + h, x2: W - PAD, y2: y + h, stroke: t.border, strokeWidth: 1 });
    return h;
  }
  function nameLines(item, sub) {
    var name = item.change === 'renamed' && item.previousName ? item.previousName + ' → ' + item.name : item.name;
    var out = wrapClip(name, RULE_W - CELL * 2, NAME, 2, 'mono').map(function (l) {
      return { text: l, size: NAME, font: 'mono', weight: 'bold', fill: item.change ? changeColors(t, item.change).text : t.text, strike: item.change === 'removed' };
    });
    if (sub) out.push({ text: clip(sub, RULE_W - CELL * 2, SUB), fill: t.muted });
    return out;
  }
  function colHead(shapes, names, y) {
    names.forEach(function (n) { shapes.push({ type: 'text', x: n[1] + CELL, y: y + 14, text: n[0], size: SUB, weight: 'bold', fill: t.muted }); });
    shapes.push({ type: 'line', x1: PAD, y1: y + 22, x2: W - PAD, y2: y + 22, stroke: t.line, strokeWidth: 1.5 });
    return 22;
  }
  function sectionHead(shapes, item, y, lines, chips) {
    var st = statusOf(t, item.change, item.affected);
    var title = { type: 'text', x: PAD, y: y + 18, text: clip(item.name, W - PAD * 2 - 160, 15, 'mono'), size: 15, weight: 'bold', font: 'mono', fill: item.change ? changeColors(t, item.change).text : t.text, item: item.id };
    if (item.change === 'removed') title.strike = true;
    shapes.push(title);
    var cx = PAD + textWidth(title.text, 15, 'mono') + 12;
    if (st) {
      shapes.push({ type: 'text', x: cx, y: y + 17, text: st.text, size: SUB + 1, weight: 'bold', fill: st.fill, item: item.id });
      cx += textWidth(st.text, SUB + 1) + 10;
    }
    var risk = topRisk(item.risks);
    if (risk) shapes.push({ type: 'text', x: cx, y: y + 17, text: '위험 ' + RISK_NAME[risk], size: SUB + 1, weight: 'bold', fill: riskColor(t, risk), item: item.id });
    var hy = y + 26;
    lines.forEach(function (l) {
      shapes.push({ type: 'text', x: PAD, y: hy + 13, text: clip(l.text, W - PAD * 2, SUB), size: SUB, fill: l.fill || t.muted, item: item.id });
      hy += LINE;
    });
    if (chips && chips.length > 0) {
      shapes.push({ type: 'text', x: PAD, y: hy + 13, text: '적용 대상', size: SUB, weight: 'bold', fill: t.muted, item: item.id });
      var f = chipFlow(t, chips, PAD + 64, hy, W - PAD * 2 - 64, { item: item.id });
      f.shapes.forEach(function (s) { shapes.push(s); });
      hy += f.h + 6;
    }
    return hy - y + 6;
  }
  function settings(item, skip) {
    var out = [];
    Object.keys(item.attributes || {}).sort(cmp).forEach(function (k) {
      if (skip.indexOf(k) >= 0) return;
      var v = attr(item, k);
      out.push(k + ' ' + (Array.isArray(v) ? v.map(show).join(', ') : show(v)));
    });
    return out.join('   ');
  }
  function relChips(rels, end) {
    return rels.map(function (r) {
      var other = byId[r[end]];
      return { text: other ? (end === 'to' && attr(other, 'namespace') ? attr(other, 'namespace') + '/' : '') + other.name : r[end], change: r.change || null };
    });
  }

  var sections = [];
  policies.forEach(function (p) {
    sections.push(function (shapes, y) {
      var h = sectionHead(shapes, p, y, [{ text: [p.path, settings(p, [])].filter(function (x) { return !!x; }).join('   ') }], relChips(targetsOf[p.id] || [], 'to'));
      if (p.change === 'changed') {
        changeLines(p).forEach(function (l) {
          shapes.push({ type: 'text', x: PAD, y: y + h + 12, text: clip(l.text, W - PAD * 2, SUB), size: SUB, weight: 'bold', fill: l.fill, item: p.id });
          h += LINE;
        });
      }
      h += colHead(shapes, [['규칙', X_RULE], ['효과', X_EFFECT], ['조건', X_MATCH], ['변경', X_CHANGE]], y + h);
      var hooks = (hooksOf[p.id] || []).map(function (r) { return byId[r.to]; });
      hooks.sort(function (a, b) { return rank(a) - rank(b) || cmp(a.name, b.name); });
      if (hooks.length === 0) {
        shapes.push({ type: 'text', x: X_RULE + CELL, y: y + h + 20, text: '그린 훅이 없어요', size: SUB, fill: t.muted, item: p.id });
        h += 30;
      }
      hooks.forEach(function (hk) {
        var effect = listDelta(hk, 'actions');
        if (effect.length === 0) effect = [{ text: attr(hk, 'enforce') ? 'enforce' : 'observe', change: null }];
        var match = listDelta(hk, 'selectors').concat(listDelta(hk, 'args').map(function (c) { return { text: 'arg ' + c.text, change: c.change }; }));
        var sub = [attr(hk, 'type'), attr(hk, 'syscall') ? 'syscall' : ''].filter(function (x) { return !!x; }).join(' ');
        h += row(shapes, hk, [
          { x: X_RULE, w: RULE_W, lines: nameLines(hk, sub) },
          { x: X_EFFECT, w: EFFECT_W, chips: effect },
          { x: X_MATCH, w: MATCH_W, chips: match },
          { x: X_CHANGE, w: CHANGE_W, lines: changeLines(hk) },
        ], y + h);
      });
      return h;
    });
  });
  if (rest.length > 0) {
    sections.push(function (shapes, y) {
      shapes.push({ type: 'text', x: PAD, y: y + 18, text: '정책 밖 항목', size: 15, weight: 'bold', fill: t.text });
      var h = 30;
      h += colHead(shapes, [['이름', X_RULE], ['속성', X_EFFECT], ['걸린 정책', X_MATCH], ['변경', X_CHANGE]], y + h);
      rest.forEach(function (it) {
        h += row(shapes, it, [
          { x: X_RULE, w: RULE_W, lines: nameLines(it, it.kind) },
          { x: X_EFFECT, w: EFFECT_W, lines: wrapClip(settings(it, []), EFFECT_W - CELL * 2, SUB, 3).map(function (l) { return { text: l, fill: t.muted }; }) },
          { x: X_MATCH, w: MATCH_W, chips: relChips(appliedBy[it.id] || [], 'from') },
          { x: X_CHANGE, w: CHANGE_W, lines: changeLines(it) },
        ], y + h);
      });
      return h;
    });
  }

  var body = [], y = PAD, dropped = 0;
  sections.forEach(function (draw) {
    var part = [];
    var h = draw(part, y);
    if (y + h > MAX_H) { dropped++; return; }
    part.forEach(function (s) { body.push(s); });
    y += h + GAP;
  });
  var bottom = y - GAP;
  var notes = [];
  if (sections.length === 0) notes.push(input.scope === 'review' ? '바뀐 항목이 없어요' : '그릴 항목이 없어요');
  if (dropped > 0) notes.push('절 ' + dropped + '개는 그림이 너무 길어 그리지 않았어요');
  var foot = notes.map(function (n, i) { return { type: 'text', x: PAD, y: bottom + 24 + i * 20, text: n, size: 12, fill: t.muted }; });
  var footY = Math.max(bottom + notes.length * 20 + PAD, PAD + 60);
  var band = footerBand(t, input, W, footY, summaryParts(t, input, groupTotals(input.groups || [])));
  return { width: W, height: footY + FOOT_H, background: t.background, shapes: dotGrid(t, W, footY).concat(body, foot, band) };
}
`;
