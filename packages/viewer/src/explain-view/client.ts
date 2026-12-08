import { createHash } from 'node:crypto';

/** 보기 세 가지. 코드만, 산문과 코드 나란히, 쉬운 말(산문)을 먼저 읽고 코드는 아래 */
export const EXPLAIN_VIEWS = ['code', 'side', 'plain'] as const;
export type ExplainView = (typeof EXPLAIN_VIEWS)[number];

/**
 * 나란히 보기 화면 스크립트. 고른 구절과 보기는 뿌리 요소의 data 속성(data-selected, data-view)에만 둔다.
 * 보기를 바꿀 때 마크업을 다시 그리지 않으므로 고른 구절과 줄 강조가 그대로 남는다.
 * 구절과 칩은 data-anchor, data-file, data-start, data-end로 코드 줄을 가리키고 스크립트는 클래스를 읽지 않는다.
 * 주소의 해시(#a=구절&v=보기)에 상태를 적어 새로 고쳐도 같은 자리로 돌아온다
 */
export const EXPLAIN_VIEW_JS = `(function(){
var root=document.querySelector('[data-xv-root]');if(!root)return;
var VIEWS=${JSON.stringify(EXPLAIN_VIEWS)};
function each(sel,fn){var l=root.querySelectorAll(sel);for(var i=0;i<l.length;i++)fn(l[i]);}
function source(id){var l=root.querySelectorAll('[data-anchor][data-start]');for(var i=0;i<l.length;i++){if(l[i].getAttribute('data-anchor')===id)return l[i];}return null;}
function save(){var a=root.getAttribute('data-selected'),v=root.getAttribute('data-view');var h='v='+encodeURIComponent(v||'')+(a?'&a='+encodeURIComponent(a):'');try{history.replaceState(null,'','#'+h);}catch(e){}}
function select(id,quiet){
var src=source(id);if(!src)return false;
var file=src.getAttribute('data-file'),s=+src.getAttribute('data-start'),e=+src.getAttribute('data-end');
root.setAttribute('data-selected',id);
each('[data-anchor]',function(el){el.setAttribute('aria-pressed',el.getAttribute('data-anchor')===id?'true':'false');});
var first=null;
each('[data-line]',function(el){var n=+el.getAttribute('data-line');if(el.getAttribute('data-file')===file&&n>=s&&n<=e){el.setAttribute('data-hl','');if(!first)first=el;}else el.removeAttribute('data-hl');});
var now=root.querySelector('[data-xv-now]');if(now)now.textContent=src.getAttribute('data-passage')||'';
if(first&&!quiet&&first.scrollIntoView)first.scrollIntoView({block:'nearest'});
save();return true;}
function setView(v){
if(VIEWS.indexOf(v)<0)return false;
root.setAttribute('data-view',v);
each('[data-view-set]',function(b){var on=b.getAttribute('data-view-set')===v;b.setAttribute('aria-pressed',on?'true':'false');b.setAttribute('data-state',on?'on':'off');});
save();return true;}
root.addEventListener('click',function(ev){
var t=ev.target&&ev.target.closest?ev.target.closest('[data-anchor],[data-view-set]'):null;if(!t||!root.contains(t))return;
if(t.hasAttribute('data-view-set'))setView(t.getAttribute('data-view-set'));else select(t.getAttribute('data-anchor'));});
var p={};(location.hash||'').replace(/^#/,'').split('&').forEach(function(kv){var i=kv.indexOf('=');if(i>0){try{p[kv.slice(0,i)]=decodeURIComponent(kv.slice(i+1));}catch(e){}}});
if(p.v)setView(p.v);
var start=p.a||root.getAttribute('data-selected');if(start)select(start,true);
window.gestaltExplainView={select:select,setView:setView};
})();`;

export const EXPLAIN_VIEW_JS_SHA256 = createHash('sha256')
  .update(EXPLAIN_VIEW_JS, 'utf8')
  .digest('base64');
