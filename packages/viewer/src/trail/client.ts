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
