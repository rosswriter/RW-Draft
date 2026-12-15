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
    sudo apt install ./OUT-DIR/ross-calc_1.7.0_all.deb

Then Applications ▸ Ross Calc, or `ross-calc`.

## The Android app

An APK of Ross Calc (calculator-sized and resizable on the tablet) is built separately, around this same web app.
Inside it, the page saves CSV files through the app and leaves out the web-only parts (offline copy, Float).
