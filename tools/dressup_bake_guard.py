"""Source identity and publication checks for offline dressup candidates."""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import shutil
import struct
import zlib
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path


def digest(path: Path) -> str:
    checksum = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            checksum.update(chunk)
    return checksum.hexdigest()


def snapshot(paths):
    return {p: digest(p) if p.is_file() else None for p in set(paths)}


_active_inputs = ContextVar("dressup_bake_inputs", default=None)


class BakeInputs(dict):
    def __init__(self, paths):
        super().__init__(snapshot(paths))
        self.selections = []

    @contextmanager
    def tracking(self):
        token = _active_inputs.set(self)
        try:
            yield
        finally:
            _active_inputs.reset(token)


def input_files(directory, pattern, *, include=None):
    def select():
        return {path for path in directory.glob(pattern) if include is None or include(path)}
    paths = select()
    tracked = _active_inputs.get()
    if tracked is not None:
        tracked.selections.append((select, paths))
        tracked.update(snapshot(paths - tracked.keys()))
    return sorted(paths)


def track_file(path):
    tracked = _active_inputs.get()
    if tracked is not None and path not in tracked:
        tracked.update(snapshot([path]))
    return path


def verify_snapshot(before):
    for select, expected in getattr(before, "selections", ()):
        delta = select() ^ expected
        if delta:
            raise ValueError("Dressup bake input membership changed: " + ", ".join(sorted(map(str, delta))))
    changed = [str(p) for p, value in snapshot(before).items() if before[p] != value]
    if changed:
        raise ValueError("Dressup bake inputs changed: " + ", ".join(sorted(changed)))


def tool_files(root: Path, ffdec: Path) -> dict[str, Path]:
    files = {name: root / "tools" / name for name in (
        "bake-dressup-offline.py", "dressup_bake_guard.py", "swf_placements.py",
        "asset_timeline_export.py", "dressup_attachments.py",
    )}
    files["ffdec/" + ffdec.name] = ffdec
    for path in [track_file(ffdec.with_name("ffdec.jar")), *input_files(ffdec.parent / "lib", "*.jar")]:
        if path.is_file():
            files["ffdec/" + path.relative_to(ffdec.parent).as_posix()] = path
    return files


def linkage_table(path: Path):
    """Read root ExportAssets/SymbolClass only. Reject an ambiguous or truncated dictionary."""
    raw = path.read_bytes()
    if raw[:3] == b"CWS":
        body = zlib.decompress(raw[8:])
    elif raw[:3] == b"FWS":
        body = raw[8:]
    else:
        raise ValueError(f"Unsupported SWF compression in {path}")
    if len(raw) < 8 or len(body) < 5 or struct.unpack_from("<I", raw, 4)[0] != len(body) + 8:
        raise ValueError(f"Invalid SWF length in {path}")
    offset = (5 + 4 * (body[0] >> 3) + 7) // 8 + 4
    table = {}
    while offset + 2 <= len(body):
        tag, = struct.unpack_from("<H", body, offset)
        offset += 2
        length = tag & 63
        if length == 63:
            length, = struct.unpack_from("<I", body, offset)
            offset += 4
        end = offset + length
        if end > len(body):
            raise ValueError(f"Truncated SWF tag in {path}")
        if tag >> 6 in (56, 76):
            count, = struct.unpack_from("<H", body, offset)
            pos = offset + 2
            for _ in range(count):
                cid, = struct.unpack_from("<H", body, pos)
                stop = body.index(b"\x00", pos + 2, end)
                name = body[pos+2:stop].decode("utf-8")
                if table.setdefault(name, cid) != cid:
                    raise ValueError(f"Ambiguous SWF linkage {name} in {path}")
                pos = stop + 1
            if pos != end:
                raise ValueError(f"Invalid SWF linkage tag in {path}")
        if tag >> 6 == 0:
            return hashlib.sha256(raw).hexdigest(), table
        offset = end
    raise ValueError(f"Missing SWF end tag in {path}")


def source_audit(root, previous, current, selected, *, include_proven=False):
    tables = {}
    records = []
    for key, old in sorted(previous.get("skinKeys", {}).items()):
        if selected is not None and key not in selected:
            continue
        nested = old.get("export", {}).get("nestedAnimation") or {}
        layers = nested.get("layers") or []
        proof = old.get("bakeProvenance") or {}
        if not layers and not (include_proven and isinstance(proof.get("rootId"), int)):
            continue
        asset = current.get("skinKeys", {}).get(key, {}).get("asset") or {}
        swf = asset.get("swf")
        if swf not in tables:
            try:
                if not swf:
                    raise ValueError("Missing source SWF")
                tables[swf] = (*linkage_table(root / swf), None)
            except (OSError, ValueError, struct.error, zlib.error) as error:
                tables[swf] = (None, {}, str(error))
        identity, symbols, error = tables[swf]
        resolved = symbols.get(key)
        if resolved is None:
            resolved = symbols.get(asset.get("symbolName"))
        roots = {layer["path"][0] for layer in layers if layer.get("path")}
        if include_proven and isinstance(proof.get("rootId"), int):
            roots.add(proof["rootId"])
        roots = sorted(roots)
        old_swf = (old.get("asset") or {}).get("swf")
        record = {"skinKey": key, "source": swf, "sourceSha256": identity,
                  "previousRoots": roots, "resolvedRoot": resolved, "layerCount": len(layers)}
        if asset.get("conflict") or any(not layer.get("path") for layer in layers):
            error = "ambiguousSourceOrIncompletePath"
        if error or old_swf != swf or resolved is None or roots != [resolved]:
            record["reason"] = error or ("sourceChanged" if old_swf != swf else "rootMismatch")
        records.append(record)
    return records


def verify_retained_sources(root, previous, current, inputs, rebuilding=(), scoped=False):
    """Metadata regeneration may retain the original proof; it cannot transfer it to another source."""
    rejected = []
    for key, entry in previous.get("skinKeys", {}).items():
        if (scoped and key not in rebuilding) or not entry.get("export"):
            continue
        old = entry.get("asset") or {}
        fresh = current.get("skinKeys", {}).get(key) or {}
        new = fresh.get("asset") or {}
        if (entry.get("covered") != fresh.get("covered")
                or any(old.get(field) != new.get(field) for field in ("swf", "symbolName", "conflict"))):
            rejected.append({"skinKey": key, "reason": "metadataWouldDiscardOrRebindExport"})
            continue
        proof = entry.get("bakeProvenance") or {}
        if proof.get("sourceSha256") and key not in rebuilding:
            path = root / proof["source"]
            if path not in inputs:
                inputs.update(snapshot([path]))
            if old.get("swf") != proof["source"] or inputs[path] != proof["sourceSha256"]:
                rejected.append({"skinKey": key, "reason": "retainedSourceChanged"})
    if rejected:
        raise Quarantined(rejected)


def publication_errors(report):
    errors = report.get("assetExport") or {}
    fields = ("unreviewedNestedPlacements", "missingSymbol", "missingBasicSymbol", "symbolErrors",
              "exportErrors", "metadataErrors", "missingFrame", "missingBasicFrame",
              "timelineScriptErrors", "spriteGraphErrors", "missingNestedLayerFrame",
              "nestedLayerUnsupportedDescendants", "missingExpressionFrame")
    return {name: errors[name] for name in fields if errors.get(name)}


def placement_records(layers):
    for layer in layers:
        yield {k: layer[k] for k in ("path", "depth", "matrix", "placementPath", "parentSpaceRaster")
               if k in layer}
        yield from placement_records(layer.get("layers") or [])


def retain_identical_uris(entry, generated, previous, stage, outputs):
    """A previously published URI can be reused only for the same encoded bytes."""
    aliases = {}
    for uri in generated:
        original = re.sub(r"__[0-9a-f]{20}(?=\.png$)", "", uri)
        if original == uri or original not in previous:
            continue
        source = stage / uri
        for output in outputs:
            retained = output / original
            if retained.is_file() and digest(retained) == digest(source):
                shutil.copyfile(source, stage / original)
                aliases[uri] = original
                break
    def rewrite(value):
        if isinstance(value, dict):
            if value.get("uri") in aliases:
                value["uri"] = aliases[value["uri"]]
            for child in value.values():
                rewrite(child)
        elif isinstance(value, list):
            for child in value:
                rewrite(child)
    if aliases:
        rewrite(entry)
    return set(aliases)


def evidence_digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"),
                                     ensure_ascii=False).encode()).hexdigest()


class Quarantined(ValueError):
    def __init__(self, diagnostics):
        super().__init__(json.dumps({"quarantined": diagnostics}, ensure_ascii=False))


def recover_publication(output):
    journal = output / ".dressup-publication.json"
    if not journal.is_file():
        return
    record = json.loads(journal.read_bytes())
    manifest, report = output / "manifest.json", output / "report.json"
    current = snapshot([manifest, report])
    if current[manifest] == record["afterManifest"] and current[report] == record["afterReport"]:
        for relative, before in record.get("retireImages", {}).items():
            target = output / relative
            if (not target.resolve().is_relative_to(output.resolve()) or target.suffix.lower() != ".png"
                    or target.is_symlink()):
                raise ValueError("Invalid stale dressup image path: " + relative)
            if target.is_file() and digest(target) == before:
                target.unlink()
        journal.unlink()
        return
    if current[manifest] != record["beforeManifest"] or current[report] not in (record["beforeReport"], record["afterReport"]):
        raise ValueError("Interrupted dressup publication conflicts with a later change: " + str(output))
    if record["previousReport"] is None:
        report.unlink(missing_ok=True)
    else:
        restoring = journal.with_suffix(".restore")
        restoring.write_bytes(base64.b64decode(record["previousReport"], validate=True))
        os.replace(restoring, report)
    journal.unlink()


@contextmanager
def file_lock(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+b") as stream:
        if stream.tell() == 0:
            stream.write(b"0")
            stream.flush()
        stream.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            yield
        finally:
            stream.seek(0)
            if os.name == "nt":
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream, fcntl.LOCK_UN)


def promote(stage, output, asset_dir, verify, retire_images=None):
    """Images have immutable names. A process interruption cannot expose half a manifest."""
    output.mkdir(parents=True, exist_ok=True)
    staged = stage / asset_dir
    destination = output / asset_dir
    destination.mkdir(parents=True, exist_ok=True)
    existing_report = output / "report.json"
    manifest = output / "manifest.json"
    expected_manifest = digest(stage / "manifest.json")
    journal = output / ".dressup-publication.json"
    added = []
    try:
        verify()
        for image in sorted(staged.glob("*.png")):
            target = destination / image.name
            if target.exists():
                if digest(target) != digest(image):
                    raise ValueError(f"Immutable dressup URI collision: {target}")
            else:
                expected = digest(image)
                os.replace(image, target)
                added.append((target, expected))
        verify()
        previous = existing_report.read_bytes() if existing_report.exists() else None
        record = {"beforeManifest": snapshot([manifest])[manifest], "afterManifest": expected_manifest,
                  "beforeReport": hashlib.sha256(previous).hexdigest() if previous is not None else None,
                  "afterReport": digest(stage / "report.json"),
                  "retireImages": retire_images or {},
                  "previousReport": base64.b64encode(previous).decode("ascii") if previous is not None else None}
        temporary = stage / ".publication"
        temporary.write_text(json.dumps(record), encoding="utf-8")
        os.replace(temporary, journal)
        os.replace(stage / "report.json", existing_report)
        os.replace(stage / "manifest.json", manifest)
    except BaseException:
        committed = manifest.is_file() and digest(manifest) == expected_manifest
        recover_publication(output)
        if not committed:
            for path, expected in added:
                if path.is_file() and digest(path) == expected:
                    path.unlink()
        raise
    recover_publication(output)
