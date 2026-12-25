// bb's Markdown, with the plain text in its place until it has drawn something: its code loads on first use, and until
// then a card or a task looked complete with a part of its text missing.
import { Markdown as BbMarkdown } from "@get-bb/plugin-sdk/app";
import { useLayoutEffect, useRef, useState } from "react";
import { untag } from "../src/untag.js";
import { cn } from "./bits.js";

let loaded = false;

export function Markdown({ content: written, className }: { content: string; className?: string }) {
  const content = untag(written);
  const box = useRef<HTMLDivElement | null>(null);
  const [drawn, setDrawn] = useState(loaded);
  useLayoutEffect(() => {
    if (drawn || !box.current) return;
    const el = box.current;
    const look = () => {
      if (!el.textContent?.trim() && !el.querySelector("img,hr,table")) return false;
      loaded = true;
      setDrawn(true);
      return true;
    };
    if (look()) return;
    const o = new MutationObserver(() => look() && o.disconnect());
    o.observe(el, { childList: true, subtree: true, characterData: true });
    return () => o.disconnect();
  }, [drawn]);
  return (
    <>
      {!drawn && content.trim() ? <div className={cn("whitespace-pre-wrap break-words", className)}>{plain(content)}</div> : null}
      <div ref={box} className={drawn ? undefined : "h-0 overflow-hidden"} aria-hidden={!drawn}>
        <BbMarkdown content={content} className={className} />
      </div>
    </>
  );
}

/** Readable without Markdown's marks; only for the moment before it is drawn. */
const plain = (s: string) => s.replace(/\*\*(.+?)\*\*/g, "$1").replace(/^#+\s+/gm, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\\([+*_#-])/g, "$1");
