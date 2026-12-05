import { createHash } from 'node:crypto';

const sha256 = (js: string) => createHash('sha256').update(js, 'utf8').digest('base64');

/**
 * data-state 맞추기. 열림과 눌림은 브라우저 기본 기능(dialog[open], details[open])과 aria-pressed가 들고 있고
 * data-scope가 붙은 요소의 data-state를 거기 맞춰 open|closed, on|off로 바꾼다. 나중에 붙은 요소도 붙는 순간 맞춘다.
 * DIALOG_JS와 POPOVER_JS가 앞에 싣고 같은 화면에 여러 번 실려도 처음 한 번만 돈다
 */
const STATE_SYNC_JS = `(function(){if(window.__gestaltUiState)return;window.__gestaltUiState=true;
var SEL='dialog[data-scope],details[data-scope],[data-scope][aria-pressed]';
function sync(el){if(!el.getAttribute||!el.hasAttribute('data-scope'))return;var t=el.tagName,v=null;
if(t==='DIALOG'||t==='DETAILS')v=el.hasAttribute('open')?'open':'closed';else if(el.hasAttribute('aria-pressed'))v=el.getAttribute('aria-pressed')==='true'?'on':'off';
if(v&&el.getAttribute('data-state')!==v)el.setAttribute('data-state',v);}
function scan(root){if(root.matches&&root.matches(SEL))sync(root);if(!root.querySelectorAll)return;var els=root.querySelectorAll(SEL);for(var i=0;i<els.length;i++)sync(els[i]);}
scan(document);if(!window.MutationObserver)return;
new MutationObserver(function(ms){for(var i=0;i<ms.length;i++){var m=ms[i];if(m.type==='attributes')sync(m.target);else for(var j=0;j<m.addedNodes.length;j++)if(m.addedNodes[j].nodeType===1)scan(m.addedNodes[j]);}})
.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['open','aria-pressed']});})();`;

/**
 * 대화상자 여닫기. window.gestaltDialog.open(dialog, opener)로 연다.
 * showModal()로 열고 닫기 버튼([data-scope="dialog"][data-part="close"])에 초점을 둔다. 닫기 버튼이 없고 브라우저가 상자 안으로 초점을 옮기지 않았으면 상자 자체에 초점을 둔다.
 * 닫기 버튼과 뒷배경 클릭, Escape로 닫히고 닫히면 연 버튼으로 초점을 돌려준다. opener를 안 넘기면 열 때 초점이 있던 요소로 돌려준다.
 * Tab이 상자 밖으로 나가지 않는 건 showModal()이 뒤 문서를 inert로 만드는 브라우저 동작에 맡긴다.
 * 뒷배경 클릭은 누른 자리와 뗀 자리가 둘 다 상자 밖일 때만 닫는다. 상자 안에서 글자를 끌어 고르다 밖에서 떼도 닫히지 않게 하려는 것이다.
 * 같은 화면에 이 문자열이 여러 번 실려도 처음 한 번만 돈다
 */
export const DIALOG_JS = `${STATE_SYNC_JS}
(function(){if(window.gestaltDialog)return;var CLOSE='[data-scope="dialog"][data-part="close"]';var openers=new WeakMap();
function wire(d){if(d.__uiDialog)return;d.__uiDialog=true;
d.addEventListener('close',function(){var o=openers.get(d);openers.delete(d);if(o&&o.isConnected&&o.focus)o.focus();});
function outside(e){if(e.target!==d)return false;var r=d.getBoundingClientRect();return e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom;}
var downOutside=false;d.addEventListener('pointerdown',function(e){downOutside=outside(e);});
d.addEventListener('click',function(e){var fromOutside=downOutside;downOutside=false;if(e.target===d){if(fromOutside&&outside(e))d.close();return;}
if(e.target.closest&&e.target.closest(CLOSE))d.close();});}
function open(d,opener){if(!d||typeof d.showModal!=='function')return false;wire(d);
var prev=opener||document.activeElement;if(prev&&prev!==document.body&&!d.contains(prev))openers.set(d,prev);
if(!d.open)d.showModal();var c=d.querySelector(CLOSE);if(c)c.focus();
else if(!d.contains(document.activeElement)){if(!d.hasAttribute('tabindex'))d.setAttribute('tabindex','-1');d.focus();}return true;}
window.gestaltDialog={open:open,close:function(d){if(d&&d.open)d.close();}};})();`;

export const DIALOG_JS_SHA256 = sha256(DIALOG_JS);

/**
 * 팝오버 닫기. 열린 details[data-scope="popover"]를 Escape와 바깥 클릭으로 닫고 Escape로 닫으면 summary로 초점을 돌려준다.
 * 대화상자가 열려 있으면 Escape는 대화상자 몫이라 팝오버를 건드리지 않는다.
 * 같은 화면에 이 문자열이 여러 번 실려도 처음 한 번만 돈다
 */
export const POPOVER_JS = `${STATE_SYNC_JS}
(function(){if(window.__gestaltPopover)return;window.__gestaltPopover=true;var OPEN='details[data-scope="popover"][open]';
document.addEventListener('keydown',function(e){if(e.key!=='Escape')return;if(document.querySelector('dialog[open]'))return;var d=document.querySelector(OPEN);if(!d)return;d.removeAttribute('open');var s=d.querySelector('summary');if(s)s.focus();});
document.addEventListener('click',function(e){var ds=document.querySelectorAll(OPEN);for(var i=0;i<ds.length;i++)if(!ds[i].contains(e.target))ds[i].removeAttribute('open');});})();`;

export const POPOVER_JS_SHA256 = sha256(POPOVER_JS);

/**
 * 상대 시간 갱신. time[data-scope="ago"][datetime]의 글자를 1초마다 "방금", "N초 전", "N분 전", "N시간 전", "N일 전"으로 바꾼다.
 * 매번 문서에서 다시 찾으므로 나중에 붙은 행도 따로 등록하지 않는다. 탭이 숨어 있으면 건너뛴다.
 * 읽을 수 없는 datetime은 처음 글자를 그대로 둔다. 같은 화면에 이 문자열이 여러 번 실려도 처음 한 번만 돈다
 */
export const AGO_JS = `(function(){if(window.__gestaltAgo)return;window.__gestaltAgo=true;
function label(ms){var s=Math.max(0,Math.floor(ms/1000));if(s<5)return '방금';if(s<60)return s+'초 전';var m=Math.floor(s/60);if(m<60)return m+'분 전';var h=Math.floor(m/60);if(h<24)return h+'시간 전';return Math.floor(h/24)+'일 전';}
function tick(){if(document.hidden)return;var now=Date.now();var els=document.querySelectorAll('time[data-scope="ago"][datetime]');
for(var i=0;i<els.length;i++){var t=Date.parse(els[i].getAttribute('datetime'));if(isNaN(t))continue;var text=label(now-t);if(els[i].textContent!==text)els[i].textContent=text;}}
tick();setInterval(tick,1000);document.addEventListener('visibilitychange',tick);})();`;

export const AGO_JS_SHA256 = sha256(AGO_JS);
