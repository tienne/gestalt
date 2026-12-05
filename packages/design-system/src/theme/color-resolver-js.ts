/**
 * 테마 해석 로직을 ES5 문자열 하나로 둔다. Node 쪽 해석(color.ts)과 정적 HTML에 싣는 런타임(runtime.ts)이
 * 같은 문자열을 실행하므로 해석 결과가 갈라지지 않는다. 템플릿 리터럴 안이라 백틱과 달러 중괄호를 쓰지 않는다.
 *
 * 표면은 배경 color에서 LADDER_REFERENCE의 OKLCH 명도 간격만큼 어두운 배경은 올리고 밝은 배경은 내린다.
 * surface-3 위 text-primary와 text-secondary가 4.5:1 밑이면 간격을 5%씩 좁힌다.
 * 대비를 맞추는 역할(fit)은 표면 네 단계 모두에서 하한을 지킨다.
 *
 * {role}-subtle은 비율을 하한 4%까지 줄여도 미달이면 바탕을 글자 반대쪽(밝은 테마는 흰색, 어두운 테마는 검정)으로 민다.
 */
export const COLOR_RESOLVER_JS = `function gestaltColorSystem(catalog){
  function ch(c){return [1,3,5].map(function(o){return parseInt(c.slice(o,o+2),16);});}
  function lin(v){var l=v/255;return l<=0.04045?l/12.92:Math.pow((l+0.055)/1.055,2.4);}
  function lum(c){var w=[0.2126,0.7152,0.0722];return ch(c).map(lin).reduce(function(t,v,i){return t+v*w[i];},0);}
  function cbrt(x){return x<0?-Math.pow(-x,1/3):Math.pow(x,1/3);}
  function oklch(c){var r=ch(c).map(lin);
    var l=cbrt(0.4122214708*r[0]+0.5363325363*r[1]+0.0514459929*r[2]),m=cbrt(0.2119034982*r[0]+0.6806995451*r[1]+0.1073969566*r[2]),s=cbrt(0.0883024619*r[0]+0.2817188376*r[1]+0.6299787005*r[2]);
    var a=1.9779984951*l-2.4285922050*m+0.4505937099*s,b=0.0259040371*l+0.7827717662*m-0.8086757660*s;
    return [0.2104542553*l+0.7936177850*m-0.0040720468*s,Math.sqrt(a*a+b*b),Math.atan2(b,a)];}
  function fromOklch(L,C,h){var a=C*Math.cos(h),b=C*Math.sin(h);
    var l=Math.pow(L+0.3963377774*a+0.2158037573*b,3),m=Math.pow(L-0.1055613458*a-0.0638541728*b,3),s=Math.pow(L-0.0894841775*a-1.2914855480*b,3);
    return '#'+[4.0767416621*l-3.3077115913*m+0.2309699292*s,-1.2684380046*l+2.6097574011*m-0.3413193965*s,-0.0041960863*l-0.7034186147*m+1.7076147010*s].map(function(v){v=Math.max(0,Math.min(1,v));v=v<=0.0031308?v*12.92:1.055*Math.pow(v,1/2.4)-0.055;var x=Math.round(v*255).toString(16);return x.length<2?'0'+x:x;}).join('').toUpperCase();}
  function lightness(c,L){var o=oklch(c);return fromOklch(Math.max(0,Math.min(1,L)),o[1],o[2]);}
  var ref=catalog.ladder,L0=oklch(ref.surfaces[0])[0];
  function gap(c){return oklch(c)[0]-L0;}
  var SURFACE_GAPS=ref.surfaces.map(gap),LINE_GAPS=ref.lines.map(gap);
  var TEXT_AT={tertiary:gap(ref.text.tertiary)/gap(ref.text.primary),disabled:gap(ref.text.disabled)/gap(ref.text.primary)};
  function contrast(a,b){var x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);}
  function mix(c,target,amt){var t=ch(target);return '#'+ch(c).map(function(v,i){return Math.round(v+(t[i]-v)*amt).toString(16);}).map(function(s){return s.length<2?'0'+s:s;}).join('').toUpperCase();}
  function worst(color,ss){var w=Infinity;for(var i=0;i<ss.length;i++)w=Math.min(w,contrast(color,ss[i]));return w;}
  function fit(start,light,ss,min){var target=light?'#000000':'#FFFFFF';var out=start;for(var a=1;a<=100&&worst(out,ss)<min;a++){out=mix(start,target,a/100);}return out;}
  function ladder(bg){
    var dir=bg.light?-1:1,L=oklch(bg.color)[0],scale=1,ss;
    function at(g){return lightness(bg.color,L+dir*g*scale);}
    for(var step=20;step>=6;step--){scale=step/20;ss=SURFACE_GAPS.map(at);if(Math.min(contrast(bg.ink,ss[3]),contrast(bg.muted,ss[3]))>=4.5)break;}
    return {surfaces:ss,lines:LINE_GAPS.map(at),scale:scale};
  }
  function onFill(fill){if(contrast('#171717',fill)>=4.5)return '#171717';return contrast('#000000',fill)>=contrast('#FFFFFF',fill)?'#000000':'#FFFFFF';}
  function find(list,id){for(var i=0;i<list.length;i++){if(list[i].id===id)return list[i];}return null;}
  function has(kind,id){return !!find(kind==='background'?catalog.backgrounds:catalog.accents,id);}
  function resolve(sel){
    sel=sel||{};
    var bgId=sel.background||catalog.defaults.background;var acId=sel.accent||catalog.defaults.accent;
    var bg=find(catalog.backgrounds,bgId);var ac=find(catalog.accents,acId);
    if(!bg)throw new RangeError('Unknown Gestalt background: '+bgId);
    if(!ac)throw new RangeError('Unknown Gestalt accent: '+acId);
    var colors={},adjust=[];var rungs=ladder(bg),S=rungs.surfaces;
    function put(role,seed,min){var v=fit(seed,bg.light,S,min);colors[role]=v;adjust.push({role:role,seed:seed,value:v,min:min,before:worst(seed,S),after:worst(v,S)});return v;}
    for(var u=0;u<4;u++)colors['surface-'+u]=S[u];
    colors['text-primary']=bg.ink;colors['text-secondary']=bg.muted;
    var l0=oklch(bg.color)[0],li=oklch(bg.ink)[0];
    put('text-tertiary',lightness(bg.ink,l0+(li-l0)*TEXT_AT.tertiary),ref.floors.tertiary);
    put('text-disabled',lightness(bg.ink,l0+(li-l0)*TEXT_AT.disabled),ref.floors.disabled);
    colors['line-subtle']=rungs.lines[0];put('line-strong',rungs.lines[1],3);
    colors.background=S[0];colors.surface=S[1];colors['surface-raised']=S[2];colors.text=bg.ink;colors['text-muted']=bg.muted;colors.border=colors['line-subtle'];colors['border-strong']=colors['line-strong'];
    var textSeed=bg.light?(ac.light||ac.dark):ac.dark;var fillSeed=bg.light?(ac.lightFill||ac.dark):ac.dark;
    put('accent-text',textSeed,4.5);var fill=put('accent-fill',fillSeed,3);colors['on-accent']=onFill(fill);
    colors.focus=fill;
    var hl=0.24;var h=mix(bg.color,fill,hl);while(contrast(bg.ink,h)<4.5&&hl>0.04){hl-=0.02;h=mix(bg.color,fill,hl);}colors.highlight=h;
    var names=['success','warning','danger','info'];
    for(var i=0;i<names.length;i++){var kind=names[i];var p=catalog.status[kind];var s=bg.light?p.light:p.dark;put(kind+'-text',s,4.5);var f=put(kind+'-fill',s,3);colors['on-'+kind]=onFill(f);}
    var subtle=['info','success','warning','danger','accent'];
    for(var j=0;j<subtle.length;j++){var r=subtle[j];var sa=0.14;var sb=mix(colors.surface,colors[r+'-fill'],sa);var low=function(x){return Math.min(contrast(bg.ink,x),contrast(colors[r+'-text'],x))<4.5;};while(low(sb)&&sa>0.04){sa-=0.02;sb=mix(colors.surface,colors[r+'-fill'],sa);}var tint=sb;for(var q=1;q<=20&&(low(sb)||sb===colors.surface);q++){sb=mix(tint,bg.light?'#FFFFFF':'#000000',q/20);}colors[r+'-subtle']=sb;}
    var diff=catalog.diff;
    for(var d in diff){if(!Object.prototype.hasOwnProperty.call(diff,d))continue;var st=diff[d].status;colors['diff-'+d+'-text']=colors[st+'-text'];var amt=0.18;var row=mix(bg.color,colors[st+'-fill'],amt);while(contrast(bg.ink,row)<4.5&&amt>0.04){amt-=0.02;row=mix(bg.color,colors[st+'-fill'],amt);}colors['diff-'+d+'-bg']=row;}
    var seeds=bg.light?catalog.series.light:catalog.series.dark;colors['series-1']=fill;
    for(var n=0;n<seeds.length;n++){put('series-'+(n+2),seeds[n],3);}
    return {id:bg.id+'/'+ac.id,version:catalog.version,tone:bg.light?'light':'dark',background:bg.id,accent:ac.id,colors:colors,adjustments:adjust};
  }
  function cssVars(theme){var out={};for(var r in theme.colors){if(Object.prototype.hasOwnProperty.call(theme.colors,r))out['--gestalt-color-'+r]=theme.colors[r];}return out;}
  function cssText(theme){var v=cssVars(theme);var parts=[];for(var k in v){if(Object.prototype.hasOwnProperty.call(v,k))parts.push(k+':'+v[k]);}return parts.join(';');}
  function apply(el,theme){var v=cssVars(theme);for(var k in v){if(Object.prototype.hasOwnProperty.call(v,k))el.style.setProperty(k,v[k]);}el.setAttribute('data-gestalt-theme',theme.id);el.setAttribute('data-gestalt-tone',theme.tone);}
  return {resolve:resolve,has:has,contrast:contrast,mix:mix,onFill:onFill,cssVars:cssVars,cssText:cssText,apply:apply,catalog:catalog};
}`;
