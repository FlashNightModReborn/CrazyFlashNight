"""Per-dressup movement and empty-action exceptions in CF7GUN1 tuning."""
from gun_source import read_json


def load_mechanics(root):
    folder = root / "tools/gun-performance"
    data = read_json(folder / "mechanics.json")
    if not isinstance(data, dict):
        raise ValueError("expected gun mechanics keyed by dressup")
    profiles = {**read_json(folder / "pilot-paths.json"),
                **read_json(folder / "batch32.json")["profiles"],
                **read_json(folder / "series.json")["profiles"]}
    for key, row in data.items():
        def require(ok, message):
            if not ok:
                raise ValueError(f"{key}: {message}")
        require(key in profiles and type(row) is dict and row, "unknown or empty mechanics")
        profile = profiles[key]
        paths = profile["paths"]
        require("bolt" in paths and not any(profile.get(k) for k in
                ("nativeFire", "reloadOnly", "noDrop", "shellRack", "manualBolt")),
                "expected a visible, independent action cut")
        require(row.keys() <= {"cycleMode", "lock", "emptyAction", "openBolt"},
                "unsupported mechanics key")
        if "cycleMode" in row:
            require(row["cycleMode"] in ("reciprocating", "fixed"), "unknown cycleMode")
        if "openBolt" in row:
            require(row["openBolt"] is True and not {"lock", "emptyAction"} & row.keys(),
                    "openBolt already implies no catch and an empty cocking stroke")
        if "lock" in row or "emptyAction" in row:
            lock = row.get("lock")
            action = row.get("emptyAction")
            require(lock in ("none", "port", "bolt", "both"), "unknown empty stop")
            require(action in ("pull", "release", "none"), "unknown empty action")
            require(lock not in ("port", "both") or "port" in paths, "missing port cut")
            require((action == "release") == (lock != "none"), "empty action conflicts with catch")
    return data
