#!/usr/bin/python3
"""RW-Draft on the desktop: the RW-Draft web app in a window of its own (GTK 3 and WebKitGTK), working with no
internet connection.

The app's files are served to the window by a small server inside this program, on this computer only
(127.0.0.1), always at the same address, so the app's own storage is kept from one run to the next. Folders and files
on the computer (the RossNotes folder, Ross Writer and Scrivener projects, Word documents) are reached the way Chrome
reaches them (File System Access): bridge.js gives the app the same functions, and this program does the work, with
Debian's own file dialogs. Only folders and files you've chosen in those dialogs can be reached, and only by this
window (each run has a secret the page must send).

Needs: python3-gi, gir1.2-gtk-3.0, gir1.2-webkit2-4.1."""
import json
import mimetypes
import os
import secrets
import shutil
import sys
import tempfile
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gio, GLib, Gtk, WebKit2  # noqa: E402

# One program for each edition the package carries (desktop/build-deb.sh): RW-Draft, or Ross Note V9
NAME = os.environ.get("RW_DESKTOP_NAME") or "RW-Draft"
SLUG = os.environ.get("RW_DESKTOP_SLUG") or "rw-draft"
APP_ID = os.environ.get("RW_DESKTOP_ID") or "io.github.rosswriter.RWDraft"
HERE = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.environ.get("RW_DRAFT_APP") or os.path.join(HERE, "app")
BRIDGE = os.path.join(HERE, "bridge.js")
CONFIG_DIR = os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"), SLUG)
DATA_DIR = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), SLUG)
CACHE_DIR = os.path.join(os.environ.get("XDG_CACHE_HOME") or os.path.expanduser("~/.cache"), SLUG)
CONFIG = os.path.join(CONFIG_DIR, "settings.json")
TOKEN = secrets.token_hex(24)
for t, e in (("text/javascript", ".js"), ("text/javascript", ".mjs"), ("application/manifest+json", ".webmanifest"),
             ("font/woff2", ".woff2"), ("font/woff", ".woff"), ("application/wasm", ".wasm"), ("image/svg+xml", ".svg")):
    mimetypes.add_type(t, e)


# ------------------------------------------------------------------ settings (the port, the folders chosen, the window)
def load():
    try:
        with open(CONFIG, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return {}


SETTINGS = load()
LOCK = threading.Lock()


def save():
    os.makedirs(CONFIG_DIR, exist_ok=True)
    tmp = CONFIG + ".tmp"
    with LOCK:
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(SETTINGS, fh, indent=1)
        os.replace(tmp, CONFIG)


def granted():
    return SETTINGS.setdefault("granted", [])


def grant(path):
    path = os.path.normpath(path)
    g = granted()
    if path not in g:
        g.append(path)
        save()


def allowed(path):
    """A path inside a folder (or a file) chosen in one of the dialogs."""
    if not path or not os.path.isabs(path) or "\0" in path:
        return False
    p = os.path.normpath(path)
    for root in granted():
        if p == root or p.startswith(root.rstrip("/") + "/"):
            return True
        # (1.27.0) a book chosen brings its notes file with it (<book>.notes beside it: highlights, comments and
        # bookmarks, as Ross Writer keeps them), as opening it in Ross Writer does
        if p == root + ".notes" and os.path.isfile(root):
            return True
    return False


# ------------------------------------------------------------------ the dialogs (run on GTK's own thread)
WINDOW = [None]


PICKS = {}          # (1.25.1) the file dialogs open or answered: ticket -> None (open) or {"paths": [...]}


def on_main(fn):
    """Run fn on GTK's thread and wait for what it gives."""
    box, done = {}, threading.Event()

    def run():
        try:
            box["v"] = fn()
        except Exception as e:      # noqa: BLE001
            box["e"] = e
        done.set()
        return False
    GLib.idle_add(run)
    done.wait()
    if "e" in box:
        raise box["e"]
    return box.get("v")


def add_filters(dlg, types, accept_all):
    for t in types or []:
        f = Gtk.FileFilter()
        f.set_name(t.get("description") or "Files")
        for mime, exts in (t.get("accept") or {}).items():
            exts = [exts] if isinstance(exts, str) else exts or []
            for e in exts:
                e = e.lstrip("*").lstrip(".")
                if e:
                    f.add_pattern("*." + e.lower())
                    f.add_pattern("*." + e.upper())
            if not exts and mime:
                f.add_mime_type(mime)
        dlg.add_filter(f)
    if accept_all or not types:
        f = Gtk.FileFilter()
        f.set_name("All files")
        f.add_pattern("*")
        dlg.add_filter(f)


def pick(mode, pid, multiple, name, types, accept_all):
    test = os.environ.get("RW_DRAFT_TEST_PICK")        # (the tests: the place to "choose")
    if test:
        wait = float(os.environ.get("RW_DRAFT_TEST_PICK_WAIT") or 0)   # (the tests: as long as a person choosing)
        if wait:
            loop = GLib.MainLoop()          # the app keeps running meanwhile, as under a real dialog
            GLib.timeout_add(int(wait * 1000), lambda: (loop.quit(), False)[1])
            loop.run()
        grant(test)
        if mode == "save" and not os.path.exists(test):
            open(test, "wb").close()
        return [test]
    action = {"directory": Gtk.FileChooserAction.SELECT_FOLDER, "save": Gtk.FileChooserAction.SAVE}.get(
        mode, Gtk.FileChooserAction.OPEN)
    title = {"directory": "Choose a Folder", "save": "Save As"}.get(mode, "Open")
    dlg = Gtk.FileChooserNative.new(title, WINDOW[0], action, "_Save" if mode == "save" else
                                    "_Choose" if mode == "directory" else "_Open", "_Cancel")
    dlg.set_modal(True)
    last = SETTINGS.get("lastFolders", {}).get(pid or mode) or os.path.expanduser("~")
    if os.path.isdir(last):
        dlg.set_current_folder(last)
    if mode == "save":
        dlg.set_do_overwrite_confirmation(True)
        if name:
            dlg.set_current_name(name)
    if mode == "open":
        dlg.set_select_multiple(bool(multiple))
    if mode != "directory":
        add_filters(dlg, types, accept_all)
    res = dlg.run()
    paths = [f.get_path() for f in dlg.get_files()] if res == Gtk.ResponseType.ACCEPT else []
    dlg.destroy()
    paths = [p for p in paths if p]
    if paths:
        SETTINGS.setdefault("lastFolders", {})[pid or mode] = paths[0] if mode == "directory" else os.path.dirname(paths[0])
        for p in paths:
            grant(p)
        if mode == "save" and not os.path.exists(paths[0]):
            open(paths[0], "wb").close()
        save()
    return paths


# ------------------------------------------------------------------ the server: the app's files, and the file bridge
class Handler(BaseHTTPRequestHandler):
    server_version = NAME
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        if os.environ.get("RW_DRAFT_DEBUG"):
            super().log_message(*a)

    def send(self, code, body=b"", ctype="application/octet-stream", extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def fail(self, name, message, code=400):
        self.send(code, json.dumps({"name": name, "message": message}).encode(), "application/json")

    def ok(self, obj):
        self.send(200, json.dumps(obj).encode(), "application/json")

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        if u.path.startswith("/__rossfs/"):
            return self.bridge(u, None)
        rel = urllib.parse.unquote(u.path).lstrip("/") or "index.html"
        full = os.path.normpath(os.path.join(APP_DIR, rel))
        if not full.startswith(os.path.normpath(APP_DIR) + os.sep) or not os.path.isfile(full):
            return self.send(404, b"Not found", "text/plain")
        with open(full, "rb") as fh:
            body = fh.read()
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype.endswith("json") or ctype.endswith("javascript"):
            ctype += "; charset=utf-8"
        self.send(200, body, ctype)

    def do_POST(self):
        u = urllib.parse.urlsplit(self.path)
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n) if n else b""
        if not u.path.startswith("/__rossfs/"):
            return self.send(404, b"Not found", "text/plain")
        return self.bridge(u, body)

    def bridge(self, u, body):
        if not secrets.compare_digest(self.headers.get("X-Ross-Token") or "", TOKEN):
            return self.fail("SecurityError", "Not allowed.", 403)
        op = u.path[len("/__rossfs/"):]
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query, keep_blank_values=True).items()}
        try:
            if op == "pick":
                # (1.25.1) the dialog opens and this answers at once with a ticket; the app asks "picked" for the
                # result every moment. Holding this request open while you choose failed: the web engine gave up
                # on it ("Connection reset", "Broken pipe") and the file you'd chosen never reached the app.
                try:
                    types = json.loads(q.get("types") or "[]")
                except ValueError:
                    types = []
                ticket = os.urandom(8).hex()
                PICKS[ticket] = None
                args = (q.get("mode"), q.get("id"), q.get("multiple"), q.get("name"), types, q.get("all"))

                def run():
                    try:
                        PICKS[ticket] = {"paths": pick(*args)}
                    except Exception as e:      # noqa: BLE001
                        PICKS[ticket] = {"paths": [], "error": str(e)}
                    return False
                GLib.idle_add(run)
                return self.ok({"ticket": ticket})
            if op == "picked":
                ticket = q.get("ticket") or ""
                if ticket not in PICKS:
                    return self.fail("NotFoundError", "No such choice.", 404)
                got = PICKS[ticket]
                if got is None:
                    return self.ok({"wait": True})
                del PICKS[ticket]
                return self.ok(got)
            path = q.get("path") or ""
            if op == "move":
                a, b = os.path.normpath(q.get("from") or ""), os.path.normpath(q.get("to") or "")
                if not (allowed(a) and allowed(b)):
                    return self.fail("NotAllowedError", "That place wasn't chosen.", 403)
                if os.path.exists(b) and os.path.isdir(b):
                    return self.fail("InvalidModificationError", "Something with that name is already there.")
                os.replace(a, b)
                return self.ok({})
            if not allowed(path):
                return self.fail("NotAllowedError", "That place wasn't chosen.", 403)
            path = os.path.normpath(path)
            if op == "stat":
                create = q.get("create")
                if not os.path.exists(path):
                    if create == "directory":
                        os.mkdir(path)
                    elif create == "file":
                        open(path, "ab").close()
                    else:
                        return self.fail("NotFoundError", "It isn't there.", 404)
                return self.ok({"kind": "directory" if os.path.isdir(path) else "file"})
            if op == "list":
                out = []
                with os.scandir(path) as it:
                    for e in it:
                        try:
                            out.append({"name": e.name, "kind": "directory" if e.is_dir() else "file"})
                        except OSError:
                            pass
                return self.ok(out)
            if op == "read":
                if not os.path.isfile(path):
                    return self.fail("NotFoundError", "It isn't there.", 404)
                with open(path, "rb") as fh:
                    data = fh.read()
                return self.send(200, data, "application/octet-stream",
                                 {"X-Mtime": str(int(os.path.getmtime(path) * 1000))})
            if op == "write":
                # written beside it, then put in its place: a file is never left half written
                d = os.path.dirname(path)
                fd, tmp = tempfile.mkstemp(prefix=".rwdraft-", dir=d)
                try:
                    with os.fdopen(fd, "wb") as fh:
                        fh.write(body or b"")
                    if os.path.exists(path):
                        shutil.copymode(path, tmp)
                    else:
                        os.chmod(tmp, 0o644 & ~current_umask())
                    os.replace(tmp, path)
                finally:
                    if os.path.exists(tmp):
                        os.remove(tmp)
                return self.ok({})
            if op == "remove":
                if not os.path.lexists(path):
                    return self.fail("NotFoundError", "It isn't there.", 404)
                if os.path.isdir(path) and not os.path.islink(path):
                    if q.get("recursive"):
                        shutil.rmtree(path)
                    elif os.listdir(path):
                        return self.fail("InvalidModificationError", "The folder isn't empty.")
                    else:
                        os.rmdir(path)
                else:
                    os.remove(path)
                return self.ok({})
            return self.fail("NotSupportedError", "Unknown request.", 404)
        except FileNotFoundError:
            return self.fail("NotFoundError", "It isn't there.", 404)
        except PermissionError:
            return self.fail("NotAllowedError", "This computer doesn't allow that.", 403)
        except OSError as e:
            return self.fail("InvalidStateError", str(e), 500)


def current_umask():
    u = os.umask(0)
    os.umask(u)
    return u


def start_server():
    """The server, at the same address every time (the app's storage belongs to its address)."""
    want = SETTINGS.get("port") or 41000 + os.getuid() % 900
    for port in [want] + [41000 + (os.getuid() * 7 + k) % 900 for k in range(1, 40)]:
        try:
            srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
        except OSError:
            continue
        srv.daemon_threads = True
        if SETTINGS.get("port") != port:
            SETTINGS["port"] = port
            save()
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        return port
    raise SystemExit(NAME + " couldn't start: no free port on this computer.")


# ------------------------------------------------------------------ the window
class App(Gtk.Application):
    def __init__(self):
        super().__init__(application_id=APP_ID, flags=Gio.ApplicationFlags.FLAGS_NONE)
        self.win = None

    def do_activate(self):
        if self.win is not None:
            self.win.present()
            return
        port = start_server()
        self.base = "http://127.0.0.1:%d/" % port
        os.makedirs(DATA_DIR, exist_ok=True)
        os.makedirs(CACHE_DIR, exist_ok=True)
        dm = WebKit2.WebsiteDataManager(base_data_directory=DATA_DIR, base_cache_directory=CACHE_DIR)
        ctx = WebKit2.WebContext.new_with_website_data_manager(dm)
        ctx.connect("download-started", self.on_download)
        ucm = WebKit2.UserContentManager()
        with open(BRIDGE, encoding="utf-8") as fh:
            src = fh.read().replace("@TOKEN@", TOKEN)
        ucm.add_script(WebKit2.UserScript.new(src, WebKit2.UserContentInjectedFrames.TOP_FRAME,
                                              WebKit2.UserScriptInjectionTime.START, None, None))
        view = WebKit2.WebView(web_context=ctx, user_content_manager=ucm)
        st = view.get_settings()
        st.set_enable_javascript(True)
        st.set_javascript_can_access_clipboard(True)
        st.set_enable_developer_extras(bool(os.environ.get("RW_DRAFT_DEBUG")))
        st.set_enable_write_console_messages_to_stdout(bool(os.environ.get("RW_DRAFT_DEBUG")))
        st.set_enable_back_forward_navigation_gestures(False)
        view.connect("decide-policy", self.on_policy)
        view.connect("create", lambda v, a: self.external(a.get_request().get_uri()) or None)
        view.connect("notify::title", lambda v, _p: self.win.set_title(v.get_title() or NAME))
        view.connect("close", lambda v: self.win.destroy())
        self.view = view
        win = Gtk.ApplicationWindow(application=self, title=NAME)
        win.set_icon_name(SLUG)
        w, h = SETTINGS.get("size") or (1280, 860)
        win.set_default_size(w, h)
        if SETTINGS.get("maximized"):
            win.maximize()
        win.add(view)
        win.connect("delete-event", self.on_delete)
        win.connect("configure-event", self.on_configure)
        win.connect("window-state-event", self.on_state)
        self.win = win
        WINDOW[0] = win
        win.show_all()
        view.load_uri(self.base + (os.environ.get("RW_DRAFT_PAGE") or ""))

    def on_configure(self, win, _e):
        if not SETTINGS.get("maximized"):
            SETTINGS["size"] = list(win.get_size())
        return False

    def on_state(self, _w, e):
        SETTINGS["maximized"] = bool(e.new_window_state & e.new_window_state.MAXIMIZED)
        return False

    def on_delete(self, *_):
        save()
        self.view.try_close()           # (the app may ask about unsaved work first)
        return True

    def external(self, uri):
        if uri and not uri.startswith(self.base) and not uri.startswith("about:") and not uri.startswith("blob:") \
                and not uri.startswith("data:"):
            try:
                Gtk.show_uri_on_window(self.win, uri, Gtk.get_current_event_time())
            except GLib.Error:
                pass
            return True
        return False

    def on_policy(self, view, decision, kind):
        if kind == WebKit2.PolicyDecisionType.NAVIGATION_ACTION:
            uri = decision.get_navigation_action().get_request().get_uri()
            if self.external(uri):
                decision.ignore()
                return True
        elif kind == WebKit2.PolicyDecisionType.NEW_WINDOW_ACTION:
            uri = decision.get_navigation_action().get_request().get_uri()
            self.external(uri)
            decision.ignore()
            return True
        elif kind == WebKit2.PolicyDecisionType.RESPONSE:
            if not decision.is_mime_type_supported():
                decision.download()
                return True
        return False

    def on_download(self, _ctx, dl):
        """A file the app gives (an export): saved where you choose."""
        dl.set_allow_overwrite(True)

        def where(d, suggested):
            target = os.environ.get("RW_DRAFT_SAVE_TO")
            if target:
                d.set_destination(GLib.filename_to_uri(os.path.join(target, suggested), None))
                return True
            dlg = Gtk.FileChooserNative.new("Save", self.win, Gtk.FileChooserAction.SAVE, "_Save", "_Cancel")
            dlg.set_do_overwrite_confirmation(True)
            dlg.set_current_name(suggested or "download")
            last = SETTINGS.get("lastFolders", {}).get("download") or GLib.get_user_special_dir(
                GLib.UserDirectory.DIRECTORY_DOWNLOAD) or os.path.expanduser("~")
            if os.path.isdir(last):
                dlg.set_current_folder(last)
            if dlg.run() == Gtk.ResponseType.ACCEPT:
                path = dlg.get_filename()
                SETTINGS.setdefault("lastFolders", {})["download"] = os.path.dirname(path)
                d.set_destination(GLib.filename_to_uri(path, None))
            else:
                d.cancel()
            dlg.destroy()
            return True
        dl.connect("decide-destination", where)


def main():
    if "--version" in sys.argv:
        try:
            with open(os.path.join(HERE, "VERSION"), encoding="utf-8") as fh:
                print(NAME, fh.read().strip())
        except OSError:
            print(NAME)
        return 0
    GLib.set_prgname(SLUG)
    GLib.set_application_name(NAME)
    app = App()
    r = app.run([sys.argv[0]])
    save()
    return r


if __name__ == "__main__":
    sys.exit(main())
