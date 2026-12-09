"""RW-Draft on the desktop, tested in its own window: the app loads from the package; the file bridge (folders and
files, as Chrome gives them) reads, writes, lists, moves and removes, only in the folder chosen; a folder kept in the
app's storage comes back working; other programs on the computer are refused; the app opens a RossNotes folder.
    xvfb-run -a python3 desktop/test_desktop.py PATH-TO/usr/share/rw-draft OUT"""
import importlib.util
import json
import os
import sys
import tempfile
import urllib.error
import urllib.request

LIB, OUT = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
os.makedirs(OUT, exist_ok=True)
home = tempfile.mkdtemp()
for k, v in (("HOME", home), ("XDG_CONFIG_HOME", home + "/.config"), ("XDG_DATA_HOME", home + "/.local/share"),
             ("XDG_CACHE_HOME", home + "/.cache")):
    os.environ[k] = v
notes = os.path.join(home, "RossNotes")
os.makedirs(notes)
os.environ["RW_DRAFT_TEST_PICK"] = notes
outside = os.path.join(home, "secret.txt")
open(outside, "w").write("not for the app")

spec = importlib.util.spec_from_file_location("rwd", os.path.join(LIB, "rw-draft.py"))
rwd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rwd)
from gi.repository import GLib, WebKit2  # noqa: E402

fails = []


def check(c, m):
    print(("  ok   " if c else "  FAIL ") + m, flush=True)
    if not c:
        fails.append(m)


app = rwd.App()
steps = []


def js(body, then):
    """Run an async function body in the page; then(result) with its JSON result (or {"error": …})."""
    wrapped = "try { return JSON.stringify(await (async () => {" + body + "})()); } catch (e) { return JSON.stringify({error: e.name + ': ' + e.message}); }"

    def done(view, res):
        try:
            v = view.call_async_javascript_function_finish(res)
            out = json.loads(v.to_string())
        except Exception as e:     # noqa: BLE001
            out = {"error": str(e)}
        then(out)
        GLib.timeout_add(300, next_step)
    app.view.call_async_javascript_function(wrapped, -1, None, None, None, None, done)


def next_step():
    if steps:
        steps.pop(0)()
    else:
        app.quit()
    return False


ROUND = r"""
const d = await showDirectoryPicker({id: "rossnotes", mode: "readwrite"});
const out = {dir: d.kind + " " + d.name};
const f = await d.getFileHandle("Chapter One.txt", {create: true});
let w = await f.createWritable();
await w.write("It was the dry season in St David's. ");
await w.write(new Blob(["The cane fires burned."]));
await w.close();
out.read = await (await f.getFile()).text();
const sub = await d.getDirectoryHandle("Research", {create: true});
const g = await sub.getFileHandle("map.bin", {create: true});
w = await g.createWritable();
await w.write(new Uint8Array([0, 1, 2, 255]));
await w.close();
out.bytes = Array.from(new Uint8Array(await (await g.getFile()).arrayBuffer()));
out.list = [];
for await (const [n, h] of d.entries()) out.list.push(n + ":" + h.kind);
out.list.sort();
out.resolve = await d.resolve(g);
out.same = await sub.isSameEntry(await d.getDirectoryHandle("Research"));
try { await d.getFileHandle("Research"); out.mismatch = "none"; } catch (e) { out.mismatch = e.name; }
try { await d.getFileHandle("missing.txt"); out.missing = "none"; } catch (e) { out.missing = e.name; }
try { await d.removeEntry("Research"); out.nonempty = "removed"; } catch (e) { out.nonempty = e.name; }
await f.move("Chapter 1.txt");
out.moved = f.name;
await d.removeEntry("Research", {recursive: true});
out.after = [];
for await (const n of d.keys()) out.after.push(n);
out.perm = await d.queryPermission({mode: "readwrite"});
// kept in the app's storage, as the app keeps its folder, and read back
await new Promise((ok, no) => { const r = indexedDB.open("rwdraft-test", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onsuccess = () => { const t = r.result.transaction("kv", "readwrite"); t.objectStore("kv").put({folder: d}, "k"); t.oncomplete = ok; t.onerror = no; };
  r.onerror = no; });
const back = await new Promise((ok, no) => { const r = indexedDB.open("rwdraft-test", 1);
  r.onsuccess = () => { const q = r.result.transaction("kv").objectStore("kv").get("k"); q.onsuccess = () => ok(q.result); q.onerror = no; }; });
out.revived = back.folder instanceof FileSystemDirectoryHandle;
out.revivedRead = await (await (await back.folder.getFileHandle("Chapter 1.txt")).getFile()).text();
// a place not chosen: refused
const fake = new FileSystemDirectoryHandle("/etc");
try { for await (const n of fake.keys()) {} out.outside = "listed"; } catch (e) { out.outside = e.name; }
return out;
"""


def round_trip(r):
    if "error" in r:
        check(False, "the file bridge: " + r["error"])
        return
    check(r["dir"] == "directory RossNotes", "showDirectoryPicker gives the folder chosen")
    check(r["read"] == "It was the dry season in St David's. The cane fires burned.", "a file written and read back")
    check(open(os.path.join(notes, "Chapter 1.txt")).read().startswith("It was the dry season"), "…on the disk")
    check(r["bytes"] == [0, 1, 2, 255], "bytes written exactly")
    check(r["list"] == ["Chapter One.txt:file", "Research:directory"], "the folder listed: %s" % r["list"])
    check(r["resolve"] == ["Research", "map.bin"] and r["same"], "resolve and isSameEntry")
    check(r["mismatch"] == "TypeMismatchError" and r["missing"] == "NotFoundError", "errors as Chrome names them")
    check(r["nonempty"] == "InvalidModificationError", "a folder with things in it isn't removed without recursive")
    check(r["moved"] == "Chapter 1.txt" and r["after"] == ["Chapter 1.txt"], "renamed; the folder removed")
    check(r["perm"] == "granted", "permission: granted")
    check(r["revived"] and r["revivedRead"].startswith("It was"), "a folder kept in the app's storage works when read back")
    check(r["outside"] == "NotAllowedError", "a folder not chosen is refused")


def outsiders():
    """Another program (or a web page) on the computer: no secret, refused."""
    base = app.base
    for url, what in ((base + "__rossfs/read?path=" + outside, "without the secret"),):
        try:
            urllib.request.urlopen(url, timeout=5)
            check(False, "read %s: allowed" % what)
        except urllib.error.HTTPError as e:
            check(e.code == 403, "the bridge refuses a request %s (%d)" % (what, e.code))
    req = urllib.request.Request(base + "__rossfs/read?path=" + outside, headers={"X-Ross-Token": rwd.TOKEN})
    try:
        urllib.request.urlopen(req, timeout=5)
        check(False, "with the secret, a file not chosen: allowed")
    except urllib.error.HTTPError as e:
        check(e.code == 403, "…and a file not chosen even with it (%d)" % e.code)
    GLib.timeout_add(100, next_step)


START = r"""
for (let i = 0; i < 40 && !Array.from(document.querySelectorAll("button")).some(b => /RossNotes/.test(b.innerText)); i++)
  await new Promise(r => setTimeout(r, 250));
const txt = document.body.innerText;
const btns = Array.from(document.querySelectorAll("button")).map(b => b.innerText.trim()).filter(Boolean);
return {picker: typeof window.showDirectoryPicker, start: txt.slice(0, 600), buttons: btns.filter(b => /folder|open|back|blank/i.test(b)),
        unsupported: /can't open folders|isn't supported|not supported/i.test(txt)};
"""


def start_page(r):
    check(r.get("picker") == "function", "the app finds the folder picker")
    check(not r.get("unsupported"), "no 'this browser can't' message")
    check(any("RossNotes" in b for b in r.get("buttons", [])), "the start page offers the RossNotes folder: %s" % [
        b for b in r.get("buttons", []) if "Folder" in b or "Open" in b][:5])


CHOOSE = r"""
const b = Array.from(document.querySelectorAll("button")).find(b => /RossNotes Folder/i.test(b.innerText));
if (!b) return {error: "no button"};
b.click();
await new Promise(r => setTimeout(r, 4000));
return {text: document.body.innerText.slice(0, 400)};
"""


def chose(r):
    made = sorted(os.listdir(notes))
    check("error" not in r, "the app took the folder chosen: %s" % (r.get("error") or "ok"))
    check(len(made) >= 1, "the app works in the RossNotes folder (now holds: %s)" % made[:6])


def shot():
    def done(view, res):
        try:
            surf = view.get_snapshot_finish(res)
            surf.write_to_png(os.path.join(OUT, "rw-draft-desktop.png"))
            check(True, "screenshot taken")
        except Exception as e:     # noqa: BLE001
            check(False, "screenshot: %s" % e)
        GLib.timeout_add(100, next_step)
    app.view.get_snapshot(WebKit2.SnapshotRegion.VISIBLE, WebKit2.SnapshotOptions.NONE, None, done)


steps = [lambda: js(START, start_page), lambda: js(ROUND, round_trip), outsiders, lambda: js(CHOOSE, chose), shot]


def on_load(view, ev):
    if ev == WebKit2.LoadEvent.FINISHED and not getattr(app, "_started", False):
        app._started = True
        check(view.get_uri().startswith("http://127.0.0.1:"), "the app loads from the package: " + view.get_uri())
        GLib.timeout_add(3000, next_step)


def hook():
    if app.win is None:
        return True
    app.view.connect("load-changed", on_load)
    return False


GLib.timeout_add(50, hook)
GLib.timeout_add(120000, lambda: (check(False, "timed out"), app.quit()))
app.run([])
print("\n%d failures" % len(fails))
sys.exit(1 if fails else 0)
