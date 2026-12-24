// Reads what is new in Claude Code's own session files (one JSON line per model call, with the tokens the API
// reported) and prints it as JSON. Its own low-priority process, so reading a lot never slows bb's server down.
// stdin: {root, since, offsets: {path: bytes read}, maxBytes}. stdout: {rows, offsets, leftBytes}.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
try { os.setPriority(15); } catch { /* runs at normal priority */ }
const { root, since, offsets, maxBytes } = JSON.parse(fs.readFileSync(0, "utf8"));
const files = [];
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".jsonl")) {
      let s;
      try { s = fs.statSync(p); } catch { continue; }
      if (s.mtimeMs >= since) files.push({ p, size: s.size, m: s.mtimeMs });
    }
  }
};
if (fs.existsSync(root)) walk(root); // no Claude Code on this machine: nothing to count
files.sort((a, b) => b.m - a.m);
const rows = new Map();
const out = {};
let read = 0, left = 0;
const CHUNK = 8 << 20;
for (const f of files) {
  let off = offsets[f.p] ?? 0;
  if (off > f.size) off = 0;
  if (off === f.size) continue;
  if (read >= maxBytes) { left += f.size - off; continue; }
  const fd = fs.openSync(f.p, "r");
  let rest = Buffer.alloc(0), at = off;
  const buf = Buffer.alloc(CHUNK);
  for (;;) {
    const n = fs.readSync(fd, buf, 0, CHUNK, at);
    if (!n) break;
    at += n; read += n;
    const all = Buffer.concat([rest, buf.subarray(0, n)]);
    let start = 0;
    for (let nl; (nl = all.indexOf(10, start)) >= 0; start = nl + 1) {
      const line = all.subarray(start, nl);
      if (line.indexOf('"usage"') < 0) continue;
      let j;
      try { j = JSON.parse(line.toString("utf8")); } catch { continue; }
      const m = j.message, u = m?.usage;
      if (j.type !== "assistant" || !u || !m.id || !j.sessionId) continue;
      const t = Date.parse(j.timestamp);
      if (!(t >= since)) continue;
      // The same call can stand on several lines (and in a resumed session's copy): once, with its last numbers.
      rows.set(m.id, [m.id, rows.get(m.id)?.[1] ?? j.sessionId, t, u.input_tokens ?? 0, u.cache_read_input_tokens ?? 0, u.cache_creation_input_tokens ?? 0, u.output_tokens ?? 0]);
    }
    rest = Buffer.from(all.subarray(start));
  }
  fs.closeSync(fd);
  out[f.p] = at - rest.length; // a half-written last line is read next time
}
process.stdout.write(JSON.stringify({ rows: [...rows.values()], offsets: out, leftBytes: left }));
