"""Validate Sector 24's scene registration, footprints and published image with standard Python."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import runpy
import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ART = HERE / "art"


def cross(a, b, p):
    return (b[0]-a[0]) * (p[1]-a[1]) - (p[0]-a[0]) * (b[1]-a[1])


def edges(poly):
    return zip(poly, poly[1:] + poly[:1])


def contains(poly, xy):
    x, z = xy
    inside = False
    for a, b in edges(poly):
        c = cross(a, b, xy)
        if not c and min(a[0], b[0]) <= x <= max(a[0], b[0]) and min(a[1], b[1]) <= z <= max(a[1], b[1]):
            return True
        if (a[1] > z) != (b[1] > z) and (c > 0) == (b[1] > a[1]):
            inside = not inside
    return inside


def check_footprint(layout, env, room):
    bounds = tuple(int(env.findtext(k)) for k in ("Xmin", "Ymin", "Xmax", "Ymax"))
    assert bounds == tuple(layout["basis"]["interactive_xz"]) == (60, 320, 1980, 640)
    assert (int(env.findtext("Width")), int(env.findtext("Height"))) == (2048, 680)
    assert layout["basis"]["unbroken_strip_xz"] == [60, 405, 1980, 640]
    masks = [x["contact_polygon_xz"] for x in layout["collision_candidates"]]
    assert len(masks) == 3
    for col in masks:
        assert min(z for x, z in col) <= 320 and max(z for x, z in col) <= 390
    # The three design footprints overlap. Use their union, with integer vertices, for one rear wall.
    collision, = env.findall("Collision")
    hull = [tuple(map(int, pt.text.split(","))) for pt in collision.findall("Point")]
    assert len(hull) >= 3 and len(set(hull)) == len(hull)
    for a, b in edges(hull):
        for c, d in edges(hull):
            assert not (cross(a, b, c) * cross(a, b, d) < 0 and cross(c, d, a) * cross(c, d, b) < 0)
    assert min(z for x, z in hull) <= 320
    front = max(z for x, z in hull)
    assert front == max(z for poly in masks for x, z in poly) == 376
    assert all(60 < x < 1980 for x, _ in hull)
    for x, z in hull:
        assert any(contains(poly, (x, z)) or contains(poly, (x, z - 1)) or contains(poly, (x, z + 1)) for poly in masks)
    # Sample the union in the walkable part, accepting at most one pixel of vertical rounding at joins.
    for x in range(60, 1981):
        expected = max([319] + [z for col in masks for (x0, z0), (x1, z1) in edges(col)
                               if x0 != x1 and min(x0, x1) <= x <= max(x0, x1)
                               for z in [z0 + (z1 - z0)*(x - x0)/(x1 - x0)]])
        actual = max([319] + [z0 + (z1 - z0)*(x - x0)/(x1 - x0)
                              for (x0, z0), (x1, z1) in edges(hull)
                              if x0 != x1 and min(x0, x1) <= x <= max(x0, x1)])
        assert abs(expected - actual) <= 1, (x, expected, actual)
    sweep = layout["sweep"]
    assert sweep["proxy_width_depth_px"] == [380, 62]
    claim = sweep["segment_convex_hulls_xz"]
    assert len(claim) == len(sweep["center_polyline_xz"]) - 1 == 35
    for (u, v), cell in zip(edges(sweep["center_polyline_xz"]), claim):
        corners = {(x+dx, z+dz) for x, z in (u, v) for dx in (-190, 190) for dz in (-31, 31)}
        assert all(tuple(p) in corners for p in cell)
        assert all(contains(cell, p) for p in corners)
        assert all(60 <= x <= 1980 and 405 <= z <= 640 for x, z in cell)
    assert min(z for cell in claim for x, z in cell) - front == 39
    for p in room.findall("SpawnPoint/Point"):
        assert p.find("Identifier") is None and p.find("url") is None
        assert p.findtext("DepthPolicy") == "Background" and p.findtext("QuantityMax") == "2"
    for el in room.findall("SpawnPoint/Point") + [e for e in room.iter("Enemy") if e.find("x") is not None]:
        xy = int(el.findtext("x")), int(el.findtext("y"))
        assert 60 < xy[0] < 1980 and 320 < xy[1] < 640 and not contains(hull, xy), xy
    point = room.find("BasicInformation")
    assert 60 < int(point.findtext("PlayerX")) < 250 and 405 < int(point.findtext("PlayerY")) < 640
    door, = env.findall("Door")
    assert door.findtext("Index") == "1" and door.findtext("Direction") == "右"
    assert int(door.findtext("x0")) <= 1895 < 1980 <= int(door.findtext("x1"))
    assert int(door.findtext("y0")) <= 405 < int(door.findtext("y1")) == 640
    bike, = room.findall(".//Enemy[Type='天网.猎杀摩托']")
    assert [int(bike.findtext(k)) for k in ("x", "y")] == layout["anchors"]["dock_lane_suggestion_xz"]
    assert bike.findtext("Parameters/motoIndependent") == bike.findtext("Parameters/avoidRearWrecks") == "true"


def check():
    meta = json.loads((ART / "manifest.json").read_bytes())
    for name, value in meta["files"].items():
        assert sha256((ART / name).read_bytes()).hexdigest() == value, name
    layout = json.loads((ART / "layout.json").read_bytes())
    src = json.loads((ART / "sources.json").read_bytes())
    assert len(layout["layers_back_to_front"]) == 8
    roles = Counter(row["role"] for row in src["placements"])
    assert (roles["flash"], roles["shattered"], roles["ACTOR-ONLY"]) == (6, 4, 6)
    assert layout["layers_back_to_front"][3]["raw_visual_xyxy"][3] <= 320
    index = json.loads((HERE / "xfl-manifest.json").read_bytes())
    assert index["source"] == meta["archiveSha256"] and index["pixels"] == [2048, 680]
    gate = meta["insideGate"]
    assert gate["layer"] == "03-lock24" and gate["file"] == "lock24-inside.svg"
    plate = ART / gate["file"]
    assert index["insideGate"] == gate["sha256"] == sha256(plate.read_bytes()).hexdigest()
    inside = ET.parse(plate).getroot()
    assert inside.get("id") == "lock24-inside"
    assert {el.get("id") for el in inside.iter()} >= {
        "lock24-street", "lock24-deck", "lock24-frame", "lock24-sign", "lock24-winch", "lock24-ready"
    }
    folder = ROOT / index["dir"]
    for name, record in index["files"].items():
        payload = (folder / name).read_bytes()
        assert len(payload) == record["bytes"] and sha256(payload).hexdigest() == record["sha256"], name
    rooms = ET.parse(ROOT / "data/stages/地下2层/深入禁区.xml").findall("SubStage")
    assert len(rooms) == 7 and [s.get("id") for s in rooms] == list(map(str, range(7)))
    room = rooms[5]
    basic = room.find("BasicInformation")
    swf = folder.with_suffix(".swf")
    assert basic.findtext("Background") == swf.relative_to(ROOT).as_posix()
    env = basic.find("Environment")
    assert env.findtext("BackgroundURL") == swf.name
    assert env.findtext("Alignment") == env.findtext("DisableSky") == "true"
    assert env.findtext("SpaceCondition") == "室内"
    lift, = room.findall("Instances/Instance")
    assert lift.findtext("url") == "flashswf/movies/禁区升降梯.swf"
    assert (lift.findtext("x"), lift.findtext("y"), lift.findtext("DepthPolicy")) == ("0", "0", "Background")
    assert lift.find("Parameters") is None and room.find("Lights") is None
    assert [s.findtext("Instances/Instance/Parameters/hkRoom") for s in rooms] == ["1","2","3","4",None,None,"6"]
    assert rooms[4].find("Instances") is None and rooms[4].find("Lights") is None
    check_footprint(layout, env, room)
    route = runpy.run_path(str(HERE.parent / "deep-zone-route/check.py"))
    cache, = (folder / "bin").glob("*.dat")
    bitmap = route["bitmap_cache"](cache)
    assert bitmap[:2] == (2048, 680)
    assert route["published_bitmaps"](swf) == Counter([bitmap])
    print("Sector 24 OK. 8 layers, 3 footprints, 1 rear collision, 35 swept cells. Published ARGB matches", bitmap)


if __name__ == "__main__":
    check()
