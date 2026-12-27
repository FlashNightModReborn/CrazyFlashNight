"""Compile the first seven hand-traced skins and four batches into local coordinates."""
import copy
import hashlib

from gun_source import HERE, read_json, run_build


# The geometry audit also consumes the original ordered contours in PNG pixels.
PATHS = {key: spec["paths"] for key, spec in read_json(HERE / "pilot-paths.json").items()}


def signed_area(v):
    return sum(x * v[(j + 3) % len(v)] - v[j + 1] * v[(j + 2) % len(v)]
               for j, x in enumerate(v) if j % 2 == 0)


def coordinates(values, size):
    return (isinstance(values, list) and len(values) == size
            and all(type(v) in (int, float) for v in values))


def compile_profile(root, key, gun, record, pilot):
    p = gun["provenance"]
    if hashlib.sha256((root / p["pngUri"]).read_bytes()).hexdigest() != record["sha256"]:
        raise ValueError(f"{key}: preview changed, review contours")
    ox, oy, zoom = p["originX"], p["originY"], p["zoom"]
    if [ox, oy, zoom] != record["registration"] or zoom <= 0:
        raise ValueError(f"{key}: registration mismatch")

    def point(values):
        if not coordinates(values, 2):
            raise ValueError(f"{key}: invalid PNG coordinate {values}")
        return {"x": round((values[0] - ox) / zoom, 3), "y": round((values[1] - oy) / zoom, 3)}

    paths = record["paths"]
    a = copy.deepcopy(gun["anchors"])
    info = {"dressupId": key, "anchors": a, "classification": gun["classification"]}
    allowed = ({"mag", "bolt"}, {"mag", "bolt", "port"})
    if pilot:
        allowed += ({"pump"}, {"mag", "bolt", "belt", "cover"})
    if not isinstance(paths, dict) or set(paths) not in allowed:
        raise ValueError(f"{key}: unexpected contours")
    if not pilot:
        if gun["reloadEvents"]["stages"] != ["eject_mag", "insert_mag", "rack_bolt_or_slide", "commit_ammo"]:
            raise ValueError(f"{key}: reload stages changed")
        mech = record["mechanism"]
        grip = gun["classification"]["feedMechanism"] == "detachable_pistol_grip_mag"
        if mech not in ("box", "grip", "rock") or (mech == "grip") != grip:
            raise ValueError(f"{key}: invalid mechanism {mech}")
        # The physical topSeat lies inside the well. The moving art rotates
        # around the exposed seam, including the magazine extension.
        lip, foot = point(record["lipPx"]), point(record["footPx"])
        if foot["y"] <= lip["y"] or not 4 <= record["lipHalfWidth"] <= 18:
            raise ValueError(f"{key}: invalid magazine seam")
        a["magazine"].update(topSeat=lip, bottomTip=foot)
        a["modSockets"]["magExtension"]["mountPoint"] = foot
        a["chargingHandle"].update(point(record["handlePx"]))
        if "pullTravelPx" in record:
            travel = record["pullTravelPx"]
            if type(travel) not in (int, float) or travel <= 0:
                raise ValueError(f"{key}: invalid handle travel")
            a["chargingHandle"]["pullTravelPx"] = travel
        info.update(mechanism=mech, extensionHalfWidth=record["extensionHalfWidth"],
                    lipHalfWidth=record["lipHalfWidth"], reciprocates="port" not in paths)
        if record.get("externalBolt"):
            info["externalBolt"] = True
    if "tipPx" in record:
        # The raw SWF marker remains the registration guard.
        tip = point(record["tipPx"])
        a["muzzle"]["visualTip"] = tip
        a["modSockets"]["muzzleDevice"]["mountPoint"] = tip

    anchors = {"mag": a["magazine"]["topSeat"], "pump": a["chargingHandle"],
               "bolt": a["chargingHandle"], "port": a["ejectionPort"]}
    pivots = record.get("pivotsLocal", {})
    if not isinstance(pivots, dict) or set(pivots) != set(paths) - anchors.keys():
        raise ValueError(f"{key}: expected local pivots for belt and cover only")
    for role, pivot in pivots.items():
        if not coordinates(pivot, 2):
            raise ValueError(f"{key}: invalid local pivot {role}")
        anchors[role] = {"x": pivot[0], "y": pivot[1]}

    cuts = []
    for role, coords in paths.items():  # Back to front. Never sort these keys.
        if (not isinstance(coords, list) or len(coords) < 6 or len(coords) % 2
                or not coordinates(coords, len(coords)) or signed_area(coords) <= 0):
            raise ValueError(f"{key}: malformed or reversed contour {role}")
        pt = anchors[role]
        points = [round((x - (oy if j % 2 else ox)) / zoom, 3) for j, x in enumerate(coords)]
        if signed_area(points) <= 0:
            raise ValueError(f"{key}: invalid projected contour {role}")
        cuts.append([role, pt["x"], pt["y"], points])
    info.update(cuts=cuts, bounds=p["contentBboxFlash"], pivotCheck=p["existingMarkers"]["枪口位置"])
    return info


def generate(root, atlas):
    source = root / "tools/gun-performance"
    pins = read_json(source / "pilot-sources.json")
    pilot = read_json(source / "pilot-paths.json")
    batch = read_json(source / "batch32.json")
    waves, extra = batch["waves"], batch["profiles"]
    if len(pins) != 7 or pins.keys() != pilot.keys():
        raise ValueError("pilot source pins and contours must cover the same seven skins")
    if len(waves) != 4 or any(len(wave) != 8 for wave in waves):
        raise ValueError("expected four batches of eight skins")
    names = {key for wave in waves for key in wave}
    if len(names) != 32 or names.intersection(pins) or names != extra.keys():
        raise ValueError("incomplete or overlapping pilot batches")
    profiles = {}
    for key, spec in pilot.items():
        if set(spec) - {"paths", "pivotsLocal"} or set(pins[key]) != {"sha256", "registration"}:
            raise ValueError(f"{key}: unexpected pilot fields")
        profiles[key] = compile_profile(root, key, atlas[key], {**pins[key], **spec}, True)
    fields = {"paths", "sha256", "registration", "mechanism", "lipPx", "handlePx", "footPx",
              "lipHalfWidth", "extensionHalfWidth", "sampleMods", "displayName", "tipPx",
              "externalBolt", "pullTravelPx"}
    for key, record in extra.items():
        if record.keys() - fields:
            raise ValueError(f"{key}: unknown batch fields {sorted(record.keys() - fields)}")
        profiles[key] = compile_profile(root, key, atlas[key], record, False)
    return profiles


if __name__ == "__main__":
    run_build()
