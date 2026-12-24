#!/usr/bin/env python3
"""look.py /abs/card.html /abs/shot.png [--light] [--tall]: a card as it looks on a phone (between Desk's line on top and its footer).
Needs Playwright with its Chromium. If it lives in another Python, name that one in DESK_PYTHON."""
import os, subprocess, sys, tempfile
try:
    from playwright.sync_api import sync_playwright
except ImportError:
    other = os.environ.get("DESK_PYTHON")
    if other and other != sys.executable: os.execv(other, [other, *sys.argv])
    sys.exit("Playwright is missing: pip install playwright && playwright install chromium (or set DESK_PYTHON to a Python that has it)")
a = [x for x in sys.argv[1:] if not x.startswith("--")]
if len(a) != 2: sys.exit(__doc__)
fd, doc = tempfile.mkstemp(suffix=".html"); os.close(fd)
r = subprocess.run(["bb", "desk", "card", "preview", "--screen-file", os.path.abspath(a[0]), "--out", doc, *(["--light"] if "--light" in sys.argv else [])], capture_output=True, text=True)
if r.returncode: sys.exit((r.stderr or r.stdout).strip())
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 400, "height": 694}, device_scale_factor=2)
    errors = []; pg.on("pageerror", lambda e: errors.append(str(e))); pg.goto("file://" + doc); pg.wait_for_timeout(700)
    h = pg.evaluate("document.documentElement.scrollHeight"); w = pg.evaluate("document.documentElement.scrollWidth")
    broken = pg.evaluate("[...document.images].filter(i=>i.complete&&!i.naturalWidth).map(i=>i.src.slice(0,120))")
    if "--tall" in sys.argv: pg.set_viewport_size({"width": 400, "height": min(h, 6000)}); pg.wait_for_timeout(200)
    pg.screenshot(path=a[1]); b.close()
os.unlink(doc)
print(f"{a[1]}: {h} px high, 694 px are on screen at once" + (f"; WIDER THAN THE SCREEN ({w} px)" if w > 400 else "") + (f"; SCRIPT ERRORS: {errors}" if errors else "") + (f"; PICTURES THAT DIDN'T LOAD: {broken}" if broken else ""))
