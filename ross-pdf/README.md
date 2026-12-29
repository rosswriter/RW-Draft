# Ross PDF (web app)

The web and tablet version of Ross PDF, the Debian/Ubuntu PDF editor. It runs in the browser, and in the Ross PDF APK on Android.

- Opens PDFs (with passwords), with a start screen of recent files (pinned, this week, marked up).
- Reads them: page thumbnails, bookmarks, zoom (Ctrl+wheel or pinch), fit width or page, find.
- Choose Text (the default): drag across words, double-click a word, press and hold on a tablet; Ctrl+C copies.
- Marks: highlight (H), underline (U), strike out (K), note (N), text box (X), line (L), arrow (A), rectangle (R), ellipse (E), pen (P).
- Choose and Move (Esc): click a mark to choose it, drag it, size it by its corners, arrows nudge it, Delete removes it.
- Comments: Shift+click anything, Ctrl+Alt+M, double-click, or right-click. The comment box has B, I, U, bullets, numbering and levels; the words a comment is on are shown apart from it, then "Comment — name".
- Comment ▸ Export Comments: a Word document (real Word lists) or plain text.
- Undo and redo (Ctrl+Z, Ctrl+Shift+Z), saving back to the file where the browser allows it, Save a Copy.

It uses MuPDF.js (AGPL), in `vendor/mupdf/`, in a Web Worker.
