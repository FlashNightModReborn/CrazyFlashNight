"""Validate human-edited posture and recoil data. Positions use local dressup units."""
from gun_source import read_json
from gun_mechanics import load_mechanics


def require(ok, message):
    if not ok:
        raise ValueError("tuning.json: " + message)


def scalar(v, lo=-512, hi=512):
    return type(v) in (float, int) and lo <= v <= hi


def point(v):
    return type(v) is dict and set(v) == {"x", "y"} and all(scalar(n) for n in v.values())


def validate_fit(k, fit):
    require(type(fit) is dict and fit and fit.keys() <= {"rest", "lift", "trigger", "grip", "deployed", "roll", "stock", "brace"}, k)
    for name, value in fit.items():
        if name in ("trigger", "grip"):
            require(point(value), k + "." + name)
        elif name == "roll":
            require(scalar(value, -12, 12), k + "." + name)
        elif name == "deployed":
            require(type(value) is bool, k + "." + name)
        elif name == "brace":
            limits = {"lean": (-12, 8), "drop": (0, 15), "nearDrop": (0, 15),
                      "headLift": (0, 12), "headPitch": (-24, 12),
                      "triggerPitch": (-36, 18), "gripPitch": (-45, 25)}
            require(type(value) is dict and value.keys() == limits.keys()
                    and all(scalar(value[n], *span) for n, span in limits.items()), k + ".brace")
            require("trigger" in fit and "grip" in fit and not {"stock", "roll", "deployed"} & fit.keys(),
                    k + ".brace contacts")
        elif name == "stock":
            require(type(value) is dict and value.keys() <= {"x", "y", "carry", "headLift"}
                    and scalar(value.get("x")) and scalar(value.get("y"))
                    and scalar(value.get("headLift", 0), 0, 12), k + ".stock")
            if "carry" in value:
                require(point(value["carry"]) and fit.get("roll") and "trigger" in fit and "grip" in fit,
                        k + ".stock.carry")
        else:
            require(scalar(value), k + "." + name)


def load_tuning(root):
    data = read_json(root / "tools/gun-performance/tuning.json")
    require(type(data) is dict and set(data) == {"curves", "families", "weapons"} and
            all(type(d) is dict for d in data.values()), "expected curves, families, weapons")
    curves, families, weapons = (data[k] for k in ("curves", "families", "weapons"))
    for name, arc in curves.items():
        require(type(arc) is list and 2 <= len(arc) <= 48 and arc[0] == 0 and
                all(scalar(x, 0, 2) for x in arc) and max(arc) >= 0.1, name)
    fields = {"rest", "lift", "travel", "climb", "decay", "arc", "support"}
    supported = {"rifle", "braced", "pump", "bullpup", "compact", "handcannon", "hunting",
                 "low", "manual", "pistol", "shoulder", "authored"}
    result = {}
    for family, values in families.items():
        require(family in supported and type(values) is dict and
                set(values) == ({"members"} if family == "authored" else fields | {"members"}), family)
        members = values["members"]
        require(type(members) is list and members, family)
        for k in members:
            require(type(k) is str and k.startswith("枪-") and k not in result, str(k))
            extra = weapons.get(k, {})
            require(type(extra) is dict and extra.keys() <= fields | {"fit", "legacy"}, k)
            if "fit" in extra:
                validate_fit(k, extra["fit"])
                if "brace" in extra["fit"]:
                    require(family == "shoulder", k + ".brace family")
                if "stock" in extra["fit"]:
                    require(family == "shoulder" and not extra["fit"].get("deployed"), k + ".stock family")
            if "legacy" in extra:
                require(extra["legacy"] in ("slide", "pump", "belt", "boltCatch", "rock", "top"), k)
            row = {name: v for name, v in values.items() if name != "members"}
            row.update(extra)
            if family != "authored":
                require(all(scalar(row[n]) for n in ("rest", "lift")) and scalar(row["travel"], 0, 64)
                        and scalar(row["climb"], -20, 20) and scalar(row["decay"], 0, 1)
                        and type(row["support"]) is bool, k)
            else:
                require(row.keys() <= {"legacy", "arc", "fit"}, k)
                require(row.get("legacy") in ("slide", "pump", "belt") and
                        (row["legacy"] != "belt" or "arc" in row), k)
            if "arc" in row:
                require(type(row["arc"]) is str and row["arc"] in curves, k)
                row["arc"] = curves[row["arc"]]
            result[k] = dict(family=family, **row)
    require(len(result) == 386 and weapons.keys() <= result.keys(), "missing or unknown weapon")
    # Keep the three independent authoring surfaces separate. Runtime only
    # pays for one lazy decode, cached on this generation's profile record.
    path = root / "tools/gun-performance"
    atlas = read_json(root / "data/gun-atlas/atlas.v1.json")["dressups"]
    clocks = read_json(path / "texture-clocks.json")
    require(type(clocks) is list and all(isinstance(k, str) and k in result for k in clocks)
            and len(clocks) == len(set(clocks)), "texture clock list")
    for k in clocks:
        result[k]["clockDriven"] = True
    rules = read_json(path / "reload-audio.json")
    require(type(rules) is dict and set(rules) == {"长枪", "手枪", "weapons"} and
            all(type(d) is dict for d in rules.values()) and rules["weapons"].keys() <= result.keys(),
            "reload sound map")
    for k, tune in result.items():
        slot = atlas[k]["identity"]["slotUse"]
        long_gun = slot == "长枪"
        require(slot in ("长枪", "手枪") and type(rules["weapons"].get(k, {})) is dict, k)
        row = {**rules[slot], **rules["weapons"].get(k, {})}
        require(set(row) == ({"rack"} if long_gun else {"rack", "dualRack"}), k)
        # XFL sound subclip IDs. Zero means do not gate any authored cue.
        require(all(type(n) is int and n in (0, 4 if long_gun else 6) for n in row.values()), k)
        tune.update(row)
    for k, values in load_mechanics(root).items():
        require(k in result and type(values) is dict and
                not values.keys() & result[k].keys(), "unknown or overlapping mechanism " + k)
        result[k].update(values)
    return result
