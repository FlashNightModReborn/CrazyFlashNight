#!/usr/bin/env python3
"""Read-only AVM1 hurtbox audit; a bounded assignment recognizer, not a decompiler.

Reuses swfscan's bounded decompression, bit reader and CXFORM reader. All timelines
are walked; only area/man placements and relevant action evidence are retained.
Frame indices are zero-based half-open ranges. Reflection never proves native
_rotation decomposition. Unsupported semantics remain explicit review items.
"""
from collections import Counter, defaultdict
from pathlib import Path
import hashlib
import json
import math
import lzma
import zlib
import struct

from swfscan import Bits, skip_cxform, avm1_unpacked

VERSION = "1.0.0"
IDENTITY = {"a": 1.0, "b": 0.0, "c": 0.0, "d": 1.0, "tx": 0.0, "ty": 0.0}
# ClipEventFlags is an MSB-first bit structure within each byte; reading its
# bytes as a little-endian integer does NOT give declaration-order bit indices.
EVENTS = {7: "keyUp", 6: "keyDown", 5: "mouseUp", 4: "mouseDown", 3: "mouseMove",
          2: "unload", 1: "enterFrame", 0: "load", 15: "dragOver", 14: "rollOut",
          13: "rollOver", 12: "releaseOutside", 11: "release", 10: "press",
          9: "initialize", 8: "data", 18: "construct", 17: "keyPress", 16: "dragOut"}
RELEVANT = {"area", "man", "_rotation", "_xscale", "_yscale", "matrix", "transform"}
UNKNOWN = ("unknown",)
DEFINITIONS = {2, 6, 7, 10, 11, 14, 20, 21, 22, 32, 33, 34, 35, 36, 37,
               39, 46, 48, 60, 75, 83, 84, 87, 90, 91}


def _u16(data, pos, end=None):
    _need(data, pos, 2, end)
    return struct.unpack_from("<H", data, pos)[0]


def _u32(data, pos, end=None):
    _need(data, pos, 4, end)
    return struct.unpack_from("<I", data, pos)[0]


def _need(data, pos, count, end=None):
    if pos < 0 or count < 0 or pos + count > (len(data) if end is None else end):
        raise ValueError("truncated SWF field")


def _string(data, pos, end=None):
    end = len(data) if end is None else end
    _need(data, pos, 1, end)
    stop = data.find(b"\0", pos, end)
    if stop < 0:
        raise ValueError("unterminated SWF string")
    return data[pos:stop].decode("utf-8"), stop + 1


def _path(value):
    return value[1] if value and value[0] == "path" else None


def _constant(value):
    return value[1] if value and value[0] == "constant" else None


def _format(value):
    if value[0] == "path":
        return ".".join(value[1])
    return repr(value[1]) if value[0] == "constant" else "<unknown>"


def _normal(path):
    # this._parent and _parent denote the same receiver in an instance event.
    if path and path[:2] == ("this", "_parent"):
        return path[1:]
    return path


def action_semantics(data):
    """Recognize actual stack-based property writes, preserving all unknowns.

    Functions are not executed at definition; branches invalidate unconditional
    claims for the whole block. Constant-pool co-occurrence alone is never a hit.
    """
    stack, registers, variables, pool = [], {}, {}, []
    local_names = set()
    assignments, unknowns, literals = [], [], set()
    pos = 0
    terminated = not data

    def pop():
        if stack:
            return stack.pop()
        unknowns.append({"offset": offset, "reason": "stack_underflow"})
        return UNKNOWN

    def variable(value):
        name = _constant(value)
        if not isinstance(name, str):
            return UNKNOWN
        return variables.get(name, ("path", tuple(name.split("."))))

    def member(obj, key):
        name, base = _constant(key), _path(obj)
        return ("path", base + (name,)) if base and isinstance(name, str) else UNKNOWN

    def record(obj, key, value):
        dest = member(obj, key)
        lhs, rhs = _normal(_path(dest)), _normal(_path(value))
        assignments.append({"offset": offset, "target": _format(dest), "value": _format(value),
                            "targetPath": list(lhs) if lhs else None,
                            "valuePath": list(rhs) if rhs else None,
                            "syncSelfFromSiblingMan": lhs == ("this", "_rotation") and
                            rhs == ("_parent", "man", "_rotation")})

    while pos < len(data):
        offset, code = pos, data[pos]
        pos += 1
        size = _u16(data, pos) if code >= 128 else 0
        if code >= 128:
            pos += 2
        stop = pos + size
        _need(data, pos, size)
        body = data[pos:stop]
        pos = stop
        if code == 0:
            terminated = True
            if pos != len(data):
                unknowns.append({"offset": offset, "reason": "trailing_action_bytes"})
            break
        if code in (0x8E, 0x9B):
            # The action record contains the function header. Its codeSize bytes
            # FOLLOW ActionLength (also used by tools/swf-metadata.js).
            _, q = _string(body, 0)
            count = _u16(body, q)
            q += 5 if code == 0x8E else 2
            for _ in range(count):
                q += 1 if code == 0x8E else 0
                _, q = _string(body, q)
            code_size = _u16(body, q)
            if q + 2 != len(body):
                raise ValueError("invalid AVM1 function header")
            _need(data, pos, code_size)
            literals.update(s for s in RELEVANT if s.encode() in data[pos:pos + code_size])
            unknowns.append({"offset": offset, "opcode": code, "reason": "function_definition_not_executed",
                             "bodyBytes": code_size})
            pos += code_size
            stack.clear()
            variables.clear()
            registers.clear()
        elif code in (0x94, 0x8F):  # With/Try may contain nested action bodies.
            unknowns.append({"offset": offset, "opcode": code, "reason": "opaque_nested_scope",
                             "uninspectedTailBytes": len(data) - pos})
            literals.update(s for s in RELEVANT if s.encode() in data[pos:])
            terminated = True  # The tag bounds are known; semantic coverage is not.
            break
        elif code == 0x88:  # ConstantPool
            count = _u16(body, 0)
            q, pool = 2, []
            for _ in range(count):
                s, q = _string(body, q)
                pool.append(s)
                literals.add(s)
            if q != len(body):
                raise ValueError("invalid AVM1 constant pool")
        elif code == 0x96:  # Push
            q = 0
            while q < len(body):
                kind = body[q]
                q += 1
                if kind == 0:
                    value, q = _string(body, q)
                    literals.add(value)
                elif kind in (2, 3):
                    stack.append(("null",) if kind == 2 else UNKNOWN)
                    continue
                elif kind in (4, 5, 8):
                    _need(body, q, 1)
                    value = body[q]
                    q += 1
                    if kind == 4:
                        stack.append(registers.get(value, UNKNOWN))
                        continue
                    if kind == 5:
                        value = bool(value)
                    else:
                        if value >= len(pool):
                            unknowns.append({"offset": offset, "reason": "unresolved_constant_pool"})
                            stack.append(UNKNOWN)
                            continue
                        value = pool[value]
                elif kind == 9:
                    value = _u16(body, q)
                    q += 2
                    if value >= len(pool):
                        unknowns.append({"offset": offset, "reason": "unresolved_constant_pool"})
                        stack.append(UNKNOWN)
                        continue
                    value = pool[value]
                elif kind in (1, 7):
                    _need(body, q, 4)
                    value = struct.unpack_from("<f" if kind == 1 else "<i", body, q)[0]
                    q += 4
                elif kind == 6:
                    _need(body, q, 8)
                    value = struct.unpack("<d", body[q + 4:q + 8] + body[q:q + 4])[0]
                    q += 8
                else:
                    raise ValueError(f"unknown AVM1 Push type {kind}")
                stack.append(("constant", value))
        elif code == 0x1C:  # GetVariable
            stack.append(variable(pop()))
        elif code == 0x4E:  # GetMember
            key, obj = pop(), pop()
            stack.append(member(obj, key))
        elif code == 0x4F:  # SetMember
            value, key, obj = pop(), pop(), pop()
            record(obj, key, value)
        elif code in (0x1D, 0x3C):  # SetVariable / DefineLocal
            value, key = pop(), pop()
            name = _constant(key)
            if isinstance(name, str):
                variables[name] = value
                if code == 0x3C:
                    local_names.add(name)
                if code == 0x1D and name not in local_names and name in ("_rotation", "_xscale", "_yscale"):
                    record(("path", ("this",)), key, value)
            else:
                unknowns.append({"offset": offset, "reason": "dynamic_variable_write"})
        elif code == 0x41:  # DefineLocal2
            name = _constant(pop())
            if isinstance(name, str):
                variables[name] = UNKNOWN
                local_names.add(name)
        elif code == 0x87:  # StoreRegister leaves value on stack.
            if len(body) != 1:
                raise ValueError("invalid AVM1 StoreRegister")
            registers[body[0]] = stack[-1] if stack else UNKNOWN
        elif code == 0x17:
            pop()
        elif code == 0x4C:
            stack.append(stack[-1] if stack else UNKNOWN)
        elif code == 0x4D:
            a, b = pop(), pop()
            stack.extend([a, b])
        elif code in (0x22, 0x23):  # GetProperty / SetProperty
            value = pop() if code == 0x23 else None
            key, obj = pop(), pop()
            prop = {0: "_x", 1: "_y", 2: "_xscale", 3: "_yscale", 10: "_rotation"}.get(_constant(key))
            if isinstance(_constant(obj), str):
                name = _constant(obj)
                obj = ("path", ("this",)) if not name else ("path", tuple(name.replace("/", ".").split(".")))
            key = ("constant", prop) if prop else UNKNOWN
            if code == 0x23:
                record(obj, key, value)
            else:
                stack.append(member(obj, key))
        elif code in (0x0A, 0x47):  # Constant concatenation; arithmetic stays unknown.
            b, a = _constant(pop()), _constant(pop())
            stack.append(("constant", a + b) if isinstance(a, str) and isinstance(b, str) else UNKNOWN)
        elif code == 0x26:  # Trace has no receiver mutation.
            pop()
        elif code in (0x06, 0x07):  # Play/Stop do not affect this assignment stack.
            pass
        else:
            unknowns.append({"offset": offset, "opcode": code,
                             "reason": "control_flow" if code in (0x99, 0x9D, 0x8A, 0x8D) else
                             "function_definition_not_executed" if code in (0x8E, 0x9B) else "unsupported_opcode"})
            stack.clear()
            variables.clear()
            registers.clear()
    if not terminated:
        raise ValueError("missing AVM1 action terminator")
    return {"status": "complete" if not unknowns else "partial", "assignments": assignments,
            "unknowns": unknowns, "relevantLiteralHint": bool(literals & RELEVANT),
            "literalHints": sorted(literals & RELEVANT),
            "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}


def _matrix(data, pos, end):
    bits = Bits(data, pos)
    a, d, b, c = 1.0, 1.0, 0.0, 0.0
    if bits.u(1):
        n = bits.u(5)
        a, d = bits.s(n) / 65536.0, bits.s(n) / 65536.0
    if bits.u(1):
        n = bits.u(5)
        b, c = bits.s(n) / 65536.0, bits.s(n) / 65536.0
    n = bits.u(5)
    tx, ty = bits.s(n) / 20.0, bits.s(n) / 20.0
    bits.align()
    _need(data, pos, bits.byte - pos, end)
    return dict(a=a, b=b, c=c, d=d, tx=tx, ty=ty), bits.byte


def _clip_actions(data, pos, end, version):
    width = 4 if version >= 6 else 2
    _need(data, pos, 2 + width, end)
    pos += 2 + width
    records = []
    while pos + width <= end:
        flags = int.from_bytes(data[pos:pos + width], "little")
        pos += width
        if not flags:
            if pos != end:
                raise ValueError("trailing bytes after ClipActions")
            return records
        length = _u32(data, pos, end)
        pos += 4
        stop = pos + length
        _need(data, pos, length, end)
        key_code = None
        if flags & (1 << 17):
            _need(data, pos, 1, stop)
            key_code, pos = data[pos], pos + 1
        records.append({"eventFlags": flags, "events": [name for bit, name in EVENTS.items() if flags & 1 << bit],
                        "keyCode": key_code, "actionOffset": pos,
                        "analysis": action_semantics(data[pos:stop])})
        pos = stop
    raise ValueError("missing ClipActions terminator")


def _placement(data, pos, end, code, version):
    original = pos
    if code == 4:
        char, depth = _u16(data, pos, end), _u16(data, pos + 2, end)
        matrix, pos = _matrix(data, pos + 4, end)
        if pos < end:
            bits = Bits(data, pos)
            skip_cxform(bits, False)
            pos = bits.byte
        if pos != end:
            raise ValueError("invalid PlaceObject length")
        return {"depth": depth, "move": False, "characterId": char, "matrix": matrix}
    _need(data, pos, 3 if code == 26 else 4, end)
    flags, extra = data[pos], data[pos + 1] if code == 70 else 0
    pos += 1 if code == 26 else 2
    result = {"depth": _u16(data, pos, end), "move": bool(flags & 1)}
    pos += 2
    if extra & 8 or extra & 16 and flags & 2:
        result["className"], pos = _string(data, pos, end)
    if flags & 2:
        result["characterId"] = _u16(data, pos, end)
        pos += 2
    if flags & 4:
        result["matrix"], pos = _matrix(data, pos, end)
    if flags & 8:
        bits = Bits(data, pos)
        skip_cxform(bits, True)
        pos = bits.byte
        _need(data, original, pos - original, end)
    if flags & 16:
        _need(data, pos, 2, end)
        pos += 2
    if flags & 32:
        result["name"], pos = _string(data, pos, end)
    if flags & 64:
        _need(data, pos, 2, end)
        pos += 2
    if extra & 1:
        _need(data, pos, 1, end)
        count, pos = data[pos], pos + 1
        for _ in range(count):
            _need(data, pos, 1, end)
            kind, pos = data[pos], pos + 1
            fixed = {0: 23, 1: 9, 2: 15, 3: 27, 6: 80}
            if kind in fixed:
                length = fixed[kind]
            elif kind in (4, 7):
                _need(data, pos, 1, end)
                length = 20 + data[pos] * 5
            elif kind == 5:
                _need(data, pos, 2, end)
                length = 15 + data[pos] * data[pos + 1] * 4
            else:
                raise ValueError(f"unsupported PlaceObject filter {kind}")
            _need(data, pos, length, end)
            pos += length
    pos += bool(extra & 2) + bool(extra & 4) + bool(extra & 32) + 4 * bool(extra & 64)
    _need(data, original, pos - original, end)
    if flags & 128:
        result["clipActions"] = _clip_actions(data, pos, end, version)
        pos = end
    if pos != end:
        raise ValueError("invalid PlaceObject length")
    return result


def _tags(data, pos, end):
    while pos + 2 <= end:
        offset, word = pos, _u16(data, pos, end)
        pos += 2
        code, length = word >> 6, word & 63
        if length == 63:
            length = _u32(data, pos, end)
            pos += 4
        stop = pos + length
        _need(data, pos, length, end)
        if code == 0:
            if length or stop != end:
                raise ValueError("invalid End tag or trailing bytes")
            return
        yield code, pos, stop, offset
        pos = stop
    raise ValueError("missing SWF End tag")


def _relevant_assignment(item):
    path = item.get("targetPath") or []
    return any(part in RELEVANT for part in path)


def scan_swf(path, *, source_path=None):
    """Return a deterministic report even for unreadable/bad/unsupported inputs."""
    path = Path(path)
    result = {"schemaVersion": 1, "toolVersion": VERSION, "path": source_path or path.as_posix(),
              "sha256": None, "sizeBytes": None, "status": "INCONCLUSIVE", "imports": [], "exports": [],
              "units": [], "findings": [], "unknowns": [], "unboundReview": [], "errors": [], "statistics": {}}
    stats = Counter()
    try:
        with path.open("rb") as stream:
            raw = stream.read(512 * 1024 * 1024 + 1)
        result.update(sha256=hashlib.sha256(raw).hexdigest(), sizeBytes=len(raw))
        signature, version, declared, data = avm1_unpacked(raw)
        result.update(signature=signature.decode("ascii"), version=version, declaredBytes=declared)
        bits = Bits(data)
        n = bits.u(5)
        for _ in range(4):
            bits.s(n)
        bits.align()
        _need(data, bits.byte, 4)
        frame_count = _u16(data, bits.byte + 2)
        timelines, export_names = {}, defaultdict(list)
        definitions, character_references = set(), defaultdict(list)
        action_cache = {}

        def analyze(block, *, sprite, frame, kind, offset):
            stats["actionBlocks"] += 1
            key = hashlib.sha256(block).hexdigest()
            if key not in action_cache:
                action_cache[key] = action_semantics(block)
            analysis = action_cache[key]
            stats["completeActionBlocks" if analysis["status"] == "complete" else "partialActionBlocks"] += 1
            relevant = analysis["relevantLiteralHint"] or any(_relevant_assignment(a) for a in analysis["assignments"])
            if relevant:
                stats["relevantActionBlocks"] += 1
                if analysis["status"] != "complete":
                    stats["partialRelevantActionBlocks"] += 1
                return dict(spriteId=sprite, frame=frame, kind=kind, tagOffset=offset, analysis=analysis)
            return None

        def walk(start, end, sprite, total_frames, nesting=0):
            if nesting > 64:
                raise ValueError("sprite nesting exceeds 64")
            if sprite in timelines:
                raise ValueError(f"duplicate sprite id {sprite}")
            timeline = {"spriteId": sprite, "frameCount": total_frames, "labels": [], "instances": [], "frameActions": []}
            timelines[sprite] = timeline
            state, last_intervals, generation = {}, {}, Counter()
            frame = 0
            for code, pos, stop, offset in _tags(data, start, end):
                stats["tags"] += 1
                if code in DEFINITIONS:
                    cid = _u16(data, pos, stop)
                    if cid in definitions:
                        result["unknowns"].append(dict(spriteId=sprite, characterId=cid, tagOffset=offset,
                                                       reason="duplicate_character_definition"))
                    definitions.add(cid)
                if code == 39:
                    sid, count = _u16(data, pos, stop), _u16(data, pos + 2, stop)
                    stats["spriteDefinitions"] += 1
                    walk(pos + 4, stop, sid, count, nesting + 1)
                elif code == 1:
                    if stop != pos:
                        raise ValueError("ShowFrame must be empty")
                    for depth, entry in sorted(state.items()):
                        actions = entry.get("clipActions", [])
                        special = any(set(a["analysis"]["literalHints"]) & {"area", "man"} or
                                      any(w["syncSelfFromSiblingMan"] for w in a["analysis"]["assignments"])
                                      for a in actions)
                        if entry.get("name") not in ("area", "man") and not special:
                            continue
                        snapshot = {k: entry.get(k) for k in ("depth", "name", "characterId", "matrix", "generation", "clipActions", "placementOffset")}
                        previous = last_intervals.get(depth)
                        if previous and previous["end"] == frame and all(previous.get(k) == v for k, v in snapshot.items()):
                            previous["end"] += 1
                        else:
                            item = dict(snapshot, start=frame, end=frame + 1)
                            timeline["instances"].append(item)
                            last_intervals[depth] = item
                    frame += 1
                elif code in (4, 26, 70):
                    stats["placeTags"] += 1
                    p = _placement(data, pos, stop, code, version)
                    depth = p["depth"]
                    if p["move"] and depth not in state:
                        result["unknowns"].append(dict(spriteId=sprite, frame=frame, depth=depth, tagOffset=offset,
                                                       reason="move_without_live_instance"))
                    if p["move"] and depth in state:
                        entry = state[depth].copy()
                    else:
                        generation[depth] += 1
                        entry = dict(depth=depth, name=None, characterId=None, matrix=IDENTITY.copy(), clipActions=[], generation=generation[depth])
                    if "characterId" in p and p.get("characterId") != entry.get("characterId") and p["move"]:
                        generation[depth] += 1
                        entry["generation"] = generation[depth]
                    if not p["move"] and "characterId" not in p:
                        result["unknowns"].append(dict(spriteId=sprite, frame=frame, depth=depth, tagOffset=offset,
                                                       reason="new_instance_without_character"))
                    if "clipActions" in p:
                        for record in p["clipActions"]:
                            analysis = record["analysis"]
                            stats["clipActionBlocks"] += 1
                            stats["actionBlocks"] += 1
                            stats["completeActionBlocks" if analysis["status"] == "complete" else "partialActionBlocks"] += 1
                            if analysis["relevantLiteralHint"]:
                                stats["relevantActionBlocks"] += 1
                                if analysis["status"] != "complete":
                                    stats["partialRelevantActionBlocks"] += 1
                    entry.update({k: v for k, v in p.items() if k != "move"})
                    entry["placementOffset"] = offset
                    state[depth] = entry
                    if "characterId" in p:
                        character_references[p["characterId"]].append(dict(spriteId=sprite, frame=frame,
                            depth=depth, characterId=p["characterId"], tagOffset=offset))
                elif code in (5, 28):
                    depth = _u16(data, pos + (2 if code == 5 else 0), stop)
                    state.pop(depth, None)
                    stats["removeTags"] += 1
                elif code == 43:
                    name, cursor = _string(data, pos, stop)
                    if cursor != stop and not (cursor + 1 == stop and data[cursor] in (0, 1)):
                        raise ValueError("invalid FrameLabel tag")
                    timeline["labels"].append(dict(index=frame, name=name))
                elif code in (12, 59):
                    action = analyze(data[pos + (2 if code == 59 else 0):stop], sprite=sprite, frame=frame,
                                     kind="DoAction" if code == 12 else "DoInitAction", offset=offset)
                    if action:
                        timeline["frameActions"].append(action)
                elif code in (56, 57, 71):
                    url = None
                    if code != 56:
                        url, pos = _string(data, pos, stop)
                        if code == 71:
                            pos += 2
                    count = _u16(data, pos, stop)
                    pos += 2
                    for _ in range(count):
                        cid = _u16(data, pos, stop)
                        name, pos = _string(data, pos + 2, stop)
                        item = dict(name=name, characterId=cid)
                        if url is not None:
                            result["imports"].append(dict(item, url=url))
                        else:
                            result["exports"].append(item)
                            export_names[cid].append(name)
                    if pos != stop:
                        raise ValueError("invalid Import/ExportAssets length")
                elif code in (72, 82) or (code == 69 and data[pos] & 8):
                    raise ValueError("AVM2 is outside the AVM1 hurtbox audit")
                elif code in (7, 34, 94):
                    stats["unsupportedSemanticTags"] += 1
                    result["unknowns"].append(dict(spriteId=sprite, frame=frame, tagOffset=offset,
                                                   reason="button_or_place4_semantics_unsupported", tagCode=code))
            if frame != total_frames:
                result["unknowns"].append(dict(spriteId=sprite, reason="frame_count_mismatch", declared=total_frames, observed=frame))
            timeline["observedFrames"] = frame

        walk(bits.byte + 4, len(data), 0, frame_count)
        import_ids = {item["characterId"] for item in result["imports"]}
        result["importPlacements"] = [record for cid in sorted(import_ids) for record in character_references[cid]]
        for cid in sorted(set(character_references) - definitions - import_ids):
            result["unknowns"].append(dict(characterId=cid, reason="undefined_character_reference",
                                           references=character_references[cid]))
        for sprite, timeline in sorted(timelines.items()):
            instances = timeline["instances"]
            if not instances and not timeline["frameActions"]:
                continue
            if not any(i.get("name") in ("area", "man") for i in instances):
                # Semantically relevant scripts outside unit siblings remain reviewable.
                if timeline["frameActions"] or instances:
                    stats["nonUnitRelevantTimelines"] += 1
                    scripts = [dict(frame=a["frame"], kind=a["kind"], analysis=a["analysis"]) for a in timeline["frameActions"]]
                    scripts += [dict(frame=i["start"], kind="ClipAction", analysis=a["analysis"])
                                for i in instances for a in i.get("clipActions", [])]
                    for script in scripts:
                        analysis = script["analysis"]
                        if set(analysis["literalHints"]) & {"area", "man"} or any(
                                any(p in ("area", "man") for p in w.get("targetPath") or []) or w["syncSelfFromSiblingMan"]
                                for w in analysis["assignments"]):
                            result["unboundReview"].append(dict(spriteId=sprite, frame=script["frame"], kind=script["kind"],
                                reason="collision_hint_outside_named_sibling_context", actionSha256=analysis["sha256"],
                                assignments=[w for w in analysis["assignments"] if _relevant_assignment(w)],
                                unknownReasons=sorted({u["reason"] for u in analysis["unknowns"]})))
                continue
            timeline["linkages"] = sorted(export_names[sprite])
            result["units"].append(timeline)
            _classify(timeline, result["findings"])
        unit_ids = {unit["spriteId"] for unit in result["units"]}
        result["unitParents"] = [dict(parentSpriteId=parent, characterId=child)
            for parent, child in sorted({(r["spriteId"], cid) for cid in unit_ids for r in character_references[cid]})]
        stats["timelines"] = len(timelines)
        stats["unitTimelines"] = len(result["units"])
        stats["uniqueFrameActionPrograms"] = len(action_cache)
        result["status"] = "INCONCLUSIVE" if result["unknowns"] or stats["partialRelevantActionBlocks"] or result["unboundReview"] else "PARSED"
    except (OSError, ValueError, IndexError, struct.error, UnicodeError, zlib.error, lzma.LZMAError) as error:
        result["errors"].append({"kind": type(error).__name__, "message": str(error)})
        result["status"] = "ERROR"
    result["statistics"] = dict(sorted(stats.items()))
    result["limitations"] = [
        "PARSED means supported structure inspected, not absence of native/runtime defects.",
        "Only straight-line AVM1 assignments prove static area/man synchronization; functions, branches and dynamic scopes remain review items.",
        "Only sibling named instances in the same DefineSprite timeline are paired. Export names identify declarations, not runtime reachability.",
        "Button scripts, PlaceObject4, dynamic display-list creation and cross-block constant pools are outside semantic coverage.",
        "Negative matrix determinant establishes reflection only; no native getter decomposition is inferred.",
    ]
    result["findings"].sort(key=lambda f: (f["spriteId"], f["start"], f["end"], f["category"], f.get("areaDepth", -1)))
    for finding in result["findings"]:
        identity = dict(path=result["path"], unit=finding["linkages"] or finding["spriteId"],
                        category=finding["category"], start=finding["start"], end=finding["end"],
                        areaDepth=finding["areaDepth"], matrix=finding["matrix"], actionSha256=finding["actionSha256"])
        finding["fingerprint"] = hashlib.sha256(json.dumps(identity, ensure_ascii=False, sort_keys=True,
                                                          separators=(",", ":")).encode()).hexdigest()
        finding["severity"] = {"A": "high_native_confirmation", "B": "review", "C": "preserve", "D": "review"}[finding["category"]]
    return result


def _classify(timeline, findings):
    instances = timeline["instances"]
    areas = [i for i in instances if i.get("name") == "area"]
    men = [i for i in instances if i.get("name") == "man"]
    labels = timeline["labels"]

    def action_labels(start, end):
        return [l["name"] for index, l in enumerate(labels) if l["index"] < end and
                (labels[index + 1]["index"] if index + 1 < len(labels) else timeline["frameCount"]) > start]

    for area in areas:
        syncs = [(block, assignment) for block in area.get("clipActions", [])
                 for assignment in block["analysis"]["assignments"] if assignment["syncSelfFromSiblingMan"]]
        for block, assignment in syncs:
            area_transform_writes = [w for a in area.get("clipActions", []) for w in a["analysis"]["assignments"]
                if w.get("targetPath") and w["targetPath"] in (["this", "_rotation"], ["this", "_xscale"], ["this", "_yscale"])]
            start, end = area["start"], area["end"]
            partners = [m for m in men if m["start"] < end and start < m["end"]]
            cuts = sorted({start, end} | {max(start, m["start"]) for m in partners} |
                          {min(end, m["end"]) for m in partners} |
                          {label["index"] for label in labels if start < label["index"] < end})
            for a, b in zip(cuts, cuts[1:]):
                active = [m for m in partners if m["start"] <= a and m["end"] >= b]
                conflicting_areas = [other for other in areas if other["start"] < b and a < other["end"]]
                reason, category = "routine_sync_no_static_reflection", "B"
                matrix = active[0]["matrix"] if len(active) == 1 else None
                determinant = matrix["a"] * matrix["d"] - matrix["b"] * matrix["c"] if matrix else None
                names = action_labels(a, b)
                if len(active) != 1 or len(conflicting_areas) != 1:
                    reason, category = "missing_or_ambiguous_sibling_instance", "D"
                elif block["analysis"]["status"] != "complete" or block["events"] != ["enterFrame"]:
                    reason, category = "conditional_or_non_enterframe_sync", "D"
                elif len(area_transform_writes) != 1:
                    reason, category = "additional_area_transform_write", "D"
                elif determinant == 0 or not math.isfinite(determinant):
                    reason, category = "degenerate_matrix", "D"
                elif determinant < 0:
                    reason, category = "reflection_overlaps_rotation_sync_native_confirmation_required", "A"
                elif names and all(name.startswith("被投") for name in names):
                    reason, category = "throw_scope_sync_keep", "C"
                findings.append({"category": category, "reason": reason, "evidenceLevel": "compiled_static_assignment",
                                 "spriteId": timeline["spriteId"], "linkages": timeline["linkages"], "start": a, "end": b,
                                 "labels": names, "areaDepth": area["depth"], "areaCharacterId": area["characterId"],
                                 "manDepth": active[0]["depth"] if len(active) == 1 else None,
                                 "manCharacterId": active[0]["characterId"] if len(active) == 1 else None,
                                 "matrix": matrix, "determinant": determinant, "events": block["events"],
                                 "actionSha256": block["analysis"]["sha256"], "actionOffset": block["actionOffset"],
                                 "assignmentOffset": assignment["offset"], "nativeConfirmed": False})


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("swf", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    report = scan_swf(args.swf)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, ensure_ascii=False, sort_keys=True, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({key: report[key] for key in ("path", "status", "statistics")}, ensure_ascii=False))
    raise SystemExit(3 if report["status"] == "ERROR" else 2 if any(f["category"] == "A" for f in report["findings"]) else 0)
