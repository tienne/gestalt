import { createHash } from 'node:crypto';
import { CANVAS_PAD, CARD_H, CARD_W, ZOOM_MAX, ZOOM_MIN } from './detail-model.js';

const sha256 = (js: string) => createHash('sha256').update(js, 'utf8').digest('base64');

/**
 * 목록 필터 칩. 고른 필터는 window.gestaltTrail.filter에 남겨 목록을 다시 그려도(실시간 갱신, 상세에서 돌아오기) 이어 쓴다.
 * 행을 누르면 그 행의 링크(#s/<id>)로 간다
 */
export const TRAIL_LIST_JS = `(function(){
var T=window.gestaltTrail=window.gestaltTrail||{filter:'all'};
var MATCH={all:function(){return true;},running:function(s){return s==='running';},gate:function(s){return s==='gate';},done:function(s){return s==='done'||s==='failed'||s==='idle';}};
T.applyFilter=function(f){
  if(!MATCH[f])f='all';T.filter=f;
  var root=document.getElementById('trail-list');if(!root)return;
  var chips=root.querySelectorAll('[data-filter]');
  for(var i=0;i<chips.length;i++)chips[i].setAttribute('aria-pressed',chips[i].getAttribute('data-filter')===f?'true':'false');
  var groups=root.querySelectorAll('tbody[data-group]');
  for(var g=0;g<groups.length;g++){
    var rows=groups[g].querySelectorAll('tr[data-id]'),n=0;
    for(var r=0;r<rows.length;r++){var ok=MATCH[f](rows[r].getAttribute('data-state'));rows[r].hidden=!ok;if(ok)n++;}
    groups[g].hidden=n===0;
    var c=groups[g].querySelector('.trail-count');if(c)c.textContent=String(n);
  }
};
document.addEventListener('click',function(e){
  var t=e.target;if(!t||!t.closest)return;
  var chip=t.closest('#trail-list [data-filter]');
  if(chip){T.applyFilter(chip.getAttribute('data-filter'));return;}
  var row=t.closest('#trail-list tr[data-id]');
  if(row&&!t.closest('a')){var a=row.querySelector('a.trail-link');if(a)location.hash=a.getAttribute('href').slice(1);}
});
T.applyFilter(T.filter);
})();`;

export const TRAIL_LIST_JS_SHA256 = sha256(TRAIL_LIST_JS);

/**
 * 해시 라우팅. #s/<id>면 그 세션의 template을 꺼내 상세를 보이고 아니면 목록으로 돌아와 고른 필터를 다시 건다.
 * 펼친 카드는 window.gestaltTrail.open에 남겨 같은 상세를 다시 그려도 이어 쓴다
 */
export const TRAIL_DETAIL_JS = `(function(){
var T=window.gestaltTrail=window.gestaltTrail||{filter:'all'};
T.open=T.open||{};
function template(id){var ts=document.querySelectorAll('template[data-detail]');for(var i=0;i<ts.length;i++)if(ts[i].getAttribute('data-detail')===id)return ts[i];return null;}
function setOpen(card,open){var head=card.querySelector('[data-toggle]'),list=card.querySelector('.trail-tasks');if(!head||!list)return;head.setAttribute('aria-expanded',open?'true':'false');list.hidden=!open;if(open)card.classList.add('is-open');else card.classList.remove('is-open');}
T.showDetail=function(id,refresh){
  var list=document.getElementById('trail-list'),view=document.getElementById('trail-detail');if(!view)return;
  var tpl=template(id);view.textContent='';
  if(tpl)view.appendChild(tpl.content.cloneNode(true));
  else{var p=document.createElement('div');p.className='ui-empty trail-detail-missing';p.textContent='이 세션을 찾을 수 없어요: '+id;var b=document.createElement('button');b.type='button';b.className='ui-button trail-back';b.setAttribute('data-back','');b.textContent='← 목록';view.appendChild(b);view.appendChild(p);}
  var opened=T.open[id]||{},cards=view.querySelectorAll('[data-group]');
  for(var i=0;i<cards.length;i++)if(opened[cards[i].getAttribute('data-group')])setOpen(cards[i],true);
  if(list)list.hidden=true;view.hidden=false;T.current=id;
  if(typeof T.onDetail==='function')T.onDetail(view,!!refresh);
};
T.route=function(){
  var m=/^#s\\/(.+)$/.exec(location.hash||''),list=document.getElementById('trail-list'),view=document.getElementById('trail-detail');
  if(m){var id;try{id=decodeURIComponent(m[1]);}catch(e){id=m[1];}var first=T.current!==id;T.showDetail(id);if(first&&view){var back=view.querySelector('[data-back]');if(back)back.focus();}return;}
  var was=T.current;T.current=null;
  if(view){view.hidden=true;view.textContent='';}
  if(list)list.hidden=false;
  if(typeof T.applyFilter==='function')T.applyFilter(T.filter);
  if(was&&list){var rows=list.querySelectorAll('tr[data-id]');for(var r=0;r<rows.length;r++)if(rows[r].getAttribute('data-id')===was){var a=rows[r].querySelector('a.trail-link');if(a)a.focus();break;}}
};
document.addEventListener('click',function(e){
  var t=e.target;if(!t||!t.closest)return;
  if(t.closest('#trail-detail [data-back]')){e.preventDefault();if(history.pushState)history.pushState(null,'',location.pathname+location.search);else location.hash='';T.route();return;}
  var head=t.closest('#trail-detail [data-toggle]');
  if(head){var card=head.closest('[data-group]');if(!card)return;var open=head.getAttribute('aria-expanded')!=='true';setOpen(card,open);var o=T.open[T.current]=T.open[T.current]||{};o[card.getAttribute('data-group')]=open;}
});
window.addEventListener('hashchange',T.route);
T.route();
})();`;

export const TRAIL_DETAIL_JS_SHA256 = sha256(TRAIL_DETAIL_JS);

/** 브라우저가 서버에 바뀐 게 있는지 묻는 주기. 서버는 db가 그대로면 204만 돌려준다 */
export const TRAIL_POLL_MS = 1000;

/**
 * 실시간 갱신. 서버가 띄운 화면(body[data-trail-live])에서만 돈다.
 * 바뀐 조각이 오면 목록과 상세 template을 갈아 끼우고 고른 필터, 펼친 카드, 포커스를 이어 쓴다
 */
export const TRAIL_LIVE_JS = `(function(){
var T=window.gestaltTrail=window.gestaltTrail||{filter:'all'};
var body=document.body;if(!body||!body.hasAttribute('data-trail-live')||typeof fetch!=='function')return;
var stamp=body.getAttribute('data-trail-stamp')||'',busy=false;
function focusKey(){
  var a=document.activeElement;if(!a||!a.closest)return null;
  var row=a.closest('#trail-list tr[data-id]');if(row)return {row:row.getAttribute('data-id')};
  var chip=a.closest('#trail-list [data-filter]');if(chip)return {chip:chip.getAttribute('data-filter')};
  var head=a.closest('#trail-detail [data-toggle]');if(head){var c=head.closest('[data-group]');return c?{group:c.getAttribute('data-group')}:null;}
  if(a.closest('#trail-detail [data-back]'))return {back:true};
  return null;
}
function restore(k){
  if(!k)return;var el=null,i,list;
  if(k.row){list=document.querySelectorAll('#trail-list tr[data-id]');for(i=0;i<list.length;i++)if(list[i].getAttribute('data-id')===k.row){el=list[i].querySelector('a.trail-link');break;}}
  else if(k.chip){list=document.querySelectorAll('#trail-list [data-filter]');for(i=0;i<list.length;i++)if(list[i].getAttribute('data-filter')===k.chip){el=list[i];break;}}
  else if(k.group){list=document.querySelectorAll('#trail-detail [data-group]');for(i=0;i<list.length;i++)if(list[i].getAttribute('data-group')===k.group){el=list[i].querySelector('[data-toggle]');break;}}
  else if(k.back)el=document.querySelector('#trail-detail [data-back]');
  if(el&&el.focus)el.focus();
}
T.applyView=function(v){
  if(!v||typeof v.stamp!=='string')return;
  stamp=v.stamp;var k=focusKey();
  var old=document.getElementById('trail-list'),box=document.createElement('div');box.innerHTML=v.list;
  var fresh=box.firstElementChild;
  if(old&&fresh){fresh.hidden=old.hidden;old.parentNode.replaceChild(fresh,old);}
  var tpl=document.getElementById('trail-templates');if(tpl)tpl.innerHTML=v.details;
  if(typeof T.applyFilter==='function')T.applyFilter(T.filter);
  if(T.current&&typeof T.showDetail==='function')T.showDetail(T.current,true);
  restore(k);
};
T.poll=function(){
  if(busy)return Promise.resolve();busy=true;
  return fetch('api/view?since='+encodeURIComponent(stamp),{cache:'no-store'})
    .then(function(r){return r.status===200?r.json().then(T.applyView):null;})
    .catch(function(){})
    .then(function(){busy=false;});
};
function tick(){T.poll().then(function(){setTimeout(tick,${TRAIL_POLL_MS});});}
setTimeout(tick,${TRAIL_POLL_MS});
})();`;

export const TRAIL_LIVE_JS_SHA256 = sha256(TRAIL_LIVE_JS);

/**
 * 캔버스 카메라. 화면 맞춤이 눌린 동안은 그래프 전체를 맞추되 40%로도 안 들어가면 지금 고치는 카드를 가운데 둔다.
 * 갱신으로 그 카드가 바뀌면 motion-slow 동안 옮겨 간다. 끌거나 줌하면 따라가기를 멈추고 그 자리를 세션별로 기억한다
 */
export const TRAIL_CAMERA_JS = `(function(){
var T=window.gestaltTrail=window.gestaltTrail||{filter:'all'};
var MIN=${ZOOM_MIN},MAX=${ZOOM_MAX},PAD=${CANVAS_PAD},CW=${CARD_W},CH=${CARD_H},STEP=1.2;
T.cam=T.cam||{};
function clamp(v,a,b){return Math.max(a,Math.min(b,v));}
function num(el,k){return Number(el.getAttribute(k))||0;}
function parts(){var view=document.getElementById('trail-detail');if(!view||view.hidden)return null;var c=view.querySelector('.trail-canvas[data-w]');if(!c)return null;var w=c.querySelector('.trail-world');return w?{canvas:c,world:w}:null;}
function size(c){return {w:c.clientWidth||num(c,'data-w')+PAD*2,h:c.clientHeight||num(c,'data-h')+PAD*2};}
function target(p){
  var c=p.canvas,v=size(c),W=num(c,'data-w'),H=num(c,'data-h');
  var z=clamp(Math.min((v.w-PAD*2)/W,(v.h-PAD*2)/H,1),MIN,1);
  var card=p.world.querySelector('.trail-card.is-active');
  function axis(view,full,at){
    if(full*z<=view-PAD*2)return (view-full*z)/2;
    if(at===null)return PAD;
    return clamp(view/2-at*z,view-full*z-PAD,PAD);
  }
  var cx=card?parseFloat(card.style.left)+CW/2:null,cy=card?parseFloat(card.style.top)+CH/2:null;
  return {follow:true,z:z,x:axis(v.w,W,cx),y:axis(v.h,H,cy)};
}
function r2(n){return Math.round(n*100)/100;}
function apply(p,st,animate){
  // 옮겨 가는 모습은 따라가기 중에 자리가 바뀔 때만 보인다. 이전 자리를 먼저 그려 둔 뒤 전환을 켜야 거기서 출발한다
  if(st.follow&&animate){p.world.getBoundingClientRect();p.canvas.classList.add('is-follow');}
  else p.canvas.classList.remove('is-follow');
  p.world.style.transform='translate('+r2(st.x)+'px,'+r2(st.y)+'px) scale('+r2(st.z*1e4)/1e4+')';
  p.canvas.setAttribute('data-follow',st.follow?'true':'false');
  var zl=p.canvas.querySelector('[data-cam-zoom]');if(zl)zl.textContent=Math.round(st.z*100)+'%';
  var fit=p.canvas.querySelector('[data-cam="fit"]');if(fit)fit.setAttribute('aria-pressed',st.follow?'true':'false');
}
function state(){return T.current?T.cam[T.current]:null;}
function save(st){if(T.current)T.cam[T.current]=st;}
T.follow=function(){var p=parts();if(!p)return;var st=target(p);save(st);apply(p,st,true);};
T.zoomBy=function(f,px,py){
  var p=parts();if(!p)return;var st=state()||target(p),v=size(p.canvas);
  if(!isFinite(px)||!isFinite(py)){px=v.w/2;py=v.h/2;}
  var z=clamp(st.z*f,MIN,MAX),k=z/st.z;
  st={follow:false,z:z,x:px-(px-st.x)*k,y:py-(py-st.y)*k};save(st);apply(p,st,false);
};
T.panBy=function(dx,dy){var p=parts();if(!p)return;var st=state()||target(p);st={follow:false,z:st.z,x:st.x+dx,y:st.y+dy};save(st);apply(p,st,false);};
var prev=T.onDetail;
T.onDetail=function(view,refresh){
  if(typeof prev==='function')prev(view,refresh);
  var p=parts();if(!p)return;var st=state();
  // 갱신이면 DOM이 새로 그려져 template 자리에서 출발한다. 기억한 자리를 먼저 놓는다
  if(st)apply(p,st,false);
  if(!st||st.follow){var next=target(p);save(next);apply(p,next,!!(st&&refresh));}
};
var drag=null;
document.addEventListener('pointerdown',function(e){
  var t=e.target;if(!t||!t.closest||e.button>0)return;
  var c=t.closest('#trail-detail .trail-canvas[data-w]');if(!c||t.closest('button,.trail-cam,.trail-tasks'))return;
  drag={x:e.clientX,y:e.clientY};c.classList.add('is-dragging');
});
document.addEventListener('pointermove',function(e){if(!drag)return;var dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag={x:e.clientX,y:e.clientY};T.panBy(dx,dy);});
document.addEventListener('pointerup',function(){if(!drag)return;drag=null;var p=parts();if(p)p.canvas.classList.remove('is-dragging');});
document.addEventListener('wheel',function(e){
  var t=e.target;if(!t||!t.closest)return;var c=t.closest('#trail-detail .trail-canvas[data-w]');if(!c)return;
  e.preventDefault();var r=c.getBoundingClientRect();
  T.zoomBy(e.deltaY<0?STEP:1/STEP,e.clientX-r.left,e.clientY-r.top);
},{passive:false});
document.addEventListener('click',function(e){
  var t=e.target;if(!t||!t.closest)return;var b=t.closest('#trail-detail [data-cam]');if(!b)return;
  var k=b.getAttribute('data-cam');
  if(k==='fit')T.follow();else if(k==='in')T.zoomBy(STEP);else if(k==='out')T.zoomBy(1/STEP);
});
if(T.current)T.onDetail(document.getElementById('trail-detail'),false);
})();`;

export const TRAIL_CAMERA_JS_SHA256 = sha256(TRAIL_CAMERA_JS);
