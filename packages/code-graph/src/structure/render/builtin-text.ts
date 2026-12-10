/**
 * 내장 렌더러가 같이 쓰는 JS 조각. 렌더러 코드 앞에 붙여 샌드박스에서 같이 돈다.
 * 샌드박스에는 글자 폭을 잴 수단이 없어서 글자 종류마다 폭을 어림한다
 */
export const RENDERER_TEXT_HELPERS = String.raw`
function charWidth(ch, size) {
  var c = ch.charCodeAt(0);
  if (c > 0x2e80) return size;
  if (c >= 0x41 && c <= 0x5a) return size * 0.68;
  return size * 0.6;
}
function textWidth(text, size) {
  var w = 0;
  for (var i = 0; i < text.length; i++) w += charWidth(text[i], size);
  return w;
}
function wrap(text, width, size) {
  var lines = [], line = '', w = 0, cut = -1;
  for (var i = 0; i < text.length; i++) {
    var ch = text[i], cw = charWidth(ch, size);
    if (w + cw > width && line.length > 0) {
      if (cut > line.length * 0.5) {
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      } else {
        lines.push(line);
        line = '';
      }
      w = textWidth(line, size);
      cut = -1;
    }
    line += ch; w += cw;
    if (' /#.:_-'.indexOf(ch) >= 0) cut = line.length;
  }
  if (line.length > 0 || lines.length === 0) lines.push(line);
  return lines;
}
function clip(text, width, size) {
  if (textWidth(text, size) <= width) return text;
  var out = '', w = 0, ell = charWidth('…', size);
  for (var i = 0; i < text.length; i++) {
    var cw = charWidth(text[i], size);
    if (w + cw + ell > width) break;
    out += text[i]; w += cw;
  }
  return out + '…';
}
function wrapClip(text, width, size, maxLines) {
  var lines = wrap(text, width, size);
  if (lines.length <= maxLines) return lines;
  var head = lines.slice(0, maxLines - 1);
  head.push(clip(lines.slice(maxLines - 1).join(''), width, size));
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
function riskTally(input) {
  var n = { high: 0, medium: 0, low: 0 };
  input.items.concat(input.relations || []).forEach(function (x) { var top = topRisk(x.risks); if (top) n[top]++; });
  var out = [];
  ['high', 'medium', 'low'].forEach(function (k) { if (n[k]) out.push('위험 ' + RISK_NAME[k] + ' ' + n[k]); });
  return out;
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
