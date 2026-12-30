import { sha256Base64 } from '../csp.js';
import { CANVAS_PAD, CARD_H, CARD_W, ZOOM_MAX, ZOOM_MIN } from './view.js';

/** 방향키 한 번에 캔버스를 옮기는 거리(px) */
export const BLICK_PAN_PX = 40;

/**
 * 목록 필터 칩. 고른 필터는 window.gestaltBlick.filter에 남겨 목록을 다시 그려도(실시간 갱신, 상세에서 돌아오기) 이어 쓴다.
 * 행을 누르면 그 행의 링크(#s/<id>)로 간다
 */
export const BLICK_LIST_JS = `(function(){
var T=window.gestaltBlick=window.gestaltBlick||{filter:'all'};
var MATCH={all:function(){return true;},running:function(s){return s==='running';},gate:function(s){return s==='gate';},done:function(s){return s==='done'||s==='failed'||s==='idle';}};
T.applyFilter=function(f){
  if(!MATCH[f])f='all';T.filter=f;
  var root=document.getElementById('blick-list');if(!root)return;
  var chips=root.querySelectorAll('[data-filter]');
  for(var i=0;i<chips.length;i++)chips[i].setAttribute('aria-pressed',chips[i].getAttribute('data-filter')===f?'true':'false');
  var groups=root.querySelectorAll('tbody[data-group]');
  for(var g=0;g<groups.length;g++){
    var rows=groups[g].querySelectorAll('tr[data-id]'),n=0;
    for(var r=0;r<rows.length;r++){var ok=MATCH[f](rows[r].getAttribute('data-state'));rows[r].hidden=!ok;if(ok)n++;}
    groups[g].hidden=n===0;
    var c=groups[g].querySelector('.blick-count');if(c)c.textContent=String(n);
  }
};
document.addEventListener('click',function(e){
  var t=e.target;if(!t||!t.closest)return;
  var chip=t.closest('#blick-list [data-filter]');
  if(chip){T.applyFilter(chip.getAttribute('data-filter'));return;}
  var row=t.closest('#blick-list tr[data-id]');
  if(row&&!t.closest('a')){var a=row.querySelector('a.blick-link');if(a)location.hash=a.getAttribute('href').slice(1);}
});
T.applyFilter(T.filter);
})();`;

export const BLICK_LIST_JS_SHA256 = sha256Base64(BLICK_LIST_JS);

/**
 * 해시 라우팅. #s/<id>면 그 세션의 template을 꺼내 상세를 보이고 아니면 목록으로 돌아와 고른 필터를 다시 건다.
 * 펼친 카드는 window.gestaltBlick.open에, 펼친 단계 세부는 window.gestaltBlick.stages에 남겨 같은 상세를 다시 그려도 이어 쓴다.
 * 서버 화면은 template을 처음부터 싣지 않아서 T.loadDetail(실시간 갱신 스크립트)로 받아 온 뒤 그린다
 */
export const BLICK_DETAIL_JS = `(function(){
var T=window.gestaltBlick=window.gestaltBlick||{filter:'all'};
T.open=T.open||{};
T.stages=T.stages||{};
var index=null;
T.reindex=function(){index=new Map();var ts=document.querySelectorAll('#blick-templates template[data-detail]');for(var i=0;i<ts.length;i++)index.set(ts[i].getAttribute('data-detail'),ts[i]);};
T.template=function(id){var t=index?index.get(id):null;if(!t||!t.isConnected){T.reindex();t=index.get(id);}return t||null;};
function setOpen(card,open){var head=card.querySelector('[data-toggle]'),list=card.querySelector('.blick-tasks');if(!head||!list)return;head.setAttribute('aria-expanded',open?'true':'false');list.hidden=!open;if(open)card.classList.add('is-open');else card.classList.remove('is-open');}
function setStage(box,open){var d=box.querySelector('details');if(!d)return;d.open=open;d.setAttribute('data-state',open?'open':'closed');}
function notice(view,text,cls){var b=document.createElement('button');b.type='button';b.className='blick-back';b.setAttribute('data-scope','button');b.setAttribute('data-part','root');b.setAttribute('data-back','');b.textContent='← 목록';var p=document.createElement('div');p.className=cls;p.setAttribute('data-scope','empty');p.setAttribute('data-part','root');p.setAttribute('role','status');view.appendChild(b);view.appendChild(p);p.textContent=text;}
function keep(view){
  var k={files:0,tasks:{},focus:null},f=view.querySelector('.blick-files'),i;if(f)k.files=f.scrollTop;
  var ts=view.querySelectorAll('[data-group] .blick-tasks');
  for(i=0;i<ts.length;i++){var g=ts[i].closest('[data-group]');if(g&&ts[i].scrollTop)k.tasks[g.getAttribute('data-group')]=ts[i].scrollTop;}
  var a=document.activeElement;
  if(a&&a.closest&&view.contains(a)){var h=a.closest('[data-toggle]'),c=h&&h.closest('[data-group]');var st=a.closest('[data-stage]');if(c)k.focus={group:c.getAttribute('data-group')};else if(st)k.focus={stage:st.getAttribute('data-stage')};else if(a.closest('[data-back]'))k.focus={back:true};else if(a.classList.contains('blick-canvas'))k.focus={canvas:true};else if(a.classList.contains('blick-files'))k.focus={files:true};}
  return k;
}
function put(view,k){
  var f=view.querySelector('.blick-files'),cards=view.querySelectorAll('[data-group]'),el=null,i;if(f&&k.files)f.scrollTop=k.files;
  for(i=0;i<cards.length;i++){var g=cards[i].getAttribute('data-group'),l=cards[i].querySelector('.blick-tasks');if(l&&k.tasks[g])l.scrollTop=k.tasks[g];if(k.focus&&k.focus.group===g)el=cards[i].querySelector('[data-toggle]');}
  if(k.focus&&k.focus.stage){var ss=view.querySelectorAll('[data-stage]');for(i=0;i<ss.length;i++)if(ss[i].getAttribute('data-stage')===k.focus.stage)el=ss[i].querySelector('summary');}
  if(k.focus&&k.focus.back)el=view.querySelector('[data-back]');
  if(k.focus&&k.focus.canvas)el=view.querySelector('.blick-canvas');
  if(k.focus&&k.focus.files)el=f;
  // 되돌리는 초점이라 카메라가 따라 옮기면 안 된다. focusin이 이 표시를 보고 건너뛴다
  if(el&&el.focus){T.restoring=true;try{el.focus({preventScroll:true});}finally{T.restoring=false;}}
}
function paint(id,refresh,focusBack,res){
  var list=document.getElementById('blick-list'),view=document.getElementById('blick-detail');if(!view)return;
  var tpl=T.template(id),cls=res==='error'?'blick-detail-error':'blick-detail-missing';
  // 같은 안내가 떠 있으면 다시 그리지 않는다. 갈아 끼우면 화면 읽기 프로그램이 같은 문장을 또 읽는다
  if(!tpl&&refresh&&!view.hidden&&T.current===id&&view.querySelector('.'+cls))return;
  // 다시 그리면 펼친 카드 안과 파일 목록의 스크롤, 초점이 날아가서 같은 상세면 담아 두었다 되돌린다
  var k=refresh&&!view.hidden&&T.current===id?keep(view):null;
  view.textContent='';
  if(tpl)view.appendChild(tpl.content.cloneNode(true));
  else if(res==='error')notice(view,'상세를 불러오지 못했어요. 잠시 뒤 다시 열어 주세요','blick-detail-error');
  // --all 힌트는 레포로 좁힌 서버 화면(body[data-blick-scoped])에만 붙인다. 전부 띄운 화면은 다시 띄워도 더 보일 게 없고 정적 파일에는 컨덕터 링크가 없어 다른 레포 세션으로 올 일이 없다
  else notice(view,'이 세션을 찾을 수 없어요: '+id+(document.body.hasAttribute('data-blick-scoped')?'. 다른 레포 세션이면 gestalt blick --all로 띄워야 보여요':''),'blick-detail-missing');
  var opened=T.open[id]||{},cards=view.querySelectorAll('[data-group]');
  for(var i=0;i<cards.length;i++)if(opened[cards[i].getAttribute('data-group')])setOpen(cards[i],true);
  var staged=T.stages[id]||{},stages=view.querySelectorAll('[data-stage]');
  for(i=0;i<stages.length;i++)if(staged[stages[i].getAttribute('data-stage')])setStage(stages[i],true);
  if(list)list.hidden=true;view.hidden=false;T.current=id;
  if(typeof T.onDetail==='function')T.onDetail(view,!!refresh);
  if(k)put(view,k);
  if(focusBack){var back=view.querySelector('[data-back]');if(back)back.focus();}
}
T.showDetail=function(id,refresh,focusBack){
  var view=document.getElementById('blick-detail');if(!view)return;
  if(typeof T.loadDetail==='function'&&typeof T.staleDetail==='function'&&T.staleDetail(id)){
    if(!refresh||T.current!==id){var list=document.getElementById('blick-list');view.textContent='';notice(view,'불러오는 중이에요','blick-detail-loading');if(list)list.hidden=true;view.hidden=false;}
    T.current=id;
    T.loadDetail(id).then(function(res){if(res!=='stale'&&T.current===id)paint(id,refresh,focusBack,res);});
    return;
  }
  paint(id,refresh,focusBack);
};
T.route=function(){
  var m=/^#s\\/(.+)$/.exec(location.hash||''),list=document.getElementById('blick-list'),view=document.getElementById('blick-detail');
  if(m){var id;try{id=decodeURIComponent(m[1]);}catch(e){id=m[1];}T.showDetail(id,false,T.current!==id);return;}
  var was=T.current;T.current=null;
  if(view){view.hidden=true;view.textContent='';}
  if(list)list.hidden=false;
  if(typeof T.applyFilter==='function')T.applyFilter(T.filter);
  if(was&&list){var rows=list.querySelectorAll('tr[data-id]');for(var r=0;r<rows.length;r++)if(rows[r].getAttribute('data-id')===was){var a=rows[r].querySelector('a.blick-link');if(a)a.focus();break;}}
};
document.addEventListener('click',function(e){
  var t=e.target;if(!t||!t.closest)return;
  if(t.closest('#blick-detail [data-back]')){e.preventDefault();var home=document.body.getAttribute('data-blick-home')||'';if(history.pushState)history.pushState(null,'',location.pathname+location.search+home);else location.hash=home;T.route();if(window.gestaltTabs&&window.gestaltTabs.moved)window.gestaltTabs.moved();return;}
  var head=t.closest('#blick-detail [data-toggle]');
  if(head){var card=head.closest('[data-group]');if(!card)return;var open=head.getAttribute('aria-expanded')!=='true';setOpen(card,open);var o=T.open[T.current]=T.open[T.current]||{};o[card.getAttribute('data-group')]=open;}
});
// toggle은 버블링하지 않아서 캡처로 받는다
document.addEventListener('toggle',function(e){
  var d=e.target;if(!d||!d.closest)return;var box=d.closest('#blick-detail [data-stage]');if(!box||box.querySelector('details')!==d)return;
  d.setAttribute('data-state',d.open?'open':'closed');var o=T.stages[T.current]=T.stages[T.current]||{};o[box.getAttribute('data-stage')]=d.open;
},true);
window.addEventListener('hashchange',T.route);
T.route();
})();`;

export const BLICK_DETAIL_JS_SHA256 = sha256Base64(BLICK_DETAIL_JS);

/** 브라우저가 서버에 바뀐 게 있는지 묻는 주기. 서버는 db가 그대로면 204만 돌려준다 */
export const BLICK_POLL_MS = 1000;

/** 응답이 이보다 늦으면 끊는다. 끊지 않으면 busy가 안 풀려 폴링이 멈춘다 */
export const BLICK_FETCH_TIMEOUT_MS = 5000;

/** 실시간 갱신이 묻는 자리. 경로는 페이지 기준 상대 주소이고 스탬프는 body의 이 속성에서 읽는다 */
export interface BlickLiveRoutes {
  view: string;
  detail: string;
  stampAttr: string;
}

/**
 * 실시간 갱신. 서버가 띄운 화면(body[data-blick-live])에서만 돈다.
 * 목록과 세션별 상세 해시를 받아 목록을 갈아 끼우고 보던 상세는 해시가 바뀌었을 때만 다시 받아 그린다.
 * 탭이 숨겨져 있으면 묻지 않는다. 경로는 JSON으로 박아 따옴표가 섞여도 스크립트가 안 끊긴다
 */
export function blickLiveJs(routes: BlickLiveRoutes): string {
  const view = JSON.stringify(routes.view);
  const detail = JSON.stringify(routes.detail);
  const stampAttr = JSON.stringify(routes.stampAttr);
  return `(function(){
var T=window.gestaltBlick=window.gestaltBlick||{filter:'all'};
var body=document.body;if(!body||!body.hasAttribute('data-blick-live')||typeof fetch!=='function')return;
var stamp=body.getAttribute(${stampAttr})||'',busy=false;
// 탭 셸에 실리면 안 보는 탭의 뿌리는 문서에서 떨어진다. 그때 도착한 응답은 같은 id를 쓰는 다른 탭 요소를 집어서 버린다.
// 버린 상세는 탭에 돌아와 처음 묻는 갱신 뒤에 다시 받는다
var own=document.getElementById('blick-list'),root=own&&own.closest?own.closest('[data-tab-root]'):null,dropped=null;
function away(){return !!root&&!root.isConnected;}
// 직전에 받은 목록 조각. 트랜스크립트처럼 상세만 바뀐 갱신은 목록이 글자 하나 다르지 않아서 갈아 끼우지 않는다
var lastList=null;
function req(url,read){
  var ac=typeof AbortController==='function'?new AbortController():null,timer=0,opts={cache:'no-store'};
  if(ac){opts.signal=ac.signal;timer=setTimeout(function(){ac.abort();},${BLICK_FETCH_TIMEOUT_MS});}
  function done(){if(timer)clearTimeout(timer);}
  return fetch(url,opts).then(read).then(function(v){done();return v;},function(e){done();throw e;});
}
function get(url,kind){return req(url,function(r){return r.status===200?r[kind]():null;});}
function focusKey(){
  var a=document.activeElement;if(!a||!a.closest)return null;
  var row=a.closest('#blick-list tr[data-id]');if(row)return {row:row.getAttribute('data-id')};
  var chip=a.closest('#blick-list [data-filter]');if(chip)return {chip:chip.getAttribute('data-filter')};
  var keep=a.closest('#blick-list [data-keep]');if(keep)return {keep:keep.getAttribute('data-keep')};
  if(a.classList&&a.classList.contains('blick-table-wrap')&&a.closest('#blick-list'))return {wrap:true};
  return null;
}
// 표 위 안내처럼 목록 조각에 같이 실리는 요소는 data-keep 값으로 새 요소를 찾아 초점과 펼침, 세로 위치를 옮긴다
function kept(box,key){var l=box.querySelectorAll('[data-keep]');for(var i=0;i<l.length;i++)if(l[i].getAttribute('data-keep')===key)return l[i];return null;}
function restore(k){
  if(!k)return;var el=null,i,list;
  if(k.row){list=document.querySelectorAll('#blick-list tr[data-id]');for(i=0;i<list.length;i++)if(list[i].getAttribute('data-id')===k.row){el=list[i].querySelector('a.blick-link');break;}}
  else if(k.chip){list=document.querySelectorAll('#blick-list [data-filter]');for(i=0;i<list.length;i++)if(list[i].getAttribute('data-filter')===k.chip){el=list[i];break;}}
  else if(k.keep){list=document.getElementById('blick-list');el=list&&kept(list,k.keep);}
  else if(k.wrap)el=document.querySelector('#blick-list .blick-table-wrap');
  if(el&&el.focus)el.focus({preventScroll:true});
}
T.missing={};
// 404를 받은 세션은 목록 해시에 나타날 때까지 다시 묻지 않는다. 보고 있지 않은 세션의 기록은 다음 목록 갱신(204가 아닌 폴링 응답) 때 지운다
T.staleDetail=function(id){var t=T.template(id),h=T.hashes&&T.hashes[id];if(!t)return !(T.missing[id]&&!h);return !!h&&t.getAttribute('data-hash')!==h;};
// 'ok', 'missing'(404), 'error'(그 밖의 응답이나 네트워크 오류, 시간 초과), 'stale'(응답이 올 때 탭을 안 보는 중) 가운데 하나로 끝난다
T.loadDetail=function(id){
  if(dropped===id)dropped=null;
  return req(${detail}+encodeURIComponent(id),function(r){
    if(r.status===404)return 'missing';
    return r.status===200?r.text():'error';
  }).then(function(html){
    if(away()){dropped=id;return 'stale';}
    if(html==='missing'){T.missing[id]=true;return 'missing';}
    var box=document.getElementById('blick-templates');if(html==='error'||typeof html!=='string'||!box)return 'error';
    var tmp=document.createElement('div');tmp.innerHTML=html;
    var fresh=tmp.querySelector('template[data-detail]');if(!fresh)return 'error';
    var old=T.template(id);if(old&&old.parentNode===box)box.replaceChild(fresh,old);else box.appendChild(fresh);
    delete T.missing[id];T.reindex();return 'ok';
  },function(){return 'error';});
};
T.applyView=function(v){
  if(!v||typeof v.stamp!=='string')return;
  // 끄는 중에 상세를 갈아 끼우면 캔버스가 바뀌어 드래그가 끊긴다. 놓을 때 카메라가 미뤄 둔 걸 한 번 적용한다
  if(T.dragging){T.deferred=v;return;}
  stamp=v.stamp;T.hashes=v.hashes||{};
  for(var m in T.missing)if(m!==T.current)delete T.missing[m];
  var same=typeof v.list==='string'&&v.list===lastList,k=same?null:focusKey();lastList=v.list;
  if(!same){
    var old=document.getElementById('blick-list'),box=document.createElement('div');box.innerHTML=v.list;
    var fresh=box.firstElementChild,ow=old&&old.querySelector('.blick-table-wrap'),sx=ow?ow.scrollLeft:0;
    var tops=[],ks=old?old.querySelectorAll('[data-keep]'):[];for(var i=0;i<ks.length;i++)if(ks[i].scrollTop)tops.push([ks[i].getAttribute('data-keep'),ks[i].scrollTop]);
    // 펼침을 먼저 옮긴다. 접힌 내용을 안 그리는 브라우저에서는 접힌 채로 세로 위치를 되돌릴 수 없다
    var folds=old&&fresh?old.querySelectorAll('details[data-keep]'):[];for(var j=0;j<folds.length;j++){var fold=kept(fresh,folds[j].getAttribute('data-keep'));if(fold)fold.open=folds[j].open;}
    if(old&&fresh){fresh.hidden=old.hidden;old.parentNode.replaceChild(fresh,old);tops.forEach(function(t){var n=kept(fresh,t[0]);if(n)n.scrollTop=t[1];});var nw=fresh.querySelector('.blick-table-wrap');if(nw&&sx)nw.scrollLeft=sx;}
    if(typeof T.applyFilter==='function')T.applyFilter(T.filter);
  }
  // 보던 상세가 그대로면 다시 그리지 않는다. 카드를 새로 만들면 드래그나 줌 도중 한 프레임 깜박인다
  if(T.current&&typeof T.showDetail==='function'&&T.staleDetail(T.current))T.showDetail(T.current,true);
  restore(k);
};
T.poll=function(){
  if(busy)return Promise.resolve();busy=true;
  return get(${view}+'?since='+encodeURIComponent(stamp),'json')
    .then(function(v){if(v&&!away())T.applyView(v);})
    .catch(function(){})
    .then(function(){
      busy=false;
      if(dropped===null||away())return;
      var d=dropped;dropped=null;
      if(T.current===d&&typeof T.showDetail==='function')T.showDetail(d,true);
    });
};
function tick(){(document.hidden?Promise.resolve():T.poll()).then(function(){setTimeout(tick,${BLICK_POLL_MS});});}
// 돌아오면 다음 주기를 기다리지 않고 한 번만 묻는다. 여기서 tick을 부르면 폴링 루프가 둘이 된다
document.addEventListener('visibilitychange',function(){if(!document.hidden)T.poll();});
setTimeout(tick,${BLICK_POLL_MS});
// 주소에 #s/<id>를 달고 들어오면 라우팅이 이 스크립트보다 먼저 돌아 template 없이 그려 둔 상세를 받아 와 다시 그린다
if(T.current&&T.staleDetail(T.current))T.showDetail(T.current,false,true);
})();`;
}

/** 옛 경로(api/view, api/detail/)로 묻는 기본 갱신 스크립트. 혼자 그리는 Blick 페이지(renderBlickPage)와 browse 단독 화면(ConductorWebServer)이 싣는다. 합친 뷰어는 blickLiveJs에 탭별 경로를 직접 넘긴다 */
export const BLICK_LIVE_JS = blickLiveJs({
  view: 'api/view',
  detail: 'api/detail/',
  stampAttr: 'data-blick-stamp',
});

export const BLICK_LIVE_JS_SHA256 = sha256Base64(BLICK_LIVE_JS);

/**
 * 캔버스 카메라. 화면 맞춤이 눌린 동안은 그래프 전체를 맞추되 40%로도 안 들어가면 지금 고치는 카드를 가운데 둔다.
 * 갱신으로 그 카드가 바뀌면 duration-fade-up 동안 옮겨 간다. 끌거나 줌하면 따라가기를 멈추고 그 자리를 세션별로 기억한다.
 * 휠 줌은 Ctrl이나 ⌘을 누를 때만 받아 페이지 스크롤을 가로채지 않는다
 */
export const BLICK_CAMERA_JS = `(function(){
var T=window.gestaltBlick=window.gestaltBlick||{filter:'all'};
var MIN=${ZOOM_MIN},MAX=${ZOOM_MAX},PAD=${CANVAS_PAD},CW=${CARD_W},CH=${CARD_H},STEP=1.2,PAN=${BLICK_PAN_PX};
T.cam=T.cam||{};
function clamp(v,a,b){return Math.max(a,Math.min(b,v));}
function num(el,k){return Number(el.getAttribute(k))||0;}
function parts(){var view=document.getElementById('blick-detail');if(!view||view.hidden)return null;var c=view.querySelector('.blick-canvas[data-w]');if(!c)return null;var w=c.querySelector('.blick-world');return w?{canvas:c,world:w}:null;}
function size(c){return {w:c.clientWidth||num(c,'data-w')+PAD*2,h:c.clientHeight||num(c,'data-h')+PAD*2};}
function target(p){
  var c=p.canvas,v=size(c),W=num(c,'data-w'),H=num(c,'data-h');
  var z=clamp(Math.min((v.w-PAD*2)/W,(v.h-PAD*2)/H,1),MIN,1);
  var card=p.world.querySelector('.blick-card.is-active');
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
  if(T.dragging)p.canvas.classList.add('is-dragging');
  // 갱신이면 DOM이 새로 그려져 template 자리에서 출발한다. 기억한 자리를 먼저 놓는다
  if(st)apply(p,st,false);
  if(!st||st.follow){var next=target(p);save(next);apply(p,next,!!(st&&refresh));}
};
var drag=null;T.dragging=false;
function endDrag(){
  if(!drag)return;drag=null;T.dragging=false;
  var p=parts();if(p)p.canvas.classList.remove('is-dragging');
  var v=T.deferred;T.deferred=null;if(v&&typeof T.applyView==='function')T.applyView(v);
}
document.addEventListener('pointerdown',function(e){
  var t=e.target;if(!t||!t.closest||e.button>0)return;
  var c=t.closest('#blick-detail .blick-canvas[data-w]');if(!c||t.closest('button,.blick-cam,.blick-tasks'))return;
  drag={x:e.clientX,y:e.clientY};T.dragging=true;c.classList.add('is-dragging');
  // 캔버스는 갱신 때 DOM에서 빠져 캡처가 풀리므로 교체되지 않는 바깥 상자에 건다. 활성 포인터가 아니면 던져서 감싼다
  try{document.getElementById('blick-detail').setPointerCapture(e.pointerId);}catch(err){}
});
document.addEventListener('pointermove',function(e){if(!drag)return;var dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag={x:e.clientX,y:e.clientY};T.panBy(dx,dy);});
document.addEventListener('pointerup',endDrag);
document.addEventListener('pointercancel',endDrag);
document.addEventListener('lostpointercapture',endDrag);
document.addEventListener('wheel',function(e){
  if(!e.ctrlKey&&!e.metaKey)return;
  var t=e.target;if(!t||!t.closest)return;var c=t.closest('#blick-detail .blick-canvas[data-w]');if(!c)return;
  e.preventDefault();var r=c.getBoundingClientRect();
  T.zoomBy(e.deltaY<0?STEP:1/STEP,e.clientX-r.left,e.clientY-r.top);
},{passive:false});
document.addEventListener('keydown',function(e){
  var c=e.target;if(!c||!c.matches||!c.matches('#blick-detail .blick-canvas[data-w]')||e.altKey||e.ctrlKey||e.metaKey)return;
  var k=e.key,d={ArrowLeft:[PAN,0],ArrowRight:[-PAN,0],ArrowUp:[0,PAN],ArrowDown:[0,-PAN]}[k];
  if(d)T.panBy(d[0],d[1]);else if(k==='+'||k==='=')T.zoomBy(STEP);else if(k==='-'||k==='_')T.zoomBy(1/STEP);else return;
  e.preventDefault();
});
// 화면 밖 카드에 Tab으로 닿으면 브라우저가 캔버스를 직접 스크롤해 카메라와 어긋난다. 뷰 밖일 때만 카메라로 가운데로 옮긴다
document.addEventListener('focusin',function(e){
  if(T.restoring)return;
  var t=e.target;if(!t||!t.closest)return;var card=t.closest('#blick-detail .blick-card');var p=parts();if(!card||!p||!p.canvas.contains(card))return;
  p.canvas.scrollLeft=0;p.canvas.scrollTop=0;
  var st=state()||target(p),v=size(p.canvas);
  var l=st.x+parseFloat(card.style.left)*st.z,top=st.y+parseFloat(card.style.top)*st.z,r=l+CW*st.z,b=top+CH*st.z;
  if(l>=0&&top>=0&&r<=v.w&&b<=v.h)return;
  T.panBy(v.w/2-(l+r)/2,v.h/2-(top+b)/2);
});
// 초점을 옮긴 뒤 브라우저가 스크롤을 한 번 더 밀 수 있어서 캔버스 스크롤은 늘 0으로 되돌린다
document.addEventListener('scroll',function(e){var t=e.target;if(t&&t.classList&&t.classList.contains('blick-canvas')){t.scrollLeft=0;t.scrollTop=0;}},true);
document.addEventListener('click',function(e){
  var t=e.target;if(!t||!t.closest)return;var b=t.closest('#blick-detail [data-cam]');if(!b)return;
  var k=b.getAttribute('data-cam');
  if(k==='fit')T.follow();else if(k==='in')T.zoomBy(STEP);else if(k==='out')T.zoomBy(1/STEP);
});
if(T.current)T.onDetail(document.getElementById('blick-detail'),false);
})();`;

export const BLICK_CAMERA_JS_SHA256 = sha256Base64(BLICK_CAMERA_JS);

/**
 * 단계 캔버스(renderStageCanvas)의 펼침과 갱신 때 지킬 자리. 카메라(BLICK_CAMERA_JS)와 같이 싣는다.
 * 화면이 상세를 갈아 끼우기 전에 T.stageKeep으로 담고 끼운 뒤 T.stagePut으로 되돌린다.
 * 펼친 카드는 주문(T.current)별로 기억해 다른 주문을 보고 돌아와도 그대로 열려 있다
 */
export const STAGE_CANVAS_JS = `(function(){
var T=window.gestaltBlick=window.gestaltBlick||{filter:'all'};
T.stageOpen=T.stageOpen||{};
function setOpen(card,open){
  var h=card.querySelector('[data-toggle]'),b=card.querySelector('.blick-stage-body');if(!h||!b)return;
  h.setAttribute('aria-expanded',open?'true':'false');b.hidden=!open;card.classList.toggle('is-open',open);
}
function detail(view){return view&&(view.id==='blick-detail'?view:view.querySelector('#blick-detail'));}
T.stageKeep=function(view){
  var d=detail(view);if(!d)return null;
  var k={files:0,bodies:{},focus:null},f=d.querySelector('.blick-files'),i;if(f)k.files=f.scrollTop;
  var bs=d.querySelectorAll('[data-stage-card] .blick-stage-body');
  for(i=0;i<bs.length;i++){var c=bs[i].closest('[data-stage-card]');if(c&&bs[i].scrollTop)k.bodies[c.getAttribute('data-stage-card')]=bs[i].scrollTop;}
  var a=document.activeElement;
  if(a&&a.closest&&d.contains(a)){
    var h=a.closest('[data-toggle]'),card=h&&h.closest('[data-stage-card]'),cam=a.closest('[data-cam]');
    var lc=!h&&a.tagName==='A'&&a.closest('[data-stage-card]');
    if(card)k.focus={card:card.getAttribute('data-stage-card')};
    else if(lc)k.focus={link:lc.getAttribute('data-stage-card'),href:a.getAttribute('href')};
    else if(cam)k.focus={cam:cam.getAttribute('data-cam')};
    else if(a.classList.contains('blick-canvas'))k.focus={canvas:true};
    else if(a.classList.contains('blick-files'))k.focus={files:true};
    else k.focus={other:true};
  }
  return k;
};
T.stagePut=function(view,k,fallback){
  var d=detail(view);if(!d)return;
  var opened=T.stageOpen[T.current]||{},cards=d.querySelectorAll('[data-stage-card]'),el=null,i;
  for(i=0;i<cards.length;i++){
    var id=cards[i].getAttribute('data-stage-card'),b=cards[i].querySelector('.blick-stage-body');
    if(opened[id])setOpen(cards[i],true);
    if(k&&b&&k.bodies[id])b.scrollTop=k.bodies[id];
    if(k&&k.focus&&k.focus.card===id)el=cards[i].querySelector('[data-toggle]');
    if(k&&k.focus&&k.focus.link===id){
      var ls=cards[i].querySelectorAll('.blick-stage-body a[href]'),j;for(j=0;j<ls.length;j++)if(ls[j].getAttribute('href')===k.focus.href){el=ls[j];break;}
      // 링크가 없어졌거나 카드가 닫혀 있으면 상세 밖으로 튀지 않게 같은 카드의 머리로 보낸다
      if(!el||(b&&b.hidden))el=cards[i].querySelector('[data-toggle]');
    }
  }
  var f=d.querySelector('.blick-files');if(f&&k&&k.files)f.scrollTop=k.files;
  if(!k||!k.focus)return;
  if(k.focus.canvas)el=d.querySelector('.blick-canvas[data-w]');
  else if(k.focus.files)el=f;
  else if(k.focus.cam){var bs=d.querySelectorAll('[data-cam]');for(i=0;i<bs.length;i++)if(bs[i].getAttribute('data-cam')===k.focus.cam)el=bs[i];}
  if(!el)el=fallback;
  if(el&&el.focus){T.restoring=true;try{el.focus({preventScroll:true});}finally{T.restoring=false;}}
};
document.addEventListener('click',function(e){
  var t=e.target;if(!t||!t.closest)return;var h=t.closest('#blick-detail [data-stage-card] [data-toggle]');if(!h)return;
  var card=h.closest('[data-stage-card]'),open=h.getAttribute('aria-expanded')!=='true';setOpen(card,open);
  var o=T.stageOpen[T.current]=T.stageOpen[T.current]||{};o[card.getAttribute('data-stage-card')]=open;
});
})();`;

export const STAGE_CANVAS_JS_SHA256 = sha256Base64(STAGE_CANVAS_JS);
