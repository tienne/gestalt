import { createHash } from 'node:crypto';

/** 보기 세 가지. 코드만, 산문과 코드 나란히, 쉬운 말(산문)을 먼저 읽고 코드는 아래 */
export const EXPLAIN_VIEWS = ['code', 'side', 'plain'] as const;
export type ExplainView = (typeof EXPLAIN_VIEWS)[number];

/**
 * 나란히 보기 화면 스크립트. 고른 구절과 보기는 화면 최상위 요소의 data 속성(data-selected, data-view)에만 둔다.
 * 보기를 바꿀 때 마크업을 다시 그리지 않으므로 고른 구절과 줄 강조가 그대로 남는다.
 * 구절과 칩은 data-anchor, data-file, data-start, data-end로 코드 줄을 가리키고 스크립트는 클래스를 읽지 않는다.
 * 주소의 해시(#a=구절&v=보기)에 상태를 적어 새로 고쳐도 같은 자리로 돌아온다.
 * 두 열 나란히 보기에서는 코드 칸 안쪽만 굴리고 코드만 보기에서는 페이지를 굴린다. 쉬운 말 먼저와 한 열 나란히 보기에서는
 * 읽던 자리를 지키려고 굴리지 않고 아래 바의 코드 보기 버튼을 눌렀을 때만 첫 강조 줄로 간다.
 * 창 너비가 두 열 경계를 넘으면 그 버튼을 보일지 다시 정하고 두 열로 넓어지면 코드 칸 안에서 강조 줄로 간다.
 * 아래 바 문장은 넘쳐서 굴려야 할 때만 탭으로 닿게 한다. 두 열 나란히 보기의 코드 칸은 제 안에서 구르니 그때만 탭으로 닿게 한다.
 * 구절과 칩은 하나만 고르는 선택이라 토글을 뜻하는 aria-pressed 대신 aria-current로 고른 쪽을 알린다
 */
export const EXPLAIN_VIEW_JS = `(function(){
var root=document.querySelector('[data-xv-root]');if(!root)return;
var VIEWS=${JSON.stringify(EXPLAIN_VIEWS)};
function each(sel,fn){var l=root.querySelectorAll(sel);for(var i=0;i<l.length;i++)fn(l[i]);}
function source(id){var l=root.querySelectorAll('[data-anchor][data-start]');for(var i=0;i<l.length;i++){if(l[i].getAttribute('data-anchor')===id)return l[i];}return null;}
function twoCol(){return root.getAttribute('data-view')==='side'&&!!window.matchMedia&&window.matchMedia('(min-width:861px)').matches;}
function syncGoto(){var g=root.querySelector('[data-xv-goto]');if(!g)return;if(root.getAttribute('data-selected')&&root.getAttribute('data-view')!=='code'&&!twoCol())g.removeAttribute('hidden');else g.setAttribute('hidden','');}
function reveal(el){if(root.getAttribute('data-view')==='code'){if(el.scrollIntoView)el.scrollIntoView({block:'nearest'});return;}
if(!twoCol())return;var pane=root.querySelector('[data-xv-code]');if(!pane)return;var pr=pane.getBoundingClientRect(),r=el.getBoundingClientRect();
if(r.top<pr.top||r.bottom>pr.bottom)pane.scrollTop+=r.top-pr.top-pane.clientHeight/4;}
function syncFocusable(){var n=root.querySelector('[data-xv-now-text]');if(!n)return;if(n.scrollHeight>n.clientHeight)n.setAttribute('tabindex','0');else n.removeAttribute('tabindex');}
function syncCodePane(){var c=root.querySelector('[data-xv-code]');if(!c)return;if(twoCol())c.setAttribute('tabindex','0');else c.removeAttribute('tabindex');}
function focusLine(f){if(!f.hasAttribute('tabindex')){f.setAttribute('tabindex','-1');f.addEventListener('blur',function off(){f.removeEventListener('blur',off);f.removeAttribute('tabindex');});}
try{f.focus({preventScroll:true});}catch(e){f.focus();}}
function onWide(){syncGoto();syncCodePane();if(twoCol()){var f=root.querySelector('[data-line][data-hl]');if(f)reveal(f);}}
function put(box,cls,text){if(!text)return;if(box.firstChild)box.appendChild(document.createTextNode(' '));var s=document.createElement('span');s.className=cls;s.textContent=text;box.appendChild(s);}
function save(){var a=root.getAttribute('data-selected'),v=root.getAttribute('data-view');var h='v='+encodeURIComponent(v||'')+(a?'&a='+encodeURIComponent(a):'');try{history.replaceState(null,'','#'+h);}catch(e){}}
function select(id,quiet){
var src=source(id);if(!src)return false;
var file=src.getAttribute('data-file'),s=+src.getAttribute('data-start'),e=+src.getAttribute('data-end');
root.setAttribute('data-selected',id);
each('[data-anchor]',function(el){if(el.getAttribute('data-anchor')===id)el.setAttribute('aria-current','true');else el.removeAttribute('aria-current');});
var first=null;
each('[data-line]',function(el){var n=+el.getAttribute('data-line');if(el.getAttribute('data-file')===file&&n>=s&&n<=e){el.setAttribute('data-hl','');if(!first)first=el;}else el.removeAttribute('data-hl');});
var now=root.querySelector('[data-xv-now-text]');if(now){now.textContent='';put(now,'xv-now-psg',src.getAttribute('data-passage'));put(now,'xv-now-where',src.getAttribute('data-where'));put(now,'xv-now-note',src.getAttribute('data-note'));syncFocusable();}
if(first&&!quiet)reveal(first);
syncGoto();save();return true;}
function setView(v){
if(VIEWS.indexOf(v)<0)return false;
root.setAttribute('data-view',v);
each('[data-view-set]',function(b){var on=b.getAttribute('data-view-set')===v;b.setAttribute('aria-pressed',on?'true':'false');b.setAttribute('data-state',on?'on':'off');});
syncGoto();syncCodePane();save();return true;}
root.addEventListener('click',function(ev){
var t=ev.target&&ev.target.closest?ev.target.closest('[data-anchor],[data-view-set],[data-xv-goto]'):null;if(!t||!root.contains(t))return;
if(t.hasAttribute('data-xv-goto')){var f=root.querySelector('[data-line][data-hl]');if(f){focusLine(f);if(f.scrollIntoView)f.scrollIntoView({block:'center'});}}
else if(t.hasAttribute('data-view-set'))setView(t.getAttribute('data-view-set'));else select(t.getAttribute('data-anchor'));});
var p={};(location.hash||'').replace(/^#/,'').split('&').forEach(function(kv){var i=kv.indexOf('=');if(i>0){try{p[kv.slice(0,i)]=decodeURIComponent(kv.slice(i+1));}catch(e){}}});
if(p.v)setView(p.v);
syncCodePane();
var start=p.a||root.getAttribute('data-selected');if(start)select(start,true);
var wide=window.matchMedia?window.matchMedia('(min-width:861px)'):null;if(wide){if(wide.addEventListener)wide.addEventListener('change',onWide);else if(wide.addListener)wide.addListener(onWide);}
window.addEventListener('resize',syncFocusable);
window.gestaltExplainView={select:select,setView:setView};
})();`;

export const EXPLAIN_VIEW_JS_SHA256 = createHash('sha256')
  .update(EXPLAIN_VIEW_JS, 'utf8')
  .digest('base64');
