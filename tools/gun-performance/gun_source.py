"""Shared checks for gun artwork sources and the six-column runtime table."""
import json
import math
from pathlib import Path
import runpy


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate key {key!r}")
        result[key] = value
    return result


def finite(token):
    value = float(token)
    if not math.isfinite(value):
        raise ValueError(f"invalid number {token}")
    return value


def field(text):
    if any(char in text for char in ("\t", "\r", "\n", "\0")):
        raise ValueError(f"invalid field separator in {text[:80]!r}")
    return text


def read_json(path):
    """Preserve path insertion order (back to front) and reject ambiguous data."""
    def check(value):
        if isinstance(value, str):
            field(value)
        elif isinstance(value, list):
            for item in value:
                check(item)
        elif isinstance(value, dict):
            for key, item in value.items():
                field(key)
                check(item)

    try:
        data = json.loads(path.read_text("utf-8-sig"), object_pairs_hook=unique,
                          parse_float=finite, parse_constant=finite)
        check(data)
        return data
    except ValueError as exc:
        raise ValueError(f"{path}: {exc}") from exc


def run_build():
    """Keep the original CLIs as aliases for the one complete table build."""
    runpy.run_path(str(HERE / "build-gun-data.py"), run_name="__main__")
