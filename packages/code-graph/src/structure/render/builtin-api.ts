import { RENDERER_TEXT_HELPERS } from './builtin-text.js';

/**
 * 선언 목록 그림. 공개 API와 라우트에 쓴다. GitHub Next Projections의 API 렌더러처럼 행 하나를 두 칸으로 나눈다.
 * - 왼쪽 칸에 이름, 소속, 상태 칩과 위험 등급 칩을 둔다
 * - 오른쪽 칸에 시그니처 전후를 알약(`-` 전, `+` 후)으로 놓고 바뀐 속성과 위험 이유를 그 아래 적는다
 * - 묶음(진입점, 도구, 라우트 범위)마다 절 하나다. 위험이 걸린 묶음을 앞에 둔다
 * - 안 바뀐 행(전부 그리기)은 칩과 알약 없이 시그니처나 대표 속성을 평문으로 적어 바뀐 행이 먼저 읽힌다
 */
export const STRUCTURE_API_CODE =
  RENDERER_TEXT_HELPERS +
  String.raw`
function render(input) {
  var t = input.theme;
  var PAD = 24, W = 1040, LEFT_W = 300, COL_GAP = 24, GAP = 22, MAX_H = 5800, REPS = 4, SIG_LINES = 4, FIELD_ROWS = 3;
  var HEAD = 14, NAME = 13, CODE = 12, SUB = 11, CHIP_H = 18, INDENT = 14;
  var RANK = { removed: 0, renamed: 1, changed: 2, added: 3 };
  var SIGNATURE = 'attributes.signature';
  var byId = dict();
  input.items.forEach(function (item) { byId[item.id] = item; });
  var groups = input.groups || [];
  var RIGHT_X = LEFT_W + COL_GAP, RIGHT_W = W - PAD * 2 - RIGHT_X - 12;

  function nameOf(id) { return byId[id] ? byId[id].name : id; }
  function rank(item) {
    var r = topRisk(item.risks);
    if (r) return -RISK_RANK[r];
    if (item.change) return RANK[item.change];
    return item.affected ? 4 : 5;
  }
  function fieldNamed(item, name) {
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
  // 묶음 안에서는 부모나 묶음 이름을 떼고 적는다
  function nameIn(item, g) {
    var parent = item.parent && !g.collapsed ? byId[item.parent] : null;
    return (parent && strip(item.name, parent.name)) || (g.basis === 'item' && strip(item.name, g.name)) || item.name;
  }
  // 이름 아래 흐린 줄. 종류를 적고 접힌 묶음이면 부모가 바로 위에 없으니 소속도 적는다
  function contextOf(item, g) {
    var out = [item.kind];
    var parent = item.parent ? byId[item.parent] : null;
    if (parent && g.collapsed && g.item !== parent.id) out.push(parent.name);
    return out.join(' · ');
  }
  function linkText(item) {
    var links = item.links || [];
    if (links.length === 0) return '';
    var l = links[0];
    return '영향 · ' + l.relation + (l.direction === 'out' ? ' → ' : ' ← ') + nameOf(l.item) + (links.length > 1 ? ' 외 ' + (links.length - 1) : '');
  }

  // 왼쪽 칸. 이름 줄, 흐린 소속 줄, 칩 한 줄
  function leftCell(item, g, width) {
    var plain = !item.change && !item.affected;
    var label = item.change === 'renamed' && item.previousName ? item.previousName + ' → ' + nameIn(item, g) : nameIn(item, g);
    var nameLines = wrapClip(label, width, NAME, 3, 'mono');
    var ctx = wrapClip(contextOf(item, g), width, SUB, 1);
    var chips = [];
    var st = statusOf(t, item.change, item.affected);
    if (st) chips.push({ text: st.text, fill: st.fill, bg: st.bg });
    var risk = topRisk(item.risks);
    if (risk) chips.push({ text: '위험 ' + RISK_NAME[risk], fill: t.background, bg: riskColor(t, risk) });
    var h = nameLines.length * (NAME + 5) + ctx.length * (SUB + 4) + (chips.length ? CHIP_H + 4 : 0);
    return { nameLines: nameLines, ctx: ctx, chips: chips, h: h, plain: plain };
  }
  function drawLeft(shapes, item, cell, x, y) {
    var cy = y;
    cell.nameLines.forEach(function (line) {
      var s = { type: 'text', x: x, y: cy + NAME, text: line, size: NAME, font: 'mono', fill: item.change === 'removed' ? t.removed : t.text, item: item.id };
      if (!cell.plain) s.weight = 'bold';
      if (item.change === 'removed') s.strike = true;
      shapes.push(s);
      cy += NAME + 5;
    });
    cell.ctx.forEach(function (line) {
      shapes.push({ type: 'text', x: x, y: cy + SUB, text: line, size: SUB, fill: t.muted, item: item.id });
      cy += SUB + 4;
    });
    if (cell.chips.length === 0) return;
    cy += 2;
    var cx = x;
    cell.chips.forEach(function (c) {
      var w = textWidth(c.text, SUB) + 14;
      shapes.push({ type: 'rect', x: cx, y: cy, width: w, height: CHIP_H, rx: CHIP_H / 2, fill: c.bg, item: item.id });
      shapes.push({ type: 'text', x: cx + w / 2, y: cy + SUB + 2.5, text: c.text, size: SUB, weight: 'bold', fill: c.fill, anchor: 'middle', item: item.id });
      cx += w + 6;
    });
  }

  // 오른쪽 칸. 알약(시그니처 전후, 바뀐 속성)과 평문 줄(위험 이유, 영향 관계)을 위에서 아래로 쌓는다
  function rightCell(item, width) {
    var out = [];
    function pill(text, fill, bg, max) {
      out.push({ pill: true, lines: wrapClip(text, width - 16, CODE, max, 'mono'), fill: fill, bg: bg });
    }
    function line(text, size, fill, max, mono, weight) {
      wrapClip(text, width, size, max, mono ? 'mono' : undefined).forEach(function (l) {
        out.push({ pill: false, text: l, size: size, fill: fill, mono: mono, weight: weight });
      });
    }
    var sig = fieldNamed(item, SIGNATURE);
    if (sig) {
      if (sig.before !== undefined) pill('- ' + show(sig.before), t.removed, t.removedBg, SIG_LINES);
      if (sig.after !== undefined) pill('+ ' + show(sig.after), t.added, t.addedBg, SIG_LINES);
    }
    var rest = (item.fields || []).filter(function (f) { return f.field !== SIGNATURE; });
    // 추가와 삭제는 속성 전부가 실려 오므로 시그니처가 있으면 나머지는 접는다
    if (!(sig && (item.change === 'added' || item.change === 'removed'))) {
      rest.slice(0, FIELD_ROWS).forEach(function (f) {
        if (item.change === 'added') pill('+ ' + short(f.field) + ' ' + show(f.after), t.added, t.addedBg, 2);
        else if (item.change === 'removed') pill('- ' + short(f.field) + ' ' + show(f.before), t.removed, t.removedBg, 2);
        else pill('~ ' + fieldDelta(f), t.changed, t.changedBg, 2);
      });
      if (rest.length > FIELD_ROWS) line('속성 ' + (rest.length - FIELD_ROWS) + '개 더 바뀜', SUB, t.muted, 1);
    }
    // 안 바뀐 항목은 시그니처나 대표 속성을 흐리게 적는다
    if (!item.fields && item.attributes) {
      var a = item.attributes;
      if (a.signature !== undefined) line(show(a.signature), CODE, t.muted, SIG_LINES, true);
      else {
        Object.keys(a).sort().slice(0, 2).forEach(function (k) { line(k + ' ' + show(a[k]), CODE, t.muted, 1, true); });
      }
    }
    (item.risks || []).slice(0, 2).forEach(function (r) {
      line(r.reason || r.rule, SUB + 1, riskColor(t, r.level), 2, false, 'bold');
    });
    if (item.affected && !item.change) line(linkText(item), SUB + 1, t.text, 2);
    return out;
  }
  function rightHeight(parts) {
    var h = 0;
    parts.forEach(function (p, i) {
      if (i > 0) h += 4;
      h += p.pill ? p.lines.length * (CODE + 4) + 8 : p.size + 3;
    });
    return h;
  }
  function drawRight(shapes, item, parts, x, y, width) {
    var cy = y;
    parts.forEach(function (p, i) {
      if (i > 0) cy += 4;
      if (p.pill) {
        var ph = p.lines.length * (CODE + 4) + 8;
        var pw = 0;
        p.lines.forEach(function (l) { pw = Math.max(pw, textWidth(l, CODE, 'mono')); });
        shapes.push({ type: 'rect', x: x, y: cy, width: Math.min(width, pw + 16), height: ph, rx: 6, fill: p.bg, item: item.id });
        p.lines.forEach(function (l, k) {
          shapes.push({ type: 'text', x: x + 8, y: cy + 4 + CODE + k * (CODE + 4), text: l, size: CODE, font: 'mono', fill: p.fill, item: item.id });
        });
        cy += ph;
      } else {
        var s = { type: 'text', x: x, y: cy + p.size, text: p.text, size: p.size, fill: p.fill, item: item.id };
        if (p.mono) s.font = 'mono';
        if (p.weight) s.weight = p.weight;
        shapes.push(s);
        cy += p.size + 3;
      }
    });
  }

  function drawRow(shapes, item, g, y, indent) {
    var left = leftCell(item, g, LEFT_W - indent);
    var parts = rightCell(item, RIGHT_W);
    var h = Math.max(left.h, rightHeight(parts)) + 18;
    var risk = topRisk(item.risks);
    if (risk || item.change) {
      shapes.push({ type: 'rect', x: 0, y: y + 7, width: 3, height: h - 14, rx: 1.5, fill: risk ? riskColor(t, risk) : changeColors(t, item.change).stroke, item: item.id });
    }
    drawLeft(shapes, item, left, 14 + indent, y + 9);
    drawRight(shapes, item, parts, RIGHT_X + 12, y + 9, RIGHT_W);
    shapes.push({ type: 'line', x1: 14, y1: y + h, x2: W - PAD * 2, y2: y + h, stroke: t.border, strokeWidth: 1 });
    return h;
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

  var body = [];
  var y = PAD;
  var dropped = 0;
  ordered.forEach(function (o) {
    var g = o.g;
    var part = [];
    var gc = changeColors(t, g.change, g.affected);
    var gy = 0;
    wrapClip(g.name, W - PAD * 2 - 12, HEAD, 2, 'mono').forEach(function (line) {
      var s = { type: 'text', x: 0, y: gy + HEAD, text: line, size: HEAD, weight: 'bold', font: 'mono', fill: g.change ? gc.text : t.text, group: g.id };
      if (g.change === 'removed') s.strike = true;
      part.push(s);
      gy += HEAD + 5;
    });
    var cx = 0;
    var gst = statusOf(t, g.change, false);
    var heads = [];
    if (g.kind) heads.push({ text: g.kind, fill: t.muted, size: SUB, weight: 'normal' });
    if (gst) heads.push({ text: gst.text, fill: gst.fill, size: SUB + 1, weight: 'bold' });
    groupCountParts(t, g).forEach(function (p) { heads.push({ text: p.text, fill: p.fill, size: SUB + 1, weight: 'bold' }); });
    heads.forEach(function (p) {
      var s = { type: 'text', x: cx, y: gy + SUB, text: p.text, size: p.size, fill: p.fill, group: g.id };
      if (p.weight === 'bold') s.weight = 'bold';
      part.push(s);
      cx += textWidth(p.text, p.size) + 10;
    });
    gy += SUB + 9;
    part.push({ type: 'line', x1: 0, y1: gy, x2: W - PAD * 2, y2: gy, stroke: t.line, strokeWidth: 1.5, group: g.id });
    var rows = g.items.map(function (id) { return byId[id]; }).filter(function (i) { return !!i; });
    var shown = rows;
    if (g.collapsed) shown = rows.slice().sort(function (a, b) { return rank(a) - rank(b); }).slice(0, REPS);
    shown.forEach(function (item) {
      var indent = g.basis === 'item' && !g.collapsed ? INDENT * Math.min(3, Math.max(0, (item.depth || 1) - 1)) : 0;
      gy += drawRow(part, item, g, gy, indent);
    });
    if (rows.length > shown.length) {
      part.push({ type: 'text', x: 14, y: gy + NAME + 8, text: '외 ' + (rows.length - shown.length) + '개', size: NAME, weight: 'bold', fill: t.muted, group: g.id });
      gy += NAME + 14;
    }
    if (y + gy > MAX_H) { dropped++; return; }
    part.forEach(function (s) {
      if (s.type === 'line') { s.x1 += PAD; s.x2 += PAD; s.y1 += y; s.y2 += y; }
      else { s.x += PAD; s.y += y; }
      body.push(s);
    });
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

  // finishScene을 안 쓴다. 메모를 표 바로 아래 붙이고 최소 높이도 PAD + 80으로 더 크다
  var footY = Math.ceil(Math.max(y + PAD - GAP, PAD + 80));
  return {
    width: W,
    height: footY + FOOT_H,
    background: t.background,
    shapes: dotGrid(t, W, footY).concat(body, footerBand(t, input, W, footY, summaryParts(t, input, groupTotals(groups)))),
  };
}
`;
