// The pictures of a card's screen, a card's page or a file: the frame they show in can't load anything from bb itself
// (no login in there), so the frame says which ones it has (data-desk-img), Desk reads them one after the other and
// hands each one in. One that fails says so in its own place.
export const IMAGE_CSS = `[data-desk-img]{background:var(--muted)}`;
export const IMAGE_SCRIPT = `(function(){if(window.parent===window)return;function ask(){var k={},a=document.querySelectorAll('[data-desk-img]');for(var i=0;i<a.length;i++)k[a[i].getAttribute('data-desk-img')]=1;k=Object.keys(k);if(k.length)window.parent.postMessage({jsonrpc:"2.0",method:"bb/images",params:{keys:k}},"*");}
window.addEventListener("load",ask);window.addEventListener("message",function(e){var d=e.data;if(e.source!==window.parent||!d||d.method!=="bb/image")return;var a=document.querySelectorAll('[data-desk-img="'+d.params.key+'"]');for(var i=0;i<a.length;i++){var x=a[i];if(d.params.url){if(x.tagName.toLowerCase()==="img")x.src=d.params.url;else{x.setAttribute("href",d.params.url);}x.removeAttribute("data-desk-img");}else if(x.tagName.toLowerCase()==="img"){var n=document.createElement("div");n.className="k-photo-missing";n.style.cssText="padding:12px;border:1px dashed;border-radius:8px;font-size:13px;opacity:.8";n.textContent="Picture couldn't be loaded: "+d.params.error;x.replaceWith(n);}}});})();`;

/** Answers a frame's request for its pictures; true when the message was one. */
export function serveImages(data: unknown, frame: HTMLIFrameElement, get: (key: string) => Promise<string>): boolean {
  const d = data as { method?: unknown; params?: { keys?: unknown } } | null;
  if (!d || d.method !== "bb/images") return false;
  const keys = (Array.isArray(d.params?.keys) ? d.params.keys : []).filter((k): k is string => typeof k === "string").slice(0, 200);
  void (async () => {
    for (const key of keys) {
      const params = await get(key).then(
        (url) => ({ key, url }),
        (e: unknown) => ({ key, error: e instanceof Error ? e.message : String(e) }),
      );
      frame.contentWindow?.postMessage({ jsonrpc: "2.0", method: "bb/image", params }, "*");
    }
  })();
  return true;
}
