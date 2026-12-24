// A card's screen as one HTML file, in bb's colours, for a look at it before it goes in (bb desk card preview).
// The colours are copied from the user's Desk; the app itself reads them live.
import { takeImages } from "./images.js";
import { IMAGE_CSS } from "../ui/page/images.js";
import { frameDocument } from "../ui/page/frame.js";
import { KIT_CSS, KIT_SCRIPT } from "../ui/card/kit.js";
import { SCREEN_CSS, SCREEN_SCRIPT } from "../ui/card/screen.js";

const THEME: Record<"dark" | "light", Record<string, string>> = {
  "dark": {
    "--background": "oklch(19.5% 0 0)",
    "--foreground": "oklch(81% 0 0)",
    "--muted": "color-mix(in oklch, oklch(81% 0 0) 16%, oklch(19.5% 0 0))",
    "--muted-foreground": "oklch(78% 0 0)",
    "--subtle-foreground": "oklch(68% 0 0)",
    "--card": "oklch(19.5% 0 0)",
    "--card-foreground": "oklch(81% 0 0)",
    "--popover": "oklch(19.5% 0 0)",
    "--popover-foreground": "oklch(81% 0 0)",
    "--primary": "oklch(82% 0 0)",
    "--primary-foreground": "oklch(21.78% 0 0)",
    "--secondary": "color-mix(in oklch, oklch(81% 0 0) 13%, oklch(19.5% 0 0))",
    "--secondary-foreground": "oklch(81% 0 0)",
    "--accent": "color-mix(in oklch, oklch(81% 0 0) 13%, oklch(19.5% 0 0))",
    "--accent-foreground": "oklch(81% 0 0)",
    "--border": "color-mix(in oklch, oklch(81% 0 0) 19.4%, oklch(19.5% 0 0))",
    "--input": "color-mix(in oklch, oklch(81% 0 0) 32.6%, oklch(19.5% 0 0))",
    "--ring": "oklch(82% 0 0)",
    "--surface-raised": "color-mix(in oklab, oklch(81% 0 0) 2.5%, oklch(19.5% 0 0))",
    "--surface-recessed": "color-mix(in oklab, oklch(81% 0 0) 6%, oklch(19.5% 0 0))",
    "--brand": "oklch(72% .09 250)",
    "--destructive": "oklch(56% .19 22.1703)",
    "--destructive-foreground": "oklch(100% 0 0)",
    "--destructive-text": "oklch(65% .16 22)",
    "--warning": "oklch(75% .16 50)",
    "--warning-text": "oklch(75% .16 50)",
    "--success": "oklch(74% .15 155)",
    "--attention": "oklch(80% .15 80)",
    "--diff-added": "oklch(77% .17 163)",
    "--diff-removed": "oklch(72% .19 22)",
    "--shadow-xs": "0px 2px 0px 0px #0003",
    "--shadow-sm": "0px 2px 0px 0px #0000004d, 0px 1px 2px -1px #0006",
    "--shadow-md": "0px 2px 0px 0px #0000004d, 0px 2px 4px -1px #00000080",
    "--shadow-lg": "0px 2px 0px 0px #0000004d, 0px 4px 6px -1px #00000080",
    "--radius": ".5rem",
    "--font-sans": "\"Inter Variable\", Inter, sans-serif",
    "--font-mono": "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, \"Liberation Mono\", \"Courier New\", monospace",
    "--chart-1": "oklch(72% .09 250)"
  },
  "light": {
    "--background": "oklch(100% 0 0)",
    "--foreground": "oklch(32.11% 0 0)",
    "--muted": "color-mix(in oklch, oklch(32.11% 0 0) 11%, oklch(100% 0 0))",
    "--muted-foreground": "oklch(44% 0 0)",
    "--subtle-foreground": "oklch(50% 0 0)",
    "--card": "oklch(100% 0 0)",
    "--card-foreground": "oklch(32.11% 0 0)",
    "--popover": "oklch(100% 0 0)",
    "--popover-foreground": "oklch(32.11% 0 0)",
    "--primary": "oklch(27% 0 0)",
    "--primary-foreground": "oklch(100% 0 0)",
    "--secondary": "color-mix(in oklch, oklch(32.11% 0 0) 8%, oklch(100% 0 0))",
    "--secondary-foreground": "oklch(32.11% 0 0)",
    "--accent": "color-mix(in oklch, oklch(32.11% 0 0) 8%, oklch(100% 0 0))",
    "--accent-foreground": "oklch(32.11% 0 0)",
    "--border": "color-mix(in oklch, oklch(32.11% 0 0) 14%, oklch(100% 0 0))",
    "--input": "color-mix(in oklch, oklch(32.11% 0 0) 29.5%, oklch(100% 0 0))",
    "--ring": "oklch(27% 0 0)",
    "--surface-raised": "color-mix(in oklab, oklch(32.11% 0 0) 2.5%, oklch(100% 0 0))",
    "--surface-recessed": "color-mix(in oklab, oklch(32.11% 0 0) 6%, oklch(100% 0 0))",
    "--brand": "oklch(55% .1 250)",
    "--destructive": "oklch(45% .19 25.8625)",
    "--destructive-foreground": "oklch(100% 0 0)",
    "--destructive-text": "oklch(45% .19 25.8625)",
    "--warning": "oklch(70% .16 50)",
    "--warning-text": "oklch(55% .14 50)",
    "--success": "oklch(70% .15 155)",
    "--attention": "oklch(74% .15 80)",
    "--diff-added": "oklch(40% .13 163)",
    "--diff-removed": "oklch(40% .17 28)",
    "--shadow-xs": "0px 2px 0px 0px #33333312",
    "--shadow-sm": "0px 2px 0px 0px #33333326, 0px 1px 2px -1px #33333326",
    "--shadow-md": "0px 2px 0px 0px #33333326, 0px 2px 4px -1px #33333326",
    "--shadow-lg": "0px 2px 0px 0px #33333326, 0px 4px 6px -1px #33333326",
    "--radius": ".5rem",
    "--font-sans": "\"Inter Variable\", Inter, sans-serif",
    "--font-mono": "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, \"Liberation Mono\", \"Courier New\", monospace",
    "--chart-1": "oklch(55% .1 250)"
  }
};

export function previewDocument(html: string, dir: string, light: boolean): string {
  const t = takeImages(html, { dir, strict: true });
  let body = t.html;
  for (const i of t.images) body = body.replace(new RegExp(`"data:image/svg\\+xml,[^"]*" data-desk-img="${i.key}"`, "g"), () => `"data:${i.mime};base64,${i.data.toString("base64")}"`);
  const appearance = light ? "light" : "dark";
  return frameDocument(body, { theme: { appearance, variables: THEME[appearance] }, baseHref: "about:blank", fontCss: `html{background:var(--background)!important}\n${KIT_CSS}\n${SCREEN_CSS}\n${IMAGE_CSS}`, extraScript: `${SCREEN_SCRIPT}\n${KIT_SCRIPT}` });
}
