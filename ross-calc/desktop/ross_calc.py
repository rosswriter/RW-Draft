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
import sys

from PyQt6.QtCore import QPointF, QByteArray, QEvent, QItemSelectionModel, QModelIndex, QSize, Qt, QTimer
from PyQt6.QtGui import QBrush, QAction, QColor, QPalette, QPixmap, QFont, QFontDatabase, QIcon, QKeySequence, QPainter, QPen, QShortcut
from PyQt6.QtWidgets import (QPushButton, QSizePolicy, QAbstractItemView, QApplication, QComboBox, QHBoxLayout, QHeaderView, QInputDialog, QLabel, QLineEdit,
                             QMainWindow, QMenu, QMessageBox, QStyledItemDelegate, QTableWidget, QTableWidgetItem,
                             QToolButton, QVBoxLayout, QWidget)

APP_NAME = "Ross Calc"
VERSION = "1.7.1"
COLS = 26            # A to Z
ROWS = 200
DATA_DIR = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "ross-calc")
DATA_FILE = os.path.join(DATA_DIR, "sheet.json")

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
    # + x / (B2xB3, A1+A2) makes it a sum (1.7.0)
    if not any(k in ("num", "name") or (k == "op" and v in "+*/^") for k, v in toks):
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
]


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


def scan(sheet, r, c, direction):
    """1.6.1: every number above in the column ("col"), or to the left in the row ("row"), however many empty cells
    or headings lie between: (range, count) from the first number to the cell before this one, or None."""
    first, count = -1, 0
    end = r if direction == "col" else c
    before = None
    for i in range(end):
        rr, cc = (i, c) if direction == "col" else (r, i)
        if _is_total(sheet, rr, cc, direction):
            if count:
                before = (first, count, i)
            first, count = -1, 0
            continue
        if _is_number_at(sheet, rr, cc):
            if first < 0:
                first = i
            count += 1
    if first < 0 and before:        # nothing new since the last total: the numbers before it
        first, count, end = before
    if first < 0:
        return None
    if direction == "col":
        return "%s:%s" % (ref_name(first, c), ref_name(end - 1, c)), count
    return "%s:%s" % (ref_name(r, first), ref_name(r, end - 1)), count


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


def command_suggestions(sheet, r, c, text):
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
    def __init__(self):
        super().__init__()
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
        self.table.horizontalHeader().sectionResized.connect(lambda *_: self.save_soon())
        lay.addWidget(self.table, 1)

        # 1.7.0: the quick signs at the bottom: x / + - (shown as × ÷ + −)
        opbar = QWidget()
        opbar.setObjectName("opbar")
        ol = QHBoxLayout(opbar)
        ol.setContentsMargins(8, 6, 8, 3)
        ol.setSpacing(6)
        for sign, op, tip in (("\u00d7", "\u00d7", "Times (also x or *)"), ("\u00f7", "\u00f7", "Divided by (also /)"),
                              ("+", "+", "Plus"), ("\u2212", "-", "Minus")):
            b = QPushButton()
            b.setIcon(QIcon(op_icon(op)))          # 1.7.1: drawn, so ÷ keeps its dots at any size
            b.setIconSize(QSize(16, 16))
            b.setObjectName("op")
            b.setToolTip(tip)
            b.setFocusPolicy(Qt.FocusPolicy.NoFocus)
            b.setCursor(Qt.CursorShape.PointingHandCursor)
            b.setMinimumWidth(40)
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
                           ("Ctrl+L", self.focus_namebox), ("F1", self.show_help)):
            sc = QShortcut(QKeySequence(keys), self)
            sc.activated.connect(slot)

        self.saver = QTimer(self)
        self.saver.setSingleShot(True)
        self.saver.setInterval(400)
        self.saver.timeout.connect(self.save)
        self.pt = 11.0
        self.load()
        self.loading = False
        self.apply_style()
        self.table.setCurrentCell(0, 0)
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
        text = command_formula(self.sheet, r, c, text) or complete_brackets(text)   # addcol -> =SUM(...); ( closed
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
            "Numbers can have £, commas or % (£1,250.50, 15%).\n\n"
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
            "Ctrl+Shift+D: dark mode (also in the ⋮ menu)\n\n"
            "Everything is kept, also after closing, until you clear it."))

    # ---------------------------------------------------------------- keeping it
    def save_soon(self):
        if not self.loading:
            self.saver.start()

    def save(self):
        hh = self.table.horizontalHeader()
        data = {
            "version": 1,
            "cells": {ref_name(r, c): t for (r, c), t in sorted(self.sheet.raw.items())},
            "widths": {col_name(c): hh.sectionSize(c) for c in range(COLS) if hh.sectionSize(c) != 96},
            "on_top": bool(self.windowFlags() & Qt.WindowType.WindowStaysOnTopHint),
            "geometry": bytes(self.saveGeometry().toBase64()).decode(),
            "text_size": self.pt,
            "dark": self.dark,
            "format": {ref_name(r, c): f for (r, c), f in sorted(self.fmt.items())},
            "heights": {str(r + 1): h for r, h in sorted(self.heights.items())},
            "current": ref_name(max(0, self.table.currentRow()), max(0, self.table.currentColumn())),
        }
        try:
            os.makedirs(DATA_DIR, exist_ok=True)
            tmp = DATA_FILE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=1)
            os.replace(tmp, DATA_FILE)
        except OSError as e:
            self.status.setText("Couldn't save: %s" % e.strerror)

    def load(self):
        try:
            with open(DATA_FILE, encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, ValueError):
            self.resize(520, 640)
            return
        for name, text in (data.get("cells") or {}).items():
            p = parse_ref(name)
            if p is not None and isinstance(text, str):
                self.sheet.raw[p] = text
        for name, w in (data.get("widths") or {}).items():
            p = parse_area(name + "1")
            if p is not None and isinstance(w, int):
                self.table.setColumnWidth(p[1], max(30, w))
        self.pt = float(data.get("text_size") or 11.0)
        self.dark = bool(data.get("dark", False))
        for name, f in (data.get("format") or {}).items():
            p = parse_ref(name)
            if p is not None and isinstance(f, dict):
                f = {k: v for k, v in f.items() if (k == "b" and v is True) or (k == "bg" and v in SHADE)}
                if f:
                    self.fmt[p] = f
        for name, h in (data.get("heights") or {}).items():
            if str(name).isdigit() and 1 <= int(name) <= ROWS and isinstance(h, int):
                self.heights[int(name) - 1] = max(14, h)
        geo = data.get("geometry")
        if geo:
            self.restoreGeometry(QByteArray.fromBase64(geo.encode()))
        else:
            self.resize(520, 640)
        if data.get("on_top"):
            self.toggle_on_top(True)
        self.refresh_cells()
        cur = parse_ref(data.get("current") or "A1")
        if cur:
            QTimer.singleShot(0, lambda: (self.table.setCurrentCell(*cur), self.selection_moved()))

    NARROW = 480          # under this the formula line (with B and shade) moves to a second row

    def resizeEvent(self, e):
        super().resizeEvent(e)
        narrow = self.width() < self.NARROW
        if narrow == self.bar2.isVisible():
            return
        had_focus = self.formula.hasFocus()
        moving = (self.b_bold, self.b_shade, self.formula)      # these go to the second row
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
        for b in (self.b_fx, self.b_sum, self.b_eq, self.b_bold, self.b_shade, self.b_pin, self.b_more):
            b.setStyleSheet("QToolButton { padding: 1px 1px; }" if on else "")

    def closeEvent(self, e):
        ed = self.delegate.editor
        if ed is not None and self.table.state() == QAbstractItemView.State.EditingState:
            self.commit(self.table.currentRow(), self.table.currentColumn(), ed.text())
        elif self.formula_editing() and self.formula.hasFocus():
            self.commit(self.table.currentRow(), self.table.currentColumn(), self.formula.text())
        self.saver.stop()
        self.save()
        super().closeEvent(e)


def main(argv):
    app = QApplication(argv)
    app.setApplicationName(APP_NAME)
    app.setDesktopFileName("ross-calc")
    app.setStyle("Fusion")              # follows the light or dark colours everywhere (menus, scroll bars, dialogs)
    app.setWindowIcon(QIcon.fromTheme("ross-calc"))
    if "Inter" in QFontDatabase.families():
        app.setFont(QFont("Inter", 10))
    w = Window()
    w.show()
    return app.exec()


if __name__ == "__main__":
    sys.exit(main(sys.argv))
