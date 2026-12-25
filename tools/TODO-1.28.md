# RW-Draft 1.28.0 — the Ross Writer to-do (work branch wip-1.28; remove this file before merging)

Test harness: /home/claude/rwdt (lib.js: OPFS stand-ins for the pickers; mkdoc.py makes tc.docx). Server: python3 -m http.server 8130 in the repo.

Done
- [x] Accept/Reject exactly the selection (wordpatch splitChange; app selectedChanges)
- [x] Ctrl+Alt+1 / Ctrl+Alt+2 full panels (fullPane; Review menu)
- [x] Side panel text: right panel em sizes + A−/A+ in Changes and Footnotes tabs; left panels zoom (--lzoom); Ctrl+wheel; View ▸ Side Panel Text
- [x] Print Comments…, Comments in the Margin (File menu)

To do (in order)
- [x] Comment Shading (View ▸ Comments ▸ Comment Shading; CSS highlights cmt-*)
- [x] Bullets and numbering: Increase/Decrease Indent names (Tab, Ctrl+M already worked)
- [x] F6 top and bottom; Scene Break (Ctrl+Alt+Enter); Google searches were already there (Edit ▸ Search the Web)
- [x] Start page (the first mock-up)
- [x] Distraction-free: typewriter scrolling, Hide Everything but the Page, writing-column width (View ▸ Text Width, already there)
- [x] Ideas panel (Ideas.json shared with Ross Writer)
- [x] Save as E-book (EPUB)
- [x] Writing Check (rules shared with Ross Writer: vendor/closeread/checkrules.json; js/closeread.js Part, js/checkrules.js; Check tab; Ctrl+Alt+4; Tools menu; right-click fixes)
- [x] Close Reading (js/closeread.js engine = closeread.py, checked measure for measure; Reading tab with all 11 lenses; Ctrl+Alt+3; Tools menu)
- [ ] Present: Fit Width; toolbar that tucks away
- [ ] Version 1.28.0 everywhere (bump), README, merge to main, push, confirm
