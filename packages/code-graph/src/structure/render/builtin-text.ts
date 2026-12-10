/**
 * 내장 렌더러가 같이 쓰는 JS 조각. 렌더러 코드 앞에 붙여 샌드박스에서 같이 돈다.
 * 샌드박스에는 글자 폭을 잴 수단이 없어서 글자 종류마다 폭을 어림한다. 고정폭(mono)은 라틴 글자가 다 같은 폭이다.
 *
 * 카드와 띠 모양은 GitHub Next Projections(MIT)의 그림 틀을 따랐다. 카드는 위에 작은 종류, 고정폭 굵은 이름,
 * 아래 상태 띠로 나누고 그림 바닥에 요약 띠를 깐다. 바탕은 점 격자다
 */
export const RENDERER_TEXT_HELPERS = String.raw`
function charWidth(ch, size, font) {
  var c = ch.charCodeAt(0);
  if (c > 0x2e80) return size;
  if (font !== 'mono' && c >= 0x41 && c <= 0x5a) return size * 0.68;
  return size * 0.6;
}
function textWidth(text, size, font) {
  var w = 0;
  for (var i = 0; i < text.length; i++) w += charWidth(text[i], size, font);
  return w;
}
function wrap(text, width, size, font) {
  var lines = [], line = '', w = 0, cut = -1;
  for (var i = 0; i < text.length; i++) {
    var ch = text[i], cw = charWidth(ch, size, font);
    if (w + cw > width && line.length > 0) {
      if (cut > line.length * 0.5) {
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      } else {
        lines.push(line);
        line = '';
      }
      w = textWidth(line, size, font);
      cut = -1;
    }
    line += ch; w += cw;
    if (' /#.:_-'.indexOf(ch) >= 0) cut = line.length;
  }
  if (line.length > 0 || lines.length === 0) lines.push(line);
  return lines;
}
function clip(text, width, size, font) {
  if (textWidth(text, size, font) <= width) return text;
  var out = '', w = 0, ell = charWidth('…', size, font);
  for (var i = 0; i < text.length; i++) {
    var cw = charWidth(text[i], size, font);
    if (w + cw + ell > width) break;
    out += text[i]; w += cw;
  }
  return out + '…';
}
function wrapClip(text, width, size, maxLines, font) {
  var lines = wrap(text, width, size, font);
  if (!maxLines || lines.length <= maxLines) return lines;
  var head = lines.slice(0, maxLines - 1);
  head.push(clip(lines.slice(maxLines - 1).join(''), width, size, font));
  return head;
}
function show(v) {
  if (v === undefined) return '없음';
  return typeof v === 'string' ? v : JSON.stringify(v);
}
function isPlain(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function delta(before, after) {
  var out = [];
  if (isPlain(before) && isPlain(after)) {
    Object.keys(after).forEach(function (k) {
      if (!(k in before)) out.push('+' + k);
      else if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
        var inner = typeof before[k] === 'object' && typeof after[k] === 'object' ? delta(before[k], after[k]) : '';
        out.push(inner ? k + ' ' + inner : '~' + k);
      }
    });
    Object.keys(before).forEach(function (k) { if (!(k in after)) out.push('-' + k); });
    return out.join(' ');
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    var b = before.map(function (v) { return show(v); }), a = after.map(function (v) { return show(v); });
    a.forEach(function (v) { if (b.indexOf(v) < 0) out.push('+' + v); });
    b.forEach(function (v) { if (a.indexOf(v) < 0) out.push('-' + v); });
    return out.length > 0 ? out.join(' ') : '순서 바뀜';
  }
  return show(before) + ' → ' + show(after);
}
// 칸 이름과 바뀐 내용. 칸 안에 같은 이름의 키가 있으면(dependencies.dependencies) 이름을 한 번만 적는다
function fieldDelta(f) {
  var name = f.field.replace('attributes.', '');
  var d = delta(f.before, f.after);
  return d.indexOf(name + ' ') === 0 ? d : name + ' ' + d;
}
// 항목 속성 하나에 걸린 변경. 없으면 undefined
function fieldOf(item, key) {
  return (item.fields || []).filter(function (f) { return f.field === 'attributes.' + key; })[0];
}
// 목록 속성을 값마다 나눈다. 바뀐 목록이면 새로 든 값은 added, 빠진 값은 removed다
function listDelta(item, key) {
  var f = fieldOf(item, key);
  var now = item.attributes ? item.attributes[key] : undefined;
  function arr(v) { return v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]; }
  var a = arr(f ? f.after : now).map(show), b = arr(f ? f.before : now).map(show);
  var out = [];
  a.forEach(function (v) { out.push({ text: v, change: item.change === 'removed' ? 'removed' : f && b.indexOf(v) < 0 ? 'added' : null }); });
  if (f) b.forEach(function (v) { if (a.indexOf(v) < 0) out.push({ text: v, change: 'removed' }); });
  return out;
}
// 칩을 폭 안에서 줄을 바꿔 늘어놓는다. 지운 값은 기호 없이 취소선만 긋는다. 기호까지 줄이 그어지면 읽기 어려워서다
var CHIP_H = 18, CHIP_GAP = 4;
function chipFlow(t, chips, x, y, maxW, ref) {
  var out = [], cx = x, cy = y;
  chips.forEach(function (c) {
    var label = clip(c.change === 'added' ? '+ ' + c.text : c.text, maxW - 12, 11, 'mono');
    var w = textWidth(label, 11, 'mono') + 12;
    if (cx > x && cx + w > x + maxW) { cx = x; cy += CHIP_H + CHIP_GAP; }
    var col = c.change ? changeColors(t, c.change) : null;
    var box = { type: 'rect', x: cx, y: cy, width: w, height: CHIP_H, rx: 4, fill: col ? col.fill : t.background, stroke: col ? col.stroke : t.border, strokeWidth: 1 };
    var txt = { type: 'text', x: cx + 6, y: cy + 13, text: label, size: 11, font: 'mono', fill: col ? col.text : t.text };
    if (c.change === 'removed') txt.strike = true;
    if (ref) for (var k in ref) { box[k] = ref[k]; txt[k] = ref[k]; }
    out.push(box, txt);
    cx += w + CHIP_GAP;
  });
  return { shapes: out, h: chips.length > 0 ? cy - y + CHIP_H : 0 };
}
function changeColors(t, change, affected) {
  if (change === 'added') return { fill: t.addedBg, stroke: t.added, text: t.added };
  if (change === 'removed') return { fill: t.removedBg, stroke: t.removed, text: t.removed };
  if (change === 'changed' || change === 'renamed') return { fill: t.changedBg, stroke: t.changed, text: t.changed };
  if (affected) return { fill: t.background, stroke: t.muted, text: t.text };
  return { fill: t.surface, stroke: t.border, text: t.text };
}
var RISK_RANK = { high: 3, medium: 2, low: 1 };
var RISK_NAME = { high: '높음', medium: '중간', low: '낮음' };
function topRisk(risks) {
  var top = '';
  (risks || []).forEach(function (r) { if (!top || RISK_RANK[r.level] > RISK_RANK[top]) top = r.level; });
  return top;
}
function riskColor(t, level) {
  if (level === 'high') return t.removed;
  if (level === 'medium') return t.changed;
  return t.muted;
}
function riskText(r) { return '위험 ' + RISK_NAME[r.level] + ' · ' + (r.reason || r.rule); }
function statusOf(t, change, affected) {
  if (change === 'added') return { text: '+ 추가', fill: t.added, bg: t.addedBg };
  if (change === 'removed') return { text: '- 삭제', fill: t.removed, bg: t.removedBg };
  if (change === 'renamed') return { text: '→ 이름 바뀜', fill: t.changed, bg: t.changedBg };
  if (change === 'changed') return { text: '~ 수정', fill: t.changed, bg: t.changedBg };
  if (affected) return { text: '· 영향', fill: t.text, bg: t.surface };
  return null;
}
// 위만 각지고 아래 모서리가 둥근 사각형. 카드 바닥에 까는 띠다
function bottomRound(x, y, w, h, r) {
  return 'M' + x + ' ' + y + ' H' + (x + w) + ' V' + (y + h - r) + ' Q' + (x + w) + ' ' + (y + h) + ' ' + (x + w - r) + ' ' + (y + h) +
    ' H' + (x + r) + ' Q' + x + ' ' + (y + h) + ' ' + x + ' ' + (y + h - r) + ' Z';
}

// 항목 카드. 위에 작은 종류, 고정폭 굵은 이름, 설명 줄, 아래 상태 띠(왼쪽 변경, 오른쪽 위험 등급)
var CARD_PAD = 8, CARD_KIND = 10, CARD_NAME = 12, CARD_SUB = 11, CARD_BAND = 18;
function cardLayout(t, item, name, subs, w, maxName) {
  var inner = w - CARD_PAD * 2;
  var nameLines = wrapClip(name, inner, CARD_NAME, maxName, 'mono');
  var subLines = [];
  subs.forEach(function (s) {
    wrapClip(s.text, inner, CARD_SUB, s.max || 1).forEach(function (line) { subLines.push({ text: line, fill: s.fill, weight: s.weight }); });
  });
  var st = statusOf(t, item.change, item.affected), risk = topRisk(item.risks);
  var h = CARD_PAD + CARD_KIND + 4 + nameLines.length * (CARD_NAME + 4) + subLines.length * (CARD_SUB + 4) + (st || risk ? CARD_BAND + 2 : CARD_PAD - 2);
  return { item: item, w: w, h: h, nameLines: nameLines, subLines: subLines, st: st, risk: risk };
}
function drawCard(shapes, t, c, x, y) {
  var it = c.item, cc = changeColors(t, it.change, it.affected), ref = it.id;
  var rect = { type: 'rect', x: x, y: y, width: c.w, height: c.h, rx: 5, fill: t.background, stroke: c.risk ? riskColor(t, c.risk) : cc.stroke, strokeWidth: c.risk ? 1.5 : 1, item: ref };
  if (it.affected && !it.change) rect.dash = '4 3';
  if (it.change === 'removed') rect.dash = '2 2';
  shapes.push(rect);
  var cy = y + CARD_PAD + CARD_KIND;
  shapes.push({ type: 'text', x: x + CARD_PAD, y: cy, text: clip(it.kind, c.w - CARD_PAD * 2, CARD_KIND), size: CARD_KIND, fill: t.muted, item: ref });
  cy += 4;
  c.nameLines.forEach(function (line) {
    var s = { type: 'text', x: x + CARD_PAD, y: cy + CARD_NAME, text: line, size: CARD_NAME, weight: 'bold', font: 'mono', fill: it.change === 'removed' ? t.removed : t.text, item: ref };
    if (it.change === 'removed') s.strike = true;
    shapes.push(s);
    cy += CARD_NAME + 4;
  });
  c.subLines.forEach(function (line) {
    var s = { type: 'text', x: x + CARD_PAD, y: cy + CARD_SUB, text: line.text, size: CARD_SUB, fill: line.fill || t.muted, item: ref };
    if (line.weight === 'bold') s.weight = 'bold';
    shapes.push(s);
    cy += CARD_SUB + 4;
  });
  if (!c.st && !c.risk) return;
  var by = y + c.h - CARD_BAND;
  shapes.push({ type: 'path', d: bottomRound(x + 0.5, by, c.w - 1, CARD_BAND - 0.5, 4.5), fill: c.st ? c.st.bg : t.surface, item: ref });
  if (c.st) shapes.push({ type: 'text', x: x + CARD_PAD, y: by + CARD_SUB + 2, text: c.st.text, size: CARD_SUB, weight: 'bold', fill: c.st.fill, item: ref });
  if (c.risk) shapes.push({ type: 'text', x: x + c.w - CARD_PAD, y: by + CARD_SUB + 2, text: '위험 ' + RISK_NAME[c.risk], size: CARD_SUB, weight: 'bold', fill: riskColor(t, c.risk), anchor: 'end', item: ref });
}

// 가로세로 점을 잇는 직각선. 꺾이는 곳은 반지름 r로 둥글린다
function orthoPath(points, r) {
  var p = [];
  points.forEach(function (q) {
    var last = p[p.length - 1];
    if (!last || last[0] !== q[0] || last[1] !== q[1]) p.push(q);
  });
  var s = [p[0]];
  for (var i = 1; i < p.length - 1; i++) {
    var a = s[s.length - 1], b = p[i], c = p[i + 1];
    if ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1])) continue;
    s.push(b);
  }
  if (p.length > 1) s.push(p[p.length - 1]);
  function n(v) { return Math.round(v * 10) / 10; }
  var d = 'M' + n(s[0][0]) + ' ' + n(s[0][1]);
  for (var j = 1; j < s.length; j++) {
    var cur = s[j];
    if (j < s.length - 1) {
      var prev = s[j - 1], next = s[j + 1];
      var l1 = Math.abs(cur[0] - prev[0]) + Math.abs(cur[1] - prev[1]);
      var l2 = Math.abs(next[0] - cur[0]) + Math.abs(next[1] - cur[1]);
      var rr = Math.min(r, l1 / 2, l2 / 2);
      var ax = cur[0] - Math.sign(cur[0] - prev[0]) * rr, ay = cur[1] - Math.sign(cur[1] - prev[1]) * rr;
      var bx = cur[0] + Math.sign(next[0] - cur[0]) * rr, by = cur[1] + Math.sign(next[1] - cur[1]) * rr;
      d += ' L' + n(ax) + ' ' + n(ay) + ' Q' + n(cur[0]) + ' ' + n(cur[1]) + ' ' + n(bx) + ' ' + n(by);
    } else {
      d += ' L' + n(cur[0]) + ' ' + n(cur[1]);
    }
  }
  return d;
}
// 점 격자 바탕. 줄마다 점선 하나로 그려 도형 수를 줄인다
function dotGrid(t, width, height) {
  var out = [], STEP = 20;
  for (var y = STEP / 2; y < height; y += STEP) {
    out.push({ type: 'line', x1: STEP / 2 - 0.6, y1: y, x2: width, y2: y, stroke: t.border, strokeWidth: 1.2, dash: '1.2 ' + (STEP - 1.2) });
  }
  return out;
}

// 바닥 요약 띠에 놓을 조각. 위험 등급별 개수 다음에 변경 개수를 적는다
function summaryParts(t, input, total) {
  var n = { high: 0, medium: 0, low: 0 }, out = [];
  input.items.concat(input.relations || []).forEach(function (x) { var top = topRisk(x.risks); if (top) n[top]++; });
  ['high', 'medium', 'low'].forEach(function (k) { if (n[k]) out.push({ text: '위험 ' + RISK_NAME[k] + ' ' + n[k], fill: riskColor(t, k) }); });
  if (total.added) out.push({ text: '+' + total.added + ' 추가', fill: t.added });
  if (total.changed) out.push({ text: '~' + total.changed + ' 수정', fill: t.changed });
  if (total.renamed) out.push({ text: '→' + total.renamed + ' 이름 바뀜', fill: t.changed });
  if (total.removed) out.push({ text: '-' + total.removed + ' 삭제', fill: t.removed });
  if (total.affected) out.push({ text: '영향 ' + total.affected, fill: t.text });
  var o = input.omitted;
  if (o && o.items > 0) out.push({ text: '그리지 않은 항목 ' + o.items, fill: t.muted });
  return out;
}
function groupTotals(groups) {
  var total = { added: 0, changed: 0, renamed: 0, removed: 0, affected: 0 };
  groups.forEach(function (g) { for (var k in total) total[k] += g.counts[k]; });
  return total;
}
// 그림 바닥 띠. 왼쪽에 요약 조각, 오른쪽에 제목을 흐리게 적는다. 제목을 맨 위에 두지 않아 그림이 바로 시작한다
var FOOT_H = 34;
function footerBand(t, input, width, y, parts) {
  var out = [{ type: 'rect', x: 0, y: y, width: width, height: FOOT_H, fill: t.surface },
    { type: 'line', x1: 0, y1: y, x2: width, y2: y, stroke: t.border, strokeWidth: 1 }];
  var x = SCENE_PAD, ty = y + FOOT_H / 2 + 4;
  parts.forEach(function (p) {
    var w = textWidth(p.text, 12);
    if (x + w > width - SCENE_PAD) return;
    out.push({ type: 'text', x: x, y: ty, text: p.text, size: 12, weight: 'bold', fill: p.fill });
    x += w + 16;
  });
  var room = width - SCENE_PAD - x - 16;
  if (room > 80) out.push({ type: 'text', x: width - SCENE_PAD, y: ty, text: clip(input.title, room, 11), size: 11, fill: t.muted, anchor: 'end' });
  return out;
}
function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
function num(v) { return typeof v === 'number' && isFinite(v) ? v : undefined; }
// id를 키로 쓰는 맵. id가 constructor나 __proto__여도 Object.prototype의 값을 집지 않는다
function dict() { return Object.create(null); }
// 그림 가장자리 여백과 가장 낮은 그림 높이. 바닥 띠를 쓰는 렌더러가 다 같이 쓴다
var SCENE_PAD = 24, SCENE_MIN_H = 84;
// 본문 아래에 안내 문구를 적고 점 격자와 바닥 띠를 붙여 그림을 끝낸다. 렌더러마다 같은 꼬리를 복사해 두면 띠 높이나 간격을 바꿀 때 한 곳이 빠진다
function finishScene(t, input, width, bottom, notes, layers) {
  var foot = notes.map(function (n, i) { return { type: 'text', x: SCENE_PAD, y: bottom + SCENE_PAD + i * 20, text: n, size: 12, fill: t.muted }; });
  var footY = Math.max(bottom + notes.length * 20 + SCENE_PAD, SCENE_MIN_H);
  var band = footerBand(t, input, width, footY, summaryParts(t, input, groupTotals(input.groups || [])));
  var shapes = dotGrid(t, width, footY);
  layers.concat([foot, band]).forEach(function (l) { shapes = shapes.concat(l); });
  return { width: width, height: footY + FOOT_H, background: t.background, shapes: shapes };
}
function groupCountParts(t, group) {
  var c = group.counts, out = [];
  if (c.added) out.push({ text: '+' + c.added, fill: t.added });
  if (c.changed) out.push({ text: '~' + c.changed, fill: t.changed });
  if (c.renamed) out.push({ text: '이름 바뀜 ' + c.renamed, fill: t.changed });
  if (c.removed) out.push({ text: '-' + c.removed, fill: t.removed });
  if (c.affected) out.push({ text: '영향 ' + c.affected, fill: t.text });
  if (group.unchanged) out.push({ text: '그대로 ' + group.unchanged, fill: t.muted });
  return out;
}
`;
