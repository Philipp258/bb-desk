# meter

How much of something is used (memory, disk, processor cores, a budget): a labelled bar, or one box per unit.

```html
<div class="k-meter" data-value="1.8" data-max="4" data-text="1.8 of 4 GB">Older backup</div>
<div class="k-meter" data-value="0.55" data-max="6" data-cells data-text="over half of 1 of 6">Processor cores</div>
```

`data-tone`: `1` to `6`, `warn`, `bad`, `good`.

```css
.k-meter{display:grid;grid-template-columns:1fr auto;gap:5px 10px;font-size:14px;margin:0 0 12px}
.k-meter b{font-weight:600;font-variant-numeric:tabular-nums}
.k-meter-bar{grid-column:1/-1;display:flex;gap:4px}
.k-meter-bar span{position:relative;flex:1;height:14px;border-radius:5px;overflow:hidden;background:var(--surface-recessed,var(--muted));box-shadow:inset 0 0 0 1px var(--border)}
.k-meter-bar[data-n] span{height:30px}
.k-meter-bar span i{position:absolute;inset:0 auto 0 0;background:var(--c)}
```

```js
document.querySelectorAll(".k-meter").forEach(function(m){var v=+m.dataset.value,x=+m.dataset.max||1,k=m.dataset.tone||"1",c={warn:"var(--warning)",bad:"var(--destructive)",good:"var(--success)"}[k]||"var(--chart-"+k+")",l=document.createElement("span"),b=document.createElement("b"),r=document.createElement("div");while(m.firstChild)l.appendChild(m.firstChild);b.textContent=m.dataset.text||v+" / "+x;r.className="k-meter-bar";r.style.setProperty("--c",c);var n=m.hasAttribute("data-cells")?Math.round(x):1;if(n>1)r.dataset.n=n;for(var i=0;i<n;i++){var s=document.createElement("span"),f=document.createElement("i");f.style.width=Math.max(0,Math.min(1,n>1?v-i:v/x))*100+"%";s.appendChild(f);r.appendChild(s)}m.append(l,b,r)});
```
