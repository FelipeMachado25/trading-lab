"""Finds the strategy class behind a tournament result: one of the built-in seven, or an accepted
formula, whose definition travels inside the run payload (so old runs stay reproducible)."""
from __future__ import annotations

from strategies import BY_NAME

from .formula import formula_class


def strategy_class(result: dict):
    if result.get("formula"):
        return formula_class(result["formula"], result["name"])
    if result["name"] in BY_NAME:
        return BY_NAME[result["name"]]
    raise LookupError(f"unknown strategy {result['name']}")
