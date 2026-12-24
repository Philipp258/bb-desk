# steps

Something the user does step by step (values to read off, buttons to press on a device): numbered steps, each with its path through a menu and, if wanted, a field for what the user found.

```html
<form data-answer-fields>
  <ol class="k-steps">
    <li><h3>Pump speed</h3>
      <div class="k-steps-path">Service > Pump > Speed</div>
      <p>Two steps from 1 to 5.</p>
      <input name="pump" data-label="Pump speed" inputmode="numeric" placeholder="e.g. 3">
    </li>
  </ol>
  <div class="k-actions"><button class="k-btn">Send what I wrote</button></div>
</form>
```

```css
.k-steps{list-style:none;padding:0;margin:0;counter-reset:s}
.k-steps>li{position:relative;padding:0 0 18px 40px;counter-increment:s}
.k-steps>li::before{content:counter(s);position:absolute;left:0;top:0;width:26px;height:26px;border-radius:50%;background:var(--foreground);color:var(--background);font-size:14px;font-weight:700;display:flex;align-items:center;justify-content:center}
.k-steps>li:not(:last-child)::after{content:"";position:absolute;left:12.5px;top:32px;bottom:6px;width:1px;background:var(--border)}
.k-steps h3{font-size:16px;font-weight:650;line-height:26px}
.k-steps p{font-size:14px;color:var(--muted-foreground);margin:4px 0 8px}
.k-steps-path{display:flex;flex-wrap:wrap;align-items:center;gap:4px 3px;margin:4px 0 6px;font-size:13.5px}
.k-steps-path b{font-weight:600;background:var(--surface-recessed,var(--muted));border:1px solid var(--border);border-radius:7px;padding:2px 8px}
.k-steps-path i{font-style:normal;color:var(--muted-foreground)}
```

```js
document.querySelectorAll(".k-steps-path").forEach(function(p){var a=p.textContent.split(/\s*[>›]\s*/);p.textContent="";a.forEach(function(x,i){if(i){var s=document.createElement("i");s.textContent="›";p.appendChild(s)}var b=document.createElement("b");b.textContent=x.trim();p.appendChild(b)})});
```
