// What a card drawn as a whole screen (`--screen-file`) gets from Desk besides bb's colours and fonts: the parts in
// kit.ts, the few classes below, and answering from within. In the HTML:
//   data-answer="Label"                 a tap answers the card with that button (--option)
//   data-yes="Row" / data-no="Row"      ✓ / ✕ for a row (--decide); data-send-rows sends them (data-rest="no": the
//                                       unmarked ones as no)
//   <form data-answer-fields>           its submit answers with what the user filled in, one "label: value" line per field
//   data-open-page                      opens the page behind the card
//   bb.answer(text), bb.decide({row: "yes"}), bb.openPage(), bb.save(v)/bb.saved/bb.ready() for scripts
// What the user fills in (fields, marks) is kept while the card is open; a text field without a name is known by its id, else
// its place on the card. Every answer needs the user's own tap.
// When the agent changes the card while it is open (ScreenFrame.tsx), the new drawing gets what was filled in, how far the
// user had scrolled and what they had unfolded (<details>). A field they left empty or as it was takes the new drawing's text.
// .k-actions ends the card and scrolls with it: it never covers the text. On a card shorter than the screen it lies at the bottom.
export const SCREEN_CSS = `
body{box-sizing:border-box;min-height:100vh;display:flex;flex-direction:column;padding:12px 14px 16px;font-size:15px;line-height:1.45;overflow-wrap:break-word}
body>*{flex-shrink:0;min-width:0}
body:has(.k-actions){padding-bottom:0}
h1,h2,h3,p,ul,ol,dl,figure,blockquote{margin:0}
.k-context{border-left:2px solid color-mix(in srgb,var(--muted-foreground) 45%,transparent);padding-left:11px;font-size:14px;line-height:1.4;color:var(--muted-foreground)}
.k-h1{font-size:21px;font-weight:700;line-height:1.25;letter-spacing:-.01em;margin:12px 0 0}
.k-label{font-size:12px;font-weight:600;color:var(--muted-foreground)}
.k-actions{margin:auto 0 0;padding:18px 0 14px;display:flex;flex-direction:column;gap:8px}
.k-actions.two{flex-direction:row}.k-actions.two>*{flex:1;text-align:center;justify-content:center}
.k-gap{height:16px}
button,.k-btn{font:inherit;color:inherit}
[data-answer],[data-send-rows],.k-btn{appearance:none;display:flex;align-items:center;gap:10px;box-sizing:border-box;width:100%;min-height:46px;padding:9px 16px;border:1px solid color-mix(in srgb,var(--foreground) 50%,transparent);border-radius:12px;background:var(--background);font-size:15px;font-weight:600;line-height:1.25;text-align:left;cursor:pointer;-webkit-tap-highlight-color:transparent}
[data-answer]:active,[data-send-rows]:active,.k-btn:active{background:var(--accent)}
[data-answer] small{display:block;font-size:12.5px;font-weight:400;color:var(--muted-foreground);margin-top:1px}
[data-busy]{opacity:.5}button:disabled{opacity:.4}
[data-open-page]{appearance:none;background:none;border:0;padding:9px 0;color:var(--brand);font-size:15px;font-weight:500;text-align:left;cursor:pointer}
[data-yes],[data-no]{appearance:none;flex:0 0 auto;width:42px;height:42px;border:1px solid var(--border);border-radius:999px;background:transparent;font-size:18px;line-height:1;cursor:pointer}
[data-yes][aria-pressed=true]{border-color:var(--success);background:color-mix(in srgb,var(--success) 22%,transparent);color:var(--success)}
[data-no][aria-pressed=true]{border-color:var(--destructive);background:color-mix(in srgb,var(--destructive) 18%,transparent);color:var(--destructive-text)}
input:not([type=checkbox]):not([type=radio]):not([type=range]),textarea,select{font:inherit;color:inherit;box-sizing:border-box;width:100%;min-height:42px;padding:8px 12px;border:1px solid var(--border);border-radius:10px;background:var(--surface-recessed,var(--muted))}
`;

/** For a drawing that replaces one the user is looking at: it can't take the keyboard away from where they type. */
export const NO_FOCUS_SCRIPT = `(function(){var used=false,f=HTMLElement.prototype.focus;["pointerdown","keydown"].forEach(function(x){window.addEventListener(x,function(e){if(e.isTrusted)used=true;},true);});HTMLElement.prototype.focus=function(o){if(used)f.call(this,o);};})();`;

export const SCREEN_SCRIPT = `(function(){if(window.parent===window)return;var n=0,pend={},own=null,rows={},fields={},base={},hints={},ready=false,early=false,waiters=[],g=0;
function post(m,p,id){var o={jsonrpc:"2.0",method:m,params:p};if(id)o.id=id;window.parent.postMessage(o,"*");}
function call(m,p){return new Promise(function(res,rej){var id="bbs-"+(++n);pend[id]={res:res,rej:rej};post(m,p,id);});}
["pointerdown","keydown"].forEach(function(x){window.addEventListener(x,function(e){if(e.isTrusted)g++;},true);});
try{HTMLFormElement.prototype.submit=function(){if(this.requestSubmit)this.requestSubmit();};}catch(x){}
try{var rs=history.replaceState.bind(history);history.pushState=function(a,b,c){try{rs(a,b,c);}catch(x){}};}catch(x){}
window.addEventListener("error",function(e){if(e.target&&e.target!==window&&!e.message)return;post("bb/page-error",{message:String(e.message||"script error")});});
window.addEventListener("unhandledrejection",function(e){var r=e.reason;if(r&&r.desk)return;post("bb/page-error",{message:String(r&&r.message||r)});});
function keep(){if(!ready){early=true;return;}post("bb/save",{value:{own:own,rows:rows,fields:fields,base:base,hints:hints}});}
function texts(){return Array.prototype.filter.call(document.querySelectorAll("textarea,input"),function(x){return !x.name&&(x.tagName==="TEXTAREA"||/^(text|search|email|tel|url|number|date|time|datetime-local|month|week)$/.test(x.type));});}
function first(x){if(x.type==="checkbox")return x.defaultChecked?"yes":"";if(x.type==="radio"){var d=Array.prototype.filter.call(document.getElementsByName(x.name),function(r){return r.defaultChecked;})[0];return d?d.value:"";}return x.defaultValue||"";}
function hint(x){var l=x.labels&&x.labels[0],p=x.previousElementSibling;return (x.placeholder||x.getAttribute("aria-label")||(l||p||{}).textContent||"").trim().slice(0,80);}
function has(x,v){return x.type==="radio"?Array.prototype.some.call(document.getElementsByName(x.name),function(r){return r.value===v;}):x.tagName!=="SELECT"||Array.prototype.some.call(x.options,function(o){return o.value===v;});}
function noName(x){return x.id?"#"+x.id:"~"+texts().indexOf(x);}
function send(p,el){if(el){if(el.hasAttribute("data-busy"))return Promise.resolve();el.setAttribute("data-busy","");}p.gesture=g;return call("bb/answer",p).catch(function(e){if(el)el.removeAttribute("data-busy");e.desk=true;throw e;});}
function draw(){document.querySelectorAll("[data-yes],[data-no]").forEach(function(b){var y=b.hasAttribute("data-yes"),l=b.getAttribute(y?"data-yes":"data-no");b.setAttribute("aria-pressed",String(rows[l]===(y?"yes":"no")));if(!b.getAttribute("aria-label"))b.setAttribute("aria-label",(y?"Yes: ":"No: ")+l);});
var c=Object.keys(rows).length;document.querySelectorAll("[data-send-rows]").forEach(function(b){if(b.getAttribute("data-rest")!=="no")b.disabled=!c;b.setAttribute("data-count",c);});}
function labels(){var s={};document.querySelectorAll("[data-yes]").forEach(function(b){s[b.getAttribute("data-yes")]=1;});return Object.keys(s);}
document.addEventListener("click",function(e){if(!e.isTrusted||e.defaultPrevented)return;var b=e.target.closest&&e.target.closest("[data-answer],[data-yes],[data-no],[data-send-rows],[data-open-page]");if(!b||b.disabled)return;
if(b.hasAttribute("data-answer")){e.preventDefault();send({text:b.getAttribute("data-answer")},b).catch(function(){});}
else if(b.hasAttribute("data-open-page")){e.preventDefault();post("bb/open-page",{});}
else if(b.hasAttribute("data-send-rows")){e.preventDefault();var r=rows;if(b.getAttribute("data-rest")==="no"){r={};labels().forEach(function(l){r[l]=rows[l]||"no";});}send({rows:r},b).catch(function(){});}
else{var y=b.hasAttribute("data-yes"),l=b.getAttribute(y?"data-yes":"data-no"),v=y?"yes":"no";if(rows[l]===v)delete rows[l];else rows[l]=v;draw();keep();}});
function val(x){return x.type==="checkbox"?(x.checked?"yes":""):x.value;}
document.addEventListener("submit",function(e){e.preventDefault();var f=e.target;if(!f.hasAttribute||!f.hasAttribute("data-answer-fields"))return;var out=[];Array.prototype.forEach.call(f.elements,function(x){if(!x.name||(x.type==="radio"&&!x.checked))return;var v=String(val(x)).trim();if(v)out.push((x.getAttribute("data-label")||x.name)+": "+v);});if(!out.length)return;send({text:out.join("\\n")},f.querySelector("[type=submit]:not([data-answer]),button:not([type]):not([data-answer]):not([data-open-page]):not([data-yes]):not([data-no]):not([data-send-rows])")).catch(function(){});});
function filled(){document.querySelectorAll("form[data-answer-fields]").forEach(function(f){var any=Array.prototype.some.call(f.elements,function(x){return x.name&&(x.type!=="radio"||x.checked)&&String(val(x)).trim();});f.querySelectorAll("[type=submit]:not([data-answer]),button:not([type]):not([data-answer]):not([data-open-page]):not([data-yes]):not([data-no]):not([data-send-rows])").forEach(function(b){b.disabled=!any;});});}
function typed(e){var x=e.target;filled();if(!ready&&!e.isTrusted)return;if(!x||x.type==="password")return;if(!x.name){if(texts().indexOf(x)<0)return;fields[noName(x)]=x.value;hints[noName(x)]=hint(x);}else if(x.type==="radio"){if(x.checked)fields[x.name]=x.value;}else fields[x.name]=val(x);base[x.name||noName(x)]=first(x);keep();}
var vt=0;function view(){if(!vt)vt=setTimeout(function(){vt=0;look(true);},80);}
function look(touched){var a=document.activeElement;post("bb/view",{touched:touched,keys:Array.prototype.map.call(document.querySelectorAll("[name]"),function(x){return x.name;}).concat(texts().map(noName)),field:!!(a&&a.matches&&a.matches("textarea,select,[contenteditable],input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit])")),top:document.documentElement.scrollTop,open:Array.prototype.map.call(document.querySelectorAll("details[open]>summary"),function(s){return s.textContent.trim();})});}
["pointerdown","keydown","input","scroll","focusin","focusout","toggle"].forEach(function(x){window.addEventListener(x,view,{capture:true,passive:true});});
document.addEventListener("input",typed);document.addEventListener("change",typed);
var was=null;function more(){var r=document.documentElement,m=r.scrollHeight-r.scrollTop-r.clientHeight>24;if(m!==was){was=m;post("bb/more",{more:m});}}
window.addEventListener("scroll",more,{passive:true});window.addEventListener("resize",more);if(window.ResizeObserver)new ResizeObserver(more).observe(document.documentElement);
document.addEventListener("DOMContentLoaded",function(){draw();filled();new ResizeObserver(more).observe(document.body);setTimeout(function(){var b=document.body;post("bb/drawn",{empty:!(b.innerText||"").trim()&&!b.querySelector("img,svg,canvas,video")});},60);});
window.addEventListener("message",function(e){if(e.source!==window.parent)return;var d=e.data;if(!d||d.jsonrpc!=="2.0")return;
if(d.method==="bb/keep"){keep();return;}
if(d.method==="bb/screen-state"){if(ready)return;var v=(d.params||{}).saved||{};if(own===null&&v.own!==undefined)own=v.own;rows=Object.assign({},v.rows,rows);var f=v.fields||{},w=v.base||{},h=v.hints||{};
function stale(k,x){return (f[k]===""||f[k]===w[k])&&first(x)!==(w[k]||"");}
var found={};Object.keys(f).forEach(function(k){if(fields[k]!==undefined)return;var named=k.charAt(0)==="#"||k.charAt(0)==="~"?[]:Array.prototype.slice.call(document.getElementsByName(k));if(named.length){if(!has(named[0],f[k]))return;found[k]=1;if(stale(k,named[0]))return;}
fields[k]=f[k];if(w[k]!==undefined)base[k]=w[k];if(h[k]!==undefined)hints[k]=h[k];named.forEach(function(x){if(x.type==="radio")x.checked=x.value===f[k];else if(x.type==="checkbox")x.checked=f[k]==="yes";else x.value=f[k];});});
texts().forEach(function(x){var k=noName(x);if(f[k]===undefined||(k.charAt(0)==="~"&&h[k]!==undefined&&h[k]!==hint(x)))return;found[k]=1;if(stale(k,x)){delete fields[k];return;}if(x.value===x.defaultValue)x.value=f[k];});
ready=true;if(early)keep();draw();filled();waiters.splice(0).forEach(function(w){w();});
var at=(d.params||{}).view,lost=own===null?Object.keys(f).filter(function(k){return at&&at.keys.indexOf(k)>=0&&!found[k]&&f[k]!=="yes"&&f[k]!==w[k]&&String(f[k]).trim();}):[];setTimeout(function(){if(at){document.querySelectorAll("details>summary").forEach(function(s){if(at.open.indexOf(s.textContent.trim())>=0)s.parentNode.open=true;});document.documentElement.scrollTop=at.top;}look(false);post("bb/restored",{lost:lost.map(function(k){return f[k];})});},30);
if(at)lost.forEach(function(k){delete fields[k];});return;}
if(typeof d.id==="string"&&pend[d.id]){var q=pend[d.id];delete pend[d.id];if(d.error)q.rej(new Error(d.error.message));else q.res(d.result);}});
window.bb={answer:function(x){return send({text:String(x).trim()});},send:function(x){return send({text:String(x).trim()});},decide:function(r){return send({rows:r});},openPage:function(){post("bb/open-page",{});},
save:function(v){own=v===undefined?null:JSON.parse(JSON.stringify(v));keep();return Promise.resolve();},get saved(){return own;},get rows(){return JSON.parse(JSON.stringify(rows));},
ready:function(){return ready?Promise.resolve():new Promise(function(r){waiters.push(r);});}};})();`;
