"""Offline AVM1 timeline inventory for CS6 resource libraries (FWS/CWS).

Frames start at 1. Each action belongs to the sprite containing the DoAction
or PlaceObject, not to every ancestor. Clip frames indicate when a handler is
installed, not when every event fires. Symbols are strings referenced by Push
(including nested function bodies). directCalls only lists immediate top-level
Push(string) + CallFunction/CallMethod sites. Neither proves actual execution,
hits or damage. Resolve computed names and conditional branches separately.

behaviorHash covers ordered timeline scripts, labels, placements (including
transform, depth and clip events), removals and transitively placed sprites.
It normalizes character IDs, uses URL/linkage for imports, and ignores visuals
inside non-sprite definitions, audio, dynamic attachMovie targets, external
function bodies and the contents of other libraries. Track those separately.
"""

from __future__ import annotations

import struct
import zlib
from dataclasses import dataclass, field
from hashlib import sha256
from pathlib import Path


class _Reader:
    """Bound every read to the current record, even when records are nested."""

    __slots__ = ("data", "pos")

    def __init__(self, data: bytes):
        self.data = data
        self.pos = 0

    def __bool__(self):
        return self.pos < len(self.data)

    def take(self, n: int) -> bytes:
        start = self.pos
        if start + n > len(self.data):
            raise ValueError(f"truncated record at {start}, need {n} of {len(self.data)} bytes")
        self.pos += n
        return self.data[start:self.pos]

    def number(self, n: int = 2) -> int:
        return int.from_bytes(self.take(n), "little")

    def string(self) -> str:
        end = self.data.find(b"\0", self.pos)
        if end < 0:
            raise ValueError("unterminated SWF string")
        return self.take(end + 1 - self.pos)[:-1].decode("utf-8")

    def finish(self, what: str):
        if self:
            raise ValueError(f"trailing bytes in {what}")

    def tags(self):
        while self:
            offset = self.pos
            head = self.number()
            code, size = divmod(head, 64)
            try:
                payload = self.take(self.number(4) if size == 63 else size)
            except ValueError as exc:
                raise ValueError(f"tag {code} at {offset}: {exc}") from exc
            if code == 0:
                if payload or self:
                    raise ValueError("invalid SWF End or trailing data")
                return
            yield code, _Reader(payload)
        raise ValueError("missing SWF End tag")


# AVM1 ActionPush value types other than strings and pool references.
_WIDTH = {1: 4, 2: 0, 3: 0, 4: 1, 5: 1, 6: 8, 7: 4}


def _inspect_actions(data: bytes) -> tuple[list[str], list[str]]:
    strings = set()
    calls = set()

    def block(code: _Reader, pool: list[str], nesting: int):
        if nesting > 64:
            raise ValueError("AVM1 block nesting exceeds 64")
        pushed = None
        while code:
            last, pushed = pushed, None
            op = code.number(1)
            if op == 0:
                code.finish("AVM1 action list")
                return
            if nesting == 0 and op in (0x3D, 0x52) and last is not None:
                calls.add(last)
            if op < 128:
                continue
            rec = _Reader(code.take(code.number()))
            if op == 0x88:  # ConstantPool
                pool = [rec.string() for _ in range(rec.number())]
            elif op == 0x96:  # Push
                while rec:
                    pushed = None
                    kind = rec.number(1)
                    if kind == 0:
                        pushed = rec.string()
                    elif kind in (8, 9):
                        index = rec.number(1 if kind == 8 else 2)
                        if index >= len(pool):
                            raise ValueError(f"invalid AVM1 constant pool index {index}")
                        pushed = pool[index]
                    elif kind in _WIDTH:
                        rec.take(_WIDTH[kind])
                    else:
                        raise ValueError(f"invalid ActionPush type {kind}")
                    if pushed is not None:
                        strings.add(pushed)
            elif op in (0x9B, 0x8E):  # DefineFunction / DefineFunction2
                rec.string()
                count = rec.number()
                if op == 0x8E:
                    rec.take(3)
                for _ in range(count):
                    if op == 0x8E:
                        rec.take(1)
                    rec.string()
                block(_Reader(code.take(rec.number())), pool, nesting + 1)
            elif op == 0x94:  # With
                block(_Reader(code.take(rec.number())), pool, nesting + 1)
            elif op == 0x8F:  # Try / catch / finally
                flags = rec.number(1)
                sizes = [rec.number() for _ in range(3)]
                if flags & 4:
                    rec.take(1)
                else:
                    rec.string()
                for size in sizes:
                    block(_Reader(code.take(size)), pool, nesting + 1)
            else:
                continue
            rec.finish(f"AVM1 opcode {op:#x}")
        if nesting == 0:
            raise ValueError("missing AVM1 action terminator")

    block(_Reader(data), [], 0)
    return sorted(strings), sorted(calls)


def _skip_bits(rec: _Reader, matrix: bool, alpha: bool = True):
    # MATRIX, CXFORM or CXFORMWITHALPHA. Each structure starts byte-aligned.
    bit = rec.pos * 8

    def read(n):
        nonlocal bit
        pos, skip = divmod(bit, 8)
        if bit + n > len(rec.data) * 8:
            raise ValueError("truncated MATRIX/CXFORM")
        bit += n
        word = rec.data[pos] << 8
        if skip + n > 8:
            word |= rec.data[pos + 1]
        return (word >> (16 - skip - n)) & ((1 << n) - 1)

    if matrix:
        for _ in range(2):
            if read(1):
                size = read(5)
                bit += 2 * size
        size = read(5)
        bit += 2 * size
    else:
        count = read(1) + read(1)
        size = read(4)
        bit += count * size * (4 if alpha else 3)
    rec.take((bit + 7) // 8 - rec.pos)


def _filters(rec: _Reader):
    fixed = {0: 23, 1: 9, 2: 15, 3: 27, 6: 80}
    for _ in range(rec.number(1)):
        kind = rec.number(1)
        if kind in fixed:
            rec.take(fixed[kind])
        elif kind in (4, 7):  # GradientGlow / GradientBevel
            rec.take(19 + 5 * rec.number(1))
        elif kind == 5:  # Convolution
            rec.take(13 + 4 * rec.number(1) * rec.number(1))
        else:
            raise ValueError(f"unknown PlaceObject filter {kind}")


_EVENTS = (
    "load", "enterFrame", "unload", "mouseMove", "mouseDown", "mouseUp",
    "keyDown", "keyUp", "data", "initialize", "press", "release",
    "releaseOutside", "rollOver", "rollOut", "dragOver", "dragOut",
    "keyPress", "construct",
)


def _action(frame: int, data: bytes, **clip) -> dict:
    symbols, calls = _inspect_actions(data)
    return dict(frame=frame, kind="clip" if clip else "script",
                symbols=symbols, directCalls=calls, sha256=sha256(data).hexdigest(), **clip)


def _clips(rec: _Reader, version: int, depth: int, frame: int):
    width = 4 if version >= 6 else 2
    if rec.number() != 0:
        raise ValueError("invalid ClipActions reserved field")
    aggregate = rec.number(width)
    seen = 0
    while flags := rec.number(width):
        if flags >> len(_EVENTS):
            raise ValueError("unknown ClipEventFlags")
        seen |= flags
        events = [event for i, event in enumerate(_EVENTS) if flags & (1 << i)]
        record = _Reader(rec.take(rec.number(4)))
        key = record.number(1) if "keyPress" in events else None
        data = record.data[record.pos:]
        if data != b"\0":
            yield _action(frame, data, depth=depth, events=events, keyCode=key)
    if seen != aggregate:
        raise ValueError("ClipActions aggregate flags disagree with records")


@dataclass
class _Sprite:
    frames: int
    labels: dict[str, int] = field(default_factory=dict)
    actions: list[dict] = field(default_factory=list)
    refs: list[int] = field(default_factory=list)
    timeline: object = field(default_factory=sha256)

    def place(self, tag: int, rec: _Reader, version: int, frame: int) -> bytes:
        # Return the original tag except for the numeric character reference.
        # Its identity is supplied by a separate, ordered child digest.
        pos = None
        if tag in (4, 5, 28):  # PlaceObject / RemoveObject / RemoveObject2
            if tag != 28:
                pos = 0
                self.refs.append(rec.number())
            rec.number()
            if tag == 4:
                _skip_bits(rec, True)
                if rec:
                    _skip_bits(rec, False, False)
        else:
            flags = rec.number(1)
            extra = rec.number(1) if tag == 70 else 0
            depth = rec.number()
            if extra & 8 or (extra & 16 and flags & 2):
                rec.string()
            if flags & 2:
                pos = rec.pos
                self.refs.append(rec.number())
            if flags & 4:
                _skip_bits(rec, True)
            if flags & 8:
                _skip_bits(rec, False)
            if flags & 16:
                rec.take(2)
            if flags & 32:
                rec.string()
            if flags & 64:
                rec.take(2)
            if extra & 1:
                _filters(rec)
            rec.take((extra & 0x26).bit_count() + 4 * bool(extra & 64))
            if flags & 128:
                self.actions.extend(_clips(rec, version, depth, frame))
        rec.finish(f"placement tag {tag}")
        return rec.data if pos is None else rec.data[:pos] + rec.data[pos + 2:]

    def parse(self, tags: _Reader, version: int):
        frame = 1
        for tag, rec in tags.tags():
            payload = rec.data
            if tag == 1:
                rec.finish("ShowFrame")
                frame += 1
                continue
            if tag == 12:
                if not payload or payload == b"\0":
                    continue
                self.actions.append(_action(frame, payload))
            elif tag == 43:
                label = rec.string()
                if rec and rec.take(1) != b"\x01":
                    raise ValueError("invalid FrameLabel anchor")
                rec.finish("FrameLabel")
                if label in self.labels and self.labels[label] != frame:
                    raise ValueError(f"conflicting frame label {label!r}")
                self.labels[label] = frame
            elif tag in (4, 5, 26, 28, 70):
                payload = self.place(tag, rec, version, frame)
            elif tag in (39, 59, 94):
                raise ValueError(f"unsupported nested tag {tag}")
            else:
                continue
            if frame > self.frames:
                raise ValueError("timeline data after final ShowFrame")
            self.timeline.update(struct.pack("<HHI", frame, tag, len(payload)))
            self.timeline.update(payload)
        if frame - 1 != self.frames:
            raise ValueError(f"declared {self.frames} frames, found {frame - 1} ShowFrame tags")


def _movie(raw: bytes) -> tuple[int, _Reader]:
    if len(raw) < 9:
        raise ValueError("truncated SWF header")
    signature, version, size = struct.unpack_from("<3sBI", raw)
    if not 9 <= size <= 512 * 1024 * 1024:
        raise ValueError("invalid or oversized SWF length")
    if signature == b"CWS":
        decoder = zlib.decompressobj()
        body = decoder.decompress(raw[8:], size - 8 + 1)
        if not decoder.eof or decoder.unused_data:
            raise ValueError("incomplete or trailing CWS stream")
    elif signature == b"FWS":
        body = raw[8:]
    else:
        raise ValueError(f"unsupported SWF signature {signature!r}")
    if len(body) != size - 8:
        raise ValueError("SWF length mismatch")
    movie = _Reader(body)
    movie.take((5 + 4 * (body[0] >> 3) + 7) // 8 + 2)  # RECT and frame rate
    return version, movie


_CHARACTERS = {2, 6, 7, 10, 11, 14, 20, 21, 22, 32, 33, 34, 35, 36,
               37, 39, 46, 48, 60, 75, 83, 84, 87, 90, 91}


def _inventory(raw: bytes) -> dict[str, dict]:
    version, movie = _movie(raw)
    total = movie.number()
    shown = 0
    sprites = {}
    exports = {}
    leaves = {}
    init = {}
    for tag, rec in movie.tags():
        if tag == 1:
            rec.finish("ShowFrame")
            shown += 1
        elif tag in _CHARACTERS:
            sid = rec.number()
            if sid in sprites or sid in leaves:
                raise ValueError(f"duplicate character {sid}")
            if tag != 39:
                leaves[sid] = sha256(bytes([tag])).digest()
                continue
            sprite = sprites[sid] = _Sprite(rec.number())
            try:
                sprite.parse(rec, version)
            except ValueError as exc:
                raise ValueError(f"DefineSprite {sid}: {exc}") from exc
        elif tag in (56, 76):  # ExportAssets / SymbolClass
            for _ in range(rec.number()):
                sid, name = rec.number(), rec.string()
                if tag == 76 and sid == 0:  # document class
                    continue
                if exports.setdefault(name, sid) != sid:
                    raise ValueError(f"ambiguous export {name!r}")
            rec.finish("export table")
        elif tag in (57, 71):  # ImportAssets / ImportAssets2
            url = rec.string()
            if tag == 71:
                rec.take(2)
            for _ in range(rec.number()):
                sid, name = rec.number(), rec.string()
                if sid in sprites or sid in leaves:
                    raise ValueError(f"duplicate import {sid}")
                leaves[sid] = sha256((url + "\0" + name).encode()).digest()
            rec.finish("import table")
        elif tag == 59:  # DoInitAction, outside the frame timeline
            sid = rec.number()
            if sid in init:
                raise ValueError(f"duplicate DoInitAction for sprite {sid}")
            data = rec.data[rec.pos:]
            _inspect_actions(data)
            init[sid] = sha256(data).digest()
        elif tag in (72, 82) or (tag == 69 and rec.number(4) & 8):
            raise ValueError("AVM2 bytecode is outside the AVM1 skill catalog")
    if shown != total:
        raise ValueError(f"movie declares {total} frames, found {shown} ShowFrame tags")

    # Resolve the graph only once, even for frequently reused subclips.
    memo = {}
    active = set()

    def digest(sid):
        if sid in leaves:
            return leaves[sid]
        if sid in memo:
            return memo[sid]
        if sid not in sprites:
            raise ValueError(f"unknown character reference {sid}")
        if sid in active or len(active) >= 128:
            raise ValueError(f"cyclic or excessively deep placement at sprite {sid}")
        sprite = sprites[sid]
        active.add(sid)
        h = sha256(b"AVM1-sprite-v1" + struct.pack("<H", sprite.frames))
        h.update(sprite.timeline.digest())
        h.update(init.get(sid, bytes(32)))
        for child in sprite.refs:
            h.update(digest(child))
        active.remove(sid)
        memo[sid] = h.digest()
        return memo[sid]

    for sid in sprites.keys() | init.keys():
        digest(sid)
    out = {}
    for name, sid in sorted(exports.items()):
        if sid in leaves:
            continue
        if sid not in sprites:
            raise ValueError(f"unknown character {sid} for export {name!r}")
        sprite = sprites[sid]
        frames = {a["frame"] for a in sprite.actions if a["kind"] == "script"}
        out[name] = dict(frames=sprite.frames, labels=sprite.labels,
                         scriptFrames=sorted(frames), actions=sprite.actions,
                         behaviorHash=memo[sid].hex())
    return out


def read_swf(path: Path) -> dict[str, dict]:
    """Read exported DefineSprite timelines keyed by exact linkage name."""
    try:
        return _inventory(path.read_bytes())
    except (ValueError, zlib.error) as exc:
        raise ValueError(f"{path}: {exc}") from exc
