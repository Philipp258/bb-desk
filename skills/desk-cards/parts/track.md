# track

A stretch of time and what happens when (a song's intro, a day, a call): one bar with coloured pieces on a shared time axis; several under each other compare.

```html
<span class="k-track" data-end="50" data-marks="0:34 the talk starts">
  <i data-from="0" data-to="3" data-tone="soft">muffled</i>
  <i data-from="3" data-to="50" data-tone="1">clear</i>
</span>
```

`data-end` and the times are seconds. `data-tone`: `1` to `6` (chart colours), `soft`, `none` (an empty stretch). `data-marks`: `time text`, several separated by `|`. It is a `span`, so it also fits inside a button.

```css
.k-track{display:block;position:relative;padding-bottom:0;margin:6px 0}
.k-track-bar{display:block;position:relative;height:28px;border-radius:7px;overflow:hidden;background:var(--surface-recessed,var(--muted))}
.k-track-bar i{position:absolute;top:0;bottom:0;display:flex;align-items:center;padding:0 7px;box-sizing:border-box;font-style:normal;font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;color:var(--foreground)}
.k-track-bar i[data-tone=none]{color:var(--muted-foreground);font-weight:400}
.k-track-line{position:absolute;top:-3px;height:34px;width:2px;background:var(--foreground)}
.k-track-marks{display:block;position:relative;height:17px;font-size:12px;font-weight:400;color:var(--muted-foreground)}
.k-track-marks span{position:absolute;top:2px;white-space:nowrap}
```

```js
document.querySelectorAll(".k-track").forEach(function(t){var end=+t.dataset.end||1,bar=document.createElement("span");bar.className="k-track-bar";
t.querySelectorAll("i").forEach(function(i){var a=+i.dataset.from,b=+i.dataset.to,k=i.dataset.tone||"1";i.style.left=a/end*100+"%";i.style.width=(b-a)/end*100+"%";if(k==="soft")i.style.background="color-mix(in srgb,var(--muted-foreground) 35%,transparent)";else if(k!=="none")i.style.background="color-mix(in srgb,var(--chart-"+k+") 42%,transparent)";if((b-a)/end<.12){i.title=i.textContent;i.textContent=""}bar.appendChild(i)});
t.insertBefore(bar,t.firstChild);var m=(t.dataset.marks||"").split("|").map(function(x){return x.trim()}).filter(Boolean);if(m.length){var row=document.createElement("span");row.className="k-track-marks";m.forEach(function(x){var q=/^(?:(\d+):)?(\d+)\s*(.*)$/.exec(x);if(!q)return;var s=(+(q[1]||0))*60+ +q[2],p=s/end*100,l=document.createElement("span");l.className="k-track-line";l.style.left="calc("+p+"% - 1px)";t.appendChild(l);var w=document.createElement("span");w.textContent=x;if(p>55)w.style.right=100-p+"%";else w.style.left=p+"%";row.appendChild(w)});t.appendChild(row)}});
```
