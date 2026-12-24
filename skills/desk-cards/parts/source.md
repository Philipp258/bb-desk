# source

A text that goes out word for word in Markdown (an issue, a post, a commit): every character stays, but headings, code and links are drawn so it can be read.

```html
<div class="k-source"># Title
The text …</div>
```

```css
.k-source{white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px;line-height:1.5;border:1px solid var(--border);border-radius:12px;padding:12px;background:var(--surface-recessed,var(--muted))}
.k-source b{font-weight:700}.k-source b.h{font-size:15.5px}
.k-source code{font-size:12.5px;background:color-mix(in srgb,var(--foreground) 9%,transparent);border-radius:4px;padding:1px 3px}
.k-source .f{display:block;font-family:var(--font-mono);font-size:12px;background:var(--background);border-radius:8px;padding:8px;margin:2px 0}
.k-source .u{color:var(--muted-foreground);font-size:12px}
```

```js
document.querySelectorAll(".k-source").forEach(function(s){function e(x){return x.replace(/&/g,"&amp;").replace(/</g,"&lt;")}var fence=false,buf=[],out="";s.textContent.trim().split("\n").forEach(function(l,i,a){var nl=i<a.length-1?"\n":"";if(/^\s*```/.test(l)){buf.push(e(l));if(fence){out+='<span class="f">'+buf.join("\n")+"</span>";buf=[]}fence=!fence;return}if(fence){buf.push(e(l));return}var h=/^#{1,6}\s/.test(l),x=e(l).replace(/`[^`]+`/g,"<code>$&</code>").replace(/https?:\/\/[^\s)]+/g,'<span class="u">$&</span>');out+=(h?'<b class="h">'+x+"</b>":x)+nl});if(buf.length)out+=buf.join("\n");s.innerHTML=out});
```
