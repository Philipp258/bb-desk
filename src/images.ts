// Pictures in a card's HTML or its page: an agent writes <img src="/abs/photo.jpg"> (a file on this server) or has them
// inside the HTML (data:image/…;base64). Desk takes them out and keeps them beside the card, so the HTML stays small
// and each picture is loaded on its own when the page shows.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";

export type TakenImage = { key: string; mime: string; data: Buffer };
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_IMAGES_BYTES = 40 * 1024 * 1024;
/** Smaller pictures inside the HTML stay there. */
const INLINE_OK = 2000;

export class ImageError extends Error {}

/** What a file really is, by its first bytes, or null when it isn't a picture. */
export function imageType(b: Buffer): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b.length > 8 && b.toString("latin1", 1, 4) === "PNG") return "image/png";
  if (b.length > 6 && b.toString("latin1", 0, 4) === "GIF8") return "image/gif";
  if (b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  if (b.length > 12 && b.toString("latin1", 4, 8) === "ftyp" && /avif|avis/.test(b.toString("latin1", 8, 12))) return "image/avif";
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?(<!doctype svg[^>]*>\s*)?<svg[\s>]/i.test(b.toString("utf8", 0, 2000))) return "image/svg+xml";
  return null;
}

/** Width and height, so a picture's space is there before it loads; null when it can't be told. */
export function imageSize(b: Buffer): { w: number; h: number } | null {
  const t = imageType(b);
  try {
    if (t === "image/png") return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (t === "image/gif") return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
    if (t === "image/jpeg") {
      let turned = false;
      for (let i = 2; i + 9 < b.length; ) {
        if (b[i] !== 0xff) return null;
        const m = b[i + 1]!;
        if (m === 0xff) { i++; continue; }
        const len = b.readUInt16BE(i + 2);
        if (m === 0xe1 && b.toString("latin1", i + 4, i + 8) === "Exif") turned = exifTurned(b.subarray(i + 10, i + 2 + len));
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
          const h = b.readUInt16BE(i + 5), w = b.readUInt16BE(i + 7);
          return turned ? { w: h, h: w } : { w, h };
        }
        i += 2 + len;
      }
    }
  } catch {
    /* cut off or odd file: no size */
  }
  return null;
}
/** A phone photo stored lying down with "turn me" in its header. */
function exifTurned(t: Buffer): boolean {
  const le = t.toString("latin1", 0, 2) === "II";
  const u16 = (o: number) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const at = le ? t.readUInt32LE(4) : t.readUInt32BE(4);
  for (let i = 0, n = u16(at); i < n; i++) if (u16(at + 2 + i * 12) === 0x0112) return u16(at + 2 + i * 12 + 8) >= 5;
  return false;
}

const blank = (s: { w: number; h: number } | null) => `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'${s ? ` width='${s.w}' height='${s.h}'` : ""}/%3E`;

/**
 * Takes the pictures out of <img src> and SVG <image href>: each becomes data-desk-img="<key>" with an empty picture
 * of the same size in its place. Web addresses stay. `strict`: a file that isn't there is an error (writing a card);
 * otherwise it is left as written (looking at a file).
 */
export function takeImages(html: string, o: { dir?: string | null; strict?: boolean; /** Only pictures under this folder (a real path). */ within?: string } = {}): { html: string; images: TakenImage[] } {
  const images = new Map<string, TakenImage>();
  let total = 0;
  const out = html.replace(/<(?:img|image)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) =>
    tag.replace(/(\s)(src|(?:xlink:)?href)(\s*=\s*)("([^"]*)"|'([^']*)')/i, (all, sp: string, attr: string, eq: string, _q: string, dq?: string, sq?: string) => {
      const v = (dq ?? sq ?? "").trim();
      let data: Buffer;
      if (/^data:/i.test(v)) {
        const m = /^data:image\/[\w.+-]+;base64,([\s\S]*)$/i.exec(v);
        if (!m || v.length < INLINE_OK) return all;
        data = Buffer.from(m[1]!, "base64");
      } else {
        if (!v || /^(https?:)?\/\//i.test(v) || /^(#|blob:|about:)/i.test(v)) return all;
        let p = v.replace(/^file:\/\//i, "").replace(/&amp;/g, "&");
        try { p = decodeURIComponent(p); } catch { /* as written */ }
        if (!isAbsolute(p)) {
          if (!o.dir) { if (o.strict) throw new ImageError(`The picture “${v}” needs an absolute path (a file on the bb server) or a web address.`); return all; }
          p = resolve(o.dir, p);
        }
        try {
          if (o.within && !realpathSync(p).startsWith(o.within + sep)) throw new Error(`it is outside ${o.within}`);
          const st = statSync(p);
          if (st.size > MAX_IMAGE_BYTES) throw new Error(`${Math.ceil(st.size / 1048576)} MB; at most ${MAX_IMAGE_BYTES / 1048576} MB each`);
          data = readFileSync(p);
        } catch (e) {
          if (!o.strict) return all;
          throw new ImageError(`Couldn't read the picture ${p}: ${(e as Error).message}.`);
        }
      }
      const mime = imageType(data);
      if (!mime) { if (!o.strict) return all; throw new ImageError(`“${v.slice(0, 80)}” isn't a picture a browser can show (JPEG, PNG, WebP, AVIF, GIF or SVG).`); }
      if (data.length > MAX_IMAGE_BYTES) { if (!o.strict) return all; throw new ImageError(`A picture is ${Math.ceil(data.length / 1048576)} MB; at most ${MAX_IMAGE_BYTES / 1048576} MB each.`); }
      const key = createHash("sha256").update(data).digest("hex").slice(0, 24);
      if (!images.has(key)) {
        total += data.length;
        if (total > MAX_IMAGES_BYTES) { if (!o.strict) { total -= data.length; return all; } throw new ImageError(`The pictures are over ${MAX_IMAGES_BYTES / 1048576} MB together.`); }
        images.set(key, { key, mime, data });
      }
      return `${sp}${attr}${eq}"${blank(imageSize(data))}" data-desk-img="${key}"`;
    }),
  );
  return { html: out, images: [...images.values()] };
}
