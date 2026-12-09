#!/usr/bin/env python3
"""Ross Note V9 from RW-Draft's code: one set of code, two editions (js/edition.js says which).

    python3 tools/build_v9.py OUT [V9-SHELL]

OUT gets the V9 web app: RW-Draft's code and files with V9's edition line (notes first, its own look, its own
settings on the tablet), V9's version in every ?v= and cache name, and V9's name, colours, icons, manifest and
README (tools/v9/: its icons, manifest.webmanifest and README.md; V9-SHELL to take them from elsewhere).
"""
import os, re, shutil, subprocess, sys

V9_VERSION = "1.10.0"
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = os.path.abspath(sys.argv[1])
shell = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else os.path.join(HERE, "tools", "v9")
keep = {}
for name in ("manifest.webmanifest", "README.md"):
    p = os.path.join(shell, name)
    if os.path.exists(p):
        keep[name] = open(p, "rb").read()
icons = {}
if os.path.isdir(os.path.join(shell, "icons")):
    for f in os.listdir(os.path.join(shell, "icons")):
        icons[f] = open(os.path.join(shell, "icons", f), "rb").read()

files = subprocess.run(["git", "ls-files"], cwd=HERE, capture_output=True, text=True, check=True).stdout.split()
files = [f for f in files if not f.startswith((".github/", "desktop/", "tools/")) and f != "README.md"]
rw = re.search(r'\?v=([0-9.]+-d[0-9.]+)', open(os.path.join(HERE, "index.html")).read()).group(1)
for f in files:
    src, dst = os.path.join(HERE, f), os.path.join(out, f)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    data = open(src, "rb").read()
    if f.endswith((".js", ".html", ".css", ".webmanifest")):
        t = data.decode("utf-8").replace("?v=" + rw, "?v=" + V9_VERSION).replace('"' + rw + '"', '"' + V9_VERSION + '"')
        if f == "js/edition.js":
            t = re.sub(r'export const ED = \{[^\n]*\};',
                       'export const ED = { id: "v9", name: "Ross Note V9", short: "V9", key: "rossnote-v7full", project: false, '
                       'version: "%s" };' % V9_VERSION, t)
        if f == "js/app.js":
            t = re.sub(r'export const VERSION = "[^"]*";', 'export const VERSION = "%s";' % V9_VERSION, t, count=1)
        if f == "sw.js":
            t = t.replace('const PREFIX = "rwdraft-";', 'const PREFIX = "rossnote-v7full-";')
            t = re.sub(r'const CACHE = PREFIX \+ "[^"]*";', 'const CACHE = PREFIX + "%s";' % V9_VERSION, t)
            t = re.sub(r'const V = "\?v=[^"]*";', 'const V = "?v=%s";' % V9_VERSION, t)
        if f == "index.html":
            t = t.replace("<title>RW-Draft</title>", "<title>Ross Note V9</title>")
            t = t.replace('<meta name="theme-color" content="#24507E">', '<meta name="theme-color" content="#FBF8F1">')
            t = t.replace("Starting RW-Draft…", "Starting Ross Note V9…")
        data = t.encode("utf-8")
    open(dst, "wb").write(data)
for name, data in keep.items():
    open(os.path.join(out, name), "wb").write(data)
for name, data in icons.items():
    open(os.path.join(out, "icons", name), "wb").write(data)
left = subprocess.run(["grep", "-rl", rw, out, "--include=*.js", "--include=*.html", "--include=*.css"], capture_output=True, text=True).stdout
if left.strip():
    sys.exit("RW-Draft's version left in: " + left)
print("Ross Note V9 %s from RW-Draft %s -> %s (%d files)" % (V9_VERSION, rw, out, len(files)))
