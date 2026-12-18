# Ross Calc

A tiny spreadsheet for quick sums, in two forms that work the same way:

- **On the web** (this folder): opens in Chrome or Edge, works offline once opened, and can be added to the tablet's
  home screen (Chrome ⋮ ▸ Add to home screen). On a computer, ⧉ **Float** puts it in its own small window on top of
  other windows.
- **On the desktop** (`desktop/`): a Debian program (Python 3 and PyQt6). 📌 keeps the window on top of other windows.

What it does:

- Type a sum straight in: `40+50` shows 90 (the = is optional). `4x5`, `12×3`, `100÷4`, `£40+£12.50` work too.
- Formulas: `=A1+B1-C1`, `SUM(A1:A10)`, `SUM(B:B)`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `ROUND(A1; 2)`, `ABS`.
  While typing a formula, click or tap a cell (or drag across cells) to put its name in.
- × ÷ + − buttons at the bottom: the sign goes in where you're typing, or the cell opens with the sign after
  it (40 becomes 40+; an empty cell starts with =), ready for a number or a tap on a cell. x works as × (4x5, A1xB1).
- On the tablet: one tap on an empty cell opens the keyboard, and after Enter the next cell is ready to type in.
- Named lists ("Anthropic credit", "Gas & electricity"…): the Lists menu (tap the list's name at the bottom, or
  Ctrl+O) opens, makes, copies (Duplicate), renames and deletes them; each saves itself as you type.
- Filter (Ctrl+Shift+F, or the list beside Find): a drop-down of the names in the left column, each with its number of
  rows (Amazon (6)); one chosen shows only its rows and the heading row, with their total underneath (Amazon: 6 rows ·
  Cost £214.37), and Print then prints just those. It can also show the rows with what's typed in Find. All rows, or
  closing Find, brings everything back; nothing in the list changes.
- On a tablet, tapping a cell never empties it, even with the keyboard up (1.8.5, web and Android): a cell changes
  only when something is typed in it; Delete or the cell menu clears it. The entry stays in view as you choose the
  cell until a letter you type replaces it (1.8.6). The formula line at the top edits the entry, and a change made
  there is kept when you tap another cell, as well as with Enter (1.8.7). Press and hold a cell (or right-click it) for Edit, at the top of its menu (1.8.8).
- New Window (Ctrl+N, desktop): Ross Calc again in a window of its own, with a new list, so the two never write over
  each other (an empty one isn't kept when you close it). The top bar shows the file's name, with a dot when there are
  changes not saved to it yet (the list's name until it's saved to a file).
- Files: Save (Ctrl+S) writes straight over the list's own file, asking where only the first time; Save As
  (Ctrl+Shift+S) saves to a new XLSX or CSV file, which then becomes the list's file. A dot on the list's name shows
  unsaved changes. XLSX keeps formulas, bold, shading, percentages, £ amounts and column widths, and opens in
  LibreOffice, Excel and Google Sheets; Open a File reads XLSX or CSV, and Save then writes back to that file;
  Save a CSV Copy writes what the cells show.
- Shortcut words: `now` (date and time, e.g. Nov 5, 14.30), `today` (Nov 5); `addr`, `addl`, `addu` (or `adda`),
  `addb`: add every number to the right, left, above, below.
- A1+10% is A1 with 10% added and A1-10% is A1 with 10% taken off, as on a calculator (650+10% is 715) (1.8.9).
- Cut, Copy and Paste (Ctrl+X, C, V, or the cell menu) bring the cells' bold, shade and % with them (1.9.0, web).
- Freeze (1.10.0, web): ⋮ ▸ Freeze Top Row keeps the top row (the headings) in place, with a blue line under it,
  while the rows below scroll beneath; the cell menu's Freeze Rows Above Here keeps more. It's kept with the list,
  and in XLSX files, which LibreOffice and Excel then open frozen too (and a frozen file opens frozen here).
- Move… (cell menu, 1.9.0, web): the chosen cells are marked with a dashed outline; click or tap where they should go
  (their top-left cell) and they move there with their bold and shade, leaving the old place empty. One Undo puts
  them back; Esc cancels. Formulas that point at the moved cells follow them, as in a spreadsheet (a total stays
  the total of the same amounts).
- % on the top bar: choose A1 then B1 and tap % for A1 as a percentage of B1; or tap % while typing a sum, or on a number.
- Print (Ctrl+P), at 14 point, to a printer or as a PDF.
- Find (Ctrl+F): what the cells show and what was typed (formulas too); Enter for the next one, Esc to close.
- Σ adds up the numbers above (or to the left), or puts totals under the chosen cells.
- = in an empty cell under a column of numbers offers `=SUM(B2:B5)` of them, under the cell: tap it or press Enter.
- A bracket left open is closed when you finish: `=SUM(B2:B5` becomes `=SUM(B2:B5)`.
- Words that become formulas, kept up to date: `addcol` and `addrow` (add up every number in the column above, or
  the row to the left, gaps and headings no matter; after an earlier total, what came since), `avgcol`, `avgrow`, `maxcol`, `maxrow`, `mincol`, `minrow`, `countcol`, `countrow`; "add col", "average
  row", "add cols", "total col" and the like work too. From three letters a list under the cell shows each formula and what it comes to;
  tap one. Enter takes a word only when it is typed in full, so a label such as "Maximum" stays a label.
- The sum, average and count of the chosen cells at the bottom.
- Bold (Ctrl+B) and shade (▧); dark mode (Ctrl+Shift+D); larger or smaller text (Ctrl+= / Ctrl+−).
- Columns and rows: drag the line between two letters (or numbers); double-click it to fit; right-click for a set size.
- Fill down / right (Ctrl+D / Ctrl+R), copy and paste (formulas follow: A1 becomes A2), undo (Ctrl+Z).
- Everything is kept, also after closing, until you clear it (Delete, or ⋮ ▸ Clear All). The web version keeps it in
  the browser on that device; the desktop version in `~/.local/share/ross-calc/sheet.json`.

The sums are worked out by the same rules in both: `engine.js` here and the first part of `desktop/ross_calc.py`.

## The desktop package

    sh ross-calc/desktop/build-deb.sh OUT-DIR
    sudo apt install ./OUT-DIR/ross-calc_1.8.9_all.deb

Then Applications ▸ Ross Calc, or `ross-calc`.

## The Android app

An APK of Ross Calc (calculator-sized and resizable on the tablet) is built separately, around this same web app.
Inside it, the page saves CSV files through the app and leaves out the web-only parts (offline copy, Float).
