// The parts agents can use on a card's face (HTML written with `bb desk card new --html-file`). Plain CSS classes
// (prefix k-) plus one small script: a photo that fails to load tries its data-fallback address, then says plainly
// that it is no longer available, in the space it had. Agents may use any HTML of their own as well; these are
// there so cards look alike and nothing moves while photos load (every photo box has its size before it loads).
//
// The same text, with examples, is in COMMANDS.md ("Card faces") for agents.

export const KIT_CSS = `
:root{--k-gap:10px;--k-radius:12px}
body{padding:0 1px 2px}
a{color:var(--brand,#60a5fa);text-underline-offset:2px}
img{max-width:100%}
.k-stack{display:flex;flex-direction:column;gap:var(--k-gap)}
.k-row{display:flex;gap:var(--k-gap);align-items:flex-start}
.k-muted{color:var(--muted-foreground)}
.k-small{font-size:12px}
.k-title{font-size:15px;font-weight:600;line-height:1.3;margin:0}
.k-price{font-size:15px;font-weight:700;white-space:nowrap}
.k-meta{font-size:12.5px;color:var(--muted-foreground);line-height:1.35}
.k-link{display:inline-block;font-size:13px;font-weight:600;padding:6px 0}
.k-link::after{content:" ↗";font-weight:400}
.k-tag{display:inline-block;font-size:11.5px;font-weight:600;border:1px solid var(--border);border-radius:999px;padding:1px 8px;margin:0 4px 4px 0}
.k-tag.good{border-color:color-mix(in srgb,var(--success,#22c55e) 60%,transparent);color:var(--success,#22c55e)}
.k-tag.bad{border-color:color-mix(in srgb,var(--destructive,#ef4444) 60%,transparent);color:var(--destructive-text,#f87171)}
.k-tag.warn{border-color:color-mix(in srgb,var(--warning,#f59e0b) 60%,transparent);color:var(--warning-text,#fbbf24)}
.k-box{border:1px solid var(--border);border-radius:var(--k-radius);padding:10px 12px;background:var(--card)}
.k-note{border-left:3px solid var(--border);padding:2px 0 2px 10px;color:var(--muted-foreground)}
.k-warn{border-left:3px solid var(--warning,#f59e0b);padding:2px 0 2px 10px}
.k-quote{border:1px solid var(--border);border-radius:var(--k-radius);padding:10px 12px;white-space:pre-wrap;background:var(--surface-recessed,var(--muted))}
.k-quote-label{font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--muted-foreground);margin-bottom:4px}

/* A photo: a box with its size set before the image loads (default 4:3; style="--ratio:1/1" or "16/9" to change). */
.k-photo{position:relative;width:100%;aspect-ratio:var(--ratio,4/3);border-radius:var(--k-radius);overflow:hidden;background:var(--muted)}
.k-photo>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
.k-photo.contain>img{object-fit:contain}
.k-photo-missing{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:6px;font-size:12px;line-height:1.3;color:var(--muted-foreground);border:1px dashed var(--border);border-radius:inherit}
.k-thumb{flex:0 0 auto;width:84px}
.k-thumb .k-photo{--ratio:1/1;border-radius:10px}

/* One product or listing: photo on the left, what it is on the right. */
.k-product{display:flex;gap:12px;align-items:flex-start}
.k-product>.k-photo{flex:0 0 112px;width:112px;--ratio:1/1}
.k-product .k-body{min-width:0;flex:1;display:flex;flex-direction:column;gap:3px}

/* A big photo on top (a flat, one item that is mostly about how it looks). */
.k-hero{display:flex;flex-direction:column;gap:8px}

/* Photos side by side, scrolled sideways (fixed height, so nothing moves). */
.k-gallery{display:flex;gap:6px;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:2px}
.k-gallery>.k-photo{flex:0 0 78%;scroll-snap-align:start}

/* A list of finds: one row each, thumbnail, title, price, a line of facts, its link. */
.k-finds{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.k-finds>li{display:flex;gap:10px;align-items:flex-start;padding:9px 0;border-top:1px solid var(--border)}
.k-finds>li:first-child{border-top:0;padding-top:2px}
.k-finds .k-body{min-width:0;flex:1;display:flex;flex-direction:column;gap:2px}
.k-finds .k-top{display:flex;gap:8px;justify-content:space-between;align-items:baseline}
.k-num{flex:0 0 auto;font-size:12px;font-weight:700;color:var(--muted-foreground);min-width:1.2em}

/* Key facts: label and value in two columns. */
.k-facts{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;margin:0;font-size:14px}
.k-facts dt{color:var(--muted-foreground)}
.k-facts dd{margin:0;font-weight:500;min-width:0;overflow-wrap:anywhere}

/* A comparison: options as columns, first column the property; scrolls sideways if wide. */
.k-compare{overflow-x:auto}
.k-compare table{border-collapse:collapse;font-size:13.5px;min-width:100%}
.k-compare th,.k-compare td{text-align:left;padding:6px 10px 6px 0;border-top:1px solid var(--border);vertical-align:top}
.k-compare thead th{border-top:0;font-weight:700}
.k-compare tbody th{font-weight:400;color:var(--muted-foreground);white-space:nowrap;position:sticky;left:0;background:var(--background)}
.k-compare .best{font-weight:700;color:var(--success,#22c55e)}
`;

/** A photo that fails: its data-fallback address once, then a plain "Photo no longer available" in its box. */
export const KIT_SCRIPT = `(function(){function miss(img){var box=img.closest&&img.closest('.k-photo');var n=document.createElement('div');n.className='k-photo-missing';n.textContent=img.getAttribute('data-missing')||'Photo no longer available';if(box){img.style.visibility='hidden';box.appendChild(n);}else{n.style.position='static';n.style.minHeight='48px';img.replaceWith(n);}}document.addEventListener('error',function(e){var img=e.target;if(!img||img.tagName!=='IMG')return;var f=img.getAttribute('data-fallback');if(f&&!img.__k){img.__k=1;img.src=f;return;}miss(img);},true);document.addEventListener('DOMContentLoaded',function(){var a=document.querySelectorAll('img');for(var i=0;i<a.length;i++){var im=a[i];if(im.complete&&im.naturalWidth===0&&im.getAttribute('src')){var f=im.getAttribute('data-fallback');if(f&&!im.__k){im.__k=1;im.src=f;}else miss(im);}}});})();`;
