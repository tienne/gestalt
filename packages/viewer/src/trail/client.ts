import { createHash } from 'node:crypto';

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
