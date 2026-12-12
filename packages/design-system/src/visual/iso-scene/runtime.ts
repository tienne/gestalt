/**
 * 아이소메트릭 장면 런타임. VISUAL_STEP_JS가 단계를 바꿀 때 보내는 `gestalt-visual-step` 이벤트를 받아
 * `data-iso` 조건대로 상태 클래스와 표시 여부를 바꾸고 지표 값을 갈아 끼운다.
 * 선 위 토큰은 화면에 보이는 장면에서만 흐르고 모션 축소 환경에서는 렌더러가 놓은 정지 자리에 그대로 둔다.
 * 템플릿 문자열 안의 ES5라 백틱과 달러-중괄호를 쓰지 않는다.
 */
export const ISO_SCENE_JS = `(function(){
  function reduced(){
    var root = document.documentElement;
    if (root.getAttribute('data-gestalt-motion') === 'full') return false;
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function hit(spec, k){
    var m = /^([a-z]+)@(\\d+)-(\\d*)$/.exec(spec);
    if (!m) return null;
    var a = Number(m[2]);
    var b = m[3] === '' ? Infinity : Number(m[3]);
    return { name: m[1], on: k >= a && k <= b };
  }
  function apply(fig, k){
    fig.querySelectorAll('[data-iso]').forEach(function(el){
      el.getAttribute('data-iso').split(' ').forEach(function(spec){
        var h = hit(spec, k);
        if (!h) return;
        if (h.name === 'show') el.classList.toggle('iso-hide', !h.on);
        else el.classList.toggle('is-' + h.name, h.on);
      });
    });
    fig.querySelectorAll('[data-iso-values]').forEach(function(el){
      var vals;
      try { vals = JSON.parse(el.getAttribute('data-iso-values')); } catch (e) { return; }
      var next = vals[k - 1];
      if (next === undefined || el.textContent === next) return;
      el.textContent = next;
      var card = el.closest('.iso-metric');
      if (card && !reduced()) { card.classList.remove('is-flash'); void card.offsetWidth; card.classList.add('is-flash'); }
    });
  }
  document.addEventListener('gestalt-visual-step', function(ev){
    var fig = ev.detail && ev.detail.fig;
    if (fig && fig.classList && fig.classList.contains('iso-scene')) apply(fig, ev.detail.k);
  });
  var visible = [];
  function period(fig){
    var raw = getComputedStyle(fig).getPropertyValue('--gestalt-motion-ambient').trim();
    var ms = parseFloat(raw);
    if (/s$/.test(raw) && !/ms$/.test(raw)) ms = ms * 1000;
    return ms > 0 ? ms : 3200;
  }
  function tokensOf(fig){
    var list = [];
    fig.querySelectorAll('.iso-link').forEach(function(link){
      var path = link.querySelector('.iso-link-line');
      if (!path || !path.getTotalLength) return;
      var len = path.getTotalLength();
      link.querySelectorAll('.iso-token').forEach(function(tok){
        list.push({ link: link, path: path, len: len, el: tok, f: Number(tok.getAttribute('data-iso-f')) || 0 });
      });
    });
    return list;
  }
  function frame(t){
    if (!visible.length) { running = false; return; }
    if (reduced()) { running = false; return; }
    visible.forEach(function(v){
      var p = v.period;
      v.tokens.forEach(function(o){
        if (o.link.classList.contains('iso-hide')) return;
        var f = (o.f + t / p) % 1;
        var pt = o.path.getPointAtLength(f * o.len);
        o.el.setAttribute('transform', 'translate(' + pt.x.toFixed(2) + ' ' + pt.y.toFixed(2) + ')');
        // 선 끝에서 갑자기 튀어나오지 않게 양 끝 12% 구간에서 흐려진다
        o.el.style.opacity = String(Math.max(0, Math.min(1, f / 0.12, (1 - f) / 0.12)));
      });
    });
    requestAnimationFrame(frame);
  }
  var running = false;
  function kick(){ if (!running && visible.length && !reduced()) { running = true; requestAnimationFrame(frame); } }
  function watch(fig){
    var entry = { fig: fig, tokens: tokensOf(fig), period: period(fig) };
    if (!entry.tokens.length) return;
    if (!('IntersectionObserver' in window)) { visible.push(entry); kick(); return; }
    new IntersectionObserver(function(es){
      es.forEach(function(e){
        var i = visible.indexOf(entry);
        if (e.isIntersecting && i < 0) visible.push(entry);
        if (!e.isIntersecting && i >= 0) visible.splice(i, 1);
      });
      kick();
    }).observe(fig);
  }
  function init(root){ (root || document).querySelectorAll('.iso-scene').forEach(watch); }
  window.gestaltIso = { init: init, apply: apply };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function(){ init(); }); else init();
})();`;
