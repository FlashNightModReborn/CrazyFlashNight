"""One registry for CS6 targets and the automation consuming them."""
import json
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[2]
CONFIG = Path(__file__).with_name("modules.json")
LAYOUT = json.loads(CONFIG.read_text(encoding="utf-8"))
BASE = LAYOUT["base"]
PARENT = LAYOUT["parent"]
MODULES = LAYOUT["modules"]
LIBRARIES = {"base": BASE, **{key: row["path"] for key, row in MODULES.items()}}


def checked(name: str) -> str:
    p = PurePosixPath(name)
    if not name or p.is_absolute() or ".." in p.parts or "\\" in name or ":" in name or p.as_posix() != name:
        raise ValueError("Not a relative XFL name: " + repr(name))
    return name


def library(key, root=ROOT):
    return root / checked(LIBRARIES[key]) / "LIBRARY"


def module_for(name):
    """Choose the authoring family of a named action, never by basename."""
    matches = [k for k, spec in MODULES.items() if name.startswith(tuple(spec["roots"]))]
    if len(matches) > 1:
        raise ValueError("Overlapping module rules for " + name)
    return matches[0] if matches else "base"


def donor(name, root=ROOT):
    """Locate a canonical input for the generators that copy a cross-family donor.

    A retained draft can still be in the base. Dependencies of a moved action
    should be read relative to its own XFL unless its original linkage is needed.
    """
    checked(name)
    main = library("base", root) / (name + ".xml")
    if main.is_file():
        return main
    key = module_for(name)
    if key != "base":
        path = library(key, root) / (name + ".xml")
        if path.is_file():
            return path
    files = [library(k, root) / (name + ".xml") for k in MODULES]
    found = [p for p in files if p.is_file()]
    if len(found) != 1:
        raise ValueError("Expected one owner for %s, found %s" % (name, found))
    return found[0]
