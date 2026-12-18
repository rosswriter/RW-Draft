#!/usr/bin/env python3
"""Ross Calc: a tiny spreadsheet you can keep on top of other windows.

What you type is kept (saved as you go) until you clear it yourself.
Formulas start with = :  =A1+B2-C3   =SUM(A1:A10)   =SUM(B:B)   =AVERAGE(C1:C5)*2
"""
import functools
import json
import math
import os
import re
import subprocess
import sys

from PyQt6.QtCore import QPointF, QByteArray, QEvent, QItemSelectionModel, QModelIndex, QSize, Qt, QTimer
from PyQt6.QtGui import QBrush, QAction, QColor, QPalette, QPixmap, QFont, QFontDatabase, QIcon, QKeySequence, QPainter, QPen, QShortcut
from PyQt6.QtWidgets import (QPushButton, QSizePolicy, QAbstractItemView, QApplication, QComboBox, QHBoxLayout, QHeaderView, QInputDialog, QLabel, QLineEdit,
                             QMainWindow, QMenu, QMessageBox, QStyledItemDelegate, QTableWidget, QTableWidgetItem,
                             QToolButton, QVBoxLayout, QWidget)

APP_NAME = "Ross Calc"
VERSION = "1.8.9"
COLS = 26            # A to Z
ROWS = 200
DATA_DIR = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "ross-calc")
DATA_FILE = os.path.join(DATA_DIR, "sheet.json")            # settings (and, before 1.8.0, the one sheet)
LISTS_FILE = os.path.join(DATA_DIR, "lists.json")           # 1.8.0: the named lists
LIST_DIR = os.path.join(DATA_DIR, "lists")
STD_W = 96

# 1.3.0: light and dark looks
LOOKS = {
    "light": dict(ui="#F6F5F4", cell="#FFFFFF", ink="#1E1E1E", muted="#55524D", tool="#4A4743", field="#C9C6C1",
                  line="#D5D3CF", hover="#E6E4E1", grid="#9A9A9A", head="#F3F3F3", headtext="#333333",
                  sel="#CFE0F7", blue="#3584E4", bluedark="#2A6FC0", err="#C0392B", white="#FFFFFF"),
    "dark": dict(ui="#26272B", cell="#1C1D20", ink="#E8E6E1", muted="#A9A59E", tool="#D6D3CD", field="#4A4B50",
                 line="#3A3B40", hover="#34363B", grid="#55575D", head="#2E3035", headtext="#C9C6C0",
                 sel="#26456E", blue="#3584E4", bluedark="#5B9BEA", err="#FF7B6B", white="#FFFFFF"),
}
# 1.4.0: cell shades (a lighter and a deeper version, for light and dark mode)
SHADES = [("yellow", "Yellow", "#FFF2A8", "#5A5020"), ("green", "Green", "#D4EDC9", "#2F4A2B"),
          ("blue", "Blue", "#D6E6FA", "#26415F"), ("pink", "Pink", "#F9D5DF", "#5A2E3A"),
          ("orange", "Orange", "#FDDDB8", "#5C4123"), ("grey", "Grey", "#E4E4E4", "#3E3F44")]
SHADE = {k: (light, dark) for k, _n, light, dark in SHADES}
BLUE = "#3584E4"
BLUE_DARK = "#2A6FC0"
SEL = "#CFE0F7"


# ------------------------------------------------------------------ cell names
def col_name(c):
    return chr(ord("A") + c)


def ref_name(r, c):
    return "%s%d" % (col_name(c), r + 1)


def parse_ref(text):
    """'B12' -> (11, 1); None if it isn't a cell on this sheet."""
    m = re.fullmatch(r"\$?([A-Za-z]{1,2})\$?(\d+)", text.strip())
    if not m:
        return None
    letters, num = m.group(1).upper(), int(m.group(2))
    if len(letters) != 1 or not 1 <= num <= ROWS:
        return None
    return num - 1, ord(letters) - ord("A")


def parse_area(text):
    """'A1', 'A1:C4' or 'B:B' -> (r1, c1, r2, c2), or None."""
    t = text.strip().upper()
    if ":" in t:
        a, b = t.split(":", 1)
        if re.fullmatch(r"\$?[A-Z]", a) and re.fullmatch(r"\$?[A-Z]", b):
            c1, c2 = ord(a[-1]) - 65, ord(b[-1]) - 65
            return 0, min(c1, c2), ROWS - 1, max(c1, c2)
        p, q = parse_ref(a), parse_ref(b)
        if p is None or q is None:
            return None
        return min(p[0], q[0]), min(p[1], q[1]), max(p[0], q[0]), max(p[1], q[1])
    p = parse_ref(t)
    return None if p is None else (p[0], p[1], p[0], p[1])


def as_number(raw):
    """A typed entry as a number ('£1,250.50' -> 1250.5, '15%' -> 0.15), or None for text."""
    t = raw.strip().replace(",", "").replace(" ", "")
    if not t:
        return None
    pct = t.endswith("%")
    if pct:
        t = t[:-1]
    neg = False
    if t.startswith("-"):
        neg, t = True, t[1:]
    t = t.lstrip("£$€")
    if t.startswith("-"):
        neg, t = not neg, t[1:]
    if not re.fullmatch(r"\d+(\.\d*)?|\.\d+", t):
        return None
    v = float(t)
    v = -v if neg else v
    return v / 100 if pct else v


def show_number(v):
    if isinstance(v, float) and (math.isinf(v) or math.isnan(v)):
        return "#NUM!"
    if v == int(v) and abs(v) < 1e15:
        return str(int(v))
    s = "%.10f" % v if abs(v) >= 1e-6 else "%.10g" % v
    if "." in s and "e" not in s:
        s = s.rstrip("0").rstrip(".")
    return s


# ------------------------------------------------------------------ formulas
class CalcError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


TOKEN = re.compile(r"""\s*(?:
    (?P<area>\$?[A-Za-z]\$?\d+:\$?[A-Za-z]\$?\d+|(?<![A-Za-z])\$?[A-Za-z]:\$?[A-Za-z](?![A-Za-z(\d]))
  | (?P<ref>\$?[A-Za-z]{1,2}\$?\d+(?![A-Za-z(]))
  | (?P<num>(?:\d+(?:\.\d*)?|\.\d+)%?)
  | (?P<name>[A-Za-z_][A-Za-z_0-9]*)
  | (?P<op>[-+*/^(),;])
)""", re.X)


def tokenize(src):
    out, pos = [], 0
    src = src.rstrip()
    while pos < len(src):
        m = TOKEN.match(src, pos)
        if not m or m.end() == pos:
            raise CalcError("#ERR")
        pos = m.end()
        kind = m.lastgroup
        out.append((kind, m.group(kind)))
    return out


# 1.1.0: the = is optional. 40+50 shows 90; 4x5, 12×3, 100÷4, £40+£12.50, 1,250-50 and B1+B2 work too.
DATE_LIKE = re.compile(r"\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{4}-\d{1,2}-\d{1,2}")   # 14/12/2026, 2026-12-14: text
PHONE_LIKE = re.compile(r"\+?0\d{2,}[\s-]\d.*|\+\d{6,}.*|\(?0\d{2,}\)?\s*\d{3,}.*")  # 07700-900123: text


def normalise(body):
    t = body.replace("\u00d7", "*").replace("\u00f7", "/").replace("\u2212", "-")
    t = re.sub(r"(?<=[\d)%])\s*[xX]\s*(?=[\d(.\u00a3$\u20ac]|\$?[A-Za-z]\$?\d)", "*", t)      # 4x5, A1xB1, A1 x 3
    t = re.sub(r"[\u00a3$\u20ac](?=\s*[\d.])", "", t)                         # £40 -> 40
    t = re.sub(r"(?<=\d),(?=\d{3}(?!\d))", "", t)                                # 1,250 -> 1250
    return t


class _Dry:
    """Stands in for the sheet when only checking that something is a sum."""
    def value(self, r, c):
        return 1.0

    def area_values(self, a):
        return [1.0]


@functools.lru_cache(maxsize=4096)
def formula_body(text):
    """What is to be worked out, if this entry is a formula (with or without =); None for a number or words."""
    t = text.strip()
    if t.startswith("="):
        return normalise(t[1:]) if len(t) > 1 else None
    if not t or as_number(t) is not None or DATE_LIKE.fullmatch(t) or PHONE_LIKE.fullmatch(t):
        return None
    body = normalise(t)
    try:
        toks = tokenize(body)
    except CalcError:
        return None
    sums = any(k == "op" and v in "+-*/^" for k, v in toks[1:]) or \
        any(k == "name" and i + 1 < len(toks) and toks[i + 1] == ("op", "(") for i, (k, v) in enumerate(toks))
    if not sums:
        return None
    # without =, cell names joined only by dashes (Q1-Q2, A4-A5) could be a heading; a number, a function, or
    # 1.8.1: cell names alone (Q1+Q2, W1-W2, A4-A5) could be a heading, so a number or a function makes it a sum;
    # for a sum of cells alone, start with = (the x / + - buttons do that themselves)
    if not any(k in ("num", "name") for k, v in toks):
        return None
    try:
        Parser(_Dry(), toks).run()
    except CalcError as e:
        if e.code in ("#ERR", "#NAME?", "#REF!", "#VALUE!"):
            return None                     # words that happen to have a dash in them: keep as typed
    except (RecursionError, ZeroDivisionError, OverflowError):
        return None
    return body


FUNCS = {}


def func(*names):
    def put(f):
        for n in names:
            FUNCS[n] = f
        return f
    return put


def numbers(args):
    out = []
    for a in args:
        if isinstance(a, list):
            out.extend(x for x in a if isinstance(x, (int, float)))
        elif isinstance(a, (int, float)):
            out.append(a)
    return out


@func("SUM")
def f_sum(args):
    return float(sum(numbers(args)))


@func("AVERAGE", "AVG", "MEAN")
def f_avg(args):
    n = numbers(args)
    if not n:
        raise CalcError("#DIV/0!")
    return sum(n) / len(n)


@func("MIN")
def f_min(args):
    n = numbers(args)
    return float(min(n)) if n else 0.0


@func("MAX")
def f_max(args):
    n = numbers(args)
    return float(max(n)) if n else 0.0


@func("COUNT")
def f_count(args):
    return float(len(numbers(args)))


@func("ROUND")
def f_round(args):
    if not 1 <= len(args) <= 2 or isinstance(args[0], list):
        raise CalcError("#ERR")
    places = int(args[1]) if len(args) == 2 else 0
    q = 10 ** places
    x = args[0] * q
    return float(math.floor(abs(x) + 0.5) * (1 if x >= 0 else -1)) / q     # 2.5 -> 3, as people expect


@func("ABS")
def f_abs(args):
    if len(args) != 1 or isinstance(args[0], list):
        raise CalcError("#ERR")
    return abs(args[0])


class Parser:
    def __init__(self, sheet, tokens):
        self.sheet, self.t, self.i = sheet, tokens, 0

    def peek(self):
        return self.t[self.i] if self.i < len(self.t) else (None, None)

    def take(self):
        tok = self.peek()
        self.i += 1
        return tok

    def expect(self, op):
        if self.take() != ("op", op):
            raise CalcError("#ERR")

    def run(self):
        v = self.expr()
        if self.i != len(self.t):
            raise CalcError("#ERR")
        if isinstance(v, list):
            raise CalcError("#VALUE!")
        return v

    def expr(self):
        v = self.term()
        while self.peek() in (("op", "+"), ("op", "-")):
            op = self.take()[1]
            # 1.8.9: A1+10% is A1 with 10% added, A1-10% is A1 with 10% taken off (as on a calculator)
            k, val = self.peek()
            after = self.t[self.i + 1] if self.i + 1 < len(self.t) else None
            if k == "num" and val.endswith("%") and (after is None or (after[0] == "op" and after[1] in "+-),;")):
                self.take()
                p = float(val[:-1]) / 100
                v = num(v) + num(v) * p if op == "+" else num(v) - num(v) * p
                continue
            w = self.term()
            v = num(v) + num(w) if op == "+" else num(v) - num(w)
        return v

    def term(self):
        v = self.unary()
        while self.peek() in (("op", "*"), ("op", "/")):
            op = self.take()[1]
            w = self.unary()
            if op == "*":
                v = num(v) * num(w)
            else:
                if num(w) == 0:
                    raise CalcError("#DIV/0!")
                v = num(v) / num(w)
        return v

    def unary(self):
        if self.peek() == ("op", "-"):
            self.take()
            return -num(self.unary())
        if self.peek() == ("op", "+"):
            self.take()
            return num(self.unary())
        return self.power()

    def power(self):
        v = self.primary()
        if self.peek() == ("op", "^"):
            self.take()
            try:
                v = float(num(v) ** num(self.unary()))
            except (OverflowError, ZeroDivisionError, ValueError):
                raise CalcError("#NUM!")
            if isinstance(v, complex):
                raise CalcError("#NUM!")
        return v

    def primary(self):
        kind, val = self.take()
        if kind == "num":
            return float(val[:-1]) / 100 if val.endswith("%") else float(val)
        if kind == "ref":
            p = parse_ref(val)
            if p is None:
                raise CalcError("#REF!")
            return self.sheet.value(*p)
        if kind == "area":
            a = parse_area(val)
            if a is None:
                raise CalcError("#REF!")
            return self.sheet.area_values(a)
        if kind == "name":
            f = FUNCS.get(val.upper())
            if f is None:
                raise CalcError("#NAME?")
            self.expect("(")
            args = []
            if self.peek() != ("op", ")"):
                while True:
                    args.append(self.expr())
                    if self.peek() in (("op", ","), ("op", ";")):
                        self.take()
                        continue
                    break
            self.expect(")")
            return f(args)
        if (kind, val) == ("op", "("):
            v = self.expr()
            self.expect(")")
            return v
        raise CalcError("#ERR")


def num(v):
    if isinstance(v, list):
        raise CalcError("#VALUE!")
    if v is None:
        return 0.0
    if isinstance(v, str):
        raise CalcError("#VALUE!")
    return v


class Sheet:
    """The entries as typed (raw) and what they come to (value)."""

    def __init__(self):
        self.raw = {}           # (r, c) -> text as typed
        self.cache = {}
        self.busy = set()

    def set(self, r, c, text):
        if text:
            self.raw[(r, c)] = text
        else:
            self.raw.pop((r, c), None)
        self.cache.clear()

    def value(self, r, c):
        """A number, a string, None (empty); errors raise CalcError."""
        key = (r, c)
        if key in self.cache:
            v = self.cache[key]
            if isinstance(v, CalcError):
                raise v
            return v
        text = self.raw.get(key, "")
        if not text:
            return None
        body = formula_body(text)
        if body is None:
            n = as_number(text)
            v = n if n is not None else text
            self.cache[key] = v
            return v
        if key in self.busy:
            raise CalcError("#CYCLE!")
        self.busy.add(key)
        try:
            v = Parser(self, tokenize(body)).run()
            if v is None:
                v = 0.0
        except CalcError as e:
            self.cache[key] = e
            raise
        except RecursionError:
            e = CalcError("#CYCLE!")
            self.cache[key] = e
            raise e
        finally:
            self.busy.discard(key)
        self.cache[key] = v
        return v

    def area_values(self, a):
        r1, c1, r2, c2 = a
        out = []
        for (r, c) in sorted(self.raw):
            if r1 <= r <= r2 and c1 <= c <= c2:
                out.append(self.value(r, c))
        return out

    def shown(self, r, c):
        """(text to show, is it a number, is it an error)"""
        text = self.raw.get((r, c), "")
        if not text:
            return "", False, False
        try:
            v = self.value(r, c)
        except CalcError as e:
            return e.code, False, True
        if v is None:
            return "", False, False
        if isinstance(v, str):
            return v, False, False
        if formula_body(text) is None:
            return text.strip(), True, False      # a typed number shows as typed (£1,250.50 stays so)
        return show_number(v), True, False


SHIFTABLE = re.compile(r"(?<![A-Za-z$])(\$?)([A-Za-z])(\$?)(\d+)(?![A-Za-z(\d])"
                       r"|(?<![A-Za-z$])(\$?)([A-Za-z]):(\$?)([A-Za-z])(?![A-Za-z(\d])")


def shift_formula(text, dr, dc):
    """A formula copied dr rows down and dc columns across: A1 becomes A2 and so on; $A$1 stays."""
    body = formula_body(text)
    if body is None or (dr == 0 and dc == 0):
        return text

    def one(m):
        if m.group(2):
            d1, col, d2, row = m.group(1), m.group(2).upper(), m.group(3), int(m.group(4))
            nc = ord(col) - 65 + (0 if d1 else dc)
            nr = row + (0 if d2 else dr)
            if not (0 <= nc < COLS and 1 <= nr <= ROWS):
                return "#REF!"
            return "%s%s%s%d" % (d1, chr(65 + nc), d2, nr)
        d1, a, d2, b = m.group(5), m.group(6).upper(), m.group(7), m.group(8).upper()
        na, nb = ord(a) - 65 + (0 if d1 else dc), ord(b) - 65 + (0 if d2 else dc)
        if not (0 <= na < COLS and 0 <= nb < COLS):
            return "#REF!"
        return "%s%s:%s%s" % (d1, chr(65 + na), d2, chr(65 + nb))

    return ("=" if text.strip().startswith("=") else "") + SHIFTABLE.sub(one, body)


def complete_brackets(text):
    """1.5.0: a bracket left open is closed at the end:  =SUM(B2:B5  ->  =SUM(B2:B5)   (only for sums, not words)"""
    opened = text.count("(") - text.count(")")
    if opened <= 0:
        return text
    done = text.rstrip() + ")" * opened
    return done if formula_body(done) is not None else text


def sum_suggestion(sheet, r, c):
    """1.5.0: = in an empty cell under a column of numbers: =SUM of them (or of those to the left).
    1.6.1: the whole column above (gaps and headings are no matter: only numbers count), two numbers or more."""
    col = scan(sheet, r, c, "col")
    if col and col[1] >= 2:
        return "=SUM(%s)" % col[0]
    row = scan(sheet, r, c, "row")
    if row and row[1] >= 2:
        return "=SUM(%s)" % row[0]
    return None


# ------------------------------------------------------------------ words that become formulas (1.6.0)
# addcol, addrow, avgcol, maxrow... (also "add col", "add column", "sum row", "average column"): typed in a cell,
# they become the formula, kept up to date:  addcol under B2:B5  ->  =SUM(B2:B5)
# 1.6.1: every way of saying it, with or without a space: add/sum/total, avg/average/mean, max, min, count;
# col/cols/column/columns, row/rows
COLS_W, ROWS_W = ["col", "cols", "column", "columns"], ["row", "rows"]


def _say(verbs, nouns):
    return [w for v in verbs for n in nouns for w in (v + n, v + " " + n)]


COMMANDS = [
    dict(name="addcol", fn="SUM", dir="col", desc="add up the column above", words=_say(["add", "sum", "total"], COLS_W)),
    dict(name="addrow", fn="SUM", dir="row", desc="add up the row to the left", words=_say(["add", "sum", "total"], ROWS_W)),
    dict(name="avgcol", fn="AVERAGE", dir="col", desc="average of the column above", words=_say(["avg", "average", "mean"], COLS_W)),
    dict(name="avgrow", fn="AVERAGE", dir="row", desc="average of the row to the left", words=_say(["avg", "average", "mean"], ROWS_W)),
    dict(name="maxcol", fn="MAX", dir="col", desc="largest in the column above", words=_say(["max"], COLS_W)),
    dict(name="maxrow", fn="MAX", dir="row", desc="largest in the row to the left", words=_say(["max"], ROWS_W)),
    dict(name="mincol", fn="MIN", dir="col", desc="smallest in the column above", words=_say(["min"], COLS_W)),
    dict(name="minrow", fn="MIN", dir="row", desc="smallest in the row to the left", words=_say(["min"], ROWS_W)),
    dict(name="countcol", fn="COUNT", dir="col", desc="how many numbers in the column above", words=_say(["count"], COLS_W)),
    dict(name="countrow", fn="COUNT", dir="row", desc="how many numbers in the row to the left", words=_say(["count"], ROWS_W)),
    # 1.8.0: every number above, below, to the left or to the right
    dict(name="addu", fn="SUM", dir="up", desc="add up every number above", words=["addu", "adda"] + _say(["add", "sum", "total"], ["above", "up"])),
    dict(name="addb", fn="SUM", dir="down", desc="add up every number below", words=["addb"] + _say(["add", "sum", "total"], ["below", "down"])),
    dict(name="addl", fn="SUM", dir="left", desc="add up every number to the left", words=["addl"] + _say(["add", "sum", "total"], ["left"])),
    dict(name="addr", fn="SUM", dir="right", desc="add up every number to the right", words=["addr"] + _say(["add", "sum", "total"], ["right"])),
]

# 1.8.0: now and today put in the date (and time) as it is when typed, as words that don't change later
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
DATE_WORDS = [
    dict(name="today", desc="today's date", words=["today"]),          # not "date": that's a heading
    dict(name="now", desc="the date and time now", words=["now"]),
]


def date_text(kind, d):
    day = "%s %d" % (MONTHS[d.month - 1], d.day)
    return day if kind == "today" else "%s, %02d.%02d" % (day, d.hour, d.minute)


def command_text(text, d=None):
    """The words a typed now/today stands for, or None."""
    import datetime
    t = _cmd_text(text)
    for k in DATE_WORDS:
        if t in k["words"]:
            return date_text(k["name"], d or datetime.datetime.now())
    return None


def show_percent(v):
    """1.8.0: a fraction shown as a percentage: 0.25 -> 25%"""
    return show_number(math.floor(v * 100 * 100 + 0.5) / 100) + "%"     # to 2 decimals: 33.33%


def _cmd_text(text):
    t = re.sub(r"^=\s*", "", text.strip()).lower()
    return re.sub(r"\s+", " ", t)


def _is_number_at(sheet, r, c):
    if (r, c) not in sheet.raw:
        return False
    try:
        return isinstance(sheet.value(r, c), (int, float))
    except CalcError:
        return False


def _is_total(sheet, r, c, direction):
    """A total already there (a formula over a range of this same column, or row) starts the count again after it,
    so a second total adds up what came after the first, not the first total over again."""
    raw = sheet.raw.get((r, c), "")
    body = formula_body(raw) if raw else None
    if body is None:
        return False
    try:
        toks = tokenize(body)
    except CalcError:
        return False
    for kind, v in toks:
        if kind != "area":
            continue
        a = parse_area(v)
        if a and ((direction == "col" and a[1] == c and a[3] == c) or (direction == "row" and a[0] == r and a[2] == r)):
            return True
    return False


def _refers_to(sheet, r, c, tr, tc, seen=None):
    """1.8.1: does this cell's formula take in (tr, tc), straight or through other cells? (=A9 at the top of a column
    whose total is A9: then the total must leave it out, or it would add itself: #CYCLE!)"""
    seen = set() if seen is None else seen
    if (r, c) in seen:
        return False
    seen.add((r, c))
    raw = sheet.raw.get((r, c), "")
    body = formula_body(raw) if raw else None
    if body is None:
        return False
    try:
        toks = tokenize(body)
    except CalcError:
        return False
    for kind, v in toks:
        if kind == "ref":
            p = parse_ref(v)
            if p is None:
                continue
            if p == (tr, tc) or _refers_to(sheet, p[0], p[1], tr, tc, seen):
                return True
        elif kind == "area":
            a = parse_area(v)
            if a is None:
                continue
            if a[0] <= tr <= a[2] and a[1] <= tc <= a[3]:
                return True
            for (rr, cc) in list(sheet.raw):
                if a[0] <= rr <= a[2] and a[1] <= cc <= a[3] and _refers_to(sheet, rr, cc, tr, tc, seen):
                    return True
    return False


def _looks_like_heading(sheet, r, c):
    """1.8.1: the heading at the top of a column (or the start of a row) is never counted, even when it looks like
    a number: a year (2026) or a percentage (50%). Words are left out anyway; an amount (25, £80) is counted."""
    raw = sheet.raw.get((r, c), "").strip()
    if not raw or formula_body(raw) is not None:
        return False
    return bool(re.fullmatch(r"(19|20)\d\d", raw)) or raw.endswith("%")


def scan(sheet, r, c, direction):
    """Every number above ("up", also "col"), below ("down"), to the left ("left", also "row") or to the right
    ("right"), however many empty cells or headings lie between: (range, count), or None. Counted from the far end
    towards the cell, so a total already there starts the count again; with nothing new since it, the block before."""
    way = {"col": "up", "row": "left"}.get(direction, direction)
    vertical = way in ("up", "down")
    toward = 1 if way in ("up", "left") else -1
    here, size = (r, ROWS) if vertical else (c, COLS)
    near = here - toward
    far, count, before = -1, 0, None
    td = "col" if vertical else "row"
    i = 0 if toward > 0 else size - 1
    first_filled = True                                    # the heading, when counting up or leftwards
    while (i < here) if toward > 0 else (i > here):
        rr, cc = (i, c) if vertical else (r, i)
        if not sheet.raw.get((rr, cc)):
            i += toward
            continue
        if toward > 0 and first_filled:
            first_filled = False
            if _looks_like_heading(sheet, rr, cc):
                i += toward
                continue
        if _is_total(sheet, rr, cc, td) or _refers_to(sheet, rr, cc, r, c):
            if count:
                before = (far, count, i - toward)
            far, count = -1, 0
        elif _is_number_at(sheet, rr, cc):
            if far < 0:
                far = i
            count += 1
        i += toward
    end = near
    if far < 0 and before:
        far, count, end = before
    if far < 0:
        return None
    a, b = min(far, end), max(far, end)
    if vertical:
        return "%s:%s" % (ref_name(a, c), ref_name(b, c)), count
    return "%s:%s" % (ref_name(r, a), ref_name(r, b)), count


def command_range(sheet, r, c, direction):
    found = scan(sheet, r, c, direction)
    return found[0] if found else None


def command_formula(sheet, r, c, text):
    """The formula a typed word stands for here, or None (an exact word only: "Maximum" stays a word)."""
    t = _cmd_text(text)
    for k in COMMANDS:
        if t in k["words"]:
            rng = command_range(sheet, r, c, k["dir"])
            return "=%s(%s)" % (k["fn"], rng) if rng else None
    return None


def command_suggestions(sheet, r, c, text, d=None):
    """Words that start with what is typed (three letters on), each with its formula here."""
    t = _cmd_text(text)
    if len(t) < 3 or not re.fullmatch(r"[a-z ]+", t):
        return []
    out = []
    for k in COMMANDS:
        if not any(w.startswith(t) or w.replace(" ", "").startswith(t.replace(" ", "")) for w in k["words"]):
            continue
        found = scan(sheet, r, c, k["dir"])
        if not found:
            continue
        out.append(dict(name=k["name"], desc=k["desc"], formula="=%s(%s)" % (k["fn"], found[0]), count=found[1],
                        exact=t in k["words"]))
    import datetime
    for k in DATE_WORDS:
        if any(w.startswith(t) for w in k["words"]):
            out.append(dict(name=k["name"], desc=k["desc"], formula=date_text(k["name"], d or datetime.datetime.now()),
                            exact=t in k["words"], words=True))
    out.sort(key=lambda x: not x["exact"])
    return out[:6]


def preview(sheet, formula):
    """What a formula would come to here (shown beside a suggestion)."""
    body = formula_body(formula)
    if body is None:
        return ""
    try:
        v = Parser(sheet, tokenize(body)).run()
    except CalcError as e:
        return e.code
    except RecursionError:
        return "#CYCLE!"
    if isinstance(v, (int, float)):
        return show_number(v)
    return "" if v is None else str(v)


# ------------------------------------------------------------------ XLSX and CSV files (1.8.0)
# Today's Excel format, which LibreOffice, Excel and Google Sheets open: formulas, bold, shading, percentages,
# £/$/€ amounts, column widths and row heights go across and come back. The same as xlsx.js in the web app.
SHADE_RGB = dict(yellow="FFF2A8", green="D4EDC9", blue="D6E6FA", pink="F9D5DF", orange="FDDDB8", grey="E4E4E4")
EXCEL_ERRORS = ("#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#NUM!", "#N/A", "#NULL!")
CURRENCY = {"£": '"£"#,##0.00', "$": '"$"#,##0.00', "€": '"€"#,##0.00'}


def _xesc(t):
    t = str(t).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", t)


def write_xlsx(path, name, sheet, fmt, widths, heights, std_width):
    """sheet: a Sheet; fmt: {(r, c): {b, bg, pct}}; widths: [px]; heights: {r: px}."""
    import zipfile
    keys = set(sheet.raw) | set(fmt)
    by_row = {}
    for (r, c) in keys:
        by_row.setdefault(r, []).append(c)
    styles, style_key = [dict(b=False, bg=None, num=0)], {(False, None, 0): 0}
    num_fmts, fills, fill_of = {}, ["none", "gray125"], {}

    def num_id(code):
        if code == "0%":
            return 9
        if code == "0.00%":
            return 10
        if code not in num_fmts:
            num_fmts[code] = 164 + len(num_fmts)
        return num_fmts[code]

    def style_for(b, bg, num):
        k = (bool(b), bg or None, num)
        if k not in style_key:
            style_key[k] = len(styles)
            styles.append(dict(b=bool(b), bg=bg or None, num=num))
        if bg and bg not in fill_of:
            fill_of[bg] = len(fills)
            fills.append(bg)
        return style_key[k]

    rows_xml = []
    for r in sorted(by_row):
        cells_xml = []
        for c in sorted(by_row[r]):
            raw, f = sheet.raw.get((r, c), ""), fmt.get((r, c), {})
            value, err = None, None
            if raw:
                try:
                    value = sheet.value(r, c)
                except CalcError as e:
                    err = e.code
            body = formula_body(raw) if raw else None
            n = as_number(raw) if raw and body is None else None
            num = 0
            if f.get("pct") or (n is not None and raw.strip().endswith("%")):
                v = n if n is not None else value
                whole = isinstance(v, (int, float)) and abs(v * 100 - round(v * 100)) < 1e-9
                num = num_id("0%" if whole else "0.00%")
            elif n is not None:
                m = re.search("[£$€]", raw)
                if m:
                    num = num_id(CURRENCY[m.group(0)])
            st = style_for(f.get("b"), f.get("bg"), num)
            sa = ' s="%d"' % st if st else ""
            ref = ref_name(r, c)
            if not raw:
                cells_xml.append('<c r="%s"%s/>' % (ref, sa))
            elif body is not None:
                fx = "<f>%s</f>" % _xesc(body.replace(";", ",").lstrip())
                if err:
                    cells_xml.append('<c r="%s"%s t="e">%s<v>%s</v></c>' % (ref, sa, fx, _xesc(err)) if err in EXCEL_ERRORS
                                     else '<c r="%s"%s>%s</c>' % (ref, sa, fx))
                elif isinstance(value, (int, float)):
                    cells_xml.append('<c r="%s"%s>%s<v>%s</v></c>' % (ref, sa, fx, repr(float(value)) if not float(value).is_integer() else int(value)))
                else:
                    cells_xml.append('<c r="%s"%s t="str">%s<v>%s</v></c>' % (ref, sa, fx, _xesc(value or "")))
            elif n is not None:
                cells_xml.append('<c r="%s"%s><v>%s</v></c>' % (ref, sa, int(n) if float(n).is_integer() else repr(n)))
            else:
                cells_xml.append('<c r="%s"%s t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>' % (ref, sa, _xesc(raw)))
        ht = heights.get(r)
        rows_xml.append('<row r="%d"%s>%s</row>' % (r + 1, ' ht="%.2f" customHeight="1"' % (ht * 0.75) if ht else "",
                                                    "".join(cells_xml)))
    cols = ['<col min="%d" max="%d" width="%.2f" customWidth="1"/>' % (c + 1, c + 1, max(1, (w - 5) / 7.0))
            for c, w in enumerate(widths) if w and w != std_width]
    sheet_xml = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/'
                 'spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                 '<sheetFormatPr defaultRowHeight="15"/>%s<sheetData>%s</sheetData></worksheet>'
                 % ("<cols>%s</cols>" % "".join(cols) if cols else "", "".join(rows_xml)))
    fill_xml = "".join('<fill><patternFill patternType="%s"/></fill>' % f if f in ("none", "gray125") else
                       '<fill><patternFill patternType="solid"><fgColor rgb="FF%s"/><bgColor indexed="64"/></patternFill></fill>'
                       % SHADE_RGB[f] for f in fills)
    xf_xml = "".join('<xf numFmtId="%d" fontId="%d" fillId="%d" borderId="0" xfId="0"%s%s%s/>' % (
        st["num"], 1 if st["b"] else 0, fill_of[st["bg"]] if st["bg"] else 0, ' applyNumberFormat="1"' if st["num"] else "",
        ' applyFont="1"' if st["b"] else "", ' applyFill="1"' if st["bg"] else "") for st in styles)
    styles_xml = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/'
                  'spreadsheetml/2006/main">%s<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/>'
                  '<sz val="11"/><name val="Calibri"/></font></fonts><fills count="%d">%s</fills><borders count="1"><border>'
                  '<left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" '
                  'fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="%d">%s</cellXfs><cellStyles count="1">'
                  '<cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
                  % ('<numFmts count="%d">%s</numFmts>' % (len(num_fmts), "".join('<numFmt numFmtId="%d" formatCode="%s"/>'
                     % (i, _xesc(code)) for code, i in num_fmts.items())) if num_fmts else "",
                     len(fills), fill_xml, len(styles), xf_xml))
    sname = re.sub(r"[\[\]:*?/\\]", " ", name or "Ross Calc")[:31] or "Ross Calc"
    files = [
        ("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'),
        ("_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
        ("xl/workbook.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="%s" sheetId="1" r:id="rId1"/></sheets><calcPr fullCalcOnLoad="1"/></workbook>' % _xesc(sname)),
        ("xl/_rels/workbook.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'),
        ("xl/worksheets/sheet1.xml", sheet_xml),
        ("xl/styles.xml", styles_xml),
    ]
    tmp = path + ".part"
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
        for fn, text in files:
            z.writestr(fn, text.encode("utf-8"))
    os.replace(tmp, path)


_BUILTIN_FMT = {9: "0%", 10: "0.00%", 14: "d/m/yyyy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM",
                19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "d/m/yyyy h:mm", 45: "mm:ss", 46: "[h]:mm:ss"}


def _is_date_fmt(code):
    if not code:
        return False
    plain = re.sub(r'"[^"]*"|\[[^\]]*\]|\\.', "", code)
    return bool(re.search(r"[dmyhs]", plain, re.I)) and not re.search(r"[0#]", re.sub(r"[ms]+\.0+", "", plain, flags=re.I))


def _serial_text(v, code):
    import datetime
    d = datetime.datetime(1899, 12, 30) + datetime.timedelta(days=v)
    d = d + datetime.timedelta(seconds=0.5)          # rounding
    day = "%s %d, %d" % (MONTHS[d.month - 1], d.day, d.year)
    t = "%02d.%02d" % (d.hour, d.minute)
    if v < 1:
        return t
    return "%s, %s" % (day, t) if re.search("h", code, re.I) else day


def _nearest_shade(rgb):
    t = [int(rgb[i:i + 2], 16) for i in (0, 2, 4)]
    if all(x > 248 for x in t):
        return None
    best, bd = None, 1e9
    for k, hx in SHADE_RGB.items():
        sv = [int(hx[i:i + 2], 16) for i in (0, 2, 4)]
        dd = sum((a - b) ** 2 for a, b in zip(sv, t))
        if dd < bd:
            best, bd = k, dd
    return best


def read_xlsx(path):
    """-> dict(cells=[(r, c, raw)], fmt=[(r, c, {...})], widths={c: px}, heights={r: px}, name, skipped)"""
    import zipfile
    import xml.etree.ElementTree as ET
    NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    RNS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
    with zipfile.ZipFile(path) as z:
        names = set(z.namelist())

        def get(p):
            return z.read(p) if p in names else None

        sheet_path, name = "xl/worksheets/sheet1.xml", ""
        if get("xl/workbook.xml"):
            wb = ET.fromstring(get("xl/workbook.xml"))
            first = wb.find(".//%ssheet" % NS)
            if first is not None:
                name = first.get("name") or ""
                rid = first.get(RNS + "id")
                rels = get("xl/_rels/workbook.xml.rels")
                if rels and rid:
                    for rel in ET.fromstring(rels):
                        if rel.get("Id") == rid:
                            t = rel.get("Target")
                            sheet_path = t[1:] if t.startswith("/") else "xl/" + re.sub(r"^\./", "", t)
        if not get(sheet_path):
            raise ValueError("No sheet found in this file.")
        shared = []
        if get("xl/sharedStrings.xml"):
            for si in ET.fromstring(get("xl/sharedStrings.xml")).iter(NS + "si"):
                shared.append("".join(t.text or "" for t in si.iter(NS + "t")))
        xf = []
        if get("xl/styles.xml"):
            st = ET.fromstring(get("xl/styles.xml"))
            custom = {n.get("numFmtId"): n.get("formatCode") for n in st.iter(NS + "numFmt")}
            fonts_el, fills_el, xfs_el = st.find(NS + "fonts"), st.find(NS + "fills"), st.find(NS + "cellXfs")
            fonts = []
            for f in (fonts_el if fonts_el is not None else []):
                b = f.find(NS + "b")
                fonts.append(b is not None and b.get("val") not in ("0", "false"))
            fill_list = []
            for f in (fills_el if fills_el is not None else []):
                pf = f.find(NS + "patternFill")
                fg = pf.find(NS + "fgColor") if pf is not None else None
                if pf is None or pf.get("patternType") != "solid" or fg is None or not fg.get("rgb"):
                    fill_list.append(None)
                else:
                    fill_list.append(_nearest_shade(fg.get("rgb")[-6:]))
            for x in (xfs_el if xfs_el is not None else []):
                fid = x.get("numFmtId") or "0"
                fo, fi = int(x.get("fontId") or 0), int(x.get("fillId") or 0)
                xf.append(dict(b=fonts[fo] if fo < len(fonts) else False, bg=fill_list[fi] if fi < len(fill_list) else None,
                               code=custom.get(fid) or _BUILTIN_FMT.get(int(fid), "")))
        ws = ET.fromstring(get(sheet_path))

    def yes(v):
        return v in ("1", "true")

    cells, fmt, widths, heights, shared_f, skipped = [], [], {}, {}, {}, 0
    for col in ws.iter(NS + "col"):
        w = float(col.get("width") or 0)
        if not w or not yes(col.get("customWidth")):
            continue
        for c in range(int(col.get("min")), min(int(col.get("max")), COLS) + 1):
            widths[c - 1] = int(round(w * 7 + 5))
    for row in ws.iter(NS + "row"):
        rn = int(row.get("r")) - 1
        ht = float(row.get("ht") or 0)
        if yes(row.get("customHeight")) and ht and rn < ROWS:
            heights[rn] = int(round(ht / 0.75))
        for c in row.findall(NS + "c"):
            p = parse_ref(c.get("r") or "")
            if p is None:
                if "".join(c.itertext()).strip():
                    skipped += 1
                continue
            r, cc = p
            style = xf[int(c.get("s") or 0)] if int(c.get("s") or 0) < len(xf) else dict(b=False, bg=None, code="")
            t = c.get("t") or "n"
            f_el, v_el = c.find(NS + "f"), c.find(NS + "v")
            raw, pct = "", False
            if f_el is not None:
                ftext = f_el.text or ""
                si = f_el.get("si")
                if f_el.get("t") == "shared" and si is not None:
                    if ftext:
                        shared_f[si] = (ftext, r, cc)
                    elif si in shared_f:
                        m_text, mr, mc = shared_f[si]
                        ftext = shift_formula("=" + m_text, r - mr, cc - mc)[1:]
                if ftext:
                    raw = "=" + ftext.replace("_xlfn.", "").replace("_xlws.", "")
                if "%" in style["code"]:
                    pct = True
            if not raw:
                v = v_el.text if v_el is not None and v_el.text is not None else ""
                if t == "s":
                    raw = shared[int(v)] if v.isdigit() and int(v) < len(shared) else ""
                elif t == "inlineStr":
                    raw = "".join(x.text or "" for x in c.iter(NS + "t"))
                elif t in ("str", "e"):
                    raw = v
                elif t == "b":
                    raw = "TRUE" if v == "1" else "FALSE"
                elif v != "":
                    n = float(v)
                    code = style["code"]
                    if "%" in code:
                        raw = show_number(round(n * 100, 9)) + "%"
                    elif _is_date_fmt(code):
                        raw = _serial_text(n, code)
                    else:
                        m = re.search(r'(["\']?)([£$€])\1', code)
                        if m:
                            raw = ("-" if n < 0 else "") + m.group(2) + "{:,.2f}".format(abs(n))
                        else:
                            raw = show_number(n)
            if raw:
                cells.append((r, cc, raw))
            f = {k: True for k, on in (("b", style["b"]), ("pct", pct)) if on}
            if style["bg"]:
                f["bg"] = style["bg"]
            if f:
                fmt.append((r, cc, f))
    return dict(cells=cells, fmt=fmt, widths=widths, heights=heights, name=name, skipped=skipped)


def read_csv_text(text):
    import csv
    import io
    text = text.lstrip("﻿")
    first = text.split("\n", 1)[0]
    sep = "\t" if first.count("\t") > max(first.count(","), first.count(";")) else (";" if first.count(";") > first.count(",") else ",")
    cells, skipped = [], 0
    for i, row in enumerate(csv.reader(io.StringIO(text), delimiter=sep)):
        for j, v in enumerate(row):
            if not v.strip():
                continue
            if i >= ROWS or j >= COLS:
                skipped += 1
                continue
            cells.append((i, j, v.strip()))
    return dict(cells=cells, fmt=[], widths={}, heights={}, name="", skipped=skipped)


# ------------------------------------------------------------------ the grid
POINT_AFTER = set("=+-*/^(,;:")


def can_point(text, cursor):
    """While typing a formula, may a click on a cell put its name in? (after = + - * / ( and so on)"""
    before = text[:cursor].rstrip()
    if not before or before[-1] not in POINT_AFTER:
        return False
    if text.startswith("="):
        return True
    # without =: 40+ then a click puts the cell in, as long as what is there so far is the start of a sum
    opened = max(0, before.count("(") - before.count(")"))
    return before[-1] in "+-*/^(" and formula_body(before + "1" + ")" * opened) is not None


def op_icon(op, size=32):
    """The signs x / + - drawn in white (1.7.1)."""
    px = QPixmap(size, size)
    px.fill(Qt.GlobalColor.transparent)
    p = QPainter(px)
    p.setRenderHint(QPainter.RenderHint.Antialiasing)
    pen = QPen(QColor("#ffffff"), size * 0.13)
    pen.setCapStyle(Qt.PenCapStyle.RoundCap)
    p.setPen(pen)
    k = size / 24.0
    if op == "\u00d7":
        p.drawLine(int(6.5 * k), int(6.5 * k), int(17.5 * k), int(17.5 * k))
        p.drawLine(int(17.5 * k), int(6.5 * k), int(6.5 * k), int(17.5 * k))
    else:
        p.drawLine(int(5 * k), int(12 * k), int(19 * k), int(12 * k))
    if op == "+":
        p.drawLine(int(12 * k), int(5 * k), int(12 * k), int(19 * k))
    if op == "\u00f7":
        p.setPen(Qt.PenStyle.NoPen)
        p.setBrush(QColor("#ffffff"))
        r = 1.9 * k
        for cy in (6.2, 17.8):
            p.drawEllipse(QPointF(12 * k, cy * k), r, r)
    p.end()
    return px


class CellDelegate(QStyledItemDelegate):
    def __init__(self, win):
        super().__init__(win)
        self.win = win
        self.editor = None

    def createEditor(self, parent, option, index):
        ed = QLineEdit(parent)
        ed.setObjectName("celledit")
        ed.textEdited.connect(self.win.editor_typed)
        self.editor = ed
        ed.destroyed.connect(lambda *_: setattr(self, "editor", None) if self.editor is ed else None)
        return ed

    def setEditorData(self, ed, index):
        if not ed.text() or not self.win.typing_started:
            ed.setText(self.win.sheet.raw.get((index.row(), index.column()), ""))
        self.win.typing_started = False

    def setModelData(self, ed, model, index):
        self.win.commit(index.row(), index.column(), ed.text())

    def eventFilter(self, ed, e):
        # a click on a cell while a formula wants a cell name: keep the editor open
        if e.type() == QEvent.Type.FocusOut and isinstance(ed, QLineEdit) and self.win.pointing_from(ed):
            return True
        if e.type() == QEvent.Type.FocusOut and isinstance(ed, QLineEdit) and self.win.suggest \
                and self.win.suggest["ed"] is ed:
            return True                         # a click on a suggestion: keep the typing until it is taken
        if e.type() == QEvent.Type.KeyPress and isinstance(ed, QLineEdit):
            k = e.key()
            if k in (Qt.Key.Key_Return, Qt.Key.Key_Enter) and self.win.suggest and self.win.suggest["sel"] >= 0:
                self.win.accept_suggest(True)
                return True
            if k in (Qt.Key.Key_Down, Qt.Key.Key_Up) and self.win.suggest:
                self.win.move_suggest(1 if k == Qt.Key.Key_Down else -1)
                return True
            if k == Qt.Key.Key_Escape and self.win.suggest:
                self.win.hide_suggest()
                return True
            if k in (Qt.Key.Key_Return, Qt.Key.Key_Enter):
                self.commitData.emit(ed)
                self.closeEditor.emit(ed, QStyledItemDelegate.EndEditHint.NoHint)
                self.win.move_by(-1 if e.modifiers() & Qt.KeyboardModifier.ShiftModifier else 1, 0)
                return True
            if k == Qt.Key.Key_Tab or k == Qt.Key.Key_Backtab:
                self.commitData.emit(ed)
                self.closeEditor.emit(ed, QStyledItemDelegate.EndEditHint.NoHint)
                self.win.move_by(0, -1 if k == Qt.Key.Key_Backtab else 1)
                return True
            if k == Qt.Key.Key_Escape:
                self.win.point = None
                self.closeEditor.emit(ed, QStyledItemDelegate.EndEditHint.RevertModelCache)
                self.win.table.setFocus()
                return True
        return super().eventFilter(ed, e)

    def paint(self, p, opt, index):
        super().paint(p, opt, index)
        t = self.win.table
        if (index.row(), index.column()) in getattr(self.win, "find_set", ()):     # 1.8.1: Find's matches, in amber
            p.save()
            p.setPen(QPen(QColor("#E0A800"), 2))
            p.drawRect(opt.rect.adjusted(2, 2, -2, -2) if index == t.currentIndex() else opt.rect.adjusted(1, 1, -1, -1))
            p.restore()
        if index == t.currentIndex():
            p.save()
            p.setPen(QPen(QColor(self.win.c["bluedark"]), 2))
            p.drawRect(opt.rect.adjusted(1, 1, -1, -1))
            p.restore()


class Grid(QTableWidget):
    def __init__(self, win):
        super().__init__(ROWS, COLS)
        self.win = win
        self.drag_from = None

    def mousePressEvent(self, e):
        idx = self.indexAt(e.position().toPoint())
        if idx.isValid() and e.button() == Qt.MouseButton.LeftButton and self.win.point_at(idx.row(), idx.column()):
            self.drag_from = (idx.row(), idx.column())
            return
        self.drag_from = None
        super().mousePressEvent(e)

    def mouseMoveEvent(self, e):
        if self.drag_from is not None:
            idx = self.indexAt(e.position().toPoint())
            if idx.isValid():
                self.win.point_drag(self.drag_from, (idx.row(), idx.column()))
            return
        super().mouseMoveEvent(e)

    def mouseReleaseEvent(self, e):
        if self.drag_from is not None:
            self.drag_from = None
            self.win.point_back()
            return
        super().mouseReleaseEvent(e)

    def keyPressEvent(self, e):
        k, mods = e.key(), e.modifiers()
        if k in (Qt.Key.Key_Delete, Qt.Key.Key_Backspace) and not mods:
            self.win.clear_selected()
            return
        if k in (Qt.Key.Key_Return, Qt.Key.Key_Enter) and self.state() != QAbstractItemView.State.EditingState:
            self.win.move_by(-1 if mods & Qt.KeyboardModifier.ShiftModifier else 1, 0)
            return
        if k == Qt.Key.Key_F2:
            self.win.typing_started = False
            self.edit(self.currentIndex())
            return
        text = e.text()
        if text and text.isprintable() and not (mods & (Qt.KeyboardModifier.ControlModifier | Qt.KeyboardModifier.AltModifier)):
            # typing replaces the cell, as in any spreadsheet
            self.win.typing_started = True
            self.edit(self.currentIndex())
            ed = self.win.delegate.editor
            if ed is not None:
                ed.setText(text)
                self.win.editor_typed(text)
            return
        super().keyPressEvent(e)


class Window(QMainWindow):
    def __init__(self, fresh=False):
        super().__init__()
        self.fresh = fresh              # 1.8.3: a new window (Ctrl+N): a list of its own, not the other window's
        self.setWindowTitle(APP_NAME)
        self.sheet = Sheet()
        self.undo_stack, self.redo_stack = [], []
        self.typing_started = False
        self.point = None            # while pointing at cells for a formula: (line edit, start, length)
        self.loading = True
        self.dark = False
        self.fmt = {}                # (r, c) -> {"b": True, "bg": "yellow"}  1.4.0
        self.c = dict(LOOKS["light"])

        central = QWidget()
        lay = QVBoxLayout(central)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(0)

        # the bar: where you are, fx Σ =, and the formula line
        bar = QWidget()
        bar.setObjectName("bar")
        bl = QHBoxLayout(bar)
        bl.setContentsMargins(6, 5, 6, 5)
        bl.setSpacing(4)
        self.namebox = QComboBox()
        self.namebox.setObjectName("namebox")
        self.namebox.setEditable(True)
        self.namebox.setInsertPolicy(QComboBox.InsertPolicy.NoInsert)
        self.namebox.setMinimumWidth(54)     # 1.2.0: narrower window allowed
        self.namebox.setMaximumWidth(120)
        self.namebox.lineEdit().returnPressed.connect(self.go_to_name)
        self.namebox.setToolTip("Where you are. Type a cell or range (B4, A1:D27) and press Enter to go there")
        bl.addWidget(self.namebox)

        def tool(text, tip, slot=None, name="tool"):
            b = QToolButton()
            b.setObjectName(name)
            b.setText(text)
            b.setToolTip(tip)
            b.setAutoRaise(True)
            if slot:
                b.clicked.connect(slot)
            bl.addWidget(b)
            return b

        sep = QLabel()
        sep.setObjectName("sep")
        sep.setFixedWidth(1)
        bl.addWidget(sep)
        self.sep = sep
        self.b_fx = tool("𝑓x", "Put a function in (SUM, AVERAGE, MIN, MAX, COUNT, ROUND, ABS)", name="fx")
        fm = QMenu(self.b_fx)
        for f, tip in (("SUM", "add up"), ("AVERAGE", "the average"), ("MIN", "the smallest"),
                       ("MAX", "the largest"), ("COUNT", "how many numbers"), ("ROUND", "round: ROUND(A1; 2)"),
                       ("ABS", "without the minus sign")):
            fm.addAction("%s  –  %s" % (f, tip), lambda f=f: self.insert_function(f))
        self.b_fx.setMenu(fm)
        self.b_fx.setPopupMode(QToolButton.ToolButtonPopupMode.InstantPopup)
        self.b_pct = tool("%", "Percentage: choose A1 then B1 and click % for A1 as a percentage of B1; "
                               "or click % while typing a sum, or on a number", self.percent_button, "pct")
        self.b_sum = tool("Σ", "Add up (Alt+=): the numbers above, or to the left; "
                                    "with several cells chosen, their total goes below them", self.auto_sum, "sigma")
        self.b_eq = tool("=", "Start a formula (then click cells, or type A1+B1)", self.start_formula, "eq")
        self.b_bold = tool("B", "Bold (Ctrl+B)", self.toggle_bold, "bold")
        self.b_bold.setCheckable(True)
        self.b_shade = tool("\u25a7", "Shade the chosen cells", name="shade")
        sm = QMenu(self.b_shade)
        for key, name, light, dark in SHADES:
            px = QPixmap(16, 16)
            px.fill(QColor(light))
            sm.addAction(QIcon(px), name, lambda k=key: self.set_shade(k))
        sm.addSeparator()
        sm.addAction("No Shade", lambda: self.set_shade(None))
        self.b_shade.setMenu(sm)
        self.b_shade.setPopupMode(QToolButton.ToolButtonPopupMode.InstantPopup)
        self.formula = QLineEdit()
        self.formula.setObjectName("formula")
        self.formula.setPlaceholderText("")
        self.formula.returnPressed.connect(self.formula_done)
        self.formula.textEdited.connect(self.formula_typed)
        self.formula.installEventFilter(self)
        self.formula.setMinimumWidth(40)
        bl.addWidget(self.formula, 1)
        self.bar_layout = bl
        self.b_pin = tool("\U0001F4CC", "Keep on top of other windows (Ctrl+T)", self.toggle_on_top, "pin")
        self.b_pin.setCheckable(True)
        self.b_more = tool("⋮", "More", name="more")
        mm = QMenu(self.b_more)
        a = mm.addAction("New Window", self.new_window)             # 1.8.3
        a.setShortcut(QKeySequence("Ctrl+N"))
        a = mm.addAction("Lists\u2026 (open, new, rename, delete)", self.lists_dialog)
        a.setShortcut(QKeySequence("Ctrl+O"))
        # 1.8.2: Save writes over the list's own file; Save As picks a new one (which then is the list's file)
        self.a_save = mm.addAction("Save", self.save_to_file)
        self.a_save.setShortcut(QKeySequence("Ctrl+S"))
        a = mm.addAction("Save As\u2026 (to a new file: XLSX or CSV)", self.save_as_file)
        a.setShortcut(QKeySequence("Ctrl+Shift+S"))
        mm.addAction("Open a File\u2026 (XLSX or CSV)", self.open_file)
        mm.addAction("Save a CSV Copy\u2026 (what the cells show)", self.save_csv)
        mm.addAction("Duplicate List\u2026", self.duplicate_list)
        mm.aboutToShow.connect(self.name_save_action)
        a = mm.addAction("Print\u2026 (printer or PDF)", self.print_list)
        a.setShortcut(QKeySequence("Ctrl+P"))
        a = mm.addAction("Find\u2026", self.open_find)
        a.setShortcut(QKeySequence("Ctrl+F"))
        mm.addSeparator()
        self.a_undo = mm.addAction("Undo", self.undo)
        self.a_undo.setShortcut(QKeySequence.StandardKey.Undo)
        self.a_redo = mm.addAction("Redo", self.redo)
        self.a_redo.setShortcuts([QKeySequence("Ctrl+Y"), QKeySequence("Ctrl+Shift+Z")])
        mm.addSeparator()
        a = mm.addAction("Fill Down (copy the top cell to the rest)", self.fill_down)
        a.setShortcut(QKeySequence("Ctrl+D"))
        a = mm.addAction("Fill Right", self.fill_right)
        a.setShortcut(QKeySequence("Ctrl+R"))
        mm.addSeparator()
        a = mm.addAction("Clear Chosen Cells", self.clear_selected)
        a.setShortcut(QKeySequence("Delete"))
        a.setShortcutContext(Qt.ShortcutContext.WidgetShortcut)
        mm.addAction("Clear Bold and Shade", self.clear_formatting)
        mm.addAction("Clear All\u2026", self.clear_all)
        mm.addSeparator()
        self.a_dark = mm.addAction("Dark Mode", self.toggle_dark)
        self.a_dark.setCheckable(True)
        self.a_dark.setShortcut(QKeySequence("Ctrl+Shift+D"))
        mm.addAction("Larger Text", lambda: self.text_size(1))
        mm.addAction("Smaller Text", lambda: self.text_size(-1))
        mm.addSeparator()
        mm.addAction("How to Use It", self.show_help)
        for act in mm.actions():
            if not act.isSeparator() and not act.shortcut().isEmpty():
                self.addAction(act)
        self.b_more.setMenu(mm)
        self.b_more.setPopupMode(QToolButton.ToolButtonPopupMode.InstantPopup)
        lay.addWidget(bar)
        # 1.2.0: in a narrow window the formula line goes on its own row under the buttons
        self.bar2 = QWidget()
        self.bar2.setObjectName("bar2")
        self.bar2_layout = QHBoxLayout(self.bar2)
        self.bar2_layout.setContentsMargins(6, 0, 6, 5)
        self.bar2.hide()
        lay.addWidget(self.bar2)
        # 1.8.1: Find (Ctrl+F): a line under the bar
        self.findbar = QWidget()
        self.findbar.setObjectName("bar2")
        fl = QHBoxLayout(self.findbar)
        fl.setContentsMargins(6, 0, 6, 5)
        fl.setSpacing(4)
        self.findtext = QLineEdit()
        self.findtext.setObjectName("formula")
        self.findtext.setPlaceholderText("Find")
        self.findtext.setClearButtonEnabled(True)
        self.findtext.textChanged.connect(lambda *_: self.run_find(True))
        self.findtext.returnPressed.connect(lambda: self.find_step(-1 if QApplication.keyboardModifiers() & Qt.KeyboardModifier.ShiftModifier else 1))
        self.findtext.installEventFilter(self)
        self.findcount = QLabel("")
        self.findcount.setMinimumWidth(52)
        self.findcount.setAlignment(Qt.AlignmentFlag.AlignCenter)
        fl.addWidget(self.findtext, 1)
        fl.addWidget(self.findcount)
        # 1.8.4: Filter: a drop-down of the names in the left column (Amazon (6)...); one chosen: only its rows (and
        # the heading row) shown, printed and totalled. Or the rows with what's typed in Find.
        win = self

        class FilterBox(QComboBox):
            def showPopup(self):
                win.fill_filter_box()                   # the names as they are now
                super().showPopup()
        self.filter_box = FilterBox()
        self.filter_box.setObjectName("filterbox")
        self.filter_box.setToolTip("Filter: show only the rows of one name in the left column (or with what's typed "
                                   "in Find); Print then prints just those, with their total (Ctrl+Shift+F)")
        self.filter_box.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.filter_box.setSizeAdjustPolicy(QComboBox.SizeAdjustPolicy.AdjustToMinimumContentsLengthWithIcon)
        self.filter_box.setMinimumContentsLength(7)
        self.filter_box.addItem("All rows", None)
        self.filter_box.activated.connect(self.filter_chosen)
        self.filter_mode = None                         # None, "find", or ("name", column, name in small letters, name)
        fl.addWidget(self.filter_box)
        for text, tip, fn in (("\u2191", "Previous (Shift+Enter)", lambda: self.find_step(-1)),
                              ("\u2193", "Next (Enter)", lambda: self.find_step(1)),
                              ("\u2715", "Close (Esc)", self.close_find)):
            b = QToolButton()
            b.setText(text)
            b.setToolTip(tip)
            b.setAutoRaise(True)
            b.setFocusPolicy(Qt.FocusPolicy.NoFocus)
            b.clicked.connect(fn)
            fl.addWidget(b)
        self.findbar.hide()
        self.find_hits, self.find_set, self.find_at = [], set(), -1
        lay.addWidget(self.findbar)

        self.table = Grid(self)
        self.table.setObjectName("grid")
        self.delegate = CellDelegate(self)
        self.table.setItemDelegate(self.delegate)
        self.table.setHorizontalHeaderLabels([col_name(c) for c in range(COLS)])
        self.table.setVerticalHeaderLabels([str(r + 1) for r in range(ROWS)])
        self.table.setEditTriggers(QAbstractItemView.EditTrigger.DoubleClicked
                                   | QAbstractItemView.EditTrigger.EditKeyPressed)
        self.table.horizontalHeader().setHighlightSections(True)
        self.table.verticalHeader().setHighlightSections(True)
        self.table.horizontalHeader().setDefaultAlignment(Qt.AlignmentFlag.AlignCenter)
        self.table.verticalHeader().setDefaultAlignment(Qt.AlignmentFlag.AlignCenter)
        self.table.horizontalHeader().setMinimumSectionSize(30)
        self.table.horizontalHeader().setDefaultSectionSize(96)
        # adjustable columns and rows: drag the line between two letters (or numbers); double-click it to fit;
        # right-click the letters or numbers for a set width, fit, or the standard size
        for hdr in (self.table.horizontalHeader(), self.table.verticalHeader()):
            hdr.setSectionResizeMode(QHeaderView.ResizeMode.Interactive)
            hdr.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.table.verticalHeader().setMinimumSectionSize(14)
        self.table.horizontalHeader().customContextMenuRequested.connect(lambda pos: self.header_menu(True, pos))
        self.table.verticalHeader().customContextMenuRequested.connect(lambda pos: self.header_menu(False, pos))
        self.table.verticalHeader().sectionResized.connect(self.row_resized)
        self.heights = {}                 # rows given their own height
        self.table.setCornerButtonEnabled(True)
        self.table.itemSelectionChanged.connect(self.selection_moved)
        # 1.5.0: = under a column of numbers offers their SUM, as a button under the cell
        self.suggest = None
        self.suggest_box = QWidget(self.table.viewport())
        self.suggest_box.setObjectName("suggestbox")
        self.suggest_box.setAttribute(Qt.WidgetAttribute.WA_StyledBackground, True)
        sl = QVBoxLayout(self.suggest_box)
        sl.setContentsMargins(3, 3, 3, 3)
        sl.setSpacing(2)
        self.suggest_box.hide()
        self.table.currentCellChanged.connect(lambda *_: self.selection_moved())
        self.table.currentCellChanged.connect(self.remember_anchor)
        self.table.horizontalHeader().sectionResized.connect(lambda *_: self.save_soon())
        lay.addWidget(self.table, 1)

        # 1.7.0: the quick signs at the bottom: x / + - (shown as × ÷ + −)
        opbar = QWidget()
        opbar.setObjectName("opbar")
        ol = QHBoxLayout(opbar)
        ol.setContentsMargins(8, 6, 8, 3)
        ol.setSpacing(6)
        self.b_list = QPushButton("\u25a4 My List \u25be")        # 1.8.0: the list's name; click: the Lists menu
        self.b_list.setObjectName("listchip")
        self.b_list.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.b_list.setToolTip("Lists: open another, make a new one, save, rename, delete (Ctrl+O)")
        self.b_list.setSizePolicy(QSizePolicy.Policy.Ignored, QSizePolicy.Policy.Fixed)
        self.b_list.setMinimumWidth(44)
        self.b_list.clicked.connect(self.lists_dialog)
        ol.addWidget(self.b_list, 2)
        for sign, op, tip in (("\u00d7", "\u00d7", "Times (also x or *)"), ("\u00f7", "\u00f7", "Divided by (also /)"),
                              ("+", "+", "Plus"), ("\u2212", "-", "Minus")):
            b = QPushButton()
            b.setIcon(QIcon(op_icon(op)))          # 1.7.1: drawn, so ÷ keeps its dots at any size
            b.setIconSize(QSize(16, 16))
            b.setObjectName("op")
            b.setToolTip(tip)
            b.setFocusPolicy(Qt.FocusPolicy.NoFocus)
            b.setCursor(Qt.CursorShape.PointingHandCursor)
            b.setMinimumWidth(30)
            b.clicked.connect(lambda _=False, op=op: self.insert_op(op))
            ol.addWidget(b, 1)
        lay.addWidget(opbar)
        self.status = QLabel()
        self.status.setSizePolicy(QSizePolicy.Policy.Ignored, QSizePolicy.Policy.Preferred)   # long hints don't hold the window wide
        self.status.setObjectName("status")
        lay.addWidget(self.status)
        self.setCentralWidget(central)

        for keys, slot in (("Ctrl+T", self.toggle_on_top), ("Ctrl+B", self.toggle_bold), ("Alt+=", self.auto_sum), ("Ctrl+C", self.copy),
                           ("Ctrl+X", self.cut), ("Ctrl+V", self.paste), ("Ctrl+=", lambda: self.text_size(1)),
                           ("Ctrl++", lambda: self.text_size(1)), ("Ctrl+-", lambda: self.text_size(-1)),
                           ("Ctrl+L", self.focus_namebox), ("F1", self.show_help),
                           ("F3", lambda: self.open_find() if not self.findbar.isVisible() else self.find_step(1)),
                           ("Shift+F3", lambda: self.find_step(-1)),
                           ("Ctrl+Shift+F", self.filter_key)):
            sc = QShortcut(QKeySequence(keys), self)
            sc.activated.connect(slot)

        self.saver = QTimer(self)
        self.saver.setSingleShot(True)
        self.saver.setInterval(400)
        self.saver.timeout.connect(self.save)
        self.pt = 11.0
        self.list = {"id": "", "name": "My List"}
        self.load()
        if self.fresh:
            self.start_fresh()
        self.loading = False
        self.apply_style()
        self.selection_moved()

    # ---------------------------------------------------------------- look
    def apply_style(self):
        f = self.table.font()
        f.setPointSizeF(self.pt)
        self.table.setFont(f)
        rowh = int(self.pt * 2.35)
        self.applying = True
        self.table.verticalHeader().setDefaultSectionSize(rowh)
        for r, h in self.heights.items():
            self.table.setRowHeight(r, h)
        self.applying = False
        self.table.verticalHeader().setMinimumWidth(int(self.pt * 3.2))
        c = dict(LOOKS["dark" if self.dark else "light"], pt=self.pt, big=self.pt + 3, small=max(8, self.pt - 1.5))
        self.c = c
        app = QApplication.instance()
        pal = QPalette()
        for role, key in ((QPalette.ColorRole.Window, "ui"), (QPalette.ColorRole.WindowText, "ink"),
                          (QPalette.ColorRole.Base, "cell"), (QPalette.ColorRole.AlternateBase, "head"),
                          (QPalette.ColorRole.Text, "ink"), (QPalette.ColorRole.Button, "ui"),
                          (QPalette.ColorRole.ButtonText, "ink"), (QPalette.ColorRole.Highlight, "blue"),
                          (QPalette.ColorRole.HighlightedText, "white"), (QPalette.ColorRole.ToolTipBase, "ui"),
                          (QPalette.ColorRole.ToolTipText, "ink"), (QPalette.ColorRole.PlaceholderText, "muted")):
            pal.setColor(role, QColor(c[key]))
        app.setPalette(pal)
        self.setStyleSheet("""
QMainWindow, #bar, #bar2 { background: %(ui)s; }
#bar { border-bottom: none; }
QComboBox#namebox { background: %(cell)s; border: 1px solid %(field)s; border-radius: 4px; padding: 3px 6px;
  font-size: %(pt)gpt; color: %(ink)s; }
QLineEdit#formula { background: %(cell)s; border: 1px solid %(field)s; border-radius: 4px; padding: 3px 6px;
  font-size: %(pt)gpt; color: %(ink)s; }
QLineEdit#formula:focus, QComboBox#namebox:focus { border: 1px solid %(blue)s; }
QLabel#sep { background: %(line)s; margin: 3px 3px; }
QToolButton { color: %(tool)s; font-size: %(big)gpt; font-weight: 700; padding: 1px 5px; border-radius: 4px; }
QToolButton:hover { background: %(hover)s; }
QToolButton#pin:checked, QToolButton#bold:checked { background: %(sel)s; }
QComboBox#filterbox { font-size: %(pt)gpt; }
QToolButton#bold { font-family: serif; }
QToolButton::menu-indicator { width: 0; image: none; }
QTableWidget#grid { background: %(cell)s; gridline-color: %(grid)s; color: %(ink)s; border: none;
  border-top: 1px solid %(line)s;
  selection-background-color: %(sel)s; selection-color: %(ink)s; }
QTableWidget#grid QLineEdit#celledit { border: 2px solid %(bluedark)s; padding: 0 3px; background: %(cell)s;
  color: %(ink)s; selection-background-color: %(blue)s; }
QHeaderView::section { background: %(head)s; color: %(headtext)s; border: none; border-right: 1px solid %(grid)s;
  border-bottom: 1px solid %(grid)s; padding: 0 4px; font-size: %(pt)gpt; }
QHeaderView::section:checked { background: %(blue)s; color: #fff; font-weight: 700;
  border-right: 1px solid %(bluedark)s; border-bottom: 1px solid %(bluedark)s; }
QTableCornerButton::section { background: %(head)s; border: none; border-right: 1px solid %(grid)s;
  border-bottom: 1px solid %(grid)s; }
QLabel#status { background: %(ui)s; color: %(muted)s; border-top: 1px solid %(line)s; padding: 3px 8px;
  font-size: %(small)gpt; }
QMenu { background: %(ui)s; color: %(ink)s; border: 1px solid %(line)s; }
#opbar { background: %(ui)s; }
QPushButton#listchip { text-align: left; color: %(ink)s; background: %(cell)s; border: 1px solid %(field)s;
  border-radius: 11px; padding: 3px 10px; font-weight: 600; min-height: 18px; }
QPushButton#op { color: #fff; font-size: %(pt)gpt; font-weight: 700; min-height: 22px; max-width: 60px; border: none;
  border-radius: 7px; border-bottom: 2px solid #1d5aa3; background: qlineargradient(x1:0, y1:0, x2:0, y2:1, stop:0 #4b95ec, stop:1 #2a6fc0); }
QPushButton#op:pressed { border-bottom: 1px solid #1d5aa3; margin-top: 2px; }
#suggestbox { background: %(ui)s; border: 1px solid %(line)s; border-radius: 8px; }
#suggestbox QPushButton { text-align: left; color: %(ink)s; background: transparent; border: none; border-radius: 6px;
  padding: 4px 10px; font-size: %(pt)gpt; }
#suggestbox QPushButton:hover { background: %(hover)s; }
#suggestbox QPushButton#sg_on { background: %(blue)s; color: #fff; }
QMenu::item:selected { background: %(blue)s; color: #fff; }
QMenu::separator { height: 1px; background: %(line)s; margin: 4px 6px; }
""" % c)
        if hasattr(self, "a_dark"):
            self.a_dark.setChecked(self.dark)
        if not self.loading:
            self.refresh_cells()
            self.table.viewport().update()

    # ---------------------------------------------------------------- column widths and row heights
    def row_resized(self, r, old, new):
        if getattr(self, "applying", False) or self.loading:
            return
        if new == self.table.verticalHeader().defaultSectionSize():
            self.heights.pop(r, None)
        else:
            self.heights[r] = new
        self.save_soon()

    def header_menu(self, cols, pos):
        hdr = self.table.horizontalHeader() if cols else self.table.verticalHeader()
        at = hdr.logicalIndexAt(pos)
        if at < 0:
            return
        r1, c1, r2, c2 = self.chosen()
        lo, hi = (c1, c2) if cols else (r1, r2)
        if not lo <= at <= hi:                      # right-clicked outside the chosen ones: just this one
            lo = hi = at
            if cols:
                self.table.selectColumn(at)
            else:
                self.table.selectRow(at)
        which = (col_name(lo) if lo == hi else "%s\u2013%s" % (col_name(lo), col_name(hi))) if cols else \
                (str(lo + 1) if lo == hi else "%d\u2013%d" % (lo + 1, hi + 1))
        m = QMenu(self)
        if cols:
            m.addAction("Column Width\u2026 (%s)" % which, lambda: self.ask_size(True, lo, hi))
            m.addAction("Fit to Contents", lambda: self.fit(True, lo, hi))
            m.addAction("Standard Width", lambda: self.standard(True, lo, hi))
        else:
            m.addAction("Row Height\u2026 (%s)" % which, lambda: self.ask_size(False, lo, hi))
            m.addAction("Fit to Contents", lambda: self.fit(False, lo, hi))
            m.addAction("Standard Height", lambda: self.standard(False, lo, hi))
        m.addSeparator()
        m.addAction("All Columns Standard Width" if cols else "All Rows Standard Height",
                    lambda: self.standard(cols, 0, (COLS if cols else ROWS) - 1))
        m.exec(hdr.mapToGlobal(pos))

    def ask_size(self, cols, lo, hi):
        now = self.table.columnWidth(lo) if cols else self.table.rowHeight(lo)
        v, ok = QInputDialog.getInt(self, "Column Width" if cols else "Row Height",
                                    "Width in pixels:" if cols else "Height in pixels:", now, 20 if cols else 14, 1200, 1)
        if ok:
            for i in range(lo, hi + 1):
                (self.table.setColumnWidth if cols else self.table.setRowHeight)(i, v)
            self.save_soon()

    def fit(self, cols, lo, hi):
        for i in range(lo, hi + 1):
            if cols:
                self.table.resizeColumnToContents(i)
                self.table.setColumnWidth(i, max(40, self.table.columnWidth(i) + 6))
            else:
                self.table.resizeRowToContents(i)
        self.save_soon()

    def standard(self, cols, lo, hi):
        for i in range(lo, hi + 1):
            if cols:
                self.table.setColumnWidth(i, 96)
            else:
                self.table.setRowHeight(i, self.table.verticalHeader().defaultSectionSize())
        self.save_soon()

    def toggle_dark(self, on=None):
        self.dark = (not self.dark) if not isinstance(on, bool) else on
        self.apply_style()
        self.save_soon()

    def text_size(self, step):
        self.pt = max(8.0, min(20.0, self.pt + step))
        self.apply_style()
        self.save_soon()

    # ---------------------------------------------------------------- showing the cells
    def refresh_cells(self, cells=None):
        """Show what every entry comes to (formulas worked out again)."""
        self.sheet.cache.clear()
        keys = set(self.sheet.raw) | set(self.fmt)
        if cells:
            keys |= set(cells)
        for (r, c) in keys:
            text, isnum, err = self.sheet.shown(r, c)
            it = self.table.item(r, c)
            f = self.fmt.get((r, c), {})
            if it is None:
                if not text and not f:
                    continue
                it = QTableWidgetItem()
                it.setFlags(it.flags() | Qt.ItemFlag.ItemIsEditable)
                self.table.setItem(r, c, it)
            if f.get("pct") and isnum:              # 1.8.0: shown as a percentage
                try:
                    v = self.sheet.value(r, c)
                    if isinstance(v, (int, float)):
                        text = show_percent(v)
                except CalcError:
                    pass
            it.setText(text)
            it.setTextAlignment((Qt.AlignmentFlag.AlignRight if isnum or err else Qt.AlignmentFlag.AlignLeft)
                                | Qt.AlignmentFlag.AlignVCenter)
            it.setForeground(QColor(self.c["err"] if err else self.c["ink"]))
            font = QFont(self.table.font())
            font.setBold(bool(f.get("b")))
            it.setFont(font)
            bg = SHADE.get(f.get("bg"))
            it.setBackground(QColor(bg[1 if self.dark else 0]) if bg else QBrush())
            raw = self.sheet.raw.get((r, c), "")
            it.setToolTip(raw if formula_body(raw) is not None else "")

    def commit(self, r, c, text, record=True):
        self.point = None
        self.hide_suggest()
        # now/today -> the date as words; addcol -> =SUM(...); ( closed
        text = command_text(text) or command_formula(self.sheet, r, c, text) or complete_brackets(text)
        old = self.sheet.raw.get((r, c), "")
        if text == old:
            return
        if record:
            self.undo_stack.append({(r, c): old})
            self.redo_stack.clear()
        self.sheet.set(r, c, text)
        self.refresh_cells([(r, c)])
        self.selection_moved()
        self.save_soon()

    def set_many(self, changes):
        """{(r, c): text} as one step (one Undo)."""
        before = {}
        for (r, c), text in changes.items():
            old = self.sheet.raw.get((r, c), "")
            if old != text:
                before[(r, c)] = old
                self.sheet.set(r, c, text)
        if before:
            self.undo_stack.append(before)
            self.redo_stack.clear()
            self.refresh_cells(list(before))
            self.selection_moved()
            self.save_soon()

    def undo(self):
        self.swap(self.undo_stack, self.redo_stack)

    def redo(self):
        self.swap(self.redo_stack, self.undo_stack)

    def swap(self, src, dst):
        if not src:
            return
        step = src.pop()
        back = {}
        cells = []
        for key, val in step.items():
            if len(key) == 3:                       # ("f", r, c): bold and shade
                r, c = key[1], key[2]
                back[key] = dict(self.fmt.get((r, c), {}))
                if val:
                    self.fmt[(r, c)] = val
                else:
                    self.fmt.pop((r, c), None)
            else:
                r, c = key
                back[key] = self.sheet.raw.get(key, "")
                self.sheet.set(r, c, val)
            cells.append((r, c))
        dst.append(back)
        self.refresh_cells(cells)
        r, c = cells[0]
        self.table.setCurrentCell(r, c)
        self.selection_moved()
        self.save_soon()

    # ---------------------------------------------------------------- where you are
    def chosen(self):
        """The chosen area (r1, c1, r2, c2), or the current cell."""
        rs = self.table.selectedRanges()
        if rs:
            r1 = min(x.topRow() for x in rs)
            r2 = max(x.bottomRow() for x in rs)
            c1 = min(x.leftColumn() for x in rs)
            c2 = max(x.rightColumn() for x in rs)
            return r1, c1, r2, c2
        r, c = max(0, self.table.currentRow()), max(0, self.table.currentColumn())
        return r, c, r, c

    def chosen_cells(self):
        out = []
        for x in self.table.selectedRanges():
            for r in range(x.topRow(), x.bottomRow() + 1):
                for c in range(x.leftColumn(), x.rightColumn() + 1):
                    out.append((r, c))
        if not out and self.table.currentRow() >= 0:
            out.append((self.table.currentRow(), self.table.currentColumn()))
        return out

    def remember_anchor(self, *_):
        """Where the choosing of cells began (for % : A1 then B1)."""
        if not (QApplication.keyboardModifiers() & Qt.KeyboardModifier.ShiftModifier) and not self.table.selectedRanges()[1:] \
                and len(self.table.selectedIndexes()) <= 1:
            self.anchor_cell = (self.table.currentRow(), self.table.currentColumn())

    def selection_moved(self):
        if self.point is not None:
            return
        if self.suggest and self.table.state() != QAbstractItemView.State.EditingState and not self.formula.hasFocus():
            self.hide_suggest()
        r1, c1, r2, c2 = self.chosen()
        if (r1, c1) == (r2, c2):
            self.namebox.setEditText(ref_name(r1, c1))
        else:
            self.namebox.setEditText("%s:%s" % (ref_name(r1, c1), ref_name(r2, c2)))
        r, c = self.table.currentRow(), self.table.currentColumn()
        self.b_bold.setChecked(bool(self.fmt.get((r, c), {}).get("b")))
        if r >= 0 and not self.formula.hasFocus():
            self.formula.setText(self.sheet.raw.get((r, c), ""))
        # the sum, average and count of what is chosen, at the bottom
        vals = []
        for (rr, cc) in self.chosen_cells():
            if (rr, cc) in self.sheet.raw:
                try:
                    v = self.sheet.value(rr, cc)
                except CalcError:
                    continue
                if isinstance(v, (int, float)):
                    vals.append(v)
        if len(vals) >= 1 and len(self.chosen_cells()) > 1:
            self.status.setText("Sum: %s     Average: %s     Count: %d" % (
                show_number(round(sum(vals), 10)), show_number(round(sum(vals) / len(vals), 4)), len(vals)))
        elif len(vals) == 1:
            self.status.setText("Value: %s" % show_number(vals[0]))
        else:
            self.status.setText("Type a sum (40+50) or a formula:  A1+B1-C1    SUM(A1:A10)    SUM(B:B)")

    def move_by(self, dr, dc):
        r = max(0, min(ROWS - 1, self.table.currentRow() + dr))
        c = max(0, min(COLS - 1, self.table.currentColumn() + dc))
        self.table.setCurrentCell(r, c)
        self.table.setFocus()

    def go_to_name(self):
        a = parse_area(self.namebox.currentText())
        if a is None:
            self.selection_moved()
            return
        r1, c1, r2, c2 = a
        self.table.clearSelection()
        self.table.setCurrentCell(r1, c1)
        if (r1, c1) != (r2, c2):
            from PyQt6.QtWidgets import QTableWidgetSelectionRange
            self.table.setRangeSelected(QTableWidgetSelectionRange(r1, c1, r2, c2), True)
        self.table.setFocus()

    def focus_namebox(self):
        self.namebox.setFocus()
        self.namebox.lineEdit().selectAll()

    # ---------------------------------------------------------------- the formula line
    def formula_typed(self, text):
        self.point = None
        self.maybe_suggest(self.formula)

    def editor_typed(self, text):
        self.point = None
        if self.formula is not None and not self.formula.hasFocus():
            self.formula.setText(text)
        if self.delegate.editor is not None:
            self.maybe_suggest(self.delegate.editor)

    # ---------------------------------------------------------------- suggestions under the cell (1.5.0, 1.6.0)
    # = in an empty cell under a column of numbers: =SUM of them. A word as it is typed (addcol, avg row, max...):
    # the formulas it can stand for here, each with what it comes to. Click one; Enter takes the first only for = or
    # a whole word (so a label like "Maximum" is never turned into a sum); Down/Up choose; Esc puts them away.
    def maybe_suggest(self, ed):
        r, c = self.table.currentRow(), self.table.currentColumn()
        if r < 0:
            self.hide_suggest()
            return
        items, sel = [], -1
        if ed.text().strip() == "=" and not self.sheet.raw.get((r, c)):
            f = sum_suggestion(self.sheet, r, c)
            if f:
                items, sel = [dict(formula=f)], 0
        else:
            items = command_suggestions(self.sheet, r, c, ed.text())
            if items and items[0]["exact"]:
                sel = 0
        if not items:
            self.hide_suggest()
            return
        self.suggest = dict(ed=ed, items=items, r=r, c=c, sel=sel)
        self.render_suggest()

    def render_suggest(self):
        sg = self.suggest
        box, lay = self.suggest_box, self.suggest_box.layout()
        while lay.count():
            w = lay.takeAt(0).widget()
            if w is not None:
                w.hide()
                w.setParent(None)
                w.deleteLater()
        for i, it in enumerate(sg["items"]):
            value = preview(self.sheet, it["formula"])
            line = it["formula"] + ("  =  " + value if value != "" else "")
            if it.get("count"):
                line += "   \u00b7 %d number%s" % (it["count"], "" if it["count"] == 1 else "s")
            text = ("%s   %s\n%s" % (it["name"], it["desc"], line)) if it.get("name") else line
            if i == sg["sel"]:
                text += "   \u21b5"
            b = QPushButton(text)
            b.setObjectName("sg_on" if i == sg["sel"] else "sg")
            b.setFocusPolicy(Qt.FocusPolicy.NoFocus)
            b.setCursor(Qt.CursorShape.PointingHandCursor)
            b.clicked.connect(lambda _=False, i=i: self.pick_suggest(i))
            lay.addWidget(b)
        box.adjustSize()
        rect = self.table.visualRect(self.table.model().index(sg["r"], sg["c"]))
        vp = self.table.viewport()
        y = rect.bottom() + 3
        if y + box.height() > vp.height():
            y = max(2, rect.top() - box.height() - 3)
        x = max(2, min(rect.left(), vp.width() - box.width() - 4))
        box.move(x, y)
        box.show()
        box.raise_()

    def pick_suggest(self, i):
        if self.suggest:
            self.suggest["sel"] = i
            self.accept_suggest(False)

    def move_suggest(self, d):
        sg = self.suggest
        if not sg:
            return False
        n = len(sg["items"])
        sg["sel"] = (0 if d > 0 else n - 1) if sg["sel"] < 0 else (sg["sel"] + d) % n
        self.render_suggest()
        return True

    def hide_suggest(self):
        self.suggest = None
        if hasattr(self, "suggest_box"):
            self.suggest_box.hide()

    def accept_suggest(self, move=False):
        sg = self.suggest
        if not sg or sg["sel"] < 0:
            return False
        text, ed, r, c = sg["items"][sg["sel"]]["formula"], sg["ed"], sg["r"], sg["c"]
        self.hide_suggest()
        if ed is self.delegate.editor and self.table.state() == QAbstractItemView.State.EditingState:
            ed.setText(text)
            self.delegate.commitData.emit(ed)
            self.delegate.closeEditor.emit(ed, QStyledItemDelegate.EndEditHint.NoHint)
        else:
            self.commit(r, c, text)
        self.table.setFocus()
        if move:
            self.move_by(1, 0)
        else:
            self.table.setCurrentCell(r, c)
        return True

    def formula_done(self):
        r, c = self.table.currentRow(), self.table.currentColumn()
        if r < 0:
            return
        if self.suggest and self.suggest["sel"] >= 0:
            self.accept_suggest(True)
            return
        self.commit(r, c, self.formula.text())
        self.move_by(1, 0)

    def start_formula(self):
        r, c = self.table.currentRow(), self.table.currentColumn()
        if self.table.state() == QAbstractItemView.State.EditingState and self.delegate.editor is not None:
            ed = self.delegate.editor
            if not ed.text().startswith("="):
                ed.setText("=" + ed.text())
            ed.setFocus()
            self.maybe_suggest(ed)
            return
        self.formula.setText("=")
        self.formula.setFocus()
        self.formula.setCursorPosition(1)
        self.point = None
        self.maybe_suggest(self.formula)

    def insert_function(self, name):
        ed = self.active_line()
        if ed is None:
            ed = self.formula
            if not ed.text().startswith("="):
                ed.setText("=")
        t, pos = ed.text(), ed.cursorPosition()
        if not t.startswith("="):
            t, pos = "=" + t, pos + 1
        ins = name + "("
        ed.setText(t[:pos] + ins + ")" + t[pos:])
        ed.setFocus()
        ed.setCursorPosition(pos + len(ins))
        self.point = None

    def insert_op(self, op):
        """1.7.0: typing: the sign goes in where you are. Not typing: the cell opens with its contents and the sign
        after them (40 becomes 40+); an empty cell starts with =, ready for a number or a click on a cell."""
        ed = self.active_line()
        if ed is None:
            r, c = self.table.currentRow(), self.table.currentColumn()
            if r < 0:
                return
            raw = self.sheet.raw.get((r, c), "")
            self.typing_started = True
            self.table.setFocus()
            self.table.edit(self.table.currentIndex())
            ed = self.delegate.editor
            if ed is None:
                return
            ed.setText(raw + op if raw else "=")
            ed.setCursorPosition(len(ed.text()))
            self.editor_typed(ed.text())
            self.point = None
            return
        t, pos = ed.text(), ed.cursorPosition()
        if ed.hasSelectedText():
            a = ed.selectionStart()
            t, pos = t[:a] + t[a + len(ed.selectedText()):], a
        ed.setText(t[:pos] + op + t[pos:])
        ed.setCursorPosition(pos + len(op))
        ed.setFocus()
        self.point = None
        self.hide_suggest()
        if ed is not self.formula:
            self.formula.setText(ed.text())

    def active_line(self):
        if self.delegate.editor is not None and self.table.state() == QAbstractItemView.State.EditingState:
            return self.delegate.editor
        if self.formula.hasFocus() or self.formula_editing():
            return self.formula
        return None

    def formula_editing(self):
        r, c = self.table.currentRow(), self.table.currentColumn()
        return self.formula.text() != self.sheet.raw.get((r, c), "")

    def eventFilter(self, obj, e):
        if obj is getattr(self, "findtext", None) and e.type() == QEvent.Type.KeyPress:
            if e.key() == Qt.Key.Key_Escape:
                self.close_find()
                return True
            if e.key() == Qt.Key.Key_F3:
                self.find_step(-1 if e.modifiers() & Qt.KeyboardModifier.ShiftModifier else 1)
                return True
        if obj is self.formula and e.type() == QEvent.Type.KeyPress and e.key() == Qt.Key.Key_Escape and self.suggest:
            self.hide_suggest()
            return True
        if obj is self.formula and e.type() == QEvent.Type.KeyPress and e.key() in (Qt.Key.Key_Down, Qt.Key.Key_Up) \
                and self.suggest:
            self.move_suggest(1 if e.key() == Qt.Key.Key_Down else -1)
            return True
        if obj is self.formula and e.type() == QEvent.Type.KeyPress and e.key() == Qt.Key.Key_Escape:
            self.point = None
            r, c = self.table.currentRow(), self.table.currentColumn()
            self.formula.setText(self.sheet.raw.get((r, c), ""))
            self.table.setFocus()
            return True
        return super().eventFilter(obj, e)

    # ---------------------------------------------------------------- pointing at cells while typing a formula
    def pointing_line(self):
        """The line being typed in, if a click on a cell should put the cell's name into it."""
        for ed in (self.delegate.editor, self.formula):
            if ed is None:
                continue
            if ed is self.formula and not self.formula_editing():
                continue
            if self.point is not None and self.point[0] is ed:
                return ed
            if can_point(ed.text(), ed.cursorPosition()):
                return ed
        return None

    def pointing_from(self, ed):
        return self.pointing_line() is ed

    def point_at(self, r, c):
        ed = self.pointing_line()
        if ed is None:
            return False
        self.hide_suggest()
        name = ref_name(r, c)
        t = ed.text()
        if self.point is not None and self.point[0] is ed:
            _, start, length = self.point
            t = t[:start] + t[start + length:]
        else:
            start = ed.cursorPosition()
        ed.setText(t[:start] + name + t[start:])
        ed.setCursorPosition(start + len(name))
        self.point = (ed, start, len(name))
        self.show_pointed(r, c, r, c)
        return True

    def point_drag(self, a, b):
        if self.point is None:
            return
        ed, start, length = self.point
        r1, c1, r2, c2 = min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1])
        name = ref_name(r1, c1) if (r1, c1) == (r2, c2) else "%s:%s" % (ref_name(r1, c1), ref_name(r2, c2))
        t = ed.text()
        ed.setText(t[:start] + name + t[start + length:])
        ed.setCursorPosition(start + len(name))
        self.point = (ed, start, len(name))
        self.show_pointed(r1, c1, r2, c2)

    def point_back(self):
        if self.point is not None:
            ed = self.point[0]
            ed.setFocus()
            ed.deselect()
            ed.setCursorPosition(self.point[1] + self.point[2])

    def show_pointed(self, r1, c1, r2, c2):
        if (r1, c1) == (r2, c2):
            self.namebox.setEditText(ref_name(r1, c1))
        else:
            self.namebox.setEditText("%s:%s" % (ref_name(r1, c1), ref_name(r2, c2)))
        if self.point and self.point[0] is not self.formula:
            self.formula.setText(self.point[0].text())

    # ---------------------------------------------------------------- Σ
    def is_number_cell(self, r, c):
        if (r, c) not in self.sheet.raw:
            return False
        try:
            return isinstance(self.sheet.value(r, c), (int, float))
        except CalcError:
            return False

    def auto_sum(self):
        r1, c1, r2, c2 = self.chosen()
        if (r1, c1) != (r2, c2):
            changes = {}
            if r2 > r1 or c1 == c2:                   # a column (or block): totals under each column
                if r2 + 1 < ROWS:
                    for c in range(c1, c2 + 1):
                        changes[(r2 + 1, c)] = "=SUM(%s:%s)" % (ref_name(r1, c), ref_name(r2, c))
            else:                                     # a row: total to the right
                if c2 + 1 < COLS:
                    changes[(r1, c2 + 1)] = "=SUM(%s:%s)" % (ref_name(r1, c1), ref_name(r1, c2))
            self.set_many(changes)
            return
        r, c = r1, c1
        top = r
        while top - 1 >= 0 and self.is_number_cell(top - 1, c):
            top -= 1
        if top < r:
            self.set_many({(r, c): "=SUM(%s:%s)" % (ref_name(top, c), ref_name(r - 1, c))})
            return
        left = c
        while left - 1 >= 0 and self.is_number_cell(r, left - 1):
            left -= 1
        if left < c:
            self.set_many({(r, c): "=SUM(%s:%s)" % (ref_name(r, left), ref_name(r, c - 1))})
            return
        self.formula.setText("=SUM()")
        self.formula.setFocus()
        self.formula.setCursorPosition(5)

    # ---------------------------------------------------------------- clearing, copying, filling
    # ---------------------------------------------------------------- bold and shade (1.4.0)
    def set_fmt_many(self, changes):
        """{(r, c): new format dict} as one step (one Undo)."""
        before = {}
        for (r, c), new in changes.items():
            old = dict(self.fmt.get((r, c), {}))
            new = {k: v for k, v in new.items() if v}
            if old != new:
                before[("f", r, c)] = old
                if new:
                    self.fmt[(r, c)] = new
                else:
                    self.fmt.pop((r, c), None)
        if before:
            self.undo_stack.append(before)
            self.redo_stack.clear()
            self.refresh_cells([(k[1], k[2]) for k in before])
            self.selection_moved()
            self.save_soon()

    def toggle_bold(self):
        cells = self.chosen_cells()
        make = not all(self.fmt.get(rc, {}).get("b") for rc in cells)
        self.set_fmt_many({rc: dict(self.fmt.get(rc, {}), b=make) for rc in cells})

    def set_shade(self, key):
        self.set_fmt_many({rc: dict(self.fmt.get(rc, {}), bg=key) for rc in self.chosen_cells()})

    def clear_formatting(self):
        self.set_fmt_many({rc: {} for rc in self.chosen_cells() if rc in self.fmt})

    def clear_selected(self):
        changes = {(r, c): "" for (r, c) in self.chosen_cells() if (r, c) in self.sheet.raw}
        self.set_many(changes)

    def clear_all(self):
        if not self.sheet.raw:
            return
        box = QMessageBox(self)
        box.setWindowTitle("Clear All")
        box.setText("Clear every cell?")
        box.setInformativeText("Undo (Ctrl+Z) will bring them back while Ross Calc is open.")
        yes = box.addButton("Clear All", QMessageBox.ButtonRole.DestructiveRole)
        box.addButton("Cancel", QMessageBox.ButtonRole.RejectRole)
        box.exec()
        if box.clickedButton() is yes:
            step = {k: v for k, v in self.sheet.raw.items()}
            step.update({("f",) + k: dict(v) for k, v in self.fmt.items()})
            self.sheet.raw.clear()
            self.sheet.cache.clear()
            cells = list(self.fmt) + list(step)
            self.fmt.clear()
            self.undo_stack.append(step)
            self.redo_stack.clear()
            self.refresh_cells([k[1:] if len(k) == 3 else k for k in step])
            self.selection_moved()
            self.save_soon()

    def copy(self, cut=False):
        if self.focus_in_text():
            w = QApplication.focusWidget()
            (w.cut if cut else w.copy)()
            return
        r1, c1, r2, c2 = self.chosen()
        lines = []
        for r in range(r1, r2 + 1):
            lines.append("\t".join(self.sheet.shown(r, c)[0] for c in range(c1, c2 + 1)))
        text = "\n".join(lines)
        QApplication.clipboard().setText(text)
        # kept so a paste here brings the formulas, not just what they came to
        self.copied = (text, r1, c1, {(r - r1, c - c1): self.sheet.raw.get((r, c), "")
                                      for r in range(r1, r2 + 1) for c in range(c1, c2 + 1)}, (r2 - r1, c2 - c1))
        if cut:
            self.clear_selected()

    def cut(self):
        self.copy(cut=True)

    def focus_in_text(self):
        w = QApplication.focusWidget()
        return isinstance(w, QLineEdit)

    def paste(self):
        if self.focus_in_text():
            QApplication.focusWidget().paste()
            return
        text = QApplication.clipboard().text()
        if not text:
            return
        r0, c0, r2, c2 = self.chosen()
        changes = {}
        own = getattr(self, "copied", None)
        if own and own[0] == text:
            _, sr, sc, cells, (h, w) = own
            # pasting one copied cell over a chosen block fills the block
            rows = (r2 - r0 + 1) if (h, w) == (0, 0) else h + 1
            cols = (c2 - c0 + 1) if (h, w) == (0, 0) else w + 1
            for dr in range(rows):
                for dc in range(cols):
                    raw = cells[(dr % (h + 1), dc % (w + 1))]
                    r, c = r0 + dr, c0 + dc
                    if r < ROWS and c < COLS:
                        changes[(r, c)] = shift_formula(raw, r - sr - dr % (h + 1), c - sc - dc % (w + 1))
        else:
            for i, line in enumerate(text.rstrip("\n").split("\n")):
                for j, val in enumerate(line.rstrip("\r").split("\t")):
                    if r0 + i < ROWS and c0 + j < COLS:
                        changes[(r0 + i, c0 + j)] = val.strip()
        self.set_many(changes)

    def fill_down(self):
        r1, c1, r2, c2 = self.chosen()
        if r2 == r1:
            if r1 == 0:
                return
            r1 -= 1                                   # one cell: copy the one above into it
        changes = {}
        for c in range(c1, c2 + 1):
            raw = self.sheet.raw.get((r1, c), "")
            for r in range(r1 + 1, r2 + 1):
                changes[(r, c)] = shift_formula(raw, r - r1, 0)
        self.set_many(changes)

    def fill_right(self):
        r1, c1, r2, c2 = self.chosen()
        if c2 == c1:
            if c1 == 0:
                return
            c1 -= 1
        changes = {}
        for r in range(r1, r2 + 1):
            raw = self.sheet.raw.get((r, c1), "")
            for c in range(c1 + 1, c2 + 1):
                changes[(r, c)] = shift_formula(raw, 0, c - c1)
        self.set_many(changes)

    # ---------------------------------------------------------------- on top
    def toggle_on_top(self, on=None):
        if not isinstance(on, bool):
            on = not bool(self.windowFlags() & Qt.WindowType.WindowStaysOnTopHint)
        geo = self.saveGeometry()
        self.setWindowFlag(Qt.WindowType.WindowStaysOnTopHint, on)
        self.b_pin.setChecked(on)
        self.b_pin.setToolTip(("Kept on top: click to let other windows cover it (Ctrl+T)" if on
                               else "Keep on top of other windows (Ctrl+T)"))
        if not self.loading:
            self.restoreGeometry(geo)
            self.show()
            self.save_soon()

    # ---------------------------------------------------------------- help
    def show_help(self):
        QMessageBox.information(self, "How to Use Ross Calc", (
            "Type in a cell and press Enter (down) or Tab (across).\n"
            "Numbers can have £, commas or % (£1,250.50, 15%). A1+10% is A1 with 10% added; A1-10% takes 10% off.\n\n"
            "Type a sum straight in: 40+50 shows 90 (the = is optional).\n"
            "   4x5, 12×3, 100÷4 and £40+£12.50 work too.\n"
            "   =A1+B1-C1        add and take away\n"
            "   =A1*3   =B2/4    times and divide\n"
            "   =SUM(A1:A10)     add up a range\n"
            "   =SUM(B:B)        add up the whole column B\n"
            "   =AVERAGE(...)  =MIN(...)  =MAX(...)  =COUNT(...)  =ROUND(A1; 2)\n"
            "While typing a formula, click a cell (or drag across cells) to put its name in.\n"
            "= in an empty cell under a column of numbers offers =SUM(…) of them: click it, or press Enter.\n"
            "Words that become formulas (kept up to date): addcol, addrow (add up every number in the column\n"
            "   above, the row to the left), avgcol, avgrow, maxcol, maxrow, mincol, minrow, countcol, countrow.\n"
            "   \"add col\", \"average row\" work too; from three letters a list shows what each comes to.\n"
            "A bracket left open is closed for you: =SUM(B2:B5 becomes =SUM(B2:B5).\n\n"
            "× ÷ + − at the bottom put the sign in (40 becomes 40+; an empty cell starts with =). x works as × too.\n"
            "Σ (Alt+=): add up the numbers above (or to the left). With several cells chosen,\n"
            "   their totals go just below them.\n"
            "Ctrl+D: fill down (copies the top cell, formulas follow: A1 becomes A2)\n"
            "Columns: drag the line between two letters to make a column wider or narrower;\n"
            "   double-click the line to fit; right-click the letters for a set width. Rows the same.\n"
            "Ctrl+C / Ctrl+V copy and paste; Delete clears the chosen cells; Ctrl+Z undo\n"
            "📌 or Ctrl+T: keep the window on top of other windows\n"
            "Ctrl+= / Ctrl+−: larger or smaller text\n"
            "Ctrl+B: bold; \u25a7: shade the chosen cells (\u22ee \u2192 Clear Bold and Shade to undo them)\n"
            "Find: Ctrl+F (or \u22ee \u25b8 Find); Enter for the next one, Esc to close.\n"
            "Filter (Ctrl+Shift+F, or the list by Find): choose a name from the left column (Amazon...) to see only its "
            "rows, with their total; Ctrl+P then prints just those. All rows: everything again.\n"
            "Ctrl+Shift+D: dark mode (also in the ⋮ menu)\n\n"
            "Everything is kept, also after closing, until you clear it."))

    # ---------------------------------------------------------------- keeping it
    def save_soon(self):
        if not self.loading:
            self.saver.start()
        if getattr(self, "filter_mode", None) is not None:   # 1.8.4: the rows shown, and their total, kept up to date
            QTimer.singleShot(0, self.refilter)

    # ---------------------------------------------------------------- keeping it: named lists (1.8.0)
    # Each list ("Anthropic credit", "Gas & electricity"...) is kept in its own file and saves itself as you type;
    # the Lists menu opens, makes, copies (Save As), renames and deletes them. Settings (window, dark, text size) are
    # for all of them, in sheet.json.
    @staticmethod
    def _read_json(path):
        try:
            with open(path, encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    def _write_json(self, path, data):
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            tmp = path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=1)
            os.replace(tmp, path)
            return True
        except OSError as e:
            self.status.setText("Couldn't save: %s" % e.strerror)
            return False

    def read_index(self):
        ix = self._read_json(LISTS_FILE)
        return ix if isinstance(ix, dict) and isinstance(ix.get("lists"), list) else {"current": "", "lists": []}

    @staticmethod
    def list_path(lid):
        return os.path.join(LIST_DIR, re.sub(r"[^A-Za-z0-9_-]", "", lid) + ".json")

    def list_data(self):
        hh = self.table.horizontalHeader()
        return {
            "version": 1, "app": "Ross Calc " + VERSION, "name": self.list["name"],
            "cells": {ref_name(r, c): t for (r, c), t in sorted(self.sheet.raw.items())},
            "widths": {col_name(c): hh.sectionSize(c) for c in range(COLS) if hh.sectionSize(c) != STD_W},
            "format": {ref_name(r, c): f for (r, c), f in sorted(self.fmt.items())},
            "heights": {str(r + 1): h for r, h in sorted(self.heights.items())},
            "current": ref_name(max(0, self.table.currentRow()), max(0, self.table.currentColumn())),
            "file": self.list.get("file"), "saved": self.list.get("saved", ""),   # 1.8.2: its file, and what it held then
        }

    def content_sig(self):
        d = self.list_data()
        return json.dumps([d["cells"], d["format"], d["widths"], d["heights"]], sort_keys=True)

    def name_save_action(self):
        f = self.list.get("file")
        self.a_save.setText("Save (to %s)" % os.path.basename(f) if f else "Save (asks where, the first time)")

    def apply_list_data(self, data):
        self.loading = True
        self.sheet = Sheet()
        self.fmt, self.heights = {}, {}
        self.undo_stack, self.redo_stack = [], []
        self.table.clearContents()
        for c in range(COLS):
            self.table.setColumnWidth(c, STD_W)
        data = data or {}
        for name, text in (data.get("cells") or {}).items():
            p = parse_ref(name)
            if p is not None and isinstance(text, str):
                self.sheet.raw[p] = text
        for name, w in (data.get("widths") or {}).items():
            p = parse_area(name + "1")
            if p is not None and isinstance(w, (int, float)):
                self.table.setColumnWidth(p[1], max(30, int(w)))
        for name, f in (data.get("format") or {}).items():
            p = parse_ref(name)
            if p is not None and isinstance(f, dict):
                f = {k: v for k, v in f.items() if (k in ("b", "pct") and v is True) or (k == "bg" and v in SHADE)}
                if f:
                    self.fmt[p] = f
        for name, h in (data.get("heights") or {}).items():
            if str(name).isdigit() and 1 <= int(name) <= ROWS and isinstance(h, (int, float)):
                self.heights[int(name) - 1] = max(14, int(h))
        self.loading = False
        self.apply_style()
        self.refresh_cells()
        cur = parse_ref(data.get("current") or "A1") or (0, 0)
        self.table.clearSelection()
        self.table.setCurrentCell(*cur)
        self.selection_moved()
        self.show_list_name()

    def show_list_name(self):
        f = self.list.get("file")
        dirty = bool(f) and self.list.get("saved") != self.content_sig()
        self.b_list.setText("\u25a4 %s%s \u25be" % (self.list["name"], " \u2022" if dirty else ""))
        self.b_list.setToolTip(("Saves to %s%s. Click for the Lists menu." % (f, " (changes not saved to it yet: Ctrl+S)" if dirty else ""))
                               if f else "Lists: open another, make a new one, save, rename, delete (Ctrl+O)")
        # 1.8.3: the file's name in the top bar (the list's own, until it's saved to a file)
        shown = os.path.basename(f) if f else self.list["name"]
        self.setWindowTitle("%s%s \u2013 %s" % ("\u2022 " if dirty else "", shown, APP_NAME))

    def save(self):
        settings = {
            "version": 2,
            "on_top": bool(self.windowFlags() & Qt.WindowType.WindowStaysOnTopHint),
            "geometry": bytes(self.saveGeometry().toBase64()).decode(),
            "text_size": self.pt, "dark": self.dark,
        }
        self._write_json(DATA_FILE, settings)
        if hasattr(self, "b_list"):
            self.show_list_name()
        if not self.list.get("id"):
            return
        if not self._write_json(self.list_path(self.list["id"]), self.list_data()):
            return
        import time
        ix = self.read_index()
        for e in ix["lists"]:
            if e.get("id") == self.list["id"]:
                e["name"], e["updated"] = self.list["name"], int(time.time() * 1000)
                break
        else:
            ix["lists"].append({"id": self.list["id"], "name": self.list["name"], "updated": int(time.time() * 1000)})
        ix["current"] = self.list["id"]
        self._write_json(LISTS_FILE, ix)

    def load(self):
        data = self._read_json(DATA_FILE) or {}
        self.pt = float(data.get("text_size") or 11.0)
        self.dark = bool(data.get("dark", False))
        geo = data.get("geometry")
        if geo:
            self.restoreGeometry(QByteArray.fromBase64(geo.encode()))
        else:
            self.resize(520, 640)
        if data.get("on_top"):
            self.toggle_on_top(True)
        ix = self.read_index()
        if not ix["lists"]:                        # the first time: the sheet so far becomes "My List"
            import time
            lid = self.new_id()
            ix = {"current": lid, "lists": [{"id": lid, "name": "My List", "updated": int(time.time() * 1000)}]}
            if data.get("cells"):
                old = {k: data[k] for k in ("cells", "widths", "format", "heights", "current") if k in data}
                old["name"] = "My List"
                self._write_json(self.list_path(lid), old)
            self._write_json(LISTS_FILE, ix)
        e = next((l for l in ix["lists"] if l.get("id") == ix.get("current")), ix["lists"][0])
        d0 = self._read_json(self.list_path(e["id"])) or {}
        self.list = {"id": e["id"], "name": e["name"], "file": d0.get("file"), "saved": d0.get("saved", "")}
        self.loading = False
        self.apply_list_data(d0)

    @staticmethod
    def new_id():
        import time
        import random
        return "%x%04x" % (int(time.time() * 1000), random.randrange(65536))

    def unique_name(self, name):
        names = {l["name"].lower() for l in self.read_index()["lists"]}
        if name.lower() not in names:
            return name
        n = 2
        while ("%s (%d)" % (name, n)).lower() in names:
            n += 1
        return "%s (%d)" % (name, n)

    def finish_typing(self):
        ed = self.delegate.editor
        if ed is not None and self.table.state() == QAbstractItemView.State.EditingState:
            self.delegate.commitData.emit(ed)
            self.delegate.closeEditor.emit(ed, QStyledItemDelegate.EndEditHint.NoHint)

    def open_list(self, lid):
        if self.findbar.isVisible():
            self.close_find()
        self.finish_typing()
        self.save()
        e = next((l for l in self.read_index()["lists"] if l.get("id") == lid), None)
        if not e:
            return
        d0 = self._read_json(self.list_path(lid)) or {}
        self.list = {"id": e["id"], "name": e["name"], "file": d0.get("file"), "saved": d0.get("saved", "")}
        self.apply_list_data(d0)
        self.save()
        self.status.setText("Opened “%s”" % e["name"])

    def new_list(self, name, data=None, file=None):
        if self.findbar.isVisible():
            self.close_find()
        self.finish_typing()
        self.save()
        self.list = {"id": self.new_id(), "name": self.unique_name(name), "file": file, "saved": ""}
        self.apply_list_data(data)
        if file:
            self.list["saved"] = self.content_sig()      # just opened from it: nothing to save yet
            self.show_list_name()
        self.save()

    def ask_name(self, title, label, value):
        text, ok = QInputDialog.getText(self, title, label, QLineEdit.EchoMode.Normal, value)
        return text.strip() if ok and text.strip() else None

    def duplicate_list(self):
        """1.8.2: (was Save As) a copy of the list, under a new name"""
        name = self.ask_name("Duplicate List", "A name for the copy of this list:", self.unique_name(self.list["name"] + " copy"))
        if name:
            self.finish_typing()
            data = self.list_data()
            data.pop("file", None)
            self.new_list(name, data)
            self.status.setText("Made a copy: \u201c%s\u201d" % self.list["name"])

    def rename_list(self, lid):
        ix = self.read_index()
        e = next((l for l in ix["lists"] if l.get("id") == lid), None)
        if not e:
            return
        name = self.ask_name("Rename", "A new name for this list:", e["name"])
        if not name or name == e["name"]:
            return
        e["name"] = self.unique_name(name)
        self._write_json(LISTS_FILE, ix)
        d = self._read_json(self.list_path(lid))
        if d:
            d["name"] = e["name"]
            self._write_json(self.list_path(lid), d)
        if lid == self.list["id"]:
            self.list["name"] = e["name"]
            self.show_list_name()

    def delete_list(self, lid):
        ix = self.read_index()
        e = next((l for l in ix["lists"] if l.get("id") == lid), None)
        if not e:
            return
        box = QMessageBox(self)
        box.setWindowTitle("Delete List")
        box.setText("Delete “%s”?" % e["name"])
        box.setInformativeText("It can't be brought back. (Save as XLSX first if you'd like to keep a copy.)")
        yes = box.addButton("Delete", QMessageBox.ButtonRole.DestructiveRole)
        box.addButton("Cancel", QMessageBox.ButtonRole.RejectRole)
        box.exec()
        if box.clickedButton() is not yes:
            return
        ix["lists"] = [l for l in ix["lists"] if l.get("id") != lid]
        try:
            os.remove(self.list_path(lid))
        except OSError:
            pass
        self._write_json(LISTS_FILE, ix)
        if not ix["lists"]:
            self.list = {"id": "", "name": ""}
            self.new_list("My List")
        elif lid == self.list["id"]:
            self.list = {"id": "", "name": ""}
            self.open_list(ix["lists"][0]["id"])

    def lists_dialog(self):
        """The Lists menu: double-click (or Open) a list; New, Save As, Rename, Delete; files."""
        from PyQt6.QtWidgets import QDialog, QListWidget, QListWidgetItem, QGridLayout
        self.finish_typing()
        self.save()
        d = QDialog(self)
        d.setWindowTitle("Lists")
        g = QGridLayout(d)
        lw = QListWidget()
        lw.setMinimumSize(300, 180)
        g.addWidget(lw, 0, 0, 1, 3)

        def fill():
            lw.clear()
            import datetime
            for l in sorted(self.read_index()["lists"], key=lambda l: l["name"].lower()):
                when = "open now" if l["id"] == self.list["id"] else (
                    datetime.datetime.fromtimestamp(l.get("updated", 0) / 1000).strftime("%-d %b %Y") if l.get("updated") else "")
                it = QListWidgetItem("%s    —  %s" % (l["name"], when) if when else l["name"])
                it.setData(Qt.ItemDataRole.UserRole, l["id"])
                if l["id"] == self.list["id"]:
                    f = it.font()
                    f.setBold(True)
                    it.setFont(f)
                    lw.addItem(it)
                    lw.setCurrentItem(it)
                else:
                    lw.addItem(it)

        def chosen():
            it = lw.currentItem()
            return it.data(Qt.ItemDataRole.UserRole) if it else None

        def do_open():
            lid = chosen()
            if lid:
                d.accept()
                if lid != self.list["id"]:
                    self.open_list(lid)

        def do_new():
            name = self.ask_name("New List", "A name for the new list:", self.unique_name("List %d" % (len(self.read_index()["lists"]) + 1)))
            if name:
                d.accept()
                self.new_list(name)

        def do_rename():
            lid = chosen()
            if lid:
                self.rename_list(lid)
                fill()

        def do_delete():
            lid = chosen()
            if lid:
                self.delete_list(lid)
                fill()

        def later(fn):
            def go():
                d.accept()
                fn()
            return go

        lw.itemDoubleClicked.connect(lambda *_: do_open())
        buttons = [("Open", do_open), ("New List…", do_new), ("Duplicate\u2026", later(self.duplicate_list)),
                   ("Rename…", do_rename), ("Delete…", do_delete), ("Open a File…", later(self.open_file)),
                   ("Save", later(self.save_to_file)), ("Save As\u2026", later(self.save_as_file)),
                   ("CSV Copy\u2026", later(self.save_csv)), ("Close", d.reject)]
        for i, (label, fn) in enumerate(buttons):
            b = QPushButton(label)
            b.clicked.connect(fn)
            g.addWidget(b, 1 + i // 3, i % 3)
        fill()
        d.exec()

    # ---------------------------------------------------------------- files: XLSX and CSV (1.8.0)
    def _file_name(self, ext):
        base = re.sub(r'[\\/:*?"<>|]+', " ", self.list["name"]).strip() or "Ross Calc"
        folder = getattr(self, "last_folder", "") or os.path.expanduser("~/Documents")
        if not os.path.isdir(folder):
            folder = os.path.expanduser("~")
        return os.path.join(folder, base + ext)

    def write_file(self, path):
        """The list into its file: XLSX keeps everything; a CSV keeps formulas as typed (=SUM(B2:B5))."""
        import csv
        if path.lower().endswith(".csv"):
            rows = [r for (r, c) in self.sheet.raw]
            cols = [c for (r, c) in self.sheet.raw]
            tmp = path + ".part"
            with open(tmp, "w", encoding="utf-8-sig", newline="") as f:
                w = csv.writer(f)
                for r in range(max(rows) + 1 if rows else 0):
                    row = []
                    for c in range(max(cols) + 1):
                        raw = self.sheet.raw.get((r, c), "")
                        body = formula_body(raw) if raw else None
                        row.append("=" + body.replace(";", ",") if body is not None else self.shown_text(r, c))
                    w.writerow(row)
            os.replace(tmp, path)
        else:
            hh = self.table.horizontalHeader()
            write_xlsx(path, self.list["name"], self.sheet, self.fmt, [hh.sectionSize(c) for c in range(COLS)],
                       self.heights, STD_W)

    def save_to_file(self):
        """1.8.2: Save (Ctrl+S): writes over the list's own file without asking; the first time, asks where."""
        self.finish_typing()
        path = self.list.get("file")
        if not path:
            return self.save_as_file()
        try:
            self.write_file(path)
        except OSError as e:
            QMessageBox.warning(self, "Couldn't Save", "%s\n\n%s\n\nChoose where to save it." % (path, e.strerror))
            return self.save_as_file()
        self.list["saved"] = self.content_sig()
        self.save()
        self.show_list_name()
        self.status.setText("Saved to " + os.path.basename(path))

    def save_as_file(self):
        """1.8.2: Save As (Ctrl+Shift+S): a new file (XLSX or CSV), which from then on is the list's file."""
        from PyQt6.QtWidgets import QFileDialog
        self.finish_typing()
        cur = self.list.get("file")
        start = cur if cur else self._file_name(".xlsx")
        path, chosen = QFileDialog.getSaveFileName(self, "Save As", start, "Spreadsheet (*.xlsx);;CSV (*.csv)",
                                                   "CSV (*.csv)" if cur and cur.lower().endswith(".csv") else "Spreadsheet (*.xlsx)")
        if not path:
            return
        if not re.search(r"\.(xlsx|csv)$", path, re.I):
            path += ".csv" if chosen.startswith("CSV") else ".xlsx"
        try:
            self.write_file(path)
        except OSError as e:
            QMessageBox.warning(self, "Couldn't Save", "%s\n\n%s" % (path, e.strerror))
            return
        self.last_folder = os.path.dirname(path)
        self.list["file"] = path
        self.list["saved"] = self.content_sig()
        self.save()
        self.show_list_name()
        self.status.setText("Saved to %s \u2014 Ctrl+S saves to it from now on" % os.path.basename(path))

    def save_xlsx(self):            # (kept for anything that still calls it)
        self.save_to_file()

    def save_csv(self):
        from PyQt6.QtWidgets import QFileDialog
        import csv
        self.finish_typing()
        path, _ = QFileDialog.getSaveFileName(self, "Save a CSV Copy", self._file_name(".csv"), "CSV (*.csv)")
        if not path:
            return
        if not path.lower().endswith(".csv"):
            path += ".csv"
        rows = [r for (r, c) in self.sheet.raw]
        cols = [c for (r, c) in self.sheet.raw]
        try:
            with open(path, "w", encoding="utf-8-sig", newline="") as f:      # utf-8-sig: £ reads right in Excel
                w = csv.writer(f)
                for r in range(max(rows) + 1 if rows else 0):
                    w.writerow([self.shown_text(r, c) for c in range(max(cols) + 1)])
        except OSError as e:
            QMessageBox.warning(self, "Couldn't Save", "%s\n\n%s" % (path, e.strerror))
            return
        self.last_folder = os.path.dirname(path)
        self.status.setText("Saved " + os.path.basename(path))

    def shown_text(self, r, c):
        it = self.table.item(r, c)
        return it.text() if it is not None else ""

    def open_file(self):
        from PyQt6.QtWidgets import QFileDialog
        folder = getattr(self, "last_folder", "") or os.path.expanduser("~/Documents")
        path, _ = QFileDialog.getOpenFileName(self, "Open a File", folder, "Spreadsheets (*.xlsx *.csv *.txt);;All files (*)")
        if path:
            self.open_path(path)

    def open_path(self, path):
        """A file -> a new list named after it."""
        try:
            with open(path, "rb") as f:
                head = f.read(2)
            if head == b"PK":
                got = read_xlsx(path)
            else:
                with open(path, encoding="utf-8", errors="replace") as f:
                    got = read_csv_text(f.read())
        except Exception as e:                   # a broken or unexpected file: say so, don't stop
            QMessageBox.warning(self, "Couldn't Open the File", "%s\n\n%s" % (os.path.basename(path), e))
            return
        data = {"cells": {ref_name(r, c): t for r, c, t in got["cells"]},
                "format": {ref_name(r, c): f for r, c, f in got["fmt"]},
                "widths": {col_name(int(c)): w for c, w in got["widths"].items()},
                "heights": {str(int(r) + 1): h for r, h in got["heights"].items()}}
        name = re.sub(r"\.(xlsx|csv|txt)$", "", os.path.basename(path), flags=re.I).strip() or got.get("name") or "Opened"
        self.new_list(name, data, file=os.path.abspath(path) if not path.lower().endswith(".txt") else None)
        self.last_folder = os.path.dirname(path)
        msg = "Opened “%s” as the list “%s”" % (os.path.basename(path), self.list["name"])
        if got.get("skipped"):
            msg += " (%d cells beyond Z or row %d left out)" % (got["skipped"], ROWS)
        self.status.setText(msg)

    # ---------------------------------------------------------------- Find (1.8.1): Ctrl+F
    def open_find(self):
        self.finish_typing()
        self.findbar.show()
        self.findtext.setFocus()
        self.findtext.selectAll()
        self.run_find(False)

    def close_find(self):
        if self.filter_mode is not None:
            self.set_filter_mode(None)                  # every row back
        self.findbar.hide()
        self.find_hits, self.find_set, self.find_at = [], set(), -1
        self.findcount.setText("")
        self.table.viewport().update()
        self.table.setFocus()

    def run_find(self, jump=True):
        q = self.findtext.text().strip().lower()
        self.find_hits, self.find_at = [], -1
        if q:
            for (r, c) in sorted(self.sheet.raw):
                if q in self.shown_text(r, c).lower() or q in self.sheet.raw[(r, c)].lower():
                    self.find_hits.append((r, c))
        self.find_set = set(self.find_hits)
        self.table.viewport().update()
        if self.filter_mode == "find":
            self.apply_filter()
        if not q:
            self.findcount.setText("")
            return
        if not self.find_hits:
            self.findcount.setText("none")
            return
        here = (max(0, self.table.currentRow()), max(0, self.table.currentColumn()))
        self.find_at = next((i for i, h in enumerate(self.find_hits) if h >= here), 0)
        self.show_find(jump)

    def show_find(self, jump=True):
        if self.filter_mode is not None:
            n = len(self.filter_rows())
            self.findcount.setText("%d row%s" % (n, "" if n == 1 else "s"))
        else:
            self.findcount.setText("%d of %d" % (self.find_at + 1, len(self.find_hits)))
        if jump:
            r, c = self.find_hits[self.find_at]
            self.table.clearSelection()
            self.table.setCurrentCell(r, c)
            self.table.scrollToItem(self.table.item(r, c) or QTableWidgetItem())
            self.selection_moved()

    def find_step(self, d):
        if not self.find_hits:
            self.run_find(True)
            return
        self.find_at = (self.find_at + d) % len(self.find_hits)
        self.show_find(True)

    # ---------------------------------------------------------------- Filter (1.8.4)
    def filter_key(self):
        if not self.findbar.isVisible():
            self.open_find()
        self.filter_box.showPopup()

    def name_column(self):
        """The left column of names: the first with words in it (not only numbers), below the heading."""
        head = self.heading_row()
        for c in range(COLS):
            for (r, cc), raw in self.sheet.raw.items():
                if cc == c and r != head and raw.strip() and as_number(raw) is None and formula_body(raw) is None:
                    return c
        return None

    def fill_filter_box(self):
        box = self.filter_box
        box.blockSignals(True)
        box.clear()
        box.addItem("All rows", None)
        q = self.findtext.text().strip()
        if q:
            box.addItem("Rows with \u201c%s\u201d" % q, "find")
        c = self.name_column()
        if c is not None:
            head = self.heading_row()
            counts, names = {}, {}
            for (r, cc) in self.sheet.raw:
                if cc != c or r == head:
                    continue
                t = self.shown_text(r, c).strip()
                if not t or as_number(t) is not None:
                    continue
                k = t.lower()
                counts[k] = counts.get(k, 0) + 1
                names.setdefault(k, t)
            if counts:
                box.insertSeparator(box.count())
                for k in sorted(counts, key=lambda k: names[k].lower()):
                    box.addItem("%s (%d)" % (names[k], counts[k]), ("name", c, k, names[k]))
        m = self.filter_mode
        at = 0
        for i in range(box.count()):
            d = box.itemData(i)
            if d is not None and (d == m or (isinstance(d, tuple) and isinstance(m, tuple) and d[1:3] == m[1:3])):
                at = i
        box.setCurrentIndex(at)
        box.blockSignals(False)

    def filter_chosen(self, i):
        self.set_filter_mode(self.filter_box.itemData(i))

    def set_filter_mode(self, mode):
        self.filter_mode = mode
        if mode is not None and not self.findbar.isVisible():
            self.open_find()
        self.apply_filter()
        self.fill_filter_box()
        if mode is not None:
            n = len(self.filter_rows())
            self.findcount.setText("%d row%s" % (n, "" if n == 1 else "s"))
        elif self.find_hits:
            self.show_find(False)
        else:
            self.findcount.setText("")
        if mode is None:
            self.status.setText("Every row shown again")

    def heading_row(self):
        """The first row with anything in it: the column headings (Item, Cost...), kept in view when filtering."""
        return min((r for r, c in self.sheet.raw), default=None)

    def filter_rows(self):
        """The rows shown: the chosen name's in the left column, or those with what's typed in Find."""
        head = self.heading_row()
        m = self.filter_mode
        if isinstance(m, tuple):
            _, c, k, _ = m
            return sorted(r for (r, cc) in self.sheet.raw if cc == c and r != head and self.shown_text(r, c).strip().lower() == k)
        if m == "find":
            return sorted({r for r, c in self.find_hits if r != head})
        return []

    def filter_label(self):
        m = self.filter_mode
        return m[3] if isinstance(m, tuple) else self.findtext.text().strip()

    def filter_total(self):
        """'Amazon: 6 rows · Cost £214.37' — each column with numbers in the rows shown, added up."""
        rows = self.filter_rows()
        head = self.heading_row()
        parts = []
        for c in range(COLS):
            total, n, money, places = 0.0, 0, "", 0
            for r in rows:
                if not self.sheet.raw.get((r, c)):
                    continue
                try:
                    v = self.sheet.value(r, c)
                except CalcError:
                    continue
                if isinstance(v, bool) or not isinstance(v, (int, float)):
                    continue
                total += v
                n += 1
                shown = self.shown_text(r, c).strip()
                if shown[:1] in "£$€":
                    money = shown[0]
                if "." in shown:
                    places = max(places, min(2, len(shown.split(".")[-1].rstrip("%"))))
            if not n:
                continue
            name = ""
            if head is not None:
                h = self.shown_text(head, c).strip()
                if h and as_number(h) is None:
                    name = h
            num = ("%.2f" % total) if money else (("%%.%df" % places) % total if places else show_number(round(total, 10)))
            if money and total < 0:
                num = "-" + money + num[1:]
            elif money:
                num = money + num
            parts.append("%s %s" % (name or col_name(c), num))
        line = "%s: %d row%s" % (self.filter_label(), len(rows), "" if len(rows) == 1 else "s")
        return line + "".join(" \u00b7 " + p for p in parts)

    def apply_filter(self):
        m = self.filter_mode
        on = isinstance(m, tuple) or (m == "find" and bool(self.findtext.text().strip()))
        keep = set(self.filter_rows())
        head = self.heading_row()
        if head is not None:
            keep.add(head)
        self.table.setUpdatesEnabled(False)
        for r in range(ROWS):
            hide = on and r not in keep
            if self.table.isRowHidden(r) != hide:
                self.table.setRowHidden(r, hide)
        self.table.setUpdatesEnabled(True)
        self.filtering = on
        if on:
            self.status.setText(self.filter_total())

    def refilter(self):
        if self.filter_mode is None:
            return
        if self.filter_mode == "find":
            self.run_find(False)
        else:
            self.apply_filter()
        n = len(self.filter_rows())
        self.findcount.setText("%d row%s" % (n, "" if n == 1 else "s"))

    # ---------------------------------------------------------------- the % button (1.8.0)
    def percent_button(self):
        """Typing a sum: it goes in, shown as a percentage. Two cells chosen (A1 then B1): the next empty cell gets
        the first as a percentage of the second. One cell (or more): switches between 0.25 and 25%."""
        r, c = self.table.currentRow(), self.table.currentColumn()
        ed = self.delegate.editor if self.table.state() == QAbstractItemView.State.EditingState else None
        line = ed if ed is not None else (self.formula if self.formula.hasFocus() and self.formula_editing() else None)
        if line is not None:
            if not line.text().strip():
                return
            if ed is not None:
                self.finish_typing()
            else:
                self.commit(r, c, self.formula.text())
                self.table.setFocus()
            self.set_fmt_many({(r, c): dict(self.fmt.get((r, c), {}), pct=True)})
            return
        rs = self.table.selectedRanges()
        r1, c1, r2, c2 = self.chosen()
        across, down = r1 == r2 and c2 == c1 + 1, c1 == c2 and r2 == r1 + 1
        if across or down:
            # the first chosen (where the choosing began) is the one taken as a percentage of the other
            pair = [(r1, c1), (r2, c2)]
            a = getattr(self, "anchor_cell", None)
            first = a if a in pair else pair[0]
            second = pair[1] if first == pair[0] else pair[0]
            tr, tc = (r1, c2 + 1) if across else (r2 + 1, c1)
            while tr < ROWS and tc < COLS and self.sheet.raw.get((tr, tc)):
                if across:
                    tc += 1
                else:
                    tr += 1
            if tr >= ROWS or tc >= COLS:
                return
            step = {(tr, tc): self.sheet.raw.get((tr, tc), ""), ("f", tr, tc): dict(self.fmt.get((tr, tc), {}))}
            self.sheet.set(tr, tc, "=%s/%s" % (ref_name(*first), ref_name(*second)))
            self.fmt[(tr, tc)] = dict(self.fmt.get((tr, tc), {}), pct=True)
            self.undo_stack.append(step)
            self.redo_stack.clear()
            self.refresh_cells([(tr, tc)])
            self.table.clearSelection()
            self.table.setCurrentCell(tr, tc)
            self.selection_moved()
            self.save_soon()
            self.status.setText("%s as a percentage of %s" % (ref_name(*first), ref_name(*second)))
            return
        cells = self.chosen_cells()
        make = not all(self.fmt.get(rc, {}).get("pct") for rc in cells)
        self.set_fmt_many({rc: dict(self.fmt.get(rc, {}), pct=make) for rc in cells})

    # ---------------------------------------------------------------- printing at 14 point (1.8.0)
    def print_html(self):
        import datetime
        keys = set(self.sheet.raw) | set(self.fmt)
        max_r = max((r for r, c in keys), default=-1)
        max_c = max((c for r, c in keys), default=-1)

        def esc(t):
            return str(t).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        hh = self.table.horizontalHeader()
        rows = []
        filtering = getattr(self, "filtering", False)
        first = True
        for r in range(max_r + 1):
            if filtering and self.table.isRowHidden(r):
                continue                                # 1.8.4: filtered: just the rows shown
            tds = []
            for c in range(max_c + 1):
                it, f = self.table.item(r, c), self.fmt.get((r, c), {})
                text = it.text() if it is not None else ""
                attrs = ' width="%d"' % int(hh.sectionSize(c) * 1.2) if first else ""
                if f.get("bg"):
                    attrs += ' bgcolor="#%s"' % SHADE_RGB[f["bg"]]
                if it is not None and it.textAlignment() & Qt.AlignmentFlag.AlignRight:
                    attrs += ' align="right"'
                cell = "<b>%s</b>" % esc(text) if f.get("b") else esc(text)
                if text.startswith("#") and it is not None and formula_body(self.sheet.raw.get((r, c), "")) is not None:
                    cell = '<font color="#C0392B">%s</font>' % cell
                tds.append("<td nowrap%s>%s</td>" % (attrs, cell or "&nbsp;"))
            rows.append("<tr>%s</tr>" % "".join(tds))
            first = False
        when = datetime.datetime.now().strftime("%-d %b %Y, %H:%M")
        note = ('<p style="font-size: 12pt; margin: 0 0 8pt;"><b>Filtered:</b> %s</p>' % esc(self.filter_total())
                if filtering else "")
        table = ('<table border="1" cellspacing="0" cellpadding="5" style="border-collapse: collapse; border-color: #999;">%s</table>'
                 % "".join(rows)) if rows else "<p>(This list is empty.)</p>"
        return ('<html><body style="font-family: Inter, Arial, sans-serif; font-size: 14pt;">'
                '<p style="font-size: 16pt; font-weight: bold; margin: 0;">%s</p>'
                '<p style="font-size: 10pt; color: #555; margin-top: 2pt;">Ross Calc · %s</p>%s%s</body></html>'
                % (esc(self.list["name"]), esc(when), note, table))

    def print_list(self):
        from PyQt6.QtGui import QTextDocument
        from PyQt6.QtPrintSupport import QPrinter, QPrintDialog
        self.finish_typing()
        doc = QTextDocument()
        f = QFont("Inter")
        f.setPointSizeF(14)
        doc.setDefaultFont(f)
        doc.setHtml(self.print_html())
        printer = QPrinter(QPrinter.PrinterMode.HighResolution)
        printer.setDocName(self.list["name"])
        printer.setOutputFileName("")
        dlg = QPrintDialog(printer, self)
        dlg.setWindowTitle("Print “%s”" % self.list["name"])
        if dlg.exec() != QPrintDialog.DialogCode.Accepted:
            return
        doc.print(printer)
        self.status.setText("Sent to the printer" if not printer.outputFileName() else "Saved " + os.path.basename(printer.outputFileName()))

    NARROW = 480          # under this the formula line (with B and shade) moves to a second row

    def resizeEvent(self, e):
        super().resizeEvent(e)
        narrow = self.width() < self.NARROW
        if narrow == self.bar2.isVisible():
            return
        had_focus = self.formula.hasFocus()
        moving = (self.b_pct, self.b_bold, self.b_shade, self.formula)      # these go to the second row
        if narrow:
            for wdg in moving:
                self.bar_layout.removeWidget(wdg)
            self.bar_layout.insertStretch(self.bar_layout.indexOf(self.b_pin), 1)
            for wdg in moving:
                self.bar2_layout.addWidget(wdg, 1 if wdg is self.formula else 0)
            self.bar2.show()
            self.compact_bar(True)
        else:
            for wdg in moving:
                self.bar2_layout.removeWidget(wdg)
            for i in range(self.bar_layout.count()):
                if self.bar_layout.itemAt(i).spacerItem() is not None:
                    self.bar_layout.takeAt(i)               # the stretch
                    break
            at = self.bar_layout.indexOf(self.b_pin)
            for n, wdg in enumerate(moving):
                self.bar_layout.insertWidget(at + n, wdg, 1 if wdg is self.formula else 0)
            self.bar2.hide()
            self.compact_bar(False)
        for wdg in moving:
            wdg.show()
        if had_focus:
            self.formula.setFocus()

    def compact_bar(self, on):
        """Narrow window: the buttons closer together, so it can be about half as wide."""
        self.bar_layout.setSpacing(2 if on else 4)
        self.bar_layout.setContentsMargins(4 if on else 6, 5, 4 if on else 6, 5)
        self.bar2_layout.setContentsMargins(4 if on else 6, 0, 4 if on else 6, 5)
        self.sep.setVisible(not on)
        for b in (self.b_fx, self.b_pct, self.b_sum, self.b_eq, self.b_bold, self.b_shade, self.b_pin, self.b_more):
            b.setStyleSheet("QToolButton { padding: 1px 1px; }" if on else "")

    # ---------------------------------------------------------------- 1.8.3: another window (Ctrl+N)
    def new_window(self):
        """Ross Calc again, in a window of its own, with a new list (so the two never write over each other)."""
        self.finish_typing()
        self.save()
        g = self.geometry()
        try:
            subprocess.Popen([sys.executable, os.path.abspath(__file__), "--new", "--at=%d,%d" % (g.x() + 36, g.y() + 36)],
                             start_new_session=True, stdin=subprocess.DEVNULL)
            self.status.setText("A new window, with a list of its own")
        except OSError as e:
            self.status.setText("Couldn't open a new window: %s" % e.strerror)

    def start_fresh(self):
        self.new_list("New List")
        self.status.setText("A new window: Ctrl+O for your other lists, Open a File for a file")

    def forget_if_empty(self):
        """A new window closed without anything typed in it: its empty list isn't kept."""
        if not self.fresh or self.sheet.raw or self.list.get("file") or not self.list.get("id"):
            return
        lid = self.list["id"]
        ix = self.read_index()
        rest = [l for l in ix["lists"] if l.get("id") != lid]
        if not rest:
            return
        ix["lists"] = rest
        if ix.get("current") == lid:
            ix["current"] = max(rest, key=lambda l: l.get("updated", 0)).get("id")
        self._write_json(LISTS_FILE, ix)
        try:
            os.remove(self.list_path(lid))
        except OSError:
            pass

    def closeEvent(self, e):
        ed = self.delegate.editor
        if ed is not None and self.table.state() == QAbstractItemView.State.EditingState:
            self.commit(self.table.currentRow(), self.table.currentColumn(), ed.text())
        elif self.formula_editing() and self.formula.hasFocus():
            self.commit(self.table.currentRow(), self.table.currentColumn(), self.formula.text())
        self.saver.stop()
        self.save()
        self.forget_if_empty()
        super().closeEvent(e)


def main(argv):
    app = QApplication(argv)
    app.setApplicationName(APP_NAME)
    app.setDesktopFileName("ross-calc")
    app.setStyle("Fusion")              # follows the light or dark colours everywhere (menus, scroll bars, dialogs)
    app.setWindowIcon(QIcon.fromTheme("ross-calc"))
    if "Inter" in QFontDatabase.families():
        app.setFont(QFont("Inter", 10))
    w = Window(fresh="--new" in argv)
    at = next((a[5:] for a in argv if a.startswith("--at=")), None)
    if at:                                          # a new window: a little below and right of the one it came from
        try:
            x, y = (int(v) for v in at.split(","))
            w.move(x, y)
        except ValueError:
            pass
    w.show()
    return app.exec()


if __name__ == "__main__":
    sys.exit(main(sys.argv))
