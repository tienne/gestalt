import { RENDERER_TEXT_HELPERS } from './builtin-text.js';

/**
 * 공개 API 리뷰 그림. GitHub Next Projections의 API 렌더러처럼 심볼마다 시그니처 전후를 줄로 보여 준다.
 * - 맨 위에 위험 규칙에 걸린 변경을 등급 순으로 모으고 규칙의 이유를 적는다
 * - 묶음(진입점, 도구)마다 절 하나. 바뀐 심볼은 `- 전`, `+ 후` 줄로, 영향 받은 심볼은 이유가 된 관계로 적는다
 * - 시그니처가 없는 항목은 바뀐 속성을 `이름 전 → 후`로 적는다
 */
export const STRUCTURE_API_CODE =
  RENDERER_TEXT_HELPERS +
  String.raw`
function render(input) {
  var t = input.theme;
  var PAD = 24, W = 860, GAP = 18, ROW_GAP = 6, INDENT = 16, MAX_H = 5800, REPS = 4, SIG_LINES = 4, RISK_ROWS = 8;
  var TITLE = 17, HEAD = 14, NAME = 13, CODE = 12, SUB = 11;
  var MARK = { added: '+', removed: '-', changed: '~', renamed: '~' };
  var RANK = { removed: 0, renamed: 1, changed: 2, added: 3 };
  var byId = {};
  input.items.forEach(function (item) { byId[item.id] = item; });
  var groups = input.groups || [];

  function nameOf(id) { return byId[id] ? byId[id].name : id; }
  function rank(item) {
    var r = topRisk(item.risks);
    if (r) return -RISK_RANK[r];
    if (item.change) return RANK[item.change];
    return item.affected ? 4 : 5;
  }
  function fieldOf(item, name) {
    var hit = null;
    (item.fields || []).forEach(function (f) { if (f.field === name) hit = f; });
    return hit;
  }
  function short(field) { return field.replace('attributes.', ''); }
  function strip(name, head) {
    if (head && name.length > head.length && name.indexOf(head) === 0 && '#./:'.indexOf(name[head.length]) >= 0) {
      return name.slice(head.length + 1);
    }
    return null;
  }
  // 묶음 안에서는 부모나 묶음 이름을 떼고 적는다. 위험 목록은 맥락이 없어 전체 이름을 쓴다
  function nameIn(item, g) {
    var parent = item.parent && !g.collapsed ? byId[item.parent] : null;
    return (parent && strip(item.name, parent.name)) || (g.basis === 'item' && strip(item.name, g.name)) || item.name;
  }

  // 항목 하나가 그릴 줄. 줄마다 글자, 크기, 색, 바탕색이 있다
  function rowLines(item, g, width) {
    var out = [];
    function push(text, size, fill, bg, weight, max) {
      wrapClip(text, width - (bg ? 12 : 0), size, max || 2).forEach(function (line) {
        out.push({ text: line, size: size, fill: fill, bg: bg, weight: weight });
      });
    }
    var label = (item.change ? MARK[item.change] + ' ' : '') + nameIn(item, g);
    if (item.change === 'renamed' && item.previousName) label = '~ ' + item.previousName + ' → ' + nameIn(item, g);
    push(label, NAME, changeColors(t, item.change, item.affected).text, '', 'bold', 3);
    var meta = [item.kind];
    if (item.affected && !item.change) meta.push('영향');
    var links = item.links || [];
    if (links.length > 0 && !item.change) {
      var l = links[0];
      meta.push((l.change ? MARK[l.change] + ' ' : '') + l.relation + (l.direction === 'out' ? ' → ' : ' ← ') + nameOf(l.item) + (links.length > 1 ? ' 외 ' + (links.length - 1) : ''));
    }
    push(meta.join(' · '), SUB, t.muted, '', 'normal', 2);
    var sig = fieldOf(item, 'attributes.signature');
    if (sig) {
      if (sig.before !== undefined) push('- ' + show(sig.before), CODE, t.removed, t.removedBg, 'normal', SIG_LINES);
      if (sig.after !== undefined) push('+ ' + show(sig.after), CODE, t.added, t.addedBg, 'normal', SIG_LINES);
    }
    var rest = (item.fields || []).filter(function (f) { return f.field !== 'attributes.signature'; });
    // 추가와 삭제는 속성 전부가 실려 오므로 시그니처가 있으면 나머지는 접는다
    if (!(sig && (item.change === 'added' || item.change === 'removed'))) {
      rest.slice(0, 3).forEach(function (f) {
        var text = short(f.field) + ' ';
        if (item.change === 'added') text += show(f.after);
        else if (item.change === 'removed') text += show(f.before);
        else text += delta(f.before, f.after);
        push(text, CODE, t.text, t.surface, 'normal', 2);
      });
      if (rest.length > 3) push('속성 ' + (rest.length - 3) + '개 더 바뀜', SUB, t.muted, '', 'normal', 1);
    }
    (item.risks || []).slice(0, 2).forEach(function (r) {
      push(riskText(r), SUB, riskColor(t, r.level), '', 'bold', 2);
    });
    return out;
  }

  function linesHeight(lines) {
    var h = 0;
    lines.forEach(function (l) { h += l.size + (l.bg ? 8 : 5); });
    return h;
  }

  function drawRow(shapes, item, g, x, y, width) {
    var lines = rowLines(item, g, width - 20);
    var h = linesHeight(lines) + 12;
    var c = changeColors(t, item.change, item.affected);
    var rect = { type: 'rect', x: x, y: y, width: width, height: h, rx: 5, fill: t.background, stroke: item.change || item.affected ? c.stroke : t.border, strokeWidth: 1, item: item.id };
    if (item.affected && !item.change) rect.dash = '4 3';
    if (item.change === 'removed') rect.dash = '2 2';
    shapes.push(rect);
    var bar = topRisk(item.risks);
    if (bar || item.change) {
      shapes.push({ type: 'rect', x: x, y: y, width: 4, height: h, rx: 2, fill: bar ? riskColor(t, bar) : c.stroke, item: item.id });
    }
    var cy = y + 8;
    lines.forEach(function (l) {
      if (l.bg) {
        shapes.push({ type: 'rect', x: x + 12, y: cy, width: width - 22, height: l.size + 6, rx: 3, fill: l.bg, item: item.id });
        shapes.push({ type: 'text', x: x + 18, y: cy + l.size + 1, text: l.text, size: l.size, fill: l.fill, item: item.id });
        cy += l.size + 8;
      } else {
        var s = { type: 'text', x: x + 12, y: cy + l.size, text: l.text, size: l.size, fill: l.fill, item: item.id };
        if (l.weight === 'bold') s.weight = 'bold';
        shapes.push(s);
        cy += l.size + 5;
      }
    });
    return h;
  }

  var title = [{ type: 'text', x: PAD, y: PAD + TITLE, text: clip(input.title, W - PAD * 2, TITLE), size: TITLE, weight: 'bold', fill: t.text }];
  var body = [];
  var y = PAD + TITLE + 40;

  // 위험 변경 모음. 항목은 누르면 아래 절의 같은 항목과 같이 골라진다
  var risky = [];
  input.items.forEach(function (i) { if (i.risks && i.risks.length > 0) risky.push({ id: i.id, name: i.name, risks: i.risks, item: true }); });
  (input.relations || []).forEach(function (r) {
    if (r.risks && r.risks.length > 0) risky.push({ id: r.id, name: r.kind + ' ' + nameOf(r.from) + ' → ' + nameOf(r.to), risks: r.risks, item: false });
  });
  risky.sort(function (a, b) { return RISK_RANK[topRisk(b.risks)] - RISK_RANK[topRisk(a.risks)] || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); });
  if (risky.length > 0) {
    body.push({ type: 'text', x: PAD, y: y + HEAD, text: '위험 변경 ' + risky.length + '개', size: HEAD, weight: 'bold', fill: t.text });
    y += HEAD + 10;
    risky.slice(0, RISK_ROWS).forEach(function (r) {
      var top = r.risks[0], color = riskColor(t, top.level);
      var badge = '위험 ' + RISK_NAME[top.level];
      var bw = textWidth(badge, SUB) + 12;
      var nameLines = wrapClip(r.name, W - PAD * 2 - bw - 24, NAME, 2);
      var reasons = r.risks.map(function (x) { return x.reason || x.rule; });
      var reasonLines = wrapClip(reasons.join(' · '), W - PAD * 2 - bw - 24, SUB, 2);
      var h = 10 + nameLines.length * (NAME + 5) + reasonLines.length * (SUB + 4) + 4;
      var ref = r.item ? { item: r.id } : {};
      body.push(Object.assign({ type: 'rect', x: PAD, y: y, width: W - PAD * 2, height: h, rx: 5, fill: t.surface, stroke: color, strokeWidth: 1 }, ref));
      body.push({ type: 'rect', x: PAD + 8, y: y + 8, width: bw, height: SUB + 6, rx: 3, fill: color });
      body.push({ type: 'text', x: PAD + 8 + bw / 2, y: y + 8 + SUB + 1, text: badge, size: SUB, weight: 'bold', fill: t.background, anchor: 'middle' });
      var tx = PAD + bw + 18, ty = y + 8;
      nameLines.forEach(function (line) {
        body.push(Object.assign({ type: 'text', x: tx, y: ty + NAME, text: line, size: NAME, weight: 'bold', fill: t.text }, ref));
        ty += NAME + 5;
      });
      reasonLines.forEach(function (line) {
        body.push(Object.assign({ type: 'text', x: tx, y: ty + SUB, text: line, size: SUB, fill: color }, ref));
        ty += SUB + 4;
      });
      y += h + ROW_GAP;
    });
    if (risky.length > RISK_ROWS) {
      body.push({ type: 'text', x: PAD + 4, y: y + SUB + 4, text: '나머지 ' + (risky.length - RISK_ROWS) + '개는 아래 묶음에 같이 적었어요', size: SUB + 1, fill: t.muted });
      y += SUB + 12;
    }
    y += GAP;
  }

  // 위험이 걸린 묶음을 먼저 두고 나머지는 호스트가 준 순서대로 둔다
  function groupRisk(g) {
    var top = 0;
    g.items.concat(g.item ? [g.item] : []).forEach(function (id) {
      var r = byId[id] && topRisk(byId[id].risks);
      if (r) top = Math.max(top, RISK_RANK[r]);
    });
    return top;
  }
  var ordered = groups.map(function (g, i) { return { g: g, i: i, r: groupRisk(g) }; });
  ordered.sort(function (a, b) { return b.r - a.r || a.i - b.i; });

  var dropped = 0;
  ordered.forEach(function (o) {
    var g = o.g;
    var part = [], gy = 0;
    var gc = changeColors(t, g.change, g.affected);
    var nameLines = wrapClip((g.change ? MARK[g.change] + ' ' : '') + g.name, W - PAD * 2 - 24, HEAD, 2);
    var headH = 10 + nameLines.length * (HEAD + 5) + SUB + 8;
    part.push({ type: 'rect', x: 0, y: 0, width: W - PAD * 2, height: headH, rx: 6, fill: g.change ? gc.fill : t.surface, stroke: g.change ? gc.stroke : t.border, strokeWidth: 1, group: g.id });
    nameLines.forEach(function (line, i) {
      part.push({ type: 'text', x: 12, y: 10 + HEAD + i * (HEAD + 5), text: line, size: HEAD, weight: 'bold', fill: g.change ? gc.text : t.text, group: g.id });
    });
    var cx = 12, cy = 10 + nameLines.length * (HEAD + 5) + SUB;
    if (g.kind) {
      part.push({ type: 'text', x: cx, y: cy, text: g.kind, size: SUB, fill: t.muted, group: g.id });
      cx += textWidth(g.kind, SUB) + 10;
    }
    groupCountParts(t, g).forEach(function (p) {
      part.push({ type: 'text', x: cx, y: cy, text: p.text, size: SUB + 1, weight: 'bold', fill: p.fill, group: g.id });
      cx += textWidth(p.text, SUB + 1) + 10;
    });
    gy = headH + ROW_GAP;
    var rows = g.items.map(function (id) { return byId[id]; }).filter(function (i) { return !!i; });
    var shown = rows;
    if (g.collapsed) shown = rows.slice().sort(function (a, b) { return rank(a) - rank(b); }).slice(0, REPS);
    shown.forEach(function (item) {
      var indent = g.basis === 'item' && !g.collapsed ? INDENT * Math.min(4, Math.max(0, (item.depth || 1) - 1)) : 0;
      gy += drawRow(part, item, g, 8 + indent, gy, W - PAD * 2 - 8 - indent) + ROW_GAP;
    });
    if (rows.length > shown.length) {
      part.push({ type: 'text', x: 12, y: gy + NAME, text: '외 ' + (rows.length - shown.length) + '개', size: NAME, weight: 'bold', fill: t.muted, group: g.id });
      gy += NAME + 8;
    }
    if (y + gy > MAX_H) { dropped++; return; }
    part.forEach(function (s) { s.x += PAD; s.y += y; body.push(s); });
    y += gy + GAP;
  });

  var notes = [];
  var om = input.omitted;
  if (groups.length === 0) notes.push(input.scope === 'review' ? '바뀐 항목이 없어요' : '그릴 항목이 없어요');
  if (dropped > 0) notes.push('묶음 ' + dropped + '개는 그림이 너무 길어 그리지 않았어요');
  if (om && om.groups > 0) notes.push('안 바뀐 묶음 ' + om.groups + '개는 그리지 않았어요');
  notes.forEach(function (n, i) {
    body.push({ type: 'text', x: PAD, y: y + 4 + i * 20, text: n, size: SUB + 1, fill: t.muted });
  });
  y += notes.length * 20;

  var total = { added: 0, changed: 0, renamed: 0, removed: 0, affected: 0 };
  groups.forEach(function (g) { for (var k in total) total[k] += g.counts[k]; });
  var summary = riskTally(input);
  if (total.added) summary.push('추가 ' + total.added);
  if (total.changed) summary.push('수정 ' + total.changed);
  if (total.renamed) summary.push('이름 바뀜 ' + total.renamed);
  if (total.removed) summary.push('삭제 ' + total.removed);
  if (total.affected) summary.push('영향 ' + total.affected);
  if (om && om.items > 0) summary.push('그리지 않은 항목 ' + om.items);
  if (summary.length > 0) {
    title.push({ type: 'text', x: PAD, y: PAD + TITLE + 20, text: clip(summary.join(' · '), W - PAD * 2, SUB + 1), size: SUB + 1, fill: t.muted });
  }
  return { width: W, height: Math.ceil(Math.max(y + PAD, PAD + TITLE + 100)), background: t.background, shapes: title.concat(body) };
}
`;
