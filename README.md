# RW-Draft

RossDraft in Ross Writer's look: Ross Writer projects, Word documents and RossNotes on the tablet, with Ross Writer's
menus (File, Project, Edit, View, Insert, Table, Format, Review, Tools, Help), its file bar (Writing / Page) and format
bar, the project list on the left, Comments and notes docked on the right, and a start page with what you had open
lately.

It is RossDraft 1.23.0 (the same code as the RossDraft edition in the Ross-Note repository), set to the Ross Writer
look from the start, with its own settings, storage and offline copy, so it can sit beside RossDraft without the two
mixing. View ▸ Look ▸ Ross Writer Look (Ctrl+Alt+W) switches between the two looks.

PDFs to read: File ▸ Open a PDF to Read… (or drop one on the page): Find, words to copy, Page n of N, zoom, and
pictures out of it (right-click or press and hold a picture: Save Picture As…; Pictures… for pages as pictures);
highlights, comments and notes, saved into the PDF as standard PDF annotations (read by Ross Writer, Acrobat, Okular).

Left panel, as in Ross Writer: tabs for Project (the list), Outline (Ctrl+Alt+O: your H1, H2 and H3 headings, Show
Levels, branches that open and close, drag to move) and Bookmarks (Ctrl+Alt+B: every bookmark with where it is and the
words beside it; click to go there; Add, Rename, Delete) and Search (type and press Enter, or List All with
Ctrl+Shift+F: every match in the project with the words around it; click one to go there). The panel is resizable; when narrow, the tab names shorten
and the buttons become symbols.

E-books to read: File ▸ Open a Document… and an .epub: highlights, comments, bookmarks and where you stopped, kept
beside the book in “<book>.epub.notes”. Ross Writer (8.27.0 on) reads and writes the same file, so marks made in one
are there in the other; marks Ross Writer adds are placed here by their words the next time the book is opened.

From Ross Writer (1.28.0):
- Tools ▸ Writing Check (Ctrl+Alt+4): a proofreader beside the page (the Check tab), with wavy underlines in the page and
  the fix on a right-click: slips, confused words, agreement, consistency and clarity. Dialogue is left alone unless you
  tick it, Creole and dialect are read as voice, never as error, and every rule can be switched off for a document. The
  rules are one file Ross Writer reads too (`vendor/closeread/checkrules.json`).
- Tools ▸ Close Reading (Ctrl+Alt+3): Summary, Echoes, Habits, Rhythm, Distance, Load, Presence, Edges, Voices, Texture
  and Over Time (snapshots, two chapters side by side), on this chapter, the whole document or project, or the
  selection; every line marks its passages in the page. The same engine and data as Ross Writer's, offline.
- The Ideas panel (cards kept in the project's Ideas.json, or inside the Word document, as Ross Writer keeps them);
  File ▸ Export ▸ Export as E-book (EPUB)…; Print Comments… and Comments in the Margin; Comment Shading; Accept or
  Reject just the words chosen; Comments and Review full panels (Ctrl+Alt+1, Ctrl+Alt+2); side panel text sizes; Scene
  Break (Ctrl+Alt+Enter); F6 for top and bottom; Typewriter Scrolling and Hide Everything but the Page (F11); the
  deep-blue start page; in Present, Fit Width (W) and a bar that tucks away (📌 keeps it).

To use it on the tablet: open the site in Chrome, then ⋮ ▸ Add to home screen (or Install app).

Or as an Android app (1.28.1): the RW-Draft APK opens RW-Draft from this site and reaches your folders and files
through Android's own pickers, so it can be chosen in **Open With** from the file apps (Word, RTF, Markdown, e-books,
PDFs, Ross Writer and Scrivener project files). Its page side is `js/apkbridge.js`, which does nothing elsewhere.

## On the desktop (Debian)

`rw-draft_X_all.deb` is RW-Draft as a desktop program: its own window, menu entry and icon, working with no internet
connection, for Debian 12 and 13 and Ubuntu 22.04 on (AMD64 and ARM64 alike). Install with
`sudo apt install ./rw-draft_1.16.0-1_all.deb`, then Applications ▸ RW-Draft, or `rw-draft`.

It shows the same app with Debian's web engine (WebKitGTK). Chrome's way of opening folders and files, which that engine
hasn't got, is given by the program itself (`desktop/bridge.js` and `desktop/rw-draft.py`), with Debian's own file
dialogs; only folders and files you choose there can be reached. Its storage is its own (not Chrome's or Firefox's).

Every upload to this repository builds the package again (`.github/workflows/build-deb.yml`); it's kept in the
`packages` branch. To build it by hand: `sh desktop/build-deb.sh OUT-DIR`. The test: `xvfb-run -a python3
desktop/test_desktop.py /usr/share/rw-draft OUT-DIR`.

## Ross Calc

`ross-calc/` holds Ross Calc, a tiny spreadsheet for quick sums: a web app (open `ross-calc/` on this site; installable
and offline, like RW-Draft) and the Debian desktop program (`ross-calc/desktop/`). See `ross-calc/README.md`.

`ross-calc-phone/` holds Ross Calc Phone: Ross Calc with a calculator keypad, for the phone. It runs Ross Calc's own
code unchanged and shows the same lists. See `ross-calc-phone/README.md`.
