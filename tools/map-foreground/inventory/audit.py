#!/usr/bin/env python3
"""Read-only, deterministic foreground inventory. No Flash, image conversion or network.

Git's complete tree is the denominator even in a sparse/partial checkout. Missing
objects remain explicit unknowns; the tool never fetches them as a side effect.
The report describes source evidence, not CS6/WGC or in-game acceptance.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import io
import json
import math
import os
from pathlib import Path, PurePosixPath
import re
import struct
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile
import zlib

SCHEMA = "cf7-foreground-inventory.v1"
MAX_FILE = 128 * 1024 * 1024
MAX_ZIP_MEMBER = 64 * 1024 * 1024
MAX_ZIP_TOTAL = 256 * 1024 * 1024
MAX_XML_NODES = 250000
AS2_SCENE = "scripts/类定义/org/flashNight/arki/scene/"
SCENE_MANAGER = AS2_SCENE + "SceneManager.as"
CF6_MECHANISM = "tools/cf6-map-runtime/Cf6MapMechanism.as.txt"
WARLORD = "flashswf/levels/地图-军阀基地/LIBRARY/地图-军阀基地.xml"
ENV_PATHS = ("data/environment/stage_environment.xml", "data/environment/scene_environment.xml")
BOOK_PATHS = ("data/stages/books/cf6-sting.runtime.json", "data/stages/books/cf6-type61.runtime.json",
              "data/stages/books/repair-campus.runtime.json", "data/stages/books/wasteland-recruit.json",
              "data/stages/books/lee-trial.json", "data/stages/books/cowboy-test.json")
PIPELINE_PATHS = ("tools/cf6-map-runtime/native-vector/README.md", "tools/cf6-map-runtime/install-as2.py",
                  "tools/cf6-map-source/generated/map-input.json", "tools/cf6-prototype/viewport-assembly.py",
                  "tools/build-book-definition.py", "tools/map-foreground/pipeline.cjs",
                  "tools/rhino-map-assets/README.md", "tools/tigr-map-assets/README.md",
                  "tools/tesla-map-assets/README.md", "tools/deep-zone-route/README.md")


class AuditError(ValueError):
    pass


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def json_bytes(value) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False) + "\n").encode("utf-8")


def finite(value, default=None):
    try:
        result = float(value)
        return result if math.isfinite(result) else default
    except (ValueError, TypeError):
        return default


def local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def parse_xml(raw: bytes) -> ET.Element:
    if b"<!DOCTYPE" in raw.upper() or b"<!ENTITY" in raw.upper():
        raise AuditError("DTD/entity declarations are not accepted")
    node = ET.fromstring(raw)
    count = 0
    for item in node.iter():
        item.tag = local(item.tag)
        count += 1
        if count > MAX_XML_NODES:
            raise AuditError("XML node limit exceeded")
    return node


def child_text(node, key, default=""):
    found = node.find(key)
    return found.text.strip() if found is not None and found.text is not None else default


def xml_object(node):
    if not list(node):
        return (node.text or "").strip()
    out = {}
    for sub in node:
        value = xml_object(sub)
        if sub.tag in out:
            if not isinstance(out[sub.tag], list):
                out[sub.tag] = [out[sub.tag]]
            out[sub.tag].append(value)
        else:
            out[sub.tag] = value
    return out


def matrix(node):
    found = node.find("matrix/Matrix")
    attrs = found.attrib if found is not None else {}
    return [finite(attrs.get(k), d) for k, d in (("a", 1), ("b", 0), ("c", 0), ("d", 1), ("tx", 0), ("ty", 0))]


def as_list(value):
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def swf_path(value: str):
    if not isinstance(value, str) or not value:
        return None
    return value if value.startswith("flashswf/") else "flashswf/backgrounds/" + value


def zip_member_name(value):
    # Historical Adobe archives contain Windows separators in bitmap members.
    # We never extract them; normalize before the duplicate/containment checks.
    value = value.replace("\\", "/")
    if not value or "\x00" in value or value.startswith("/") or re.match(r"^[A-Za-z]:", value) or ".." in PurePosixPath(value).parts:
        raise AuditError("unsafe ZIP member name")
    return value


class Repo:
    """Immutable git-tree reader with bounded batch I/O and no lazy fetch."""
    def __init__(self, root: Path, ref="HEAD"):
        self.root = root.resolve()
        self.ref = ref
        cmd = ["git", "--no-lazy-fetch", "-C", str(self.root)]
        self.commit = subprocess.check_output(cmd + ["rev-parse", ref + "^{commit}"], text=True).strip()
        self.tree = subprocess.check_output(cmd + ["rev-parse", ref + "^{tree}"], text=True).strip()
        tree = subprocess.check_output(cmd + ["ls-tree", "-rz", "--full-tree", self.commit])
        self.entries = {}
        for record in tree.split(b"\0"):
            if record:
                meta, path = record.split(b"\t", 1)
                mode, kind, blob = meta.decode("ascii").split()
                if kind == "blob":
                    self.entries[path.decode("utf-8")] = {"blob": blob, "mode": mode}
        self.paths = sorted(self.entries)
        self._batch = subprocess.Popen(cmd + ["cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                       stderr=subprocess.DEVNULL)
        self.cache = {}
        self.reads = {}

    def read(self, path):
        if path in self.cache:
            return self.cache[path]
        meta = self.entries.get(path)
        status = {"path": path, "gitBlob": meta["blob"] if meta else None}
        if not meta:
            status["status"] = "not-in-tree"
            raw = None
        else:
            self._batch.stdin.write((meta["blob"] + "\n").encode("ascii"))
            self._batch.stdin.flush()
            header = self._batch.stdout.readline().strip().split()
            if len(header) != 3 or header[1] != b"blob":
                status["status"] = "unavailable-git-object"
                raw = None
            else:
                size = int(header[2])
                if size > MAX_FILE:
                    remain = size
                    while remain:
                        remain -= len(self._batch.stdout.read(min(remain, 1048576)))
                    raw = None
                    status["status"] = "file-limit"
                else:
                    raw = self._batch.stdout.read(size)
                    status.update(status="read", bytes=size, sha256=digest(raw))
                if self._batch.stdout.read(1) != b"\n":
                    raise AuditError("invalid git batch boundary")
        self.reads[path] = status
        # Text is reused by graph/semantics; large binary assets need not remain resident.
        if raw is None or len(raw) < 2 * 1024 * 1024:
            self.cache[path] = raw
        return raw

    def close(self):
        self._batch.stdin.close()
        self._batch.stdout.close()
        self._batch.wait()


def read_zip_local(raw: bytes) -> dict[str, bytes]:
    """Read CS6 ZIP/FLA local records, validating CRC, sizes and names.

    Some CS6 FLA files have central-directory variants rejected by zipfile.
    This deliberately accepts only stored/deflated, sized local records. It
    never searches past a damaged record or extracts paths to the filesystem.
    """
    # Use the complete valid ZIP directory when present, including unknown-length
    # data descriptors. CS6's malformed directory variants use the bounded local
    # fallback below. Both paths check CRC/size and reject conflicting duplicates.
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            result = {}
            total = 0
            for member in archive.infolist():
                name = zip_member_name(member.filename)
                if member.flag_bits & 1 or member.file_size > MAX_ZIP_MEMBER or total + member.file_size > MAX_ZIP_TOTAL:
                    raise AuditError("encrypted ZIP or resource limit")
                value = archive.read(member)
                if len(value) != member.file_size or zlib.crc32(value) & 0xffffffff != member.CRC:
                    raise AuditError("ZIP member size/CRC mismatch")
                if name in result and result[name] != value:
                    raise AuditError("conflicting duplicate ZIP member")
                result[name] = value
                total += member.file_size
            if not result:
                raise AuditError("empty FLA container")
            return result
    except zipfile.BadZipFile:
        pass
    result = {}
    pos = 0
    total = 0
    while pos + 4 <= len(raw) and raw[pos:pos + 4] == b"PK\x03\x04":
        if pos + 30 > len(raw):
            raise AuditError("truncated ZIP local header")
        _, _, flags, method, _, _, crc, packed, size, name_len, extra_len = struct.unpack_from("<IHHHHHIIIHH", raw, pos)
        if flags & 1 or flags & 8 and packed == 0:
            raise AuditError("encrypted/unknown-length ZIP member is unsupported")
        if method not in (0, 8) or size > MAX_ZIP_MEMBER or total + size > MAX_ZIP_TOTAL:
            raise AuditError("unsupported ZIP method or resource limit")
        name_start = pos + 30
        start = name_start + name_len + extra_len
        end = start + packed
        if end > len(raw):
            raise AuditError("truncated ZIP member")
        name_raw = raw[name_start:name_start + name_len]
        try:
            name = name_raw.decode("utf-8" if flags & 0x800 else "utf-8")
        except UnicodeDecodeError:
            name = name_raw.decode("cp437")
        name = zip_member_name(name)
        part = raw[start:end]
        if method == 8:
            decoder = zlib.decompressobj(-15)
            part = decoder.decompress(part, size + 1)
            if len(part) > size or decoder.unconsumed_tail or not decoder.eof or decoder.unused_data:
                raise AuditError("invalid ZIP compressed member length")
        if len(part) != size or zlib.crc32(part) & 0xffffffff != crc:
            raise AuditError("ZIP member size/CRC mismatch")
        if flags & 8:
            descriptor = end + 4 if raw[end:end + 4] == b"PK\x07\x08" else end
            if descriptor + 12 > len(raw) or struct.unpack_from("<III", raw, descriptor) != (crc, packed, size):
                raise AuditError("ZIP data descriptor mismatch")
            end = descriptor + 12
        if name in result and result[name] != part:
            raise AuditError("conflicting duplicate ZIP member")
        result[name] = part
        pos = end
        total += size
    if not result or raw[pos:pos + 4] not in (b"PK\x01\x02", b"PK\x05\x06"):
        raise AuditError("opaque/unsupported FLA container or missing ZIP terminator")
    return result


def swf_inventory(raw: bytes):
    if len(raw) < 12 or raw[:3] not in (b"FWS", b"CWS"):
        raise AuditError("unsupported/opaque SWF header")
    declared = struct.unpack_from("<I", raw, 4)[0]
    if declared > MAX_FILE or declared < 12:
        raise AuditError("SWF declared size limit")
    if raw[:3] == b"CWS":
        decoder = zlib.decompressobj()
        body = decoder.decompress(raw[8:], declared - 8 + 1)
        if len(body) != declared - 8 or decoder.unconsumed_tail or not decoder.eof or decoder.unused_data:
            raise AuditError("SWF uncompressed length mismatch")
    else:
        body = raw[8:]
        if len(body) != declared - 8:
            raise AuditError("SWF byte length mismatch")
    rect_bytes = (5 + 4 * (body[0] >> 3) + 7) // 8
    start = rect_bytes + 4
    if start > len(body):
        raise AuditError("SWF frame header truncated")
    frames = struct.unpack_from("<H", body, rect_bytes + 2)[0]
    counts = collections.Counter()
    canonical = bytearray(body[:start])

    def tags(data, offset, depth=0, top=False):
        if depth > 64:
            raise AuditError("SWF nesting limit")
        while offset < len(data):
            begin = offset
            if offset + 2 > len(data):
                raise AuditError("SWF tag header truncated")
            head = struct.unpack_from("<H", data, offset)[0]
            offset += 2
            code, length = head >> 6, head & 63
            if length == 63:
                if offset + 4 > len(data):
                    raise AuditError("SWF extended tag header truncated")
                length = struct.unpack_from("<I", data, offset)[0]
                offset += 4
            end = offset + length
            if end > len(data):
                raise AuditError("SWF tag payload truncated")
            counts[code] += 1
            if top and code != 77:
                canonical.extend(data[begin:end])
            if code == 39:
                if length < 4:
                    raise AuditError("SWF sprite payload truncated")
                tags(data[offset:end], 4, depth + 1)
            offset = end
            if code == 0:
                if offset != len(data):
                    raise AuditError("bytes after SWF End tag")
                return
        raise AuditError("SWF tag stream has no End")

    tags(body, start, top=True)
    return {"format": raw[:3].decode(), "version": raw[3], "declaredBytes": declared,
            "frameCount": frames, "contentSha256WithoutTopMetadata": digest(bytes(canonical)),
            "bitmapDefinitions": sum(counts[k] for k in (6, 20, 21, 35, 36, 90)),
            "actionTags": counts[12] + counts[59], "spriteDefinitions": counts[39],
            "scope": "all definitions; bitmap reachability requires editable-source closure",
            "tagCounts": {str(k): v for k, v in sorted(counts.items())}}


def xml_features(root):
    refs, bitmaps, filters, masks, frames, scripts, imports = set(), set(), set(), [], [], [], []
    for node in root.iter():
        if node.tag == "DOMSymbolInstance" and node.get("libraryItemName"):
            refs.add(node.get("libraryItemName"))
        if node.tag in ("DOMBitmapInstance", "BitmapFill"):
            bitmaps.add(node.get("libraryItemName", node.get("bitmapPath", "unknown")))
        if "Filter" in node.tag:
            filters.add(node.tag)
        if node.tag == "DOMLayer" and (node.get("layerType") == "mask" or node.get("parentLayerIndex") is not None):
            masks.append(dict(node.attrib))
        if node.tag == "DOMFrame":
            frames.append({k: node.get(k) for k in ("index", "duration", "tweenType") if node.get(k) is not None})
        if node.tag == "script" and node.text and node.text.strip():
            scripts.append(node.text.strip())
        if node.tag == "DOMSymbolItem" and node.get("linkageImportForRS") == "true":
            imports.append({k: node.get(k) for k in ("name", "linkageURL", "linkageIdentifier")})
    return {"references": sorted(refs), "bitmapDependencies": sorted(bitmaps), "filters": sorted(filters),
            "maskLayers": masks, "frames": frames, "scripts": scripts, "imports": imports}


class Inventory:
    def __init__(self, repo):
        self.repo = repo
        self.paths = set(repo.paths)
        self.issues = []
        self.rooms = {}
        self.consumers = {}
        self.environments = {}
        self.assets = {}
        self.sources = {}
        self.stage_roots = {}
        self.scene_bindings = {}
        self.dynamic = []
        self._library_maps = {}

    def issue(self, code, path, detail, severity="warning"):
        self.issues.append({"code": code, "path": path, "detail": detail, "severity": severity})

    def xml(self, path, required=False):
        raw = self.repo.read(path)
        if raw is None:
            self.issue("SOURCE_UNREADABLE", path, "not read; no absence or safety conclusion", "error" if required else "warning")
            return None
        try:
            return parse_xml(raw)
        except (ET.ParseError, AuditError, ValueError) as error:
            self.issue("XML_UNREADABLE", path, str(error), "error" if required else "warning")
            return None

    def json(self, path, required=False):
        raw = self.repo.read(path)
        if raw is None:
            self.issue("SOURCE_UNREADABLE", path, "JSON not read", "error" if required else "warning")
            return None
        try:
            return json.loads(raw.decode("utf-8-sig"), parse_constant=lambda value: (_ for _ in ()).throw(ValueError(value)))
        except (ValueError, UnicodeDecodeError) as error:
            self.issue("JSON_UNREADABLE", path, str(error), "error" if required else "warning")
            return None

    def room(self, ident, **fields):
        if ident in self.rooms:
            self.issue("DUPLICATE_ROOM", fields.get("source", ""), ident, "error")
        self.rooms[ident] = {"id": ident, **fields}
        return ident

    def consumer(self, ident, **fields):
        if ident in self.consumers:
            self.issue("DUPLICATE_CONSUMER", fields.get("source", ""), ident, "error")
            return
        base = {"id": ident, "decision": "unknown", "takeover": "not-taken-over", "nativeMigration": "not-admitted",
                "reason": ["runtime observation not performed"], "parent": "unverified", "depth": {"policy": "unknown"},
                "matrix": None, "mask": "unverified", "scroll": "unverified", "lights": [],
                "interaction": "unverified", "readyRelease": "unverified", "reachableRooms": []}
        base.update(fields)
        self.consumers[ident] = base

    def instance(self, ident, info, source, rooms, owner, lights=()):
        parameters = info.get("Parameters") if isinstance(info.get("Parameters"), dict) else {}
        angle = math.radians(finite(parameters.get("_rotation"), 0))
        sx, sy = finite(parameters.get("_xscale"), 100) / 100, finite(parameters.get("_yscale"), 100) / 100
        policy = info.get("DepthPolicy") or ("unknown-fixed-depth" if info.get("Depth") is not None else "WorldY")
        authority = "explicit-instance-policy" if info.get("DepthPolicy") else "SceneManager default; source clip may declare a higher-priority policy"
        attached = [light for light in lights if light.get("AttachTo") == info.get("LightKey") and info.get("LightKey")]
        role = "light-anchor" if attached else ("world-y" if policy == "WorldY" else "fixed-occlusion" if policy == "Foreground" else "unknown")
        self.consumer(ident, kind="configured-instance", source=source, resource=info.get("url"), linkage=info.get("Identifier"),
                      reachableRooms=sorted(rooms), owner=owner, parent="gameworld", placement=info,
                      depth={"policy": policy, "authority": authority, "Depth": info.get("Depth"), "SortY": info.get("SortY"),
                             "SortYOffset": info.get("SortYOffset")},
                      matrix=[sx * math.cos(angle), sx * math.sin(angle), -sy * math.sin(angle), sy * math.cos(angle), finite(parameters.get("_x"), finite(info.get("x"), 0)),
                              finite(parameters.get("_y"), finite(info.get("y"), 0))],
                      matrixAuthority="configured pre-load transform only; source scripts/animation remain authoritative after load",
                      semantic=role, lights=attached, lightKey=info.get("LightKey"), decision="retain",
                      reason=["registered through SceneManager; source declarations and behavior must be preserved", "no native ordering proof"],
                      readyRelease="SceneManager load receipt/world owner; onLoadInit before depth/light binding; world teardown releases owner")

    def skybox(self, ident, info, source, rooms, owner):
        url = info.get("url")
        speed = finite(info.get("SpeedRate"))
        speed = min(speed, 31) if speed is not None else None
        self.consumer(ident, kind="skybox-layer", source=source, resource="flashswf/skybox/" + url if url else None,
                      reachableRooms=sorted(rooms), owner=owner, placement=info, parent="_root.天空盒",
                      depth={"localDepth": 0 if speed is not None and speed <= 0 else 32 - speed if speed is not None else None,
                             "authority": "关卡系统_lsy_后景.as; container-local depth is not Foreground authority"},
                      matrix=None, semantic="background-parallax", scroll={"SpeedRate": speed, "formula": "gameworld._x / SpeedRate; existing delayed update"},
                      mask="source-owned", interaction="retain source behavior", decision="retain",
                      reason=["existing skybox/parallax owner; no fixed-occlusion or native takeover inference"],
                      readyRelease="existing loadMovie and 卸载后景 list; separate skybox owner, not world depth registration")

    def door(self, ident, info, source, rooms, owner):
        if not info.get("url") and not info.get("Identifier"):
            return
        placement = dict(info)
        placement["x"] = (finite(info.get("x0"), 0) + finite(info.get("x1"), 0)) / 2
        placement["y"] = (finite(info.get("y0"), 0) + finite(info.get("y1"), 0)) / 2
        self.instance(ident, placement, source, rooms, owner)
        self.consumers[ident].update(kind="configured-door", semantic="interaction", interaction="battle exit/door authority retained",
                                     reason=["StageManager Door1Instance loads this resource; door control cannot transfer to decoration"])

    def scan_environments(self):
        for path in ENV_PATHS:
            root = self.xml(path, required=True)
            if root is None:
                continue
            for index, env in enumerate(root.findall("Environment")):
                key = child_text(env, "BackgroundURL")
                stable = path + "#Environment:" + key
                if stable in self.environments:
                    self.issue("DUPLICATE_ENVIRONMENT", path, key, "error")
                    stable += ":duplicate:" + str(index)
                self.environments[stable] = {"id": stable, "source": path, "key": key, "index": index,
                                            "bounds": {n: finite(child_text(env, n)) for n in ("Xmin", "Xmax", "Ymin", "Ymax", "Width", "Height")},
                                            "lights": [xml_object(n) for n in env.findall("Lights/Light")],
                                            "instances": [xml_object(n) for n in env.findall("Instances/Instance")],
                                            "skyboxes": [xml_object(n) for n in env.findall("Skybox")],
                                            "doors": [xml_object(n) for n in env.findall("Door")]}

    def scan_stages(self):
        root = self.xml("data/stages/list.xml", required=True)
        folders = [n.text.strip() for n in root.findall("stages") if n.text] if root is not None else []
        registrations = {}
        for folder in folders:
            path = "data/stages/" + folder + "/__list__.xml"
            if folder in self.stage_roots:
                self.issue("DUPLICATE_STAGE_FOLDER", "data/stages/list.xml", folder + "; loader repeated registration; unique rooms counted once")
                continue
            self.stage_roots[folder] = path
            listing = self.xml(path, required=True)
            if listing is None:
                continue
            for index, stage in enumerate(listing.findall("StageInfo")):
                name = child_text(stage, "Name")
                info = xml_object(stage)
                if name in registrations:
                    self.issue("DUPLICATE_STAGE_NAME", path, name + "; loader overwrites by Name", "error")
                registrations[name] = {"source": path, "index": index, "info": info, "path": "data/stages/" + folder + "/" + name + ".xml"}
        self.registrations = registrations
        for name, registration in sorted(registrations.items()):
            info = registration["info"]
            root_frame = info.get("RootFadeTransitionFrame")
            if root_frame:
                self.room("scene-entry:" + name, kind="registered-scene-entry", source=registration["source"], stage=name,
                          scene=root_frame, address=info.get("Address"), reachability="registered; unlock state not evaluated")
                continue
            path = registration["path"]
            if path not in self.paths:
                self.issue("REGISTERED_STAGE_WITHOUT_XML", path, "dynamic/root timeline entry may supply content; unresolved, not omitted")
                self.room("unresolved-stage:" + name, kind="unresolved-stage", source=registration["source"], stage=name,
                          reachability="registered; missing XML")
                continue
            stage = self.xml(path, required=True)
            if stage is None:
                continue
            substages = stage.findall(".//SubStage")
            if not substages and stage.find("BasicInformation") is not None:
                substages = [stage]
            if not substages:
                self.issue("STAGE_WITHOUT_SUBSTAGE", path, "no SubStage/BasicInformation found; runtime-generated or unsupported shape")
            for index, sub in enumerate(substages):
                basic = sub.find("BasicInformation")
                if basic is None:
                    if sub.get("driver") == "Warlord":
                        driver_path = AS2_SCENE + "StageManager.as"
                        driver_raw = self.repo.read(driver_path)
                        match = re.search(r'WARLORD_ACTION_BACKGROUND:String\s*=\s*"([^"]+)"', driver_raw.decode("utf-8-sig")) if driver_raw else None
                        self.room("warlord:" + name + ":" + str(index), kind="warlord-generated-action", source=path, stage=name, room=index,
                                  scenario=sub.get("scenarioRef"), background=match.group(1) if match else None,
                                  driverSource=driver_path, optionalProfile=None,
                                  reachability="registered scenario; Action room synthesized by StageManager, board is a separate Web consumer")
                        if not match:
                            self.issue("WARLORD_BACKGROUND_UNRESOLVED", driver_path, "constant not found; no guessed background", "error")
                        continue
                    self.issue("ROOM_WITHOUT_BASIC_INFORMATION", path, str(index), "error")
                    continue
                bg = child_text(basic, "Background")
                profile = child_text(basic, "Foreground") or None
                rid = "stage:" + name + ":" + str(index)
                self.room(rid, kind="stage", source=path, stage=name, room=index, background=bg, optionalProfile=profile,
                          reachability="registered; unlock/task conditions not evaluated", environmentOverride=xml_object(basic.find("Environment")) if basic.find("Environment") is not None else None)
                for ii, instance in enumerate(sub.findall("Instances/Instance")):
                    self.instance(rid + ":instance:" + str(ii), xml_object(instance), path, [rid], "stage", [xml_object(n) for n in sub.findall("Lights/Light")])
        # Every tracked stage XML is accounted for, including unregistered future/archive files.
        self.stage_xml_census = []
        registered_paths = {v["path"] for v in registrations.values()}
        for path in sorted(self.paths):
            if path.startswith("data/stages/") and path.endswith(".xml"):
                category = "registry" if path.endswith("/__list__.xml") or path == "data/stages/list.xml" else "registered" if path in registered_paths else "unregistered"
                if path not in self.repo.reads:
                    self.xml(path)
                self.stage_xml_census.append({"path": path, "registration": category, "readStatus": self.repo.reads[path]["status"]})

    def scan_books(self):
        for path in BOOK_PATHS:
            data = self.json(path, required=True)
            if not data:
                continue
            book = data.get("id", PurePosixPath(path).stem)
            route = data.get("routeId", "default")
            maps = data.get("maps", data.get("stages", []))
            if not isinstance(maps, list):
                self.issue("BOOK_UNKNOWN_MAPS", path, "maps/stages is not a list", "error")
                continue
            reachable = None
            if data.get("starts") and all(isinstance(m, dict) and "id" in m for m in maps):
                by_id = {m["id"]: m for m in maps}
                reachable = set()
                todo = list(data["starts"])
                while todo:
                    mid = todo.pop()
                    if mid in reachable:
                        continue
                    reachable.add(mid)
                    if mid not in by_id:
                        self.issue("BOOK_MISSING_ROUTE_NODE", path, str(mid), "error")
                    else:
                        todo.extend(by_id[mid].get("next", []))
            for index, item in enumerate(maps):
                if not isinstance(item, dict):
                    self.issue("BOOK_UNKNOWN_ROOM", path, str(index), "error")
                    continue
                mid = str(item.get("id", index))
                stage = item.get("stage", item if "BasicInformation" in item else {})
                basic = stage.get("BasicInformation", {})
                bg = basic.get("Background") or swf_path(item.get("background"))
                rid = "book:" + book + ":" + route + ":" + mid
                self.room(rid, kind="book", source=path, book=book, route=route, map=mid, room=index, background=bg,
                          optionalProfile=basic.get("Foreground"), sourceStage=item.get("source"), sourceSubStage=item.get("subStage"),
                          reachability="route-reachable" if reachable is None or mid in reachable else "configured-unreachable",
                          environmentOverride=basic.get("Environment"))
                for ii, instance in enumerate(as_list(stage.get("Instances", {}).get("Instance"))):
                    self.instance(rid + ":instance:" + str(ii), instance, path, [rid], "book-stage", as_list(stage.get("Lights", {}).get("Light")))
                mechanism = item.get("mechanism", {})
                for li, layer in enumerate(mechanism.get("layers", [])):
                    role = layer.get("role", "unknown")
                    cid = rid + ":mechanism:" + str(li) + ":" + role
                    is_chandelier = role == "foreground" and mid in ("A03", "A04", "A05") and route in ("historical", "type61")
                    self.consumer(cid, kind="cf6-layer", source=path, resource=layer.get("url"), reachableRooms=[rid], route=route, map=mid,
                                  layerIndex=li, semantic="fixed-occlusion" if role == "foreground" else "scroll-mask" if role == "elevator-scroll" else "mechanism",
                                  placement=layer, parent="gameworld.deadbody" if role == "elevator-scroll" else "gameworld.效果",
                                  depth={"sourceLayerDepth": layer.get("depth"), "absoluteDepth": "parent-local reserved children; not global source depth"},
                                  matrix=[mechanism.get("assetScale", 1), 0, 0, mechanism.get("assetScale", 1), layer.get("x", 0), layer.get("y", 0)],
                                  mask=layer.get("clip", "none-declared"), scroll={"loopHeight": layer.get("loopHeight"), "tiles": 2, "phases": 37} if role == "elevator-scroll" else "none-declared",
                                  lights=[], interaction="mechanism owner; keep loading and exit authority", decision="candidate-unverified" if is_chandelier else "retain",
                                  reason=["same-layer cache candidate; default disabled; Windows evidence pending"] if is_chandelier else ["mechanism/scroll/mixed-source dependencies; keep original"],
                                  readyRelease="Cf6MapMechanism pending receipt, onLoadInit, world/session identity, timeout/teardown; no load bypass")

    def scan_scene_bindings(self):
        data = self.json("data/map/map_definition.json", required=True)
        if not data:
            return
        def walk(value, pointer=""):
            if isinstance(value, dict):
                if isinstance(value.get("sceneBinding"), dict):
                    binding = value["sceneBinding"]
                    ident = "scene-binding:" + str(value.get("id", pointer))
                    self.scene_bindings[ident] = {"id": ident, "source": "data/map/map_definition.json", "pointer": pointer, "binding": binding}
                    self.room(ident, kind="scene-binding", source="data/map/map_definition.json", scene=binding.get("linkage"),
                              resource=binding.get("sourceSwf"), binding=binding, reachability="map UI binding; current unlock state not evaluated")
                for key, sub in value.items():
                    walk(sub, pointer + "/" + str(key))
            elif isinstance(value, list):
                for index, sub in enumerate(value):
                    walk(sub, pointer + "/" + str(index))
        walk(data)

    def link_environments(self):
        def overridden(room, key):
            value = room.get("environmentOverride")
            return isinstance(value, dict) and key in value and value[key] not in (None, False, "")

        for eid, env in sorted(self.environments.items()):
            if env["source"].endswith("stage_environment.xml"):
                rooms = [rid for rid, room in self.rooms.items() if room.get("background") and PurePosixPath(room["background"]).name == env["key"]]
            else:
                rooms = [rid for rid, room in self.rooms.items() if room.get("scene") in (env["key"], "基地场景-" + env["key"]) or room.get("binding", {}).get("frame") == env["key"]]
            env["reachableRooms"] = sorted(rooms)
            env["reachability"] = "configured-room-consumers" if rooms else "not-resolved-by-static-registries"
            env["overrideConsumers"] = [{"room": rid, "fields": sorted(k for k in ("Instances", "Lights", "Skybox", "Door") if overridden(self.rooms[rid], k))}
                                         for rid in sorted(rooms) if any(overridden(self.rooms[rid], k) for k in ("Instances", "Lights", "Skybox", "Door"))]
            for rid in rooms:
                self.rooms[rid]["environment"] = eid
            instance_rooms = [rid for rid in rooms if not overridden(self.rooms[rid], "Instances")]
            for index, instance in enumerate(env["instances"]):
                self.instance(eid + ":instance:" + str(index), instance, env["source"], instance_rooms, eid, env["lights"])
                self.consumers[eid + ":instance:" + str(index)]["lightOverrides"] = [
                    {"room": rid, "Lights": self.rooms[rid]["environmentOverride"]["Lights"]}
                    for rid in instance_rooms if overridden(self.rooms[rid], "Lights")]
            for index, info in enumerate(env["skyboxes"]):
                self.skybox(eid + ":skybox:" + str(index), info, env["source"], [rid for rid in rooms if not overridden(self.rooms[rid], "Skybox")], eid)
            if env["source"].endswith("stage_environment.xml"):
                for index, info in enumerate(env["doors"]):
                    if str(info.get("Index")) == "1":
                        self.door(eid + ":door:" + str(index), info, env["source"], [rid for rid in rooms if not overridden(self.rooms[rid], "Door")], eid)
        # Whole backgrounds remain whole: graphic names/layers do not grant foreground ownership.
        for rid, room in sorted(self.rooms.items()):
            override = room.get("environmentOverride")
            if isinstance(override, dict):
                lights = as_list(override.get("Lights", {}).get("Light")) if isinstance(override.get("Lights"), dict) else []
                if isinstance(override.get("Instances"), dict):
                    for index, info in enumerate(as_list(override["Instances"].get("Instance"))):
                        self.instance(rid + ":environment:instance:" + str(index), info, room["source"], [rid], rid, lights)
                for index, info in enumerate(as_list(override.get("Skybox"))):
                    if isinstance(info, dict):
                        self.skybox(rid + ":environment:skybox:" + str(index), info, room["source"], [rid], rid)
                for index, info in enumerate(as_list(override.get("Door"))):
                    if isinstance(info, dict) and str(info.get("Index")) == "1":
                        self.door(rid + ":environment:door:" + str(index), info, room["source"], [rid], rid)
            if room.get("background"):
                if "environment" not in room:
                    room["environmentResolution"] = "StageManager default fallback; no exact table key"
                self.consumer(rid + ":background", kind="baked-background", source=room["source"], resource=room["background"],
                              reachableRooms=[rid], semantic="baked-background-content", decision="retain", parent="existing background bake container",
                              reason=["retain whole background, including any baked near artwork; no extraction based on layer/name/Y"],
                              readyRelease="existing background load/bake/unload ownership", mask="source-owned", scroll="camera-owned", interaction="source audit required")

    def source_closure(self, swf, symbol=None):
        key = swf + ("#" + symbol if symbol else "")
        if key in self.sources:
            return key
        stem = swf[:-4] if swf.endswith(".swf") else swf
        dom = stem + "/DOMDocument.xml"
        fla = stem + ".fla"
        result = {"id": key, "runtimeResource": swf, "rootSymbol": symbol, "sourceKind": "unknown", "status": "unreadable",
                  "sourcePath": None, "closed": False, "bitmapDependencies": [], "scriptCount": 0, "filters": [], "maskLayers": [],
                  "animated": False, "files": [], "missingReferences": [], "externalImports": [], "matrixEvidence": [],
                  "sourceAuthority": "same-path editor project; runtime pixel equivalence unverified"}
        self.sources[key] = result
        package = None
        prefix = None
        if dom in self.paths:
            result.update(sourceKind="XFL", sourcePath=dom)
            prefix = stem + "/"
            getter = lambda p: self.repo.read(prefix + p)
            if fla in self.paths:
                result["coexistingFla"] = fla
                self.issue("COEXISTING_EDIT_SOURCES", swf, "XFL and FLA both exist; XFL used for analysis, author authority remains reviewable")
        elif fla in self.paths:
            result.update(sourceKind="FLA", sourcePath=fla)
            raw = self.repo.read(fla)
            if raw is None:
                return key
            try:
                package = read_zip_local(raw)
            except (AuditError, zlib.error, UnicodeDecodeError, struct.error) as error:
                result["parseFailure"] = str(error)
                self.issue("FLA_UNREADABLE", fla, str(error))
                return key
            result["zipLocalRecords"] = len(package)
            result["zipValidation"] = "all member sizes/CRC checked; central directory when valid, Adobe local-record fallback otherwise"
            getter = lambda p: package.get(p)
        else:
            self.issue("EDITOR_SOURCE_NOT_RESOLVED", swf, "no exact sibling XFL/FLA; may be generated elsewhere; retain original")
            return key
        todo = ["LIBRARY/" + symbol + ".xml" if symbol else "DOMDocument.xml"]
        done, bitmaps, filters = set(), set(), set()
        while todo:
            rel = todo.pop()
            if rel in done:
                continue
            if ".." in PurePosixPath(rel).parts or rel.startswith("/"):
                result["missingReferences"].append(rel)
                continue
            done.add(rel)
            exists = prefix + rel in self.paths if prefix else rel in package
            if not exists and rel.startswith("LIBRARY/"):
                # Adobe escapes some physical filenames independently of symbol
                # names. Resolve by declared DOMSymbolItem.name, not replacement
                # heuristics or a similarly named filesystem path.
                if result["sourcePath"] not in self._library_maps:
                    mapping = {}
                    names = [p[len(prefix):] for p in self.repo.paths if p.startswith(prefix + "LIBRARY/") and p.endswith(".xml")] if prefix else [p for p in package if p.startswith("LIBRARY/") and p.endswith(".xml")]
                    for candidate in names:
                        entry = getter(candidate)
                        if entry is None:
                            continue
                        try:
                            node = parse_xml(entry)
                        except (AuditError, ET.ParseError):
                            continue
                        if node.get("name"):
                            mapping.setdefault(node.get("name"), []).append(candidate)
                    self._library_maps[result["sourcePath"]] = mapping
                target_name = rel[len("LIBRARY/"):-len(".xml")]
                choices = self._library_maps[result["sourcePath"]].get(target_name, [])
                if len(choices) == 1:
                    rel = choices[0]
                    exists = True
            raw = getter(rel) if exists else None
            full = prefix + rel if prefix else fla + "!" + rel
            if raw is None:
                result["missingReferences"].append(full)
                continue
            try:
                tree = parse_xml(raw)
                features = xml_features(tree)
            except (AuditError, ET.ParseError, ValueError) as error:
                result["missingReferences"].append(full + ": " + str(error))
                continue
            result["files"].append({"path": full, "sha256": digest(raw), "bytes": len(raw)})
            bitmaps.update(features["bitmapDependencies"])
            filters.update(features["filters"])
            result["maskLayers"].extend({"path": full, **m} for m in features["maskLayers"])
            result["externalImports"].extend(features["imports"])
            result["scriptCount"] += len(features["scripts"])
            result["animated"] |= any(int(f.get("index", 0)) > 0 or int(f.get("duration", 1)) > 1 or "tweenType" in f for f in features["frames"])
            if len(done) == 1:
                result["matrixEvidence"] = [{"symbol": n.get("libraryItemName"), "name": n.get("name"), "matrix": matrix(n)} for n in tree.iter("DOMSymbolInstance")]
            for ref in features["references"]:
                todo.append("LIBRARY/" + ref + ".xml")
        result["files"].sort(key=lambda item: item["path"])
        result["bitmapDependencies"] = sorted(bitmaps)
        result["filters"] = sorted(filters)
        result["missingReferences"] = sorted(set(result["missingReferences"]))
        result["closed"] = not result["missingReferences"] and not result["externalImports"]
        result["status"] = "read-closed" if result["closed"] else "read-partial"
        result["vectorStatus"] = "historical-mixed" if bitmaps else "vector-closed" if result["closed"] else "unknown"
        result["closureSha256"] = digest(json_bytes(result["files"]))
        return key

    def inspect_assets(self):
        urls = {c.get("resource") for c in self.consumers.values() if c.get("resource") and c["resource"].endswith(".swf")}
        urls.update(room.get("resource") for room in self.rooms.values() if room.get("resource"))
        for url in sorted(urls):
            raw = self.repo.read(url)
            record = {"path": url, "presentInTree": url in self.paths, "status": "unreadable", "source": self.source_closure(url)}
            if raw is not None:
                record.update(bytes=len(raw), sha256=digest(raw), status="read")
                try:
                    record["swf"] = swf_inventory(raw)
                except (AuditError, zlib.error, struct.error, IndexError) as error:
                    record.update(status="unparsed", parseFailure=str(error))
            self.assets[url] = record
        for consumer in self.consumers.values():
            url = consumer.get("resource")
            if url in self.assets:
                consumer["asset"] = url
                consumer["editableSource"] = self.assets[url]["source"]
                source = self.sources[consumer["editableSource"]]
                consumer["bitmapDependencies"] = source["bitmapDependencies"]
                consumer["sourceStatus"] = source.get("vectorStatus", "unknown")
                if consumer["decision"] == "candidate-unverified" and (not source["closed"] or source["bitmapDependencies"]):
                    consumer["decision"] = "retain"
                    consumer["reason"] = ["candidate blocked: source is missing, mixed, external or not closed"]
            elif url:
                consumer["sourceStatus"] = "unknown"
            else:
                consumer["sourceStatus"] = "linkage-unresolved"

    def inspect_main_linkages(self):
        """Resolve authored main-project imports without assuming runtime availability."""
        root = "CRAZYFLASHER7MercenaryEmpire/"
        paths = [p for p in self.repo.paths if p.startswith(root + "LIBRARY/") and p.endswith(".xml")]
        exports = collections.defaultdict(list)
        unreadable = []
        for path in paths:
            node = self.xml(path)
            if node is None:
                unreadable.append(path)
                continue
            linkage = node.get("linkageIdentifier")
            if linkage:
                exports[linkage].append({"path": path, "symbol": node.get("name"), "importUrl": node.get("linkageURL"),
                                         "importForRS": node.get("linkageImportForRS"), "exportForAS": node.get("linkageExportForAS")})
        targets = [c for c in self.consumers.values() if c.get("linkage") and not c.get("resource")]
        for consumer in targets:
            matches = exports.get(consumer["linkage"], [])
            consumer["linkageBindings"] = matches
            consumer["linkageResolution"] = "one-authored-binding; runtime linkage availability unverified" if len(matches) == 1 else "unknown-or-ambiguous"
            if len(matches) == 1:
                key = self.source_closure("CRAZYFLASHER7MercenaryEmpire.swf", matches[0]["symbol"])
                dep = self.sources[key]
                consumer.update(editableSource=key, bitmapDependencies=dep["bitmapDependencies"], sourceStatus=dep.get("vectorStatus", "unknown"))
        self.linkage_coverage = {"mainLibraryXmlExpected": len(paths), "mainLibraryXmlRead": len(paths) - len(unreadable),
                                 "unreadable": unreadable, "distinctLinkageIdentifiers": len(exports),
                                 "configuredConsumers": len(targets), "oneAuthoredBinding": sum(len(c["linkageBindings"]) == 1 for c in targets),
                                 "notProven": "runtime import availability; external library closure; interaction execution"}

    def scan_warlord(self):
        root = self.xml(WARLORD, required=True)
        if root is None:
            return
        scripts = "\n".join(n.text or "" for n in root.iter("script"))
        # Review-specific rule: check the actual declaration calls and function body,
        # never infer authority from a name, coordinate or shared symbol.
        contract = "__worldDepthDeclaration = {policy:策略, offset:偏移, priority:1}" in scripts and "_root.地图元件.登记深度(摆件, 策略, 偏移, 1)" in scripts
        declarations = dict(re.findall(r'登记门旁沙袋深度\(this\.([^,]+),\s*"(Foreground|WorldY)"\);', scripts))
        room_ids = [rid for rid, room in self.rooms.items() if room.get("scene") == "地图-军阀基地"]
        expected = {"门右沙袋1": "WorldY", "门右沙袋2": "Foreground", "门右沙袋3": "Foreground", "门左沙袋1": "WorldY", "门左沙袋2": "Foreground", "门左沙袋3": "Foreground"}
        if not contract or declarations != expected:
            self.issue("WARLORD_DEPTH_CONTRACT_DRIFT", WARLORD, "reviewed explicit declarations changed; all six remain unadmitted", "error")
        seen = set()
        for node in root.iter("DOMSymbolInstance"):
            name = node.get("name")
            if name not in expected:
                continue
            if name in seen:
                self.issue("DUPLICATE_SCENE_INSTANCE", WARLORD, name, "error")
            seen.add(name)
            policy = declarations.get(name, "unknown") if contract else "unknown"
            source = self.source_closure("flashswf/levels/地图-军阀基地.swf", node.get("libraryItemName"))
            proof = self.sources[source]
            eligible = policy == "Foreground" and proof["closed"] and not proof["bitmapDependencies"] and not proof["animated"] and not proof["scriptCount"]
            self.consumer("scene:地图-军阀基地:" + name, kind="reviewed-scene-instance", source=WARLORD,
                          resource="flashswf/levels/地图-军阀基地.swf", instance=name, linkage=node.get("libraryItemName"),
                          editableSource=source, sourceStatus=proof.get("vectorStatus", "unknown"), bitmapDependencies=proof["bitmapDependencies"],
                          reachableRooms=sorted(room_ids), parent="gameworld scene direct child", matrix=matrix(node),
                          depth={"policy": policy, "authority": "first-frame explicit registration", "range": [890000, 899999] if policy == "Foreground" else "WorldY",
                                 "offset": 0 if policy == "Foreground" else "getBounds(self).yMax * _yscale / 100"},
                          semantic="fixed-occlusion" if policy == "Foreground" else "world-y", mask=proof["maskLayers"], scroll="none", lights=[],
                          interaction="none in closed source" if not proof["scriptCount"] else "source scripts",
                          readyRelease="scene-owned instance; cache candidate cannot alter parent, depth, visibility or scene teardown",
                          decision="candidate-unverified" if eligible else "retain",
                          reason=["explicit Foreground and static vector closure; same-layer cache only; Windows pending"] if eligible else ["WorldY or source/authority not proven; shared art does not transfer migration rights"])
        if seen != set(expected):
            self.issue("MISSING_SCENE_INSTANCE", WARLORD, ",".join(sorted(set(expected) - seen)), "error")

    def scan_optional(self):
        # Older trees can predate the catalogue. Keep their census reportable,
        # but never grant eligibility or a passing strict exit on missing proof.
        self.optional_sources = []
        source_path = "data/environment/foreground/source.json"
        config = self.json(source_path, required=True)
        if not (isinstance(config, dict) and all(
                isinstance(config.get(name), list) and all(isinstance(row, dict) for row in config[name])
                for name in ("assets", "profiles", "retained"))):
            self.issue("FOREGROUND_CONFIG_UNAVAILABLE", source_path, "missing or invalid catalogue", "error")
            for row in self.consumers.values():
                if row.get("kind") == "cf6-layer" and row.get("decision") == "candidate-unverified":
                    row["decision"] = "retain"
                    row["reason"] = ["cannot verify retained content and placement without the catalogue"]
            return
        profiles = {p["id"]: p for p in config.get("profiles", [])}
        asset_ids = [a.get("id") for a in config.get("assets", [])]
        if len(asset_ids) != len(set(asset_ids)):
            self.issue("DUPLICATE_FOREGROUND_ASSET", source_path, "asset id repeated", "error")
        expected_retained = set()
        for retained in config.get("retained", []):
            asset = next((a for a in config.get("assets", []) if a.get("id") == retained.get("asset")), {})
            for c in retained.get("consumers", []):
                key = (c.get("route"), c.get("map"), c.get("url"))
                if key in expected_retained:
                    self.issue("DUPLICATE_RETAINED_CONSUMER", source_path, str(key), "error")
                expected_retained.add(key)
                actual = [v for v in self.consumers.values() if v.get("kind") == "cf6-layer" and (v.get("route"), v.get("map"), v.get("resource")) == key]
                if len(actual) != 1:
                    self.issue("RETAINED_CONSUMER_DRIFT", source_path, str(key) + ": actual=" + str(len(actual)), "error")
                elif any(finite(actual[0].get("placement", {}).get(k)) != finite(c.get(k)) for k in ("x", "y")) or finite(actual[0]["matrix"][0]) != finite(c.get("scale")):
                    self.issue("RETAINED_PLACEMENT_DRIFT", source_path, str(key), "error")
                actual_digest = self.assets.get(c.get("url"), {}).get("swf", {}).get("contentSha256WithoutTopMetadata")
                if not actual_digest or actual_digest != asset.get("contentSha256"):
                    self.issue("RETAINED_CONTENT_DRIFT", c.get("url", source_path), "SWF canonical content differs or could not be read", "error")
                    for target in actual:
                        target["decision"] = "retain"
                        target["reason"] = ["reviewed content identity changed or unavailable; candidate admission denied"]
        actual_retained = {(c.get("route"), c.get("map"), c.get("resource")) for c in self.consumers.values() if c.get("kind") == "cf6-layer" and c.get("semantic") == "fixed-occlusion"}
        if actual_retained != expected_retained:
            self.issue("RETAINED_SET_DRIFT", source_path, "runtime foreground set differs from retained declarations", "error")
        for rid, room in sorted(self.rooms.items()):
            profile = room.get("optionalProfile")
            if not profile:
                continue
            if profile not in profiles:
                self.issue("UNKNOWN_OPTIONAL_PROFILE", room["source"], str(profile), "error")
            for item in profiles.get(profile, {}).get("items", []):
                asset = next((a for a in config.get("assets", []) if a.get("id") == item.get("asset")), {})
                if asset.get("semantics") != "optional-decoration":
                    self.issue("OPTIONAL_OWNERSHIP_VIOLATION", source_path, str(profile) + " references non-optional art", "error")
            self.consumer(rid + ":optional-foreground", kind="optional-decoration", source=room["source"], profile=profile,
                          reachableRooms=[rid], parent="existing native optional-decoration pass", depth={"policy": "profile-local order; no Flash ownership"},
                          semantic="optional-decoration", decision="optional-decoration", takeover="not-a-legacy-takeover",
                          reason=["existing profile binding; no legacy layer hidden"], mask="template-defined", scroll="existing camera/frame history",
                          interaction="visual only", readyRelease="existing exact-frame/resource gates; suppress optional output on failure")
        for asset in config.get("assets", []):
            path = asset.get("source")
            raw = self.repo.read(path) if path else None
            record = {"id": asset.get("id"), "source": path, "semantics": asset.get("semantics"), "status": "unreadable"}
            if raw is not None:
                try:
                    svg = parse_xml(raw)
                    images = [dict(n.attrib) for n in svg.iter("image")]
                    record.update(status="read", sha256=digest(raw), viewBox=svg.get("viewBox"), imageDependencies=images,
                                  vectorStatus="historical-mixed" if images else "vector-source")
                    if asset.get("semantics") == "optional-decoration" and images:
                        self.issue("OPTIONAL_BITMAP_DEPENDENCY", path, "new art admission belongs to P0; inventory does not rewrite it", "error")
                except (AuditError, ET.ParseError) as error:
                    record.update(status="unparsed", parseFailure=str(error))
            self.optional_sources.append(record)

    def scan_dynamic(self):
        pattern = re.compile(r"\b(?:attachMovie|loadMovie|loadClip|createEmptyMovieClip|duplicateMovieClip|addInstance|declareDepth|registerClip)\s*\(|登记深度\s*\(")
        # All tracked AS2 source files are searched. A callsite is not a live consumer;
        # functions, tests and dynamic expressions cannot be resolved statically here.
        targets = [p for p in self.repo.paths if (p.startswith("scripts/") and p.endswith(".as")) or
                   (p.startswith("tools/") and p.endswith(".as.txt"))]
        read = 0
        for path in targets:
            raw = self.repo.read(path)
            if raw is None:
                continue
            read += 1
            try:
                text = raw.decode("utf-8-sig")
            except UnicodeDecodeError:
                self.issue("AS2_ENCODING_UNREADABLE", path, "not UTF-8; no regex scan")
                continue
            # Preserve string literals, remove only comments using a small lexical scanner.
            clean = strip_comments(text)
            sites = []
            for number, line in enumerate(clean.splitlines(), 1):
                if pattern.search(line):
                    sites.append({"line": number, "text": line.strip()[:500], "semantics": "unresolved-callsite"})
            if sites:
                self.dynamic.append({"path": path, "sha256": digest(raw), "testOrFixture": bool(re.search(r"Test|/test|/tests/", path)), "sites": sites,
                                     "runtimeReachability": "not-proven-by-text-match", "decision": "retain-until-consumer-traced"})
        self.dynamic_coverage = {"trackedSources": len(targets), "readSources": read, "unreadableSources": len(targets) - read,
                                 "matchedSourceFiles": len(self.dynamic), "callsites": sum(len(f["sites"]) for f in self.dynamic)}

    def scan_map_project_census(self):
        self.map_census = []
        roots = ("flashswf/backgrounds/", "flashswf/levels/")
        for path in self.repo.paths:
            if path.startswith(roots) and (path.endswith((".fla", ".swf")) or path.endswith("/DOMDocument.xml")):
                self.map_census.append({"path": path, "kind": "XFL" if path.endswith("/DOMDocument.xml") else path.rsplit(".", 1)[-1].upper(),
                                        "gitBlob": self.repo.entries[path]["blob"],
                                        "scope": "consumer-analyzed" if path in self.repo.reads else "tracked-not-consumer-resolved"})
        self.pipeline = []
        for path in PIPELINE_PATHS:
            raw = self.repo.read(path)
            self.pipeline.append({"path": path, "status": "read" if raw is not None else "unreadable", "sha256": digest(raw) if raw is not None else None,
                                  "purpose": "existing map production chain; reference only, not re-executed"})
        data = self.json("map-production/tasks.json", required=True)
        self.production_tasks = []
        for task in (data or {}).get("tasks", []):
            package = task.get("packageDir", "")
            files = [p for p in self.repo.paths if package and p.startswith(package.rstrip("/") + "/")]
            self.production_tasks.append({"id": task.get("id"), "stage": task.get("stage"), "stageXml": task.get("stageXml"),
                                          "stageXmlTracked": task.get("stageXml") in self.paths, "packageDir": package,
                                          "trackedPackageFiles": files, "declaredMapCount": task.get("mapCount"),
                                          "decision": "task metadata; no consumer/install claim"})

    def report(self):
        self.scan_environments()
        self.scan_stages()
        self.scan_books()
        self.scan_scene_bindings()
        self.link_environments()
        self.inspect_assets()
        self.inspect_main_linkages()
        self.scan_warlord()
        self.scan_optional()
        self.scan_dynamic()
        self.scan_map_project_census()
        from source_sweep import sweep
        full_sweep = sweep(self)
        for record in self.map_census:
            record["inputStatus"] = self.repo.reads.get(record["path"], {}).get("status", "not-requested")
        consumers = sorted(self.consumers.values(), key=lambda value: value["id"])
        counts = collections.Counter(c["decision"] for c in consumers)
        groups = collections.defaultdict(list)
        for path, asset in self.assets.items():
            content = asset.get("swf", {}).get("contentSha256WithoutTopMetadata")
            if content:
                groups[content].append(path)
        groups = [{"contentSha256WithoutTopMetadata": h, "resources": sorted(paths),
                   "ownership": "grouping does not grant migration rights"} for h, paths in sorted(groups.items())]
        unresolved_reads = sorted((value for value in self.repo.reads.values() if value["status"] != "read"), key=lambda value: value["path"])
        issues = sorted(self.issues, key=lambda v: (v["code"], v["path"], v["detail"]))
        input_records = sorted((value for value in self.repo.reads.values() if value["status"] == "read"), key=lambda value: value["path"])
        return {"schema": SCHEMA, "evidenceClass": "source-and-offline-only", "sourceCommit": self.repo.commit, "sourceTree": self.repo.tree,
                "scope": {"trackedPaths": len(self.repo.paths), "readPaths": len(input_records), "unreadablePaths": len(unresolved_reads),
                          "missingGitObjects": sum(v["status"] == "unavailable-git-object" for v in unresolved_reads),
                          "invalidResourceUrls": sum(v["status"] == "not-in-tree" for v in unresolved_reads),
                          "semantics": "registry reachability + static source closure; dynamic execution and player unlock state not inferred",
                          "missingObjectPolicy": "no network or lazy fetch; report unknown explicitly"},
                "summary": {"registeredStages": len(self.registrations), "reachableRoomRecords": len(self.rooms),
                            "environmentRecords": len(self.environments), "consumerRecords": len(consumers),
                            "resolvedConsumerRecords": sum(bool(c["reachableRooms"]) for c in consumers),
                            "unresolvedConsumerRecords": sum(not c["reachableRooms"] for c in consumers),
                            "consumerRoomEdges": sum(len(c["reachableRooms"]) for c in consumers),
                            "consumerKinds": dict(sorted(collections.Counter(c["kind"] for c in consumers).items())),
                            "runtimeResourceFiles": len(self.assets), "editableSourceClosures": len(self.sources), "contentGroups": len(groups),
                            "decisions": dict(sorted(counts.items())), "takenOverLegacyConsumers": 0,
                            "candidateUnverified": counts["candidate-unverified"], "retained": counts["retain"], "unknown": counts["unknown"],
                            "optionalDecorationBindings": counts["optional-decoration"], "preparedAssetsCountedAsTakenOver": 0,
                            "authoredSceneObjects": full_sweep["summary"]["scene"]["authoredObjects"],
                            "unknownAuthoredSceneObjects": full_sweep["summary"]["scene"]["classifications"].get("unknown-authored-object", 0),
                            "errors": sum(v["severity"] == "error" for v in issues), "warnings": sum(v["severity"] != "error" for v in issues)},
                "environments": sorted(self.environments.values(), key=lambda value: value["id"]),
                "rooms": sorted(self.rooms.values(), key=lambda value: value["id"]), "consumers": consumers,
                "assets": sorted(self.assets.values(), key=lambda value: value["path"]), "contentGroups": groups,
                "editableSources": sorted(self.sources.values(), key=lambda value: value["id"]),
                "optionalArtSources": self.optional_sources, "stageXmlCensus": self.stage_xml_census,
                "mapProjectCensus": self.map_census, "linkageCoverage": self.linkage_coverage, "dynamicCoverage": self.dynamic_coverage, "dynamicCallsites": self.dynamic,
                "productionChain": self.pipeline, "productionTasks": self.production_tasks, "fullSourceSweep": full_sweep, "unreadable": unresolved_reads, "findings": issues,
                "inputClosureSha256": digest(json_bytes(input_records)), "inputs": input_records,
                "notExecuted": ["CS6 compile", "AVM1 playback", "Windows Host", "WGC/D3D", "pixel ordering acceptance", "performance measurement", "runtime promotion"],
                "limitations": ["All tracked map SWF/FLA/XFL projects are enumerated; unreachable/opaque projects are not declared foreground-free.",
                                "Dynamic callsites are source evidence only. No call graph or execution is fabricated.",
                                "SWF bitmap definition counts are container-wide; editable-source closure determines reachable bitmap dependencies.",
                                "Sibling editor project discovery does not prove published pixel equivalence.",
                                "Room counts describe registered/configured entry identities, not runtime visits or successful unlocks."]}


def strip_comments(text):
    """Preserve line numbers and strings while excluding comments from callsite matches."""
    out, i, state = [], 0, "code"
    while i < len(text):
        c = text[i]
        n = text[i:i + 2]
        if state == "code":
            if n == "//":
                state = "line"
                out.extend("  ")
                i += 2
                continue
            if n == "/*":
                state = "block"
                out.extend("  ")
                i += 2
                continue
            if c in "\"'":
                state = c
            out.append(c)
        elif state in ("\"", "'"):
            out.append(c)
            if c == "\\" and i + 1 < len(text):
                i += 1
                out.append(text[i])
            elif c == state:
                state = "code"
        elif state == "line":
            out.append("\n" if c == "\n" else " ")
            if c == "\n":
                state = "code"
        else:
            if n == "*/":
                out.extend("  ")
                i += 2
                state = "code"
                continue
            out.append("\n" if c == "\n" else " ")
        i += 1
    return "".join(out)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[3])
    parser.add_argument("--ref", default="HEAD", help="immutable input tree; default HEAD, never reads unstaged changes")
    parser.add_argument("--out", type=Path, default=Path("tmp/issue545-inventory/inventory.json"))
    parser.add_argument("--check", type=Path, help="compare regenerated bytes with an existing report; do not write")
    parser.add_argument("--strict", action="store_true", help="also fail on semantic/required-input errors; unknowns remain explicit")
    args = parser.parse_args(argv)
    repo = Repo(args.root, args.ref)
    try:
        report = Inventory(repo).report()
    finally:
        repo.close()
    raw = json_bytes(report)
    if args.check:
        target = args.check if args.check.is_absolute() else args.root / args.check
        if not target.exists() or target.read_bytes() != raw:
            print("inventory differs: " + str(target), file=sys.stderr)
            return 2
    else:
        target = args.out if args.out.is_absolute() else args.root / args.out
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(raw)
    print(json.dumps({"report": str(target), "bytes": len(raw), "sha256": digest(raw), "summary": report["summary"],
                      "coverage": report["scope"], "dynamicCoverage": report["dynamicCoverage"]}, ensure_ascii=False, sort_keys=True))
    return 1 if args.strict and (report["summary"]["errors"] or report["scope"]["missingGitObjects"]) else 0


if __name__ == "__main__":
    sys.exit(main())
