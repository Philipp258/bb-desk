# diff

A text that changes (a rule, a skill, a message): old and new in, what goes in red and what comes in green out, sentence by sentence with the changed words marked; unchanged text is folded, and a switch shows the new or the old text whole.

```html
<div class="k-diff">
  <div data-old>The whole old text. The sentence that changes. The rest.</div>
  <div data-new>The whole new text. The sentence after the change. The rest.</div>
</div>
```

For a text that is only added, give the text around it in both.

```css
.k-diff{display:block}
.k-diff>[data-old],.k-diff>[data-new]{display:none}
.k-diff-tabs{display:flex;gap:2px;padding:2px;border-radius:10px;background:var(--surface-recessed,var(--muted));margin-bottom:10px}
.k-diff-tabs button{flex:1;min-height:34px;border:0;border-radius:8px;background:none;font-size:13px;font-weight:600;color:var(--muted-foreground);cursor:pointer}
.k-diff-tabs button[aria-pressed=true]{background:var(--background);color:var(--foreground);box-shadow:0 0 0 1px var(--border)}
.k-diff-text{white-space:pre-wrap;font-size:15px;line-height:1.5}
.k-diff-part{position:relative;margin:0 0 6px;padding:7px 10px 7px 27px;border-radius:9px;font-size:15px;line-height:1.48;white-space:pre-wrap}
.k-diff-part::before{position:absolute;left:10px;font-weight:700}
.k-diff-out{background:color-mix(in srgb,var(--diff-removed,#f87171) 13%,transparent)}
.k-diff-out::before{content:"−";color:var(--diff-removed,#f87171)}
.k-diff-in{background:color-mix(in srgb,var(--diff-added,#34d399) 13%,transparent)}
.k-diff-in::before{content:"+";color:var(--diff-added,#34d399)}
.k-diff-out mark{background:color-mix(in srgb,var(--diff-removed,#f87171) 32%,transparent);color:inherit;border-radius:3px}
.k-diff-in mark{background:color-mix(in srgb,var(--diff-added,#34d399) 30%,transparent);color:inherit;border-radius:3px}
.k-diff-same{display:block;width:100%;border:0;background:none;text-align:left;margin:0 0 6px;padding:3px 10px 3px 27px;font-size:14px;line-height:1.45;color:var(--muted-foreground);cursor:pointer;white-space:pre-wrap}
.k-diff-same.shut{display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
```

```js
function split(t){return t.trim().split(/(?<=[.!?…]["”»)]?)\s+|\n+/).filter(Boolean)}
function lcs(a,b){var n=a.length,m=b.length,L=[],i,j;for(i=0;i<=n;i++)L.push(new Uint16Array(m+1));for(i=n-1;i>=0;i--)for(j=m-1;j>=0;j--)L[i][j]=a[i]===b[j]?L[i+1][j+1]+1:Math.max(L[i+1][j],L[i][j+1]);var o=[];i=j=0;while(i<n&&j<m){if(a[i]===b[j]){o.push(["=",a[i]]);i++;j++}else if(L[i+1][j]>=L[i][j+1])o.push(["-",a[i++]]);else o.push(["+",b[j++]])}while(i<n)o.push(["-",a[i++]]);while(j<m)o.push(["+",b[j++]]);return o}
function el(t,c,x){var e=document.createElement(t);e.className=c;if(x!=null)e.textContent=x;return e}
function words(e,ops,sign){ops.forEach(function(o){if(o[0]!=="="&&o[0]!==sign)return;var last=e.lastChild;if(o[0]==="=")e.appendChild(document.createTextNode(o[1]));else if(last&&last.tagName==="MARK")last.textContent+=o[1];else{var m=document.createElement("mark");m.textContent=o[1];e.appendChild(m)}})}
document.querySelectorAll(".k-diff").forEach(function(box){
  var oldT=box.querySelector("[data-old]").textContent.trim(),newT=box.querySelector("[data-new]").textContent.trim();
  var view=el("div","k-diff-view"),tabs=el("div","k-diff-tabs");
  function draw(which){view.textContent="";if(which!=="diff"){view.appendChild(el("div","k-diff-text",which==="new"?newT:oldT));return}
    var ops=lcs(split(oldT),split(newT)),i=0;
    while(i<ops.length){var same=[],out=[],inn=[];while(i<ops.length&&ops[i][0]==="=")same.push(ops[i++][1]);
      if(same.length){var s=el("button","k-diff-same shut",same.join(" "));s.type="button";s.title="Unchanged";s.onclick=function(){this.classList.toggle("shut")};view.appendChild(s)}
      while(i<ops.length&&ops[i][0]!=="="){(ops[i][0]==="-"?out:inn).push(ops[i][1]);i++}
      var a=out.join(" "),b=inn.join(" "),w=a&&b?lcs(a.match(/\s+|[^\s]+/g)||[],b.match(/\s+|[^\s]+/g)||[]):null,like=w?w.filter(function(o){return o[0]==="="&&o[1].trim()}).length/Math.max(1,Math.min((a.match(/\S+/g)||[]).length,(b.match(/\S+/g)||[]).length)):0;
      if(a){var d=el("div","k-diff-part k-diff-out");if(like>.6)words(d,w,"-");else d.textContent=a;view.appendChild(d)}
      if(b){var n=el("div","k-diff-part k-diff-in");if(like>.6)words(n,w,"+");else n.textContent=b;view.appendChild(n)}}}
  [["diff","Change"],["new","New text"],["old","Old text"]].forEach(function(t){var b=el("button","",t[1]);b.type="button";b.setAttribute("aria-pressed",String(t[0]==="diff"));b.onclick=function(){tabs.querySelectorAll("button").forEach(function(x){x.setAttribute("aria-pressed",String(x===b))});draw(t[0])};tabs.appendChild(b)});
  if(!box.hasAttribute("data-plain"))box.appendChild(tabs);box.appendChild(view);draw("diff")});
```

`data-plain` on the `k-diff` leaves the switch out (several small diffs on one card).
