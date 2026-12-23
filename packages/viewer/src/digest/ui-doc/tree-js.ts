import { ALL_COMPONENTS, PROVENANCE_LABEL, UI_LIMITS } from './components.js';
import { SCENE_HEIGHT, SCENE_WIDTH } from './scene.js';

/** 검증기가 볼 최소 명세. 도움말은 빼고 싣는다 */
const SPEC = Object.fromEntries(
  Object.entries(ALL_COMPONENTS).map(([name, c]) => [
    name,
    {
      kids: c.children === 'any',
      props: Object.fromEntries(
        Object.entries(c.props).map(([p, s]) => [
          p,
          {
            t: s.type,
            ...(s.values ? { v: s.values } : {}),
            ...(s.shape ? { s: s.shape } : {}),
            ...(s.required ? { q: 1 } : {}),
            // 크게 보여 줄 값 하나는 비었으면 '–'로 그린다
            ...(s.shown && (s.type === 'number' || s.shape === 'one') ? { n: 1 } : {}),
          },
        ]),
      ),
    },
  ]),
);

/**
 * Worker가 보낸 트리를 다시 검증하고 그릴 요소로 바꾼다. 브라우저와 Node(정적 화면)가 같은 글자를 돌린다.
 * 태그와 속성, 클래스는 모두 여기서 정하고 트리에서 온 값은 글자나 검사를 마친 숫자로만 쓴다.
 * 그래서 트리에 HTML 문자열이 들어와도 글자로 보일 뿐이다.
 *
 * 필수 값이 빠지거나 잘못된 요소는 그 요소만 오류 상자로 바꾸고 선택 값은 버려서 기본값으로 그린다.
 * `issues`를 넘기면 어느 줄의 무엇이 잘못됐는지 거기에 모은다. 저장하기 전 검사가 이걸로 거절한다
 */
export const UI_TREE_JS = `
var UI_SPEC = ${JSON.stringify(SPEC)};
var UI_ORIGIN = ${JSON.stringify(PROVENANCE_LABEL)};
function uiHas(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

function uiCheckTree(raw, issues) {
  if (typeof raw !== 'string' || raw.length > ${UI_LIMITS.treeChars}) throw new Error('트리가 너무 크거나 글자가 아니다');
  var got = JSON.parse(raw), count = 0;
  if (!got || !Array.isArray(got.tree)) return null;
  function str(v) { return String(v).slice(0, ${UI_LIMITS.textChars}); }
  function origin(o) { return typeof o === 'string' && uiHas(UI_ORIGIN, o) ? o : ''; }
  function data(v, depth) {
    if (typeof v === 'string') return str(v);
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (typeof v === 'boolean') return v;
    if (!v || typeof v !== 'object' || depth > 6) return null;
    if (Array.isArray(v)) return v.slice(0, ${UI_LIMITS.rows}).map(function (x) { return data(x, depth + 1); });
    var out = Object.create(null);
    Object.keys(v).slice(0, 40).forEach(function (k) { out[k] = data(v[k], depth + 1); });
    return out;
  }
  function none(v) { return v === null || v === undefined; }
  function word(v) { return typeof v === 'string' || typeof v === 'number'; }
  function dict(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  /** 배열의 항목마다 맞아야 하는 꼴 */
  var ITEMS = {
    texts: ['글 배열', word],
    steps: ['글이나 {title, body} 배열', function (x) { return word(x) || dict(x) && word(x.title) && (none(x.body) || word(x.body)); }],
    rows: ['객체 배열', dict],
    options: ['글이나 {value, label} 배열', function (x) { return word(x) || dict(x) && word(x.value) && (none(x.label) || word(x.label)); }],
    columns: ['{key, label, unit?, digits?} 배열', function (x) {
      return dict(x) && word(x.key) && (none(x.label) || word(x.label)) && (none(x.unit) || typeof x.unit === 'string') && (none(x.digits) || typeof x.digits === 'number');
    }]
  };
  /** 값이 명세와 다르면 있어야 할 꼴을, 맞으면 빈 글자를 돌려준다 */
  function want(s, v) {
    if (s.t === 'fn') return v && typeof v.$fn === 'string' && v.$fn.length < 400 ? '' : '함수';
    if (s.t === 'enum') return s.v.indexOf(v) >= 0 ? '' : s.v.join(', ') + ' 가운데 하나';
    if (s.t === 'number') return typeof v === 'number' && isFinite(v) ? '' : '숫자';
    if (s.t === 'boolean') return typeof v === 'boolean' ? '' : '참거짓';
    if (s.t === 'string' || s.t === 'text') return word(v) ? '' : '글자';
    if (s.s === 'one') return word(v) ? '' : '글자나 숫자 하나';
    var items = ITEMS[s.s || s.t];
    return !items || Array.isArray(v) && v.every(items[1]) ? '' : items[0];
  }
  function prop(s, v) {
    if (s.t === 'fn') return { $fn: v.$fn };
    if (s.t === 'string' || s.t === 'text') return str(v);
    if (s.t === 'data') return data(v, 0);
    if (s.t !== 'options' && s.t !== 'columns') return v;
    if (s.t === 'options') {
      return v.slice(0, 8).map(function (o) {
        var value = dict(o) ? o.value : o;
        return { value: str(value), label: str(dict(o) && !none(o.label) ? o.label : value) };
      });
    }
    return v.slice(0, 12).map(function (c) {
      return {
        key: str(c.key), label: str(none(c.label) ? c.key : c.label),
        unit: none(c.unit) ? '' : str(c.unit), digits: none(c.digits) ? undefined : c.digits
      };
    });
  }
  function walk(list, depth) {
    if (!Array.isArray(list)) return [];
    if (depth > ${UI_LIMITS.depth}) throw new Error('트리가 너무 깊다');
    return list.map(function (n) {
      if (++count > ${UI_LIMITS.nodes}) throw new Error('요소가 너무 많다');
      if (!n || typeof n !== 'object') return null;
      var key = str(n.k).slice(0, 200);
      if (uiHas(n, 't')) {
        if (typeof n.t !== 'string' && typeof n.t !== 'number') return null;
        return { k: key, t: typeof n.t === 'number' ? n.t : str(n.t), o: origin(n.o) };
      }
      if (typeof n.c !== 'string' || !uiHas(UI_SPEC, n.c)) {
        return { k: key, c: '$Error', p: { message: '모르는 요소라 그리지 않았다' }, o: {}, ch: [] };
      }
      var s = UI_SPEC[n.c], p = {}, from = {}, lost = '';
      var given = n.p && typeof n.p === 'object' ? n.p : {};
      Object.keys(s.props).forEach(function (k) {
        var spec = s.props[k], v = uiHas(given, k) ? given[k] : undefined, why = '';
        if (none(v)) {
          if (spec.q && !(spec.n && v === null)) why = '꼭 있어야 하는 값이 비었다';
        } else {
          var kind = want(spec, v);
          if (kind) why = kind + '이어야 한다. 받은 값: ' + JSON.stringify(v).slice(0, 80);
          else p[k] = prop(spec, v);
        }
        if (!why) return;
        var where = n.c + '.' + k;
        if (issues) issues.push({ code: 'bad_prop', line: typeof n.l === 'number' ? n.l : 0, where: where, message: why });
        if (spec.q && !lost) lost = where + ': ' + why;
      });
      // 못 그리는 요소여도 안쪽까지 봐야 고칠 자리를 한 번에 알린다
      var ch = s.kids ? walk(n.ch, depth + 1).filter(Boolean) : [];
      if (lost) return { k: key, c: '$Error', p: { message: lost }, o: {}, ch: [] };
      var o = n.o && typeof n.o === 'object' ? n.o : {};
      Object.keys(o).forEach(function (k) {
        if (!uiHas(s.props, k)) return;
        if (typeof o[k] === 'string') from[k] = origin(o[k]);
        else if (o[k] && typeof o[k] === 'object') {
          from[k] = Object.create(null);
          Object.keys(o[k]).slice(0, 40).forEach(function (c) { from[k][c] = origin(o[k][c]); });
        }
      });
      return { k: key, c: n.c, l: typeof n.l === 'number' ? n.l : 0, p: p, o: from, ch: ch };
    }).filter(Boolean);
  }
  return walk(got.tree, 0);
}

function uiNumber(v, digits, from) {
  if (typeof v !== 'number') return v === null || v === undefined ? '–' : String(v);
  var a = Math.abs(v), d = digits;
  // 원문 숫자를 반올림해 보여 주면 원문과 다른 값이 된다
  if (d === undefined && (from === 's' || from === 'a')) d = 10;
  if (d === undefined) d = a >= 1000 ? 0 : a >= 10 ? 1 : a >= 1 || a === 0 ? 2 : Math.min(8, 1 - Math.floor(Math.log(a) / Math.LN10) + 1);
  d = Math.max(0, Math.min(10, Math.round(d)));
  // 네 자리에는 쉼표를 안 넣는다. 연도가 2,024로 보인다
  return v.toLocaleString('ko-KR', { maximumFractionDigits: d, minimumFractionDigits: digits === undefined ? 0 : d, useGrouping: a >= 10000 });
}

/** step을 안 적으면 정수 범위는 1씩, 좁은 범위는 100칸으로 나눈다 */
function uiStep(lo, hi) {
  return lo % 1 === 0 && hi % 1 === 0 && hi - lo >= 5 ? 1 : (hi - lo) / 100;
}

function uiRender(nodes, slots) {
  function el(k, t, a, c, extra) {
    var out = { k: k, t: t, a: a || {}, c: c || [] };
    if (extra) Object.keys(extra).forEach(function (x) { out[x] = extra[x]; });
    return out;
  }
  function cls(base, mods) {
    return mods.filter(Boolean).reduce(function (s, m) { return s + ' ' + base + '-' + m; }, base);
  }
  function hasDigit(v) { return typeof v === 'number' || /\\d/.test(String(v)); }
  /** 값 하나. 원문, 가정, 계산을 모양과 제목으로 가른다 */
  function mark(k, shown, from) {
    if (!from || !hasDigit(shown)) return shown;
    return el(k, 'span', { class: 'ud-v ud-v-' + from, title: UI_ORIGIN[from] }, [String(shown)]);
  }
  function badge(k, from) {
    return from ? el(k, 'span', { class: 'ud-from ud-from-' + from }, [UI_ORIGIN[from]]) : null;
  }
  function withUnit(v, unit) { return unit ? v + (/^[a-z]/i.test(unit) ? ' ' : '') + unit : v; }
  function kids(n) { return n.ch.map(one); }
  function textProp(n, name) {
    var v = n.p[name];
    return v === undefined ? null : mark(name, v, n.o[name]);
  }
  function chart(n) {
    var W = 640, H = 240, L = 52, R = 12, T = 14, B = 30;
    var rows = (Array.isArray(n.p.data) ? n.p.data : []).filter(function (r) { return r && typeof r === 'object'; }).slice(0, ${UI_LIMITS.chartPoints});
    var ys = (n.p.y || []).slice(0, ${UI_LIMITS.chartSeries});
    var num = function (r, y) { return typeof r[y.key] === 'number' ? r[y.key] : null; };
    var all = [];
    rows.forEach(function (r) { ys.forEach(function (y) { var v = num(r, y); if (v !== null) all.push(v); }); });
    if (!rows.length || !all.length) return el('empty', 'p', { class: 'ud-muted' }, ['그릴 값이 없어요']);
    var lo = Math.min(0, Math.min.apply(null, all)), hi = Math.max(0, Math.max.apply(null, all));
    if (hi === lo) hi = lo + 1;
    var rough = (hi - lo) / 4, mag = Math.pow(10, Math.floor(Math.log(rough) / Math.LN10));
    var step = [1, 2, 2.5, 5, 10].map(function (m) { return m * mag; }).filter(function (s) { return s >= rough; })[0] || rough;
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    var py = function (v) { return T + (H - T - B) * (1 - (v - lo) / (hi - lo)); };
    var slot = (W - L - R) / rows.length;
    var px = function (i) { return L + slot * (i + 0.5); };
    var f = function (x) { return Math.round(x * 10) / 10; };
    var out = [];
    for (var g = 0; lo + g * step <= hi + step / 2 && g < 12; g++) {
      var gv = lo + g * step;
      out.push(el('g' + g, 'line', { class: 'ud-grid', x1: L, x2: W - R, y1: f(py(gv)), y2: f(py(gv)) }));
      out.push(el('gt' + g, 'text', { class: 'ud-tick', x: L - 6, y: f(py(gv) + 4), 'text-anchor': 'end' }, [uiNumber(gv)]));
    }
    var every = Math.ceil(rows.length / 10);
    rows.forEach(function (r, i) {
      var on = n.p.highlight !== undefined && n.p.highlight !== null && String(r[n.p.x]) === String(n.p.highlight);
      if (on) out.push(el('hl', 'rect', { class: 'ud-hl', x: f(px(i) - slot / 2), y: T, width: f(slot), height: H - T - B }));
      if (i % every === 0 || on) out.push(el('x' + i, 'text', { class: 'ud-tick', x: f(px(i)), y: H - 10, 'text-anchor': 'middle' }, [String(typeof r[n.p.x] === 'number' ? uiNumber(r[n.p.x]) : r[n.p.x])]));
    });
    ys.forEach(function (y, s) {
      if (n.p.type === 'line') {
        var pts = [];
        rows.forEach(function (r, i) { var v = num(r, y); if (v !== null) pts.push(f(px(i)) + ',' + f(py(v))); });
        out.push(el('l' + s, 'polyline', { class: 'ud-line ud-s' + (s + 1), points: pts.join(' ') }));
      }
      var bw = Math.min(48, slot * 0.7 / ys.length);
      rows.forEach(function (r, i) {
        var v = num(r, y);
        if (v === null) return;
        var name = el('t', 'title', {}, [String(r[n.p.x]) + ' · ' + y.label + ' ' + withUnit(uiNumber(v, y.digits), y.unit)]);
        if (n.p.type === 'line') {
          if (rows.length <= 24) out.push(el('p' + s + '-' + i, 'circle', { class: 'ud-dot ud-s' + (s + 1), cx: f(px(i)), cy: f(py(v)), r: 3.5 }, [name]));
          return;
        }
        var x = px(i) + (s - ys.length / 2) * bw;
        out.push(el('b' + s + '-' + i, 'rect', { class: 'ud-bar ud-s' + (s + 1), x: f(x + 1), y: f(Math.min(py(v), py(0))), width: f(Math.max(1, bw - 2)), height: f(Math.max(1, Math.abs(py(v) - py(0)))) }, [name]));
        if (rows.length * ys.length <= 10) out.push(el('v' + s + '-' + i, 'text', { class: 'ud-barv', x: f(x + bw / 2), y: f(Math.min(py(v), py(0)) - 4), 'text-anchor': 'middle' }, [uiNumber(v, y.digits)]));
      });
    });
    var said = rows.slice(0, 12).map(function (r) {
      return String(r[n.p.x]) + ': ' + ys.map(function (y) { return y.label + ' ' + withUnit(uiNumber(num(r, y), y.digits), y.unit); }).join(', ');
    }).join('; ');
    return el('svg', 'svg', { class: 'ud-svg', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': said }, out);
  }
  /** 그림 안 글자. SVG에서는 span을 못 써서 tspan으로 넣는다 */
  function sceneText(k, v, from) {
    var s = typeof v === 'number' ? uiNumber(v, undefined, from) : String(v === undefined ? '' : v);
    return el(k, 'tspan', from && hasDigit(s) ? { class: 'ud-v ud-v-' + from } : {}, [s]);
  }
  function shape(n) {
    var p = n.p, tone = 'ud-shape ud-tone-' + (p.tone || 'neutral') + (p.faded ? ' ud-faded' : '');
    var put = function (kind, kids) {
      return el(n.k, 'g', { class: tone + ' ud-' + kind, transform: 'translate(' + (p.x || 0) + ' ' + (p.y || 0) + ')' }, kids);
    };
    if (n.c === 'Dot') return put('dot-shape', [el('c', 'circle', { r: p.r === undefined ? 8 : Math.max(0, p.r) })]);
    if (n.c === 'Block') {
      var w = Math.max(0, p.w || 0), h = Math.max(0, p.h || 0), two = p.label !== undefined && p.note !== undefined ? 9 : 0;
      var line = function (name, y, cls) {
        return p[name] === undefined ? null : el(name, 'text', { class: cls, x: w / 2, y: y, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, [sceneText('s', p[name], n.o[name])]);
      };
      return put('block', [el('r', 'rect', { width: w, height: h, rx: 8 }), line('label', h / 2 - two, 'ud-st-body'), line('note', h / 2 + two, 'ud-st-small')]);
    }
    if (n.c === 'Line') {
      var x1 = p.x1 || 0, y1 = p.y1 || 0, x2 = p.x2 || 0, y2 = p.y2 || 0, a = Math.atan2(y2 - y1, x2 - x1);
      var wing = function (t) { return (Math.round((x2 - 10 * Math.cos(a + t)) * 10) / 10) + ',' + (Math.round((y2 - 10 * Math.sin(a + t)) * 10) / 10); };
      return el(n.k, 'g', { class: tone + ' ud-edge' + (p.dashed ? ' ud-dashed' : '') }, [
        el('l', 'line', { x1: x1, y1: y1, x2: x2, y2: y2 }),
        p.arrow ? el('a', 'polygon', { points: x2 + ',' + y2 + ' ' + wing(0.45) + ' ' + wing(-0.45) }) : null]);
    }
    if (n.c === 'Label') {
      return put('word', [el('t', 'text', { class: 'ud-st-' + (p.size || 'body'), 'text-anchor': p.anchor || 'middle', 'dominant-baseline': 'central' }, n.ch.map(function (c) {
        if (uiHas(c, 't')) return sceneText(c.k, c.t, c.o);
        return c.c === 'Value' ? sceneText(c.k, withUnit(uiNumber(c.p.value, c.p.digits, c.o.value), c.p.unit), c.o.value) : null;
      }))]);
    }
    return null;
  }
  /** SVG 안에는 오류 상자를 못 넣어서 그림에서 빠진 것들을 모아 그림 아래에 적는다 */
  function dropped(list, at) {
    return list.reduce(function (out, c) {
      return out.concat(c.c === '$Error' ? one({ k: at + c.k, c: c.c, p: c.p }) : dropped(c.ch || [], at + c.k + '/'));
    }, []);
  }
  function one(n) {
    if (uiHas(n, 't')) return mark(n.k, typeof n.t === 'number' ? uiNumber(n.t, undefined, n.o) : n.t, n.o) || '';
    var p = n.p, k = n.k, fromRows;
    switch (n.c) {
      case '$Heading': return el(k, p.level > 3 ? 'h5' : 'h4', { class: 'ud-h' }, kids(n));
      case '$P': return el(k, 'p', {}, kids(n));
      case '$Ul': return el(k, 'ul', {}, kids(n));
      case '$Ol': return el(k, 'ol', {}, kids(n));
      case '$Li': return el(k, 'li', {}, kids(n));
      case '$Strong': return el(k, 'strong', {}, kids(n));
      case '$Code': return el(k, 'code', {}, kids(n));
      case '$Error': return el(k, 'span', { class: 'ud-error', role: 'note' }, ['이 부분은 그리지 못했어요', p.message ? ' (' + p.message + ')' : '']);
      case 'Box': return el(k, 'div', { class: cls('ud-box', [p.direction || 'column', 'gap' + (p.gap === undefined ? 2 : p.gap), p.align && 'a-' + p.align, p.frame && 'frame']) }, kids(n));
      case 'Grid': return el(k, 'div', { class: cls('ud-grid-box', ['c' + (p.columns || 2), 'gap' + (p.gap === undefined ? 2 : p.gap)]) }, kids(n));
      case 'Scene': return el(k, 'div', { class: 'ud-scene ud-scroll' }, [el('svg', 'svg', { class: 'ud-svg', viewBox: '0 0 ${SCENE_WIDTH} ' + (p.height || ${SCENE_HEIGHT}), role: 'img', 'aria-label': p.label || '' }, n.ch.map(shape))].concat(dropped(n.ch, 'lost/')));
      case 'Text': return el(k, 'div', { class: cls('ud-text', [p.tone, p.size]) }, kids(n));
      case 'Callout': return el(k, 'div', { class: cls('ud-callout', [p.tone || 'neutral']) }, [p.title ? el('title', 'b', {}, [textProp(n, 'title')]) : null, el('body', 'div', {}, kids(n))]);
      case 'Assumption': return el(k, 'div', { class: 'ud-callout ud-callout-warning' }, [el('title', 'b', {}, ['원문에 없는 가정']), el('body', 'div', {}, kids(n))]);
      case 'Details': return el(k, 'details', { 'data-scope': 'disclosure', 'data-part': 'root', 'data-variant': 'quiet' }, [el('s', 'summary', { 'data-scope': 'disclosure', 'data-part': 'trigger' }, [textProp(n, 'summary')]), el('body', 'div', { class: 'ud-box ud-box-column ud-box-gap2' }, kids(n))], { once: p.open ? { open: '' } : {} });
      case 'Stat': return el(k, 'div', { class: cls('ud-stat', [p.tone]) }, [
        el('l', 'span', { class: 'ud-stat-label' }, [textProp(n, 'label')]),
        el('v', 'span', { class: 'ud-stat-value' }, [el('n', 'span', {}, [uiNumber(p.value, p.digits, n.o.value)]), p.unit ? el('u', 'span', { class: 'ud-unit' }, [p.unit]) : null]),
        hasDigit(p.value) ? badge('b', n.o.value) : null,
        p.note ? el('note', 'span', { class: 'ud-muted' }, [textProp(n, 'note')]) : null]);
      case 'Value': return mark(k, withUnit(uiNumber(p.value, p.digits, n.o.value), p.unit), n.o.value);
      case 'Meter': {
        var share = p.max > 0 && p.value !== undefined ? Math.max(0, Math.min(1, p.value / p.max)) : 0;
        return el(k, 'div', { class: cls('ud-meter', [p.tone]) }, [
          el('h', 'div', { class: 'ud-row' }, [el('l', 'span', {}, [textProp(n, 'label')]), el('v', 'b', {}, [mark('m', withUnit(uiNumber(p.value, p.digits, n.o.value), p.unit), n.o.value)])]),
          el('t', 'div', { class: 'ud-track', role: 'meter', 'aria-label': p.label || '', 'aria-valuemin': 0, 'aria-valuemax': p.max || 0, 'aria-valuenow': p.value || 0 }, [el('f', 'span', { class: 'ud-fill' }, [], { width: Math.round(share * 1000) / 10 })])]);
      }
      case 'Button': return el(k, 'button', { type: 'button', 'data-scope': 'button', 'data-part': 'root', class: p.variant === 'primary' ? 'ud-primary' : '', 'aria-disabled': p.disabled ? 'true' : 'false' }, kids(n), { on: !p.disabled && p.onClick && { click: p.onClick.$fn } });
      case 'Slider': {
        var shown = withUnit(uiNumber(p.value, p.digits), p.unit);
        return el(k, 'label', { class: 'ud-slider' }, [
          el('h', 'span', { class: 'ud-row' }, [el('l', 'span', {}, [textProp(n, 'label')]), el('v', 'b', {}, [mark('m', shown, 'a')])]),
          el('i', 'input', { type: 'range', min: p.min, max: p.max, step: p.step || uiStep(p.min, p.max), 'aria-valuetext': shown }, [], { value: p.value, on: p.onChange && { input: p.onChange.$fn } })]);
      }
      case 'Choice': return el(k, 'div', { class: 'ud-choice' }, [
        el('l', 'span', { class: 'ud-muted' }, [textProp(n, 'label')]),
        el('g', 'div', { 'data-scope': 'toggle-group', 'data-part': 'root', role: 'group', 'aria-label': p.label || '' }, (p.options || []).map(function (o) {
          var on = o.value === p.value;
          return el('o' + o.value, 'button', { type: 'button', 'data-scope': 'toggle-group', 'data-part': 'item', 'data-state': on ? 'on' : 'off', 'aria-pressed': on ? 'true' : 'false' }, [o.label], { on: p.onChange && { click: p.onChange.$fn }, arg: o.value });
        }))]);
      case 'Switch': return el(k, 'label', { class: 'ud-switch' }, [el('i', 'input', { type: 'checkbox', role: 'switch' }, [], { checked: !!p.checked, on: p.onChange && { change: p.onChange.$fn } }), el('l', 'span', {}, [textProp(n, 'label')])]);
      case 'List': return el(k, p.ordered ? 'ol' : 'ul', {}, (Array.isArray(p.items) ? p.items : []).map(function (x, i) { return el('i' + i, 'li', {}, [mark('m', x === null || typeof x === 'object' ? '' : x, n.o.items)]); }));
      case 'Steps': return el(k, 'ol', { 'data-scope': 'steps', 'data-part': 'root' }, (Array.isArray(p.items) ? p.items : []).map(function (x, i) {
        var obj = x && typeof x === 'object';
        var state = p.active === undefined ? '' : i < p.active ? 'done' : i === p.active ? 'current' : 'todo';
        var a = { 'data-scope': 'steps', 'data-part': 'item' };
        if (state) a['data-state'] = state;
        if (state === 'current') a['aria-current'] = 'step';
        return el('i' + i, 'li', a, [el('t', 'b', {}, [mark('m', String(obj ? x.title : x), n.o.items)]), obj && x.body ? el('b', 'div', { class: 'ud-muted' }, [mark('m', String(x.body), n.o.items)]) : null]);
      }));
      case 'Table': {
        var rows = Array.isArray(p.rows) ? p.rows : [], cols = p.columns || [];
        fromRows = n.o.rows || {};
        var numeric = function (c) { return rows.some(function (r) { return r && typeof r[c.key] === 'number'; }); };
        return el(k, 'div', { class: 'ud-scroll' }, [el('t', 'table', { class: 'ud-table' }, [
          p.caption ? el('cap', 'caption', {}, [el('s', 'span', {}, [textProp(n, 'caption')])]) : null,
          el('h', 'thead', {}, [el('r', 'tr', {}, cols.map(function (c) {
            var from = uiHas(fromRows, c.key) ? fromRows[c.key] : fromRows['*'];
            return el('c' + c.key, 'th', { scope: 'col', class: numeric(c) ? 'ud-num' : '' }, [c.label + (c.unit ? ' (' + c.unit + ')' : ''), numeric(c) ? badge('b', from) : null]);
          }))]),
          el('b', 'tbody', {}, rows.map(function (r, i) {
            return el('r' + i, 'tr', { class: p.highlight === i ? 'ud-on' : '' }, cols.map(function (c) {
              var v = r && typeof r === 'object' ? r[c.key] : null;
              return el('c' + c.key, 'td', { class: typeof v === 'number' ? 'ud-num' : '' }, [typeof v === 'object' ? '–' : uiNumber(v, c.digits, uiHas(fromRows, c.key) ? fromRows[c.key] : fromRows['*'])]);
            }));
          }))])]);
      }
      case 'Chart': {
        fromRows = n.o.data || {};
        var ys = (p.y || []).slice(0, ${UI_LIMITS.chartSeries});
        return el(k, 'figure', { class: 'ud-chart' }, [
          el('lg', 'div', { class: 'ud-legend' }, ys.map(function (y, s) {
            return el('y' + s, 'span', {}, [el('d', 'span', { class: 'ud-key ud-s' + (s + 1) }), y.label + (y.unit ? ' (' + y.unit + ')' : ''), badge('b', uiHas(fromRows, y.key) ? fromRows[y.key] : fromRows['*'])]);
          })),
          el('plot', 'div', { class: 'ud-scroll' }, [chart(n)]), p.caption ? el('cap', 'figcaption', {}, [textProp(n, 'caption')]) : null]);
      }
      case 'Diagram': return el(k, 'div', { class: 'ud-diagram' }, [], { slot: typeof p.data === 'number' && p.data >= 0 && p.data < slots ? p.data : -1 });
    }
    return null;
  }
  return nodes.map(one);
}
`;

/** 정적 화면을 만들 때 Node에서 쓰는 요소 꼴 */
export interface UiVNode {
  k: string;
  t: string;
  a: Record<string, string | number>;
  c: (UiVNode | string | null)[];
  on?: Record<string, string>;
  arg?: string;
  value?: number;
  checked?: boolean;
  width?: number;
  slot?: number;
  once?: Record<string, string>;
}

export interface UiTreeNode {
  k: string;
  c?: string;
  t?: string | number;
  /** 문서의 줄 번호 */
  l?: number;
  p?: Record<string, unknown>;
  o?: unknown;
  ch?: UiTreeNode[];
}

export interface UiPropIssue {
  code: 'bad_prop';
  line: number;
  where: string;
  message: string;
}

interface UiTreeFns {
  uiCheckTree: (raw: string, issues?: UiPropIssue[]) => UiTreeNode[] | null;
  uiRender: (nodes: UiTreeNode[], slots: number) => (UiVNode | string | null)[];
}

export const uiTree = new Function(
  `${UI_TREE_JS}; return { uiCheckTree: uiCheckTree, uiRender: uiRender };`,
)() as UiTreeFns;

const VOID_TAGS = new Set(['input']);

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 정적 화면의 HTML. 조작할 수 없는 자리라 버튼과 입력은 막아 둔다 */
export function uiStaticHtml(nodes: readonly (UiVNode | string | null)[], slots: string[]): string {
  return nodes
    .map((n) => {
      if (n === null) return '';
      if (typeof n === 'string') return escapeHtml(n);
      const attrs = Object.entries({ ...n.a, ...n.once })
        .filter(([, v]) => v !== '' || n.once?.open !== undefined)
        .map(([k, v]) => ` ${k}="${escapeHtml(String(v))}"`);
      if (n.t === 'button' || n.t === 'input') attrs.push(' disabled');
      if (n.value !== undefined) attrs.push(` value="${n.value}"`);
      if (n.checked) attrs.push(' checked');
      if (n.width !== undefined) attrs.push(` style="width:${n.width}%"`);
      const open = `<${n.t}${attrs.join('')}>`;
      if (VOID_TAGS.has(n.t)) return open;
      const inner = n.slot === undefined ? uiStaticHtml(n.c, slots) : (slots[n.slot] ?? '');
      return `${open}${inner}</${n.t}>`;
    })
    .join('');
}
