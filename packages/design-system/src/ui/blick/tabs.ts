/**
 * 화면 둘을 한 페이지에 싣고 해시로 오가는 탭 셸.
 *
 * 두 화면은 원래 따로 뜨던 페이지라 같은 id(`#blick-list`, `#blick-detail`, `#blick-templates`)와
 * 같은 전역(`window.gestaltBlick`), document와 window에 거는 리스너를 쓴다. 고치지 않고 함께 싣도록
 * 보는 탭의 뿌리만 문서에 붙이고 다른 탭의 뿌리는 떼어 둔다. 화면 스크립트가 돌 때 리스너 등록을 감싸서
 * 그 탭을 보는 동안에만 불리게 하고 `T.poll`도 감싸서 안 보는 탭은 묻지 않게 한다.
 *
 * 해시: `#s`, `#s/<세션 id>`는 세션 탭이고 그 밖에 값이 있는 해시(`#o`, `#order/<id>…`, `#search/…`, `#unlinked…`)는 주문 탭이다.
 * 해시가 비면 body의 data-default-tab 탭을 연다
 */

export type TabKey = 's' | 'o';

const TAB_LABEL: Record<TabKey, string> = { s: '세션', o: '주문' };

/** 각 화면 머리에 넣는 탭 링크. 링크 주소는 셸이 그 탭에서 마지막으로 본 해시로 바꿔 둔다 */
export function tabNav(active: TabKey): string {
  const link = (key: TabKey) =>
    `<a href="#${key}" data-tab-link="${key}"${key === active ? ' aria-current="page"' : ''}>${TAB_LABEL[key]}</a>`;
  return `<nav class="tab-nav" aria-label="화면">${link('s')}${link('o')}</nav>`;
}

/** 머리에서 테마 선택기가 들어갈 자리. 선택기는 하나만 두고 보는 탭의 머리로 옮긴다 */
export const TAB_THEME_SLOT = '<span class="tab-theme-slot" data-theme-slot></span>';

export const TABS_CSS =
  '.tab-nav{display:inline-flex;gap:var(--gestalt-space-1);flex:none}' +
  '.tab-nav a{padding:0 var(--gestalt-space-2);border:var(--gestalt-stroke-thin) solid transparent;border-radius:var(--gestalt-radius-pill);color:inherit;font-family:var(--gestalt-font-rounded);text-decoration:none;white-space:nowrap}' +
  '.tab-nav a[aria-current="page"]{border-color:currentColor;font-weight:var(--gestalt-weight-semibold)}' +
  '.tab-nav a:focus-visible{outline:var(--gestalt-focus-ring);outline-offset:var(--gestalt-space-half)}' +
  '.tab-theme-slot{display:contents}';

/**
 * 셸 본체. 화면 스크립트보다 먼저 돈다. hashchange를 화면보다 먼저 걸어 탭을 바꾼 뒤에 화면의 라우팅이 돌게 한다.
 * 화면 스크립트 앞뒤로 begin(key), end(key)를 부르고 마지막에 done()을 부른다
 */
export const TABS_BOOT_JS = `(function(){
var body=document.body,host=document.getElementById('tab-host');if(!host)return;
var def=body.getAttribute('data-default-tab')==='o'?'o':'s';
var roots={},list=host.querySelectorAll('[data-tab-root]'),i;
for(i=0;i<list.length;i++)roots[list[i].getAttribute('data-tab-root')]=list[i];
var holder=document.getElementById('tab-theme'),picker=holder&&holder.firstElementChild;
var last={s:'#s',o:'#o'},active=null,apps={},TITLE={s:'blick',o:'컨덕터 결과'};
var docAdd=document.addEventListener,winAdd=window.addEventListener;
function keyOf(h){if(!h||h==='#')return def;return h==='#s'||h.indexOf('#s/')===0?'s':'o';}
function hashOf(url){var at=String(url||'').indexOf('#');return at<0?'':String(url).slice(at);}
function show(key){
  for(var k in roots){var r=roots[k];if(k===key){if(r.parentNode!==host)host.appendChild(r);}else if(r.parentNode)r.parentNode.removeChild(r);}
  var slot=roots[key]&&roots[key].querySelector('[data-theme-slot]');if(slot&&picker&&picker.parentNode!==slot)slot.appendChild(picker);
}
function sync(){
  for(var k in roots){var ls=roots[k].querySelectorAll('[data-tab-link]');
    for(var j=0;j<ls.length;j++){var t=ls[j].getAttribute('data-tab-link');ls[j].setAttribute('href',last[t]||'#'+t);if(t===active)ls[j].setAttribute('aria-current','page');else ls[j].removeAttribute('aria-current');}}
}
function remember(h){if(h&&h!=='#')last[keyOf(h)]=h;}
// 감싼 함수를 따로 들고 있지 않아서 화면 스크립트가 removeEventListener로 떼거나 once로 걸면 짝이 안 맞는다.
// 지금 두 화면 스크립트는 둘 다 안 쓴다. 쓰게 되면 감싼 함수를 WeakMap에 두고 떼는 쪽도 감싼다
function gate(orig,key){return function(type,fn,opt){
  var g=function(e){if(active!==key)return;return typeof fn==='function'?fn.call(this,e):fn&&fn.handleEvent&&fn.handleEvent(e);};
  return orig.call(this,type,g,opt);
};}
function switchTo(key,fetchNow){
  if(active===key)return;
  // 누른 탭 링크는 떼어질 뿌리 안에 있어 포커스를 잃는다. 새 뿌리의 같은 탭 링크로 옮긴다
  var f=document.activeElement,link=f&&f.getAttribute&&f.getAttribute('data-tab-link');
  active=key;show(key);sync();document.title=TITLE[key];
  if(link){var to=roots[key].querySelector('[data-tab-link="'+link+'"]');if(to&&to.focus)to.focus({preventScroll:true});}
  var app=apps[key];if(fetchNow&&app&&app.poll)app.poll();
}
window.gestaltTabs={
  begin:function(key){active=key;show(key);window.gestaltBlick={filter:'all'};document.addEventListener=gate(docAdd,key);window.addEventListener=gate(winAdd,key);},
  end:function(key){
    document.addEventListener=docAdd;window.addEventListener=winAdd;
    var T=window.gestaltBlick,app=apps[key]={};
    if(T&&typeof T.poll==='function'){var raw=T.poll;app.poll=function(){return raw();};T.poll=function(){return active===key?raw():Promise.resolve();};}
  },
  done:function(){active=null;var h=location.hash;remember(h);switchTo(keyOf(h),false);},
  // 화면이 pushState로 해시를 바꾼 뒤 부른다. hashchange가 안 나서 탭 링크 주소가 옛 해시에 남는다
  moved:function(){remember(location.hash);sync();}
};
winAdd.call(window,'hashchange',function(e){
  // 세션 상세의 돌아가기는 pushState로 해시를 바꿔 hashchange가 안 난다. 떠나는 주소를 여기서 다시 적는다
  remember(hashOf(e&&e.oldURL));
  var h=location.hash;remember(h);
  var key=keyOf(h);if(active===key){sync();return;}
  switchTo(key,true);
});
})();`;

const call = (fn: string, key?: TabKey) =>
  `window.gestaltTabs&&window.gestaltTabs.${fn}(${key ? `'${key}'` : ''});`;

/**
 * 페이지에 싣는 스크립트 순서. 태그마다 따로 싣는다. 화면 스크립트 하나가 던져도 end가 돌아 리스너 감싸기가 풀린다.
 * shared는 두 탭이 함께 쓰는 것(테마, 상대 시간)이라 감싸지 않는다
 */
export function tabScripts(parts: {
  shared: readonly string[];
  s: readonly string[];
  o: readonly string[];
}): string[] {
  return [
    TABS_BOOT_JS,
    ...parts.shared,
    call('begin', 's'),
    ...parts.s,
    call('end', 's'),
    call('begin', 'o'),
    ...parts.o,
    call('end', 'o'),
    call('done'),
  ];
}
