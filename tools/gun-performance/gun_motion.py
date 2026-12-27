"""Join equipment motion presets to actual dressup IDs. Build-time only."""
import math
import re
import xml.etree.ElementTree as ET


def require(test, message):
    if not test:
        raise ValueError("gunMotion: " + message)


def numbers(node, identity):
    limits = {"travel": (0, 64), "climb": (-20, 20), "decay": (0, 1),
              "rest": (-256, 256), "lift": (-192, 192)}
    results = {}
    for key, text in node.attrib.items():
        if key in identity:
            continue
        require(key in limits, "unknown parameter " + key)
        n = float(text)
        low, high = limits[key]
        require(math.isfinite(n) and low <= n <= high, "out of range " + key)
        results[key] = n
    return results


def apply_motions(root, catalog, legacy, profiles, tuning):
    # Each visual owner has one immutable shape. An item can choose a
    # compatible clip family or replace scalar posture/recoil defaults.
    tree = ET.parse(root / "data/equipment/gun_motions.xml").getroot()
    require(tree.tag == "GunMotions" and tree.get("version") == "1", "wrong catalog")
    presets, overrides, bindings = {}, {}, {}
    for e in tree:
        require(len(e) == 0, "unexpected child")
        ref = e.get("ref", "")
        require(re.fullmatch("[a-z][a-z0-9_]*", ref), "bad reference " + ref)
        if e.tag == "Profile":
            label = e.get("label", "")
            require(ref not in presets and re.fullmatch("[一-鿿A-Za-z0-9·]{1,8}", label), ref)
            presets[ref] = (label, set(e.get("kinds", "").split(",")),
                            numbers(e, {"ref", "kinds", "label"}))
        else:
            key = e.get("id")
            require(e.tag == "Skin" and key in tuning and key not in overrides, str(key))
            overrides[key] = (ref, numbers(e, {"ref", "id"}))
    files = {r["sourceFile"] for r in catalog["itemsIndex"].values()}
    for file in files:
        for it in ET.parse(root / "data/items" / file).iter("item"):
            elements = it.findall("gunMotion")
            if not elements:
                continue
            name = it.findtext("name")
            require(len(elements) == 1 and name in catalog["itemsIndex"], str(name))
            raw = catalog["itemsIndex"][name]
            node = elements[0]
            require(not len(node) and not (node.text or "").strip(), name)
            ref = node.get("ref")
            cfg = (ref, numbers(node, {"ref"}))
            require(ref in presets and raw["sourceFile"] == file, name)
            # Only inherit to straight homologues. A changed geometry or action
            # gets its own Skin rule. A shared skin cannot disagree by alias.
            for key in {raw["baseDressup"], *raw["variants"].values()}:
                if key not in tuning:
                    continue  # coatings inherit after the donor is compiled
                if key != raw["baseDressup"] and key in overrides:
                    continue
                require(key not in bindings or bindings[key] == cfg, "shared dressup conflict " + name)
                bindings[key] = cfg

    for key, tune in tuning.items():
        kind = (legacy.get(key) or profiles[key]).get("mechanism")
        if not kind:
            kind = {"boltCatch":"box","belt":"belt","pump":"pump","slide":"grip",
                    "rock":"rock","top":"top"}[tune["legacy"]]
        default = "front_box" if kind == "box" and catalog["dressups"][key]["identity"]["slotUse"] == "手枪" else kind
        ref, extra = overrides.get(key, bindings.get(key, (default, {})))
        require(ref in presets, key + ": missing " + str(ref))
        label, kinds, shared = presets[ref]
        require(kind in kinds, key + ": incompatible " + ref + " for " + kind)
        effective = {**shared, **extra}
        require(not effective or tune["family"] != "authored", key + ": dedicated track")
        # Explicit calibration overrides the generic posture at bind. Keep both
        # representations in sync when an editor changes either axis.
        for axis in ("rest", "lift"):
            if axis in effective and axis in tune.get("fit", {}):
                tune["fit"][axis] = effective[axis]
        tune.update(effective)
        tune.update(motionRef=ref, motionLabel=label)
