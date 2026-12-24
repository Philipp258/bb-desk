import { homedir } from "node:os";
// Drawn cards: pictures taken out, parts written in, which answers the screen offers, order in the inbox, files from links.
import Database from "better-sqlite3";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { hostFile, linkPath, refusal, setBbDir } from "../src/files";
import { imageSize, takeImages } from "../src/images";
import { Improve } from "../src/improve";
import { parsePart, withParts } from "../src/parts";
import { serverFile } from "../ui/filelink";
import { leftForDesk, unknownAnswers } from "../src/screen";
import { Store } from "../src/store";
import { cardFull, cardView } from "../src/views";

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), Buffer.from([0, 0, 3, 32, 0, 0, 2, 88]), Buffer.alloc(3000, 7)]);
const d = mkdtempSync(join(tmpdir(), "desk-screen-"));
writeFileSync(join(d, "a.png"), PNG);
writeFileSync(join(d, "no.png"), "text");
const mk = () => new Store(new Database(":memory:"));

it("takes files and embedded pictures out, keeps their size, leaves web addresses", () => {
  const t = takeImages(`<img alt="a > b" src="a.png"><img src='data:image/png;base64,${PNG.toString("base64")}'><image href="${d}/a.png"/><img src="https://x.org/a.jpg">`, { dir: d, strict: true });
  expect(t.images).toHaveLength(1);
  expect(t.html.match(/data-desk-img/g)).toHaveLength(3);
  expect(t.html).toContain("width='800' height='600'");
  expect(t.html).toContain('src="https://x.org/a.jpg"');
  expect(imageSize(PNG)).toEqual({ w: 800, h: 600 });
  expect(() => takeImages('<img src="missing.png">', { dir: d, strict: true })).toThrow(/Couldn't read/);
  expect(() => takeImages('<img src="no.png">', { dir: d, strict: true })).toThrow(/isn't a picture/);
  expect(takeImages('<img src="missing.png">', { dir: d }).html).toBe('<img src="missing.png">');
});
it("keeps a big page's pictures beside the card, and a drawn card's plain form for an older app", () => {
  const s = mk();
  const t = s.createTask({ title: "t", priority: "now" }, "a");
  const big = Buffer.concat([PNG, Buffer.alloc(900_000, 3)]).toString("base64");
  const c = s.createCard({ task: t.id, title: "x", options: ["Yes"], page: `<img src="data:image/png;base64,${big}">`, screen: '<img src="a.png"><button data-answer="Yes">Yes</button>', screenDir: d }, "a");
  expect(c.page!.length).toBeLessThan(400);
  const keys = [...(c.page! + c.screen!).matchAll(/data-desk-img="(\w+)"/g)].map((m) => m[1]!);
  expect(keys.every((k) => s.cardImage(c.id, k))).toBe(true);
  expect(cardView(s, c).html).toBeNull();
  expect(cardView(s, c).screen).toContain("data-answer");
  expect(cardFull(s, c, true).page).toBeNull();
  const again = s.setCard(c.id, { screen: "<p>new</p>" }, "a");
  expect([again.id, again.title, again.options, again.created_at]).toEqual([c.id, c.title, c.options, c.created_at]);
  s.closeCard(c.id, null, "a");
  expect(() => s.setCard(c.id, { screen: "<p>x</p>" }, "a")).toThrow(/no longer open/);
});
it("says which answers the screen leaves to Desk; a text for others counts only word for word", () => {
  const c = { options: ["Post it", "Don't"], items: [{ label: "A & B" }], drafts: [{ option: "Post it", text: "Hello <you>\n\nBye" }], hasPage: true };
  const ok = `<p>Hello &lt;you&gt; <b>Bye</b></p><button data-answer="Post it">x</button><button data-answer="Don't">y</button><button data-yes="A &amp; B">1</button><button data-no="A &amp; B">2</button><button data-send-rows>s</button><a data-open-page>p</a>`;
  expect(leftForDesk(ok, c)).toEqual({ options: [], items: false, drafts: [], page: false });
  const bad = leftForDesk(ok.replace("Hello", "Hi"), c);
  expect([bad.options, bad.drafts.length]).toEqual([["Post it"], 1]);
  expect(leftForDesk("<p>only words</p>", c)).toMatchObject({ options: c.options, items: true, page: true });
  expect(unknownAnswers('<button data-answer="Nope">', c)).toEqual(["Nope"]);
});
it("writes only the parts a card uses into it", () => {
  const p = [parsePart("diff", "# diff\n\nFor texts.\n\n```html\n<div class=\"k-diff\"></div>\n```\n```css\n.k-diff{a:b}\n```\n```js\nvar x=1;\n```\n"), parsePart("meter", "# meter\n\nBars.\n```css\n.k-meter{}\n```")];
  expect(p[0]).toMatchObject({ what: "For texts.", css: ".k-diff{a:b}", js: "var x=1;" });
  const r = withParts('<!doctype html><html><head></head><div class="k-diff">', p);
  expect(r.used).toEqual(["diff"]);
  expect(r.html).toMatch(/<head><style data-parts="diff">/);
  expect(withParts('<div class="k-different">', p).used).toEqual([]);
});
it("puts self-improvement last unless its card or task was raised", () => {
  const s = mk();
  const im = s.createTask({ title: "Self-improvement", priority: "later" }, "a");
  const x = s.createTask({ title: "x", priority: "later" }, "a");
  new Improve(s).setSetting("task", im.id);
  const a = s.createCard({ task: im.id, title: "a", arrived: "2026-01-01" }, "a");
  const b = s.createCard({ task: im.id, title: "b", arrived: "2026-01-02" }, "a");
  const c = s.createCard({ task: x.id, title: "c" }, "a");
  const titles = () => s.inbox().map((i) => i.title).join("");
  expect(titles()).toBe("cab");
  s.setCard(b.id, { priority: "later" }, "a");
  expect(titles()).toBe("bca");
  s.setCard(c.id, { priority: "now" }, "a");
  expect(titles()).toBe("cba");
  expect(cardView(s, s.card(c.id)!).priority).toBe("now");
  s.setCard(b.id, { priority: null }, "a");
  s.updateTask(im.id, { priority: "soon" }, "a");
  s.setCard(c.id, { priority: null }, "a");
  expect(titles()).toBe("abc");
  expect(() => s.setCard(a.id, { priority: "urgent" }, "a")).toThrow(/priority is/);
});
it("opens a linked file with its pictures; refuses secrets, hidden folders and folders", async () => {
  mkdirSync(join(d, "secrets"));
  writeFileSync(join(d, "secrets/x.txt"), "s");
  writeFileSync(join(d, "p.html"), '<title>P</title><img src="a.png">');
  const f = await hostFile(`file://${d}/p.html#x`);
  expect([f.kind, Object.keys(f.images!).length]).toEqual(["html", 1]);
  expect((await hostFile(join(d, "a.png"))).kind).toBe("image");
  await expect(hostFile(join(d, "secrets/x.txt"))).rejects.toThrow(/passwords/);
  await expect(hostFile(join(d, "gone.md"))).rejects.toThrow(/no such file/);
  await expect(hostFile(d)).rejects.toThrow(/folder/);
  expect(linkPath("file:///srv/a%20b.ts:12")).toBe("/srv/a b.ts");
  const H = homedir(), B = `${H}/.bb`;
  setBbDir(B);
  for (const p of ["/etc/passwd", `${H}/.ssh/id`, `${H}/.claude/x.json`, `${B}/claude.env`, `${B}/auth-token.json`, `${B}/thread-storage/t/secrets/a`, `${H}/work/.env`, `${H}/work/a.pem`, `${H}/mac-secrets/a`]) expect(refusal(p), p).toBeTruthy();
  for (const p of [`${B}/thread-storage/thr_1/reports/a.html`, `${H}/memory/areas/car.md`, `${H}/work/app/auto.ts`]) expect(refusal(p), p).toBeNull();
});

it("knows a link to a file on the server from any other link", () => {
  const at = "https://desk.example";
  expect(serverFile("/home/me/work/a%20b.txt", at)).toBe("/home/me/work/a b.txt");
  expect(serverFile("file:///home/me/work/x.md", at)).toBe("/home/me/work/x.md");
  expect(serverFile(`${at}/tmp/x.txt`, at)).toBe("/tmp/x.txt");
  for (const other of ["https://x.org/home/a.txt", "/plugins/desk/desk/inbox", "/threads/thr_abc", "#top", "mailto:a@b.c", "http://["]) expect(serverFile(other, at)).toBeNull();
});
