"""离线核对 B03b 的装配、实际发布位图与关卡落点。运行时镜头和 AI 仍用 Flash 验收。"""
from hashlib import sha256
import json
from pathlib import Path
import struct
import xml.etree.ElementTree as ET
import zlib

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def load(name):
    return json.loads((HERE / name).read_bytes())


def xfl_bitmap(path):
    dat = path.read_bytes()
    blocks = []
    offset = 26
    while True:
        size, = struct.unpack_from("<H", dat, offset)
        offset += 2
        if not size:
            assert offset == len(dat)
            return zlib.decompress(b"".join(blocks))
        blocks.append(dat[offset:offset + size])
        offset += size


def swf_bitmap(path):
    """只读取 CS6 的单帧资源，不写 SWF。"""
    swf = path.read_bytes()
    assert swf[:3] in (b"FWS", b"CWS"), path
    body = zlib.decompress(swf[8:]) if swf[:3] == b"CWS" else swf[8:]
    assert len(body) + 8 == struct.unpack_from("<I", swf, 4)[0]
    offset = (5 + (body[0] >> 3) * 4 + 7) // 8 + 4
    images = []
    script = False
    while offset < len(body):
        tag, = struct.unpack_from("<H", body, offset)
        code, length = tag >> 6, tag & 63
        offset += 2
        if length == 63:
            length, = struct.unpack_from("<I", body, offset)
            offset += 4
        assert offset + length <= len(body)
        if code in (20, 36):  # DefineBitsLossless / DefineBitsLossless2
            fmt, w, h = struct.unpack_from("<BHH", body, offset + 2)
            assert fmt == 5
            images.append(([w, h], zlib.decompress(body[offset + 7:offset + length])))
        if code == 12:
            script = True
        offset += length
    assert script and len(images) == 1, path
    return images[0]


def check():
    index = load("xfl-manifest.json")
    layers = load("art/plans/Layers.json")
    ground = load("art/plans/Ground.json")
    art = load("art/manifest.json")
    assert index["art"] == art["archiveSha256"]
    for name, digest in art["files"].items():
        assert sha256((HERE / "art" / name).read_bytes()).hexdigest() == digest, name
    # 残骸和匝道共用城市画布。记录层次供离线检查，防止重建时滑回主景。
    city = layers["order_back_to_front"][3]
    supplement = art["supplement"]
    assert supplement["host"] == city["file"] == "parts/04-city.svg" and city["SpeedRate"] == 2
    overlay = ET.parse(HERE / "art" / supplement["placement"]).getroot()
    size = city["native_viewbox_xywh"][2:]
    assert list(map(int, overlay.get("viewBox").split())) == [0, 0, *size]
    assert index["xfl"]["gk24_6_city"]["pixels"] == size
    href = "{http://www.w3.org/1999/xlink}href"
    assert sum(el.get(href) == "#wreck" for el in overlay.iter()) == 3
    published = {}
    for name, data in index["xfl"].items():
        directory = ROOT / data["dir"]
        for file, info in data["files"].items():
            assert sha256((directory / file).read_bytes()).hexdigest() == info["sha256"], file
        swf = directory.with_suffix(".swf")
        dimensions, pixels = swf_bitmap(swf)
        assert data["pixels"] == dimensions
        binary, = [directory / f for f in data["files"] if f.endswith(".dat")]
        assert pixels == xfl_bitmap(binary), swf
        published[swf.name] = swf.stat().st_size

    stage = ET.parse(ROOT / "data/stages/地下2层/深入禁区.xml")
    rooms = stage.findall("SubStage")
    assert [x.get("id") for x in rooms] == list(map(str, range(7)))
    basic = rooms[-1].find("BasicInformation")
    bg = Path(basic.findtext("Background"))
    assert bg.as_posix() == "flashswf/backgrounds/gk24_6_BG.swf"
    environments = ET.parse(ROOT / "data/environment/stage_environment.xml")
    env, = environments.findall(f"Environment[BackgroundURL='{bg.name}']")
    assert [int(env.findtext(k)) for k in ("Width", "Height")] == layers["stage_ref"] == index["world"]
    assert index["xfl"][bg.stem]["pixels"] == index["world"] == [2688, 680]
    assert int(env.findtext("Horizon")) == layers["Horizon"] == index["horizon"]
    assert env.findtext("DisableSky") == env.findtext("Alignment") == "true"
    sky = env.findall("Skybox")
    assert len(sky) == 4
    assert set(published) == {bg.name, *(s.findtext("url") for s in sky)}
    for node, part in zip(sky, layers["order_back_to_front"]):
        assert int(node.findtext("SpeedRate")) == part["SpeedRate"]
        assert index["xfl"][Path(node.findtext("url")).stem]["depth"] == part["depth"]

    bounds = [int(env.findtext(k)) for k in ("Xmin", "Ymin", "Xmax", "Ymax")]
    assert bounds == ground["walk_reference"]
    xmin, zmin, xmax, zmax = bounds
    polygons = [[list(map(int, pt.text.split(","))) for pt in c.findall("Point")]
                for c in env.findall("Collision")]
    left, right = polygons
    # 只沿后边界收掉不可供车辆通过的狭缝。两块残骸的前沿和中间开口沿用原稿。
    assert left[2:] == ground["B"]["loose"]["world_xz"][2:]
    assert right[-2:] == ground["B"]["body"]["world_xz"][-2:]
    assert max(x for x, z in left) == 2118 and min(x for x, z in right) == 2235
    for poly in polygons:
        assert max(poly[0][1], poly[1][1]) <= zmin
    front = max(z for poly in polygons for x, z in poly)
    assert front == 426 and front < ground["front_strip_reference"][1] == 440

    enemies = rooms[-1].findall("Wave/SubWave/EnemyGroup/Enemy")
    assert [e.findtext("Type") for e in enemies] == ["天网.猎杀摩托"] * 2 + ["天网.T7T蜘蛛机甲"]
    assert all(e.findtext("Level") == "35" and e.findtext("Quantity") == "1" for e in enemies)
    assert all(e.findtext("Parameters/avoidRearWrecks") == "true" for e in enemies)
    assert [int(e.findtext("Interval")) + int(e.findtext("Delay")) for e in enemies] == [100, 800, 2200]
    positions = [(int(basic.findtext("PlayerX")), int(basic.findtext("PlayerY")))]
    positions += [(int(e.findtext("x")), int(e.findtext("y"))) for e in enemies]
    assert all(xmin < x < xmax and front < z < zmax for x, z in positions)
    assert positions[0] == (132,448)  # 从 24 号门一侧进入，完整保留外景地形。
    print(f"B03b OK. {len(published)} SWFs, {sum(published.values())} bytes. Entry {positions}")


if __name__ == "__main__":
    check()
