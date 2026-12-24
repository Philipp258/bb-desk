# chain

How one thing led to another (why something went wrong, what happens in which order, a fallback order): stations on a line, the bad or good ones coloured.

```html
<ol class="k-chain">
  <li><b>Your wish</b> No reminders at the weekend.</li>
  <li class="bad"><b>Saved as a note only</b> The rule still says every day.</li>
  <li class="good"><b>Now</b> …</li>
</ol>
```

```css
.k-chain{list-style:none;padding:0;margin:0}
.k-chain>li{position:relative;padding:0 0 14px 24px;font-size:14.5px;line-height:1.42;color:color-mix(in srgb,var(--foreground) 82%,transparent)}
.k-chain>li::before{content:"";position:absolute;left:2px;top:5px;width:9px;height:9px;border-radius:50%;border:2px solid var(--muted-foreground);background:var(--background);box-sizing:content-box}
.k-chain>li:not(:last-child)::after{content:"";position:absolute;left:8px;top:20px;bottom:-3px;width:1px;background:var(--border)}
.k-chain>li.bad::before{border-color:var(--destructive);background:var(--destructive)}
.k-chain>li.good::before{border-color:var(--success);background:var(--success)}
.k-chain b{display:block;font-weight:650;color:var(--foreground)}
```
