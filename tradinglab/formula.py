"""Closed formula language for strategies proposed by the agent (spec section 8 level 4, section 13).

The model writes text such as ``sma(close, fast) > sma(close, slow) and rsi(close, 14) < 70``. A hand-written
parser turns it into a tree whose nodes can only be numbers, the ``close`` series, declared parameters,
arithmetic/comparison/logic and the functions in ``FUNCTIONS``. The tree is evaluated with pandas by
dispatching on node types. Nothing the model writes is ever handed to Python's eval/exec/import machinery,
and no operator can read a file, the network or a future bar (all windows look backwards).
"""
from __future__ import annotations

import hashlib
import itertools
import json
import math
import re
from dataclasses import dataclass
from typing import Callable

import numpy as np
import pandas as pd

from tradinglab.indicators import rsi as wilder_rsi

MAX_LEN = 400
MAX_NODES = 80
MAX_DEPTH = 14
MAX_PARAMS = 6
MAX_COMBOS = 20
WINDOW_MIN, WINDOW_MAX = 1, 260
SERIES = ("close",)
KEYWORDS = ("and", "or", "not")


class FormulaError(ValueError):
    """Message in Spanish: it is shown to the user as the reason a proposal was discarded."""


# --- operators -------------------------------------------------------------------------------------------
# Argument kinds: "x" any expression (series or number), "w" whole window 1..260, "k" plain number.

def _df(v, like: pd.DataFrame) -> pd.DataFrame:
    return v if isinstance(v, pd.DataFrame) else pd.DataFrame(float(v), index=like.index, columns=like.columns)


def _shift(v, n: int):
    return v.shift(n) if isinstance(v, pd.DataFrame) else v


def _rsi(x: pd.DataFrame, n: int) -> pd.DataFrame:
    out = pd.DataFrame(np.nan, index=x.index, columns=x.columns)
    for c in x.columns:
        col = x[c].dropna()
        if len(col):
            out.loc[col.index, c] = pd.Series(wilder_rsi(col.tolist(), n), index=col.index, dtype=float)
    return out


def _ema(x: pd.DataFrame, n: int) -> pd.DataFrame:
    return x.ewm(span=n, adjust=False, min_periods=n).mean()


@dataclass(frozen=True)
class Op:
    args: str
    doc: str
    fn: Callable


FUNCTIONS: dict[str, Op] = {
    "sma": Op("xw", "sma(x, n): media simple de n sesiones", lambda x, n: x.rolling(n).mean()),
    "ema": Op("xw", "ema(x, n): media exponencial de n sesiones", _ema),
    "rsi": Op("xw", "rsi(x, n): RSI de Wilder (0–100)", _rsi),
    "macd": Op("xww", "macd(x, rápida, lenta): línea MACD: ema rápida − ema lenta", lambda x, f, s: _ema(x, f) - _ema(x, s)),
    "macd_signal": Op("xwww", "macd_signal(x, rápida, lenta, señal): señal del MACD: ema de g sesiones de la línea MACD", lambda x, f, s, g: _ema(_ema(x, f) - _ema(x, s), g)),
    "bb_upper": Op("xwk", "bb_upper(x, n, k): banda de Bollinger superior: media + k desviaciones", lambda x, n, k: x.rolling(n).mean() + k * x.rolling(n).std(ddof=0)),
    "bb_lower": Op("xwk", "bb_lower(x, n, k): banda de Bollinger inferior: media − k desviaciones", lambda x, n, k: x.rolling(n).mean() - k * x.rolling(n).std(ddof=0)),
    "ret": Op("xw", "ret(x, n): rentabilidad de las últimas n sesiones (0.05 = 5 %)", lambda x, n: x / x.shift(n) - 1),
    "volatility": Op("xw", "volatility(x, n): volatilidad anualizada de n sesiones (0.2 = 20 %)", lambda x, n: x.pct_change(fill_method=None).rolling(n).std() * math.sqrt(252)),
    "highest": Op("xw", "highest(x, n): máximo de las últimas n sesiones, incluida la de hoy (para rupturas: close > lag(highest(close, n), 1))", lambda x, n: x.rolling(n).max()),
    "lowest": Op("xw", "lowest(x, n): mínimo de las últimas n sesiones, incluida la de hoy (para rupturas: close < lag(lowest(close, n), 1))", lambda x, n: x.rolling(n).min()),
    "zscore": Op("xw", "zscore(x, n): desviaciones respecto a la media de n sesiones", lambda x, n: (x - x.rolling(n).mean()) / x.rolling(n).std(ddof=0)),
    "lag": Op("xw", "lag(x, n): valor de hace n sesiones", lambda x, n: _shift(x, n)),
    "rank": Op("x", "rank(x): posición entre los activos del universo ese día (0 peor … 1 mejor)", lambda x: x.rank(axis=1, pct=True)),
    "cross_above": Op("xx", "cross_above(a, b): verdadero el día que a cruza por encima de b", lambda a, b: (a > b) & (_shift(a, 1) <= _shift(b, 1))),
    "cross_below": Op("xx", "cross_below(a, b): verdadero el día que a cruza por debajo de b", lambda a, b: (a < b) & (_shift(a, 1) >= _shift(b, 1))),
    "abs": Op("x", "abs(x): valor absoluto", lambda x: x.abs() if isinstance(x, pd.DataFrame) else abs(x)),
    "min": Op("xx", "min(a, b): el menor de dos valores", lambda a, b: np.minimum(a, b)),
    "max": Op("xx", "max(a, b): el mayor de dos valores", lambda a, b: np.maximum(a, b)),
}
COMPARE = ("<=", ">=", "==", "!=", "<", ">")
ARITH = ("+", "-", "*", "/")


def reference() -> str:
    """Operator list for the agent's prompt and the UI."""
    return "\n".join(op.doc for op in FUNCTIONS.values())


# --- parser ----------------------------------------------------------------------------------------------

_TOKEN = re.compile(r"\s*(?:(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(<=|>=|==|!=|[-+*/(),<>]))")


def tokenize(text: str) -> list[str]:
    if not isinstance(text, str) or not text.strip():
        raise FormulaError("La fórmula está vacía.")
    if len(text) > MAX_LEN:
        raise FormulaError(f"La fórmula es demasiado larga (máximo {MAX_LEN} caracteres).")
    out, pos = [], 0
    while pos < len(text):
        if text[pos:].strip() == "":
            break
        m = _TOKEN.match(text, pos)
        if not m or m.end() == pos:
            at = pos + len(text[pos:]) - len(text[pos:].lstrip())
            bad = text[at]
            snippet = text[max(0, at - 15): at + 15]
            raise FormulaError(f"Carácter no permitido en la fórmula: «{bad}» (en «{snippet}»).")
        out.append(m.group(1) or m.group(2) or m.group(3))
        pos = m.end()
    return out


# Tree nodes are plain tuples: ("num", v) ("series", name) ("param", name) ("call", fn, [args])
# ("neg", a) ("bin", op, a, b) ("cmp", op, a, b) ("and", a, b) ("or", a, b) ("not", a)

class _Parser:
    def __init__(self, tokens: list[str], params: dict):
        self.t, self.i, self.params, self.nodes, self.depth = tokens, 0, params, 0, 0

    def peek(self):
        return self.t[self.i] if self.i < len(self.t) else None

    def take(self, expected: str | None = None) -> str:
        tok = self.peek()
        if tok is None or (expected is not None and tok != expected):
            raise FormulaError(f"Se esperaba «{expected}»." if expected else "La fórmula termina antes de tiempo.")
        self.i += 1
        return tok

    def node(self, n, depth: int):
        self.nodes += 1
        if self.nodes > MAX_NODES:
            raise FormulaError(f"La fórmula es demasiado compleja (máximo {MAX_NODES} elementos).")
        return n

    def nest(self, delta: int) -> None:
        """Parentheses and function calls: at most MAX_DEPTH levels."""
        self.depth += delta
        if self.depth > MAX_DEPTH:
            raise FormulaError("La fórmula está demasiado anidada.")

    def parse(self):
        tree = self.or_(0)
        if self.peek() is not None:
            raise FormulaError(f"Sobra texto al final de la fórmula: «{self.peek()}».")
        return tree

    def or_(self, d):
        a = self.and_(d + 1)
        while self.peek() == "or":
            self.take()
            a = self.node(("or", a, self.and_(d + 1)), d)
        return a

    def and_(self, d):
        a = self.not_(d + 1)
        while self.peek() == "and":
            self.take()
            a = self.node(("and", a, self.not_(d + 1)), d)
        return a

    def not_(self, d):
        if self.peek() == "not":
            self.take()
            return self.node(("not", self.not_(d + 1)), d)
        return self.cmp(d + 1)

    def cmp(self, d):
        a = self.sum(d + 1)
        if self.peek() in COMPARE:
            op = self.take()
            a = self.node(("cmp", op, a, self.sum(d + 1)), d)
            if self.peek() in COMPARE:
                raise FormulaError("Encadena comparaciones con «and» (por ejemplo: a < b and b < c).")
        return a

    def sum(self, d):
        a = self.term(d + 1)
        while self.peek() in ("+", "-"):
            op = self.take()
            a = self.node(("bin", op, a, self.term(d + 1)), d)
        return a

    def term(self, d):
        a = self.unary(d + 1)
        while self.peek() in ("*", "/"):
            op = self.take()
            a = self.node(("bin", op, a, self.unary(d + 1)), d)
        return a

    def unary(self, d):
        if self.peek() == "-":
            self.take()
            return self.node(("neg", self.unary(d + 1)), d)
        return self.atom(d + 1)

    def atom(self, d):
        tok = self.take()
        if tok == "(":
            self.nest(1)
            inner = self.or_(d + 1)
            self.take(")")
            self.nest(-1)
            return inner
        if re.fullmatch(r"\d+(?:\.\d+)?", tok):
            return self.node(("num", float(tok)), d)
        if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", tok):
            if self.peek() == "(":
                if tok not in FUNCTIONS:
                    raise FormulaError(f"La función «{tok}» no está en la lista permitida.")
                self.take("(")
                self.nest(1)
                args = []
                if self.peek() != ")":
                    args.append(self.or_(d + 1))
                    while self.peek() == ",":
                        self.take()
                        args.append(self.or_(d + 1))
                self.take(")")
                self.nest(-1)
                op = FUNCTIONS[tok]
                if len(args) != len(op.args):
                    raise FormulaError(f"«{tok}» necesita {len(op.args)} argumento(s) y recibió {len(args)}.")
                for kind, a in zip(op.args, args):
                    if kind in "wk" and a[0] not in ("num", "param"):
                        raise FormulaError(f"En «{tok}», los periodos y factores deben ser un número o un parámetro.")
                return self.node(("call", tok, args), d)
            if tok in SERIES:
                return self.node(("series", tok), d)
            if tok in self.params:
                return self.node(("param", tok), d)
            if tok in FUNCTIONS:
                raise FormulaError(f"«{tok}» es una función: úsala con paréntesis.")
            raise FormulaError(f"«{tok}» no es una serie, parámetro ni función permitida.")
        raise FormulaError(f"Símbolo inesperado: «{tok}».")


def parse(text: str, params: dict) -> tuple:
    return _Parser(tokenize(_normalize(text)), params).parse()


def _normalize(text):
    """Models often write `params.fast` for the declared parameter `fast`: accept it as that same name."""
    return re.sub(r"\bparams\.([a-z][a-z0-9_]*)\b", r"\1", text) if isinstance(text, str) else text


# --- evaluation ------------------------------------------------------------------------------------------

def _scalar(node, p: dict) -> float:
    return float(node[1]) if node[0] == "num" else float(p[node[1]])


def check_scalars(tree, p: dict) -> None:
    """Window arguments must be whole numbers inside 1..260 with these parameter values."""
    kind = tree[0]
    if kind == "call":
        op = FUNCTIONS[tree[1]]
        for k, a in zip(op.args, tree[2]):
            if k == "w":
                v = _scalar(a, p)
                if v != int(v) or not WINDOW_MIN <= v <= WINDOW_MAX:
                    raise FormulaError(f"En «{tree[1]}», el periodo debe ser un entero entre {WINDOW_MIN} y {WINDOW_MAX} (vale {v:g}).")
            elif k == "k":
                v = _scalar(a, p)
                if not math.isfinite(v) or not 0 < v <= 10:
                    raise FormulaError(f"En «{tree[1]}», el factor debe estar entre 0 y 10 (vale {v:g}).")
            else:
                check_scalars(a, p)
    elif kind in ("bin", "cmp"):
        check_scalars(tree[2], p)
        check_scalars(tree[3], p)
    elif kind in ("and", "or"):
        check_scalars(tree[1], p)
        check_scalars(tree[2], p)
    elif kind in ("neg", "not"):
        check_scalars(tree[1], p)


def evaluate(tree, close: pd.DataFrame, p: dict):
    kind = tree[0]
    if kind == "num":
        return tree[1]
    if kind == "series":
        return close
    if kind == "param":
        return float(p[tree[1]])
    if kind == "neg":
        return -evaluate(tree[1], close, p)
    if kind == "not":
        return ~as_bool(evaluate(tree[1], close, p), close)
    if kind in ("and", "or"):
        a, b = as_bool(evaluate(tree[1], close, p), close), as_bool(evaluate(tree[2], close, p), close)
        return (a & b) if kind == "and" else (a | b)
    if kind == "bin":
        a, b = evaluate(tree[2], close, p), evaluate(tree[3], close, p)
        op = tree[1]
        if op == "/":
            if isinstance(b, pd.DataFrame):
                return a / b.where(b != 0)
            return a / b if b != 0 else _df(np.nan, close)
        return a + b if op == "+" else a - b if op == "-" else a * b
    if kind == "cmp":
        a, b = evaluate(tree[2], close, p), evaluate(tree[3], close, p)
        a = _df(a, close)  # a DataFrame on the left keeps every comparison element-wise
        return {"<": a < b, ">": a > b, "<=": a <= b, ">=": a >= b, "==": a == b, "!=": a != b}[tree[1]]
    if kind == "call":
        op = FUNCTIONS[tree[1]]
        vals = []
        for k, a in zip(op.args, tree[2]):
            if k == "w":
                vals.append(int(_scalar(a, p)))
            elif k == "k":
                vals.append(_scalar(a, p))
            else:
                vals.append(_df(evaluate(a, close, p), close))
        return op.fn(*vals)
    raise FormulaError("Nodo desconocido.")  # unreachable: the parser only builds the kinds above


def as_bool(v, close: pd.DataFrame) -> pd.DataFrame:
    if isinstance(v, pd.DataFrame):
        if v.dtypes.apply(lambda t: t == bool).all():
            return v
        return v.fillna(0).astype(float) != 0
    return _df(1.0 if v else 0.0, close) != 0


# --- proposals as strategies -----------------------------------------------------------------------------

def validate(spec: dict) -> dict:
    """Checks a proposal and returns its normalized form, or raises FormulaError with the reason."""
    if not isinstance(spec, dict):
        raise FormulaError("La propuesta no es un objeto JSON.")
    label = str(spec.get("name") or spec.get("label") or "").strip()[:60]
    if not label:
        raise FormulaError("La propuesta no tiene nombre.")
    idea = str(spec.get("idea") or "").strip()[:600]
    raw_params = spec.get("params") or {}
    if not isinstance(raw_params, dict) or len(raw_params) > MAX_PARAMS:
        raise FormulaError(f"Los parámetros deben ser un objeto con como máximo {MAX_PARAMS} valores.")
    params: dict[str, float] = {}
    for k, v in raw_params.items():
        if not re.fullmatch(r"[a-z][a-z0-9_]{0,19}", str(k)) or k in FUNCTIONS or k in SERIES or k in KEYWORDS:
            raise FormulaError(f"Nombre de parámetro no válido: «{k}».")
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or abs(v) > 1000:
            raise FormulaError(f"El parámetro «{k}» debe ser un número entre −1000 y 1000.")
        params[k] = int(v) if float(v).is_integer() else float(v)
    entry = str(spec.get("entry") or "").strip()
    exit_ = spec.get("exit")
    exit_ = str(exit_).strip() if exit_ not in (None, "") else None
    trees = [parse(entry, params)] + ([parse(exit_, params)] if exit_ else [])
    for t in trees:
        check_scalars(t, params)
    grid = _grid(spec.get("grid"), params, trees)
    return {"name": label, "idea": idea, "entry": entry, "exit": exit_, "params": params, "grid": grid}


def _grid(raw, params: dict, trees: list) -> dict[str, list]:
    if not raw:
        return {}
    if not isinstance(raw, dict):
        raise FormulaError("La rejilla debe ser un objeto {parámetro: [valores]}.")
    grid = {}
    for k, values in raw.items():
        if k not in params:
            raise FormulaError(f"La rejilla usa «{k}», que no es un parámetro.")
        if not isinstance(values, list) or not values or len(values) > 5:
            raise FormulaError(f"La rejilla de «{k}» debe tener entre 1 y 5 valores.")
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in values):
            raise FormulaError(f"La rejilla de «{k}» solo admite números.")
        grid[k] = [int(v) if float(v).is_integer() else float(v) for v in values]
    for k in grid:  # the declared value is always tried
        if params[k] not in grid[k]:
            grid[k].insert(0, params[k])
    # Too many combinations: drop the values farthest from the declared one, from the longest list first.
    # Fewer combinations only make overfitting less likely, so trimming is safe.
    while math.prod(len(v) for v in grid.values()) > MAX_COMBOS:
        k = max(grid, key=lambda name: len(grid[name]))
        grid[k].remove(max((v for v in grid[k] if v != params[k]), key=lambda v: abs(v - params[k])))
    for values in itertools.product(*grid.values()):
        p = {**params, **dict(zip(grid, values))}
        for t in trees:
            check_scalars(t, p)
    return grid


def key(spec: dict) -> str:
    """Same formula and parameters → same key, to avoid testing a duplicate twice."""
    norm = {"entry": re.sub(r"\s+", "", spec["entry"]), "exit": re.sub(r"\s+", "", spec["exit"] or ""), "params": spec["params"]}
    return hashlib.sha256(json.dumps(norm, sort_keys=True).encode()).hexdigest()[:16]


def formula_class(spec: dict, name: str):
    """A Strategy subclass driven by a validated formula. Entry/exit with hysteresis, one sleeve per symbol."""
    from strategies.base import Strategy, hysteresis

    entry_tree = parse(spec["entry"], spec["params"])
    exit_tree = parse(spec["exit"], spec["params"]) if spec.get("exit") else None
    trees = [entry_tree] + ([exit_tree] if exit_tree else [])

    class FormulaStrategy(Strategy):
        def weights(self, close: pd.DataFrame) -> pd.DataFrame:
            enter = as_bool(evaluate(entry_tree, close, self.p), close)
            leave = as_bool(evaluate(exit_tree, close, self.p), close) if exit_tree else ~enter
            out = pd.DataFrame(0.0, index=close.index, columns=close.columns)
            n = close.shape[1]
            for sym in close.columns:
                has = close[sym].notna()
                pos = hysteresis(enter[sym] & has, leave[sym] | ~has)
                out[sym] = pos / n
            return out

        @classmethod
        def valid(cls, p):
            try:
                for t in trees:
                    check_scalars(t, p)
                return True
            except FormulaError:
                return False

    FormulaStrategy.name = name
    FormulaStrategy.label = spec["name"]
    FormulaStrategy.description = spec["idea"] or spec["entry"]
    FormulaStrategy.params = dict(spec["params"])
    FormulaStrategy.grid = dict(spec.get("grid") or {})
    FormulaStrategy.formula = spec
    FormulaStrategy.__name__ = FormulaStrategy.__qualname__ = f"Formula_{name}"
    return FormulaStrategy
