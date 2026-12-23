import { ALLOWED_GLOBALS, UI_LIMITS } from './components.js';

/**
 * 컴파일한 문서를 돌려 UI 트리를 내는 런타임. 브라우저의 Worker와 Node의 QuickJS가 같은 글자를 돌린다.
 * 문서 코드는 `build`의 매개변수로 받은 이름만 본다. 트리에는 JSON 값과 핸들러 ID만 싣고 함수는 여기 남긴다
 */
export const UI_RUNTIME_JS = `
function createUiRuntime(build) {
  var stringify = JSON.stringify;
  var made = new WeakSet();
  var states = [], cursor = 0, rendering = false, dirty = false, line = 0;
  var handlers = {}, errors = [];

  function text(e) { return e && e.message ? String(e.message) : String(e); }
  function fail(at, where, e, code) {
    if (errors.length < 20) errors.push({ code: code || 'runtime_error', line: at, where: where, message: text(e) });
  }
  function useState(init) {
    var i = cursor++;
    if (!states[i]) {
      var slot = { value: typeof init === 'function' ? init() : init, set: null };
      slot.set = function (next) {
        if (rendering) throw new Error('그리는 중에는 상태를 바꿀 수 없다. 핸들러 안에서 바꾼다');
        slot.value = typeof next === 'function' ? next(slot.value) : next;
        dirty = true;
      };
      states[i] = slot;
    }
    return [states[i].value, states[i].set];
  }
  function useMemo(fn) { return fn(); }
  function round(v, digits) { var p = Math.pow(10, digits || 0); return Math.round(v * p) / p; }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function range(from, to, step) {
    if (to === undefined) { to = from; from = 0; }
    step = step || 1;
    var out = [];
    for (var v = from, k = 0; (step > 0 ? v <= to : v >= to) && k < ${UI_LIMITS.rows}; v = from + step * ++k) out.push(v);
    return out;
  }
  function fmt(v, digits) {
    if (typeof v !== 'number') return String(v);
    if (!isFinite(v)) return '–';
    var s = digits === undefined ? String(round(v, Math.abs(v) < 1 ? 4 : 2)) : v.toFixed(digits);
    var parts = s.split('.');
    parts[0] = parts[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',');
    return parts.join('.');
  }
  function node(site, at, name, props, kids, from) {
    var n = { site: site, line: at, name: name, props: props, kids: kids, from: from };
    made.add(n);
    return n;
  }
  function broken(site, at, name, e) {
    fail(at, name, e);
    return node(site, at, '$Error', { message: at + '줄: ' + text(e) }, [], {});
  }
  // 요소와 식마다 따로 감싸서 한 자리가 던져도 옆 요소는 그린다
  function h(site, at, name, props, kids, from) {
    try { return node(site, at, name, props(), kids(), from); }
    catch (e) { return broken(site, at, name, e); }
  }
  function local(site, at, fn, props, kids) {
    try {
      var p = props();
      p.children = kids();
      var n = node(site, at, '$Fragment', { key: p.key }, [fn()(p)], {});
      return n;
    } catch (e) { return broken(site, at, '식', e); }
  }
  function group(kids) { return node(0, 0, '$Fragment', {}, kids(), {}); }
  function expr(site, at, fn, from) {
    try { return node(site, at, '$Value', { value: fn() }, [], from); }
    catch (e) { return broken(site, at, '식', e); }
  }
  function mark(at) { line = at; }

  function plain(v, at, where, depth) {
    if (v === null || v === undefined) return null;
    var t = typeof v;
    if (t === 'string' || t === 'boolean') return v;
    if (t === 'number') {
      if (isFinite(v)) return v;
      fail(at, where, new Error('숫자로 계산되지 않는다(' + v + ')'), 'bad_value');
      return null;
    }
    if (t !== 'object' || depth > 12) return null;
    if (made.has(v)) return null;
    if (Array.isArray(v)) return v.map(function (x) { return plain(x, at, where, depth + 1); });
    var out = {};
    Object.keys(v).forEach(function (k) { out[k] = plain(v[k], at, where, depth + 1); });
    return out;
  }
  function flatten(list, out, from, at, prefix) {
    list.forEach(function (c) {
      if (c === null || c === undefined || c === true || c === false || c === '') return;
      if (Array.isArray(c)) return flatten(c, out, from, at, prefix);
      if (typeof c === 'string' || typeof c === 'number') {
        out.push({ text: plain(c, at, '글', 0), from: from, prefix: prefix });
        return;
      }
      if (typeof c === 'object' && made.has(c)) {
        var named = c.props && c.props.key;
        var pre = prefix + (named === undefined || named === null || c.name === '$Value' ? '' : String(named) + '~');
        if (c.name === '$Fragment') return flatten(c.kids, out, from, c.line || at, pre);
        if (c.name === '$Value') return flatten([c.props.value], out, c.from, c.line, prefix);
        out.push({ node: c, prefix: prefix });
        return;
      }
      fail(at, '글', new Error('객체나 함수는 화면에 그릴 수 없다'));
    });
    return out;
  }
  function serialize(list, path, at) {
    var seen = {};
    return flatten(list, [], '', at, '').map(function (x) {
      var base = x.node
        ? x.prefix + (x.node.props.key === undefined || x.node.props.key === null
            ? 's' + x.node.site : 'k' + x.node.site + ':' + String(x.node.props.key))
        : x.prefix + 't';
      var nth = seen[base] || 0;
      seen[base] = nth + 1;
      var key = nth ? base + '#' + nth : base;
      if (!x.node) return { k: key, t: x.text === null ? '–' : x.text, o: x.from || '' };
      var n = x.node, props = {}, id = path + '/' + key;
      Object.keys(n.props).forEach(function (p) {
        var v = n.props[p];
        if (p === 'key' || v === undefined) return;
        if (typeof v === 'function') {
          handlers[id + '.' + p] = v;
          props[p] = { $fn: id + '.' + p };
        } else props[p] = plain(v, n.line, n.name + '.' + p, 0);
      });
      return { k: key, c: n.name, l: n.line, p: props, o: n.from, ch: serialize(n.kids, id, n.line) };
    });
  }

  var render = build(h, local, group, expr, mark, useState, useMemo, fmt, round, clamp, range);

  function paint() {
    cursor = 0; dirty = false; handlers = {}; line = 0;
    rendering = true;
    var out;
    try { out = render(); }
    catch (e) {
      fail(line, '{@body}', e);
      return stringify({ tree: null, errors: errors.splice(0) });
    } finally { rendering = false; }
    var tree = serialize([out], '', 0);
    return stringify({ tree: tree, errors: errors.splice(0) });
  }
  return {
    paint: paint,
    fire: function (id, arg) {
      var fn = Object.prototype.hasOwnProperty.call(handlers, id) ? handlers[id] : null;
      if (fn) {
        line = 0;
        try { fn(arg); } catch (e) { fail(0, id.split('.').pop(), e, 'event_error'); }
      }
      return paint();
    }
  };
}
`;

/** 문서 코드가 볼 매개변수 이름. createUiRuntime이 넘기는 순서와 같다 */
const BUILD_PARAMS = '__h, __c, __f, __e, __at, useState, useMemo, fmt, round, clamp, range';

/** 컴파일한 본문을 함수 식으로 감싼다. 바깥 스코프에는 런타임 변수가 없는 자리에 둔다 */
export const programExpression = (code: string): string =>
  `(function (${BUILD_PARAMS}) {"use strict";\n${code}\n})`;

/**
 * Worker 전역을 비우고 내장 객체를 얼린다. 문서 코드가 돌기 전에 부른다.
 * 네트워크를 막는 건 CSP고 이건 그 앞에 두는 한 겹이다
 */
export const LOCKDOWN_JS = `
function lockdown(scope) {
  var keep = {};
  ${JSON.stringify([...ALLOWED_GLOBALS])}.forEach(function (k) { keep[k] = 1; });
  var own = Object.getOwnPropertyNames, define = Object.defineProperty, up = Object.getPrototypeOf, freeze = Object.freeze;
  var intrinsics = [Object, Array, Function, String, Number, Boolean, RegExp, Map, Set, WeakSet, Error, Promise, Math, JSON];
  for (var o = scope; o && o !== Object.prototype; o = up(o)) {
    own(o).forEach(function (k) {
      if (keep[k] || k === 'constructor') return;
      try { if (delete o[k]) return; } catch (e) {}
      try { define(o, k, { value: undefined, writable: false, configurable: false }); } catch (e) {}
    });
  }
  intrinsics.forEach(function (f) { if (f.prototype) freeze(f.prototype); freeze(f); });
}
`;
