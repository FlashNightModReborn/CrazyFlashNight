"""核对 A03 的实际发布物、入口和地图碰撞。只读，标准 Python 3。"""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import struct
import xml.etree.ElementTree as ET
import zlib

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
BG = ROOT / "flashswf/backgrounds"
ZONE = BG / "deep-zone"
STAGES = ROOT / "data/stages"
NS = "{http://ns.adobe.com/xfl/2008/}"


def digest(data):
    return sha256(data).hexdigest()


def bitmap_cache(file):
    data = file.read_bytes()
    w, h = struct.unpack_from("<HH", data, 4)
    blocks = []
    pos = 26
    while True:
        size, = struct.unpack_from("<H", data, pos)
        pos += 2
        if size == 0:
            break
        blocks.append(data[pos:pos + size])
        pos += size
    pixels = zlib.decompress(b"".join(blocks))
    assert pos == len(data) and len(pixels) == 4 * w * h, file
    return w, h, digest(pixels)


def published_bitmaps(file, *, sky=False):
    data = file.read_bytes()
    assert data[:3] in (b"FWS", b"CWS"), file
    raw = zlib.decompress(data[8:]) if data[:3] == b"CWS" else data[8:]
    assert len(raw) + 8 == struct.unpack_from("<I", data, 4)[0], file
    pos = (5 + (raw[0] >> 3) * 4 + 7) // 8 + 4
    images, scripts, frames = [], [], 0
    while pos < len(raw):
        tag, = struct.unpack_from("<H", raw, pos)
        code, n = tag >> 6, tag & 63
        pos += 2
        if n == 63:
            n, = struct.unpack_from("<I", raw, pos)
            pos += 4
        assert pos + n <= len(raw), file
        body = raw[pos:pos + n]
        pos += n
        if code == 0:
            break
        if code == 1:
            frames += 1
        if code == 12:
            scripts.append(body)
        if code in (20, 36):
            fmt, w, h = struct.unpack_from("<BHH", body, 2)
            pixels = zlib.decompress(body[7:])
            assert fmt == 5 and len(pixels) == w * h * 4, file
            images.append((w, h, digest(pixels)))
        assert code not in (56, 57, 59, 71, 76, 82), file
    assert pos == len(raw) and frames == 1, file
    if sky:
        assert scripts == [b"\x07\x00"], file  # 单帧 stop()，不创建定时器或逐帧回调
    else:
        assert len(scripts) == 1 and "贴背景图".encode() in scripts[0], file
    return Counter(images)


DISTRICTS = ("city", "apron", "refinery", "grid", "ramp")
ROAD_Y = (0, 266, 298, 308, 302, 0)


def check_sky(index):
    assert set(index) == {"gk24_dz_" + tag for tag in DISTRICTS}
    size = 0
    for n, name in enumerate(DISTRICTS):
        key = "gk24_dz_" + name
        row = index[key]
        folder = ROOT / "flashswf/skybox" / key
        assert ROOT / row["dir"] == folder
        assert row["horizon"] == 130 and row["rate"] == (3 if not n else 2)
        for rel, meta in row["files"].items():
            data = (folder / rel).read_bytes()
            assert len(data) == meta["bytes"] and digest(data) == meta["sha256"], rel
        doc = ET.parse(folder / "DOMDocument.xml")
        instance, = doc.findall(".//" + NS + "elements/*")
        matrix = instance.find(f"{NS}matrix/{NS}Matrix")
        assert float(matrix.get("tx", 0)) == 0 and float(matrix.get("ty")) == -130
        clip, = row["placements"]
        assert instance.get("libraryItemName") == clip["file"] == key + ".png"
        assert clip["xy"] == [0, 0] and clip["size"] == [1792, 272]
        cache = bitmap_cache(folder / "bin" / clip["bin"])
        assert list(cache[:2]) == clip["size"]
        file = folder.with_suffix(".swf")
        assert published_bitmaps(file, sky=True) == Counter([cache])
        size += file.stat().st_size
    return size


def backgrounds(file):
    return [s.findtext("BasicInformation/Background") for s in ET.parse(file).findall("SubStage")]


def check_encounters(rooms):
    """首波按实际挂槽和每个钻头的存活上限求上界，不把它当作伤害。"""
    units = {u["key"]: u for u in json.loads((ROOT / "data/units/units.json").read_bytes())}
    rubber = units["终结者.T600.橡胶头"]["data"]
    assert rubber["secondary"] == rubber["secondary2"] == "P90"
    # 旧兵种键是关卡、存档和阵容的稳定引用。实际机体看 spritename，不能从旧 key 猜。
    legacy = {25, *range(162, 178)}
    by_id = {u["id"]: u for u in units.values()}
    for uid in legacy:
        u = by_id[uid]
        assert u["spritename"] == "敌人-终结者T600纯钢骨" and u["name"].startswith("终结者T600")
    for uid in (0, 210, 211):
        assert by_id[uid]["spritename"] == "敌人-终结者T800"  # 训练桩、友军
    stats = ET.parse(ROOT / "data/enemy_properties/天网.xml")
    full600 = {by_id[uid]["spritename"] for uid in (486, 488, 490)}
    full700 = "敌人-终结者T700禁区型"
    assert len(full600) == 3 and all(name.startswith("敌人-终结者T600") for name in full600)
    for sprite in full600 | {"敌人-终结者T700", full700}:
        panel = stats.find(sprite)
        pair = (panel.findtext("标识/阶段"), panel.findtext("标识/档次系数"))
        assert pair == (("2", "3") if sprite in full600 else ("5", "4")), sprite

    # 量产兵的位阶独立于成长阶段。精英值即使是 0，运行时仍会判作精英。
    damaged = {by_id[i]["spritename"] for i in (487, 489, 491, 505)}
    for sprite in full600 | {"敌人-终结者T700", full700} | damaged:
        tags = [(v.tag, v.text) for v in stats.findall(sprite + "/魔法抗性/*")
                if v.tag in ("凡俗", "精英", "首领")]
        assert tags == [("凡俗", "30")], (sprite, tags)


    def weapons(enemy):
        gear = units[enemy.findtext("Type")]["data"]
        return tuple(enemy.findtext("Parameters/" + name, gear[key]) or ""
                     for name, key in (("长枪", "primary"), ("手枪", "secondary"), ("手枪2", "secondary2")))

    # 每间依次为钻头数、完整机体总数、首波在场上限、首波同时在场枪数上界。
    expected = [(0, 3, 3, 4), (1, 4, 4, 7), (3, 6, 5, 9), (3, 10, 7, 13), (4, 8, 7, 11)]
    for index, (room, target) in enumerate(zip(rooms[:5], expected, strict=True)):
        points = {p.get("id"): int(p.findtext("QuantityMax")) for p in room.findall("SpawnPoint/Point")
                  if p.findtext("Identifier") == "出生点-钻头"}
        roster = room.findall("Wave/SubWave/EnemyGroup/Enemy")
        used = {e.findtext("SpawnIndex") for e in roster if int(e.findtext("Quantity")) > 0}
        assert used - {None} == set(points) and all(cap > 0 for cap in points.values())
        bodies = [e for e in roster if not e.findtext("Type").startswith("僵尸.")]
        allowed = full600 if index < 4 else {full700}
        assert all(units[e.findtext("Type")]["spritename"] in allowed for e in bodies)
        total = sum(int(e.findtext("Quantity")) for e in bodies)
        queues = {key: [] for key in points}
        present = []
        for enemy in bodies:
            single, first, second = weapons(enemy)
            assert bool(first) == bool(second) and bool(first) != bool(single), enemy.findtext("Type")
            dual = bool(first)
            queue = queues[enemy.findtext("SpawnIndex")] if enemy.find("SpawnIndex") is not None else present
            queue.extend([2 if dual else 1] * int(enemy.findtext("Quantity")))
        for point, queue in queues.items():
            present.extend(sorted(queue, reverse=True)[:points[point]])
        actual = len(points), total, len(present), sum(present)
        assert actual == target, (room.get("id"), actual)

    # NoCount 由来源决定。第二图四名计数敌人均交给地图，钻头只送有限的两只僵尸。
    for i, room in enumerate(rooms[:5]):
        points = {p.get("id"): p for p in room.findall("SpawnPoint/Point")}
        bonus = 0
        for e in room.iter("Enemy"):
            p = points.get(e.findtext("SpawnIndex"))
            extra = p is not None and p.findtext("NoCount") == "true"
            assert extra == e.findtext("Type").startswith("僵尸."), (i + 1, e.findtext("Type"))
            if extra:
                bonus += int(e.findtext("Quantity"))
        assert bonus == [0, 2, 3, 0, 4][i]
    drill, = rooms[1].findall("SpawnPoint/Point")
    guard, = rooms[1].findall(".//Enemy[Type='终结者.T600.织物伪装']")
    assert guard.findtext("SpawnIndex") is None and guard.findtext("Interval") == "700"
    assert guard.findtext("x") == drill.findtext("x")
    assert int(guard.findtext("y")) == int(drill.findtext("y")) + 2
    extras, = rooms[1].findall(".//Enemy[SpawnIndex='0']")
    assert (extras.findtext("Delay"), extras.findtext("Interval"), extras.findtext("Quantity")) == ("400", "2400", "2")

    # 第五间：清场后可操作墙边电台撤离，也可从右侧继续。
    assert [w.get("id") for w in rooms[4].findall("Wave/SubWave")] == ["0"]
    # 第五间只换机体。外场五组的武器、数量、时序保留，尤其不能继承室内重装的双 M134。
    fifth = [e for e in rooms[4].iter("Enemy") if not e.findtext("Type").startswith("僵尸.")]
    assert all(e.findtext("Level") == "34" and e.findtext("Interval") == "750"
               and e.find("Parameters/extra") is None for e in fifth)
    assert all(e.findtext("Parameters/名字") == "终结者T700·双持型" for e in fifth if weapons(e)[1])
    assert [(e.findtext("SpawnIndex"), int(e.findtext("Quantity")), int(e.findtext("Delay", "0")),
             weapons(e)) for e in fifth] == [
        ("1", 2, 0, ("SPAS12", "", "")),
        ("1", 2, 1200, ("", "P90", "P90")),
        ("2", 1, 0, ("Fire Gun", "", "")),
        ("2", 2, 1600, ("", "M134", "G36")),
        ("3", 1, 0, ("Sniper", "", "")),
    ]
    extract = rooms[4].find("BasicInformation/EarlyExtraction")
    assert extract is not None
    ex, ey = int(extract.findtext("x")), int(extract.findtext("y"))
    # 电台在墙根，交互区须伸进可行走区域。出生点本身不应选中电台。
    assert (ex, ey) == (858, 254)
    assert extract.findtext("Presentation") == "FieldRadio" and extract.find("Hint") is None
    assert extract.findtext("Label") == "传回资料并撤离"
    dx, dz = int(extract.findtext("distX")), int(extract.findtext("distZ"))
    assert 60 < dx < ex - int(rooms[4].findtext("BasicInformation/PlayerX"))
    assert 335 < ey + dz < 380

    # 第六间（室内天网节点原型）：无室外空袭，Wave 0 为 1 猎杀摩托 + 2 禁区T700，Wave 1 为 4 禁区T700 锁定武器满编组
    indoor = rooms[5]
    lift, = indoor.findall("Instances/Instance")
    assert lift.findtext("url") == "flashswf/movies/禁区升降梯.swf" and indoor.find("Lights") is None
    indoor_env = indoor.find("BasicInformation/Environment")
    assert indoor_env is not None and indoor_env.findtext("SpaceCondition") == "室内"
    ixmin, ixmax = int(indoor_env.findtext("Xmin")), int(indoor_env.findtext("Xmax"))
    iymin, iymax = int(indoor_env.findtext("Ymin")), int(indoor_env.findtext("Ymax"))
    assert (ixmin, iymin, ixmax, iymax) == (60, 320, 1980, 640)
    assert ixmax - ixmin > 1024 + 240  # 只对 1024 视口、1 倍镜头成立。运行时按实际视宽计算。
    assert len(indoor_env.findall("Collision")) == 1
    for col in indoor_env.findall("Collision"):
        pts = [list(map(int, p.text.split(","))) for p in col.findall("Point")]
        assert min(z for _, z in pts) <= iymin and max(z for _, z in pts) <= 390

    iwaves = indoor.findall("Wave/SubWave")
    assert [w.get("id") for w in iwaves] == ["0", "1"]
    w0_types = [e.findtext("Type") for e in iwaves[0].findall("EnemyGroup/Enemy")]
    assert w0_types == ["天网.猎杀摩托", "天网.禁区T700.步枪", "天网.禁区T700.喷火"]
    assert iwaves[0].find("EnemyGroup/Enemy[Type='天网.猎杀摩托']/Parameters/avoidRearWrecks").text == "true"

    bikes = indoor.findall("Wave/SubWave/EnemyGroup/Enemy[Type='天网.猎杀摩托']")
    assert len(bikes) == 1 and bikes[0].findtext("Parameters/motoIndependent") == "true"
    assert [e.findtext("Parameters/motoIndependent") for e in rooms[6].iter("Enemy")] == [None]*3
    assert [sum(int(e.findtext("Quantity")) for e in w.findall("EnemyGroup/Enemy")) for w in iwaves] == [3,4]
    expected_kit = Counter([("战术版AK200", "", ""), ("战术版FIM92", "", ""),
                            ("战术版喷火器", "", ""), ("", "M134", "M134")])
    ipoints = {p.get("id"): p for p in indoor.findall("SpawnPoint/Point")}
    kits = Counter()
    for enemy in iwaves[1].findall("EnemyGroup/Enemy"):
        unit = units[enemy.findtext("Type")]
        assert unit["spritename"] == "敌人-终结者T700禁区型"
        assert enemy.findtext("Level") == "35" and enemy.findtext("Quantity") == "1"
        slots = weapons(enemy)
        kits[slots] += 1
        bonus = enemy.find("Parameters/extra")
        if slots == ("", "M134", "M134"):
            assert bonus is not None and bonus.findtext("add/hp") == bonus.findtext("add/hp满血值") == "4500"
        else:
            assert bonus is None
        assert enemy.findtext("SpawnIndex") in ipoints
    assert kits == expected_kit
    rifles = ET.parse(ROOT / "data/items/武器_长枪_突击步枪.xml")
    rifle, = rifles.findall(".//item[name='战术版AK200']/data")
    assert (rifle.findtext("damagetype"), rifle.findtext("magictype")) == ("破击", "立场")
    print("Encounters OK. Rooms 1-4 (23 T600) -> Room 5 (8 T700 + EarlyExtraction) -> Room 6 Indoor (1 Moto + 6 T700) -> Room 7 Finale.")


def check():
    plan = json.loads((HERE / "layout.json").read_bytes())
    index = json.loads((HERE / "xfl-manifest.json").read_bytes())
    assert index["source"] == plan["archiveSha256"]
    assert [r["room"] for r in plan["rooms"]] == [1, 2, 3, 4, 5]
    assert plan["world"] == [1730, 680] and plan["parent"] == [937.7, 245.1]
    stage = STAGES / "地下2层/深入禁区.xml"
    rooms = ET.parse(stage).findall("SubStage")
    check_encounters(rooms)
    expected = [ZONE / f"gk24_dz_{i}_BG.swf" for i in range(1, 6)] + [
        ZONE / "gk24_sector24_BG.swf",
        BG / "gk24_6_BG.swf",
    ]
    assert backgrounds(stage) == [p.relative_to(ROOT).as_posix() for p in expected]
    assert all(p.is_file() for p in expected)
    shared = backgrounds(STAGES / "副本任务/92式装甲副本.xml")
    assert all(f"flashswf/backgrounds/gk24_{i}_BG.swf" in shared for i in (2, 3))
    assert not any("/deep-zone/" in bg for bg in shared if bg)
    environments = ET.parse(ROOT / "data/environment/stage_environment.xml")
    assert set(index["xfl"]) == {p.stem for p in expected[:5]}
    sky_size = check_sky(index["sky"])
    total = 0
    for spec in plan["rooms"]:
        n = spec["room"]
        file = expected[n - 1]
        item = index["xfl"][file.stem]
        folder = file.with_suffix("")
        assert ROOT / item["dir"] == folder
        original = BG / f"gk24_{n}_BG.swf"
        assert digest(original.read_bytes()) == spec["baseSwf"]
        assert not (ZONE / original.name).exists(), "旧名新版 SWF 未清理"
        assert not (ZONE / original.stem).exists(), "旧名新版 XFL 未清理"
        assert (folder / (file.stem + ".xfl")).is_file()
        profile = ET.parse(folder / "PublishSettings.xml")
        assert profile.findtext(".//flashFileName") == file.name
        for rel, info in item["files"].items():
            data = (folder / rel).read_bytes()
            assert len(data) == info["bytes"] and digest(data) == info["sha256"], rel
        doc = ET.parse(folder / "DOMDocument.xml")
        clips = list(reversed(doc.findall(".//" + NS + "elements/*")))
        assert clips[0].get("libraryItemName") == "CityPlate"
        plate, = ET.parse(folder / "LIBRARY/CityPlate.xml").findall(".//" + NS + "DOMBitmapInstance")
        filename = "street.png" if n < 5 else "plate.png"
        assert plate.get("libraryItemName") == filename
        assert "LIBRARY/plate.png" in item["files"]
        assert len(clips) == len(item["placements"]) == 2 + len(spec["layers"])
        road = item["placements"][0]
        assert road["file"] == filename and road["xy"] == [-64, ROAD_Y[n]]
        assert road["size"] == [1888, spec.get("plateHeight", 740) - ROAD_Y[n]]
        sky_plate = item["placements"][1]
        assert sky_plate["file"] == "approach.png" and sky_plate["xy"] == [-64, 0]
        assert sky_plate["size"] == [1888, (323, 365, 339, 361, 940)[n - 1]]
        tint = clips[0].find(f"{NS}color/{NS}Color")
        attrs = ["redMultiplier", "greenMultiplier", "blueMultiplier", "redOffset", "greenOffset", "blueOffset"]
        assert [float(tint.get(k)) for k in attrs] == item["placements"][0]["tint"]
        caches = []
        for clip, placement in zip(clips, item["placements"]):
            source = plate if clip is clips[0] else clip
            if n == 5 and placement["file"] == "05-crossing.png":
                assert clip.get("libraryItemName") == "CrossingPlate"
                source, = ET.parse(folder / "LIBRARY/CrossingPlate.xml").findall(".//" + NS + "DOMBitmapInstance")
                paint = clip.find(f"{NS}color/{NS}Color")
                assert [float(paint.get(k)) for k in attrs] == placement["tint"] == [.607,.70,.775,3,14,21]
            assert source.get("libraryItemName") == placement["file"]
            matrix = clip.find(f"{NS}matrix/{NS}Matrix")
            world = [round(float(matrix.get(k)) + off, 2) for k, off in zip(("tx", "ty"), plan["parent"])]
            assert world == placement["xy"], (file, world)
            cache = bitmap_cache(folder / "bin" / placement["bin"])
            assert list(cache[:2]) == placement["size"]
            caches.append(cache)
        assert Counter(caches) == published_bitmaps(file), file
        for layer, p in zip(spec["layers"], item["placements"][2:]):
            assert layer["file"].endswith(".svg")
            assert digest((HERE / "art" / layer["file"]).read_bytes()) == layer["sha256"]
            x, y, right, bottom = layer["bounds"]
            assert p["file"] == Path(layer["file"]).with_suffix(".png").name and p["xy"] == [x, max(y, 0)]
            assert p["size"] == [right - x, bottom - max(y, 0)]
        if n < 5:
            assert spec["layers"][-1]["bounds"][3] <= spec["yMin"]
        basic = rooms[n - 1].find("BasicInformation")
        assert [int(basic.findtext(k)) for k in ("PlayerX", "PlayerY")] == spec["entry"]
        env, = environments.findall(f"Environment[BackgroundURL='{file.name}']")
        assert env.findtext("Alignment") == "false"
        # 新版按独立文件名查环境。92 式副本仍用原图、原地形和自己的天空。
        if n in (2, 3):
            legacy, = environments.findall(f"Environment[BackgroundURL='{original.name}']")
            assert legacy.find("Skybox") is None and legacy.find("DisableSky") is None
            assert [legacy.findtext(k) for k in ("Alignment","Width","Height","Xmin","Xmax","Ymin","Ymax")] == [
                env.findtext(k) for k in ("Alignment","Width","Height","Xmin","Xmax","Ymin","Ymax")]
            assert [[p.text for p in c.findall("Point")] for c in legacy.findall("Collision")] == [
                [p.text for p in c.findall("Point")] for c in env.findall("Collision")]
        sky = basic.find("Environment")
        assert sky.findtext("BackgroundURL") == file.name and sky.findtext("DisableSky") == "true"
        assert not set(p.tag for p in sky) - {"BackgroundURL","DisableSky","Horizon","Skybox"}
        if n < 5:
            assert sky.findtext("Horizon") == "130"
            assert [(p.findtext("url"), p.findtext("SpeedRate")) for p in sky.findall("Skybox")] == [
                ("gk24_6_light.swf", "8"), ("gk24_6_oxide.swf", "4"),
                ("gk24_dz_city.swf", "3"), ("gk24_dz_" + DISTRICTS[n] + ".swf", "2")]
        else:
            assert sky.find("Skybox") is None and rooms[4].find("Instances") is None and rooms[4].find("Lights") is None
        assert [int(env.findtext(k)) for k in ("Width", "Height")] == spec.get("world", plan["world"])
        assert [int(env.findtext(k)) for k in ("Xmin", "Xmax", "Ymin", "Ymax")] == [50, spec.get("xMax", 1730), spec["yMin"], 680]
        polygons = [[list(map(int, v.text.split(","))) for v in poly.findall("Point")] for poly in env.findall("Collision")]
        assert polygons == spec.get("collisions", [])
        if n == 2:
            assert spec["layers"][-1]["bounds"][0] - max(x for x, _ in polygons[0]) == 17
        if n == 5:
            door, = env.findall("Door")
            assert door.findtext("Index") == "1" and door.findtext("Direction") == "右"
            assert [int(door.findtext(k)) for k in ("x0", "y0", "x1", "y1")] == spec["door"]
            x0, y0, x1, y1 = spec["door"]
            # 门覆盖两道履带及其间的地面。上下两段残骸各留出至少 12 像素的脚点余量。
            rear, front = polygons
            assert max(z for _, z in rear) + 12 <= y0 < 380 < 490 < y1 <= min(z for _, z in front) - 12
            assert min(z for _, z in rear) <= spec["yMin"] and max(z for _, z in front) >= int(env.findtext("Ymax"))
            assert all(min(x for x, _ in poly) < spec["xMax"] <= max(x for x, _ in poly) for poly in polygons)
            # 在门的高度范围内，末端钻头碰撞实测最右采样点为 x 1292，较脚点往右 70 px。
            last_drill = max(int(pt.findtext("x")) for pt in rooms[n - 1].findall("SpawnPoint/Point"))
            assert last_drill + 70 < x0 < 1400 < spec["xMax"] <= x1 <= spec["world"][0]
        total += file.stat().st_size
    print(f"Route OK. 5 backgrounds, {total} bytes. 5 sky layers, {sky_size} bytes. Shared backgrounds unchanged.")


if __name__ == "__main__":
    check()
