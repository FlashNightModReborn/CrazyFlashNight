"""Task-local lossless ZIP-FLA member updates, adapted from cf2-boss mount.py.

Only target members are recompressed. Untouched local records, archive layout,
filename bytes, attributes, flags and descriptor form are preserved. This is
an editing-boundary check, not a claim that CS6 has opened the candidate.
"""
import binascii
import struct
import zlib

from asset_inventory import decode_zip_name, local_zip_members


def records(raw):
    end = raw.rfind(b"PK\x05\x06")
    if end < 0:
        raise ValueError("FLA central directory missing")
    fields = struct.unpack_from("<4s4H2IH", raw, end)
    if fields[1] or fields[2] or fields[3] != fields[4] or fields[4] == 65535:
        raise ValueError("Only single-disk non-ZIP64 FLA is supported")
    pos = fields[6]
    rows = []
    for _ in range(fields[4]):
        if raw[pos:pos + 4] != b"PK\x01\x02":
            raise ValueError("Invalid FLA central record")
        n, e, c = struct.unpack_from("<3H", raw, pos + 28)
        central = raw[pos:pos + 46 + n + e + c]
        flags = struct.unpack_from("<H", central, 8)[0]
        name = decode_zip_name(central[46:46 + n], flags)
        rows.append({"name": name, "central": central,
                     "offset": struct.unpack_from("<I", central, 42)[0]})
        pos += len(central)
    # Historical Adobe archives declare a directory 54 bytes larger than the
    # actual records. Preserve this existing layout quirk, as CS6 expects its
    # original container; do not silently normalize the entire archive.
    if pos != end or fields[6] + fields[5] - pos not in (0, 54):
        raise ValueError("Unrecognized FLA directory length mismatch")
    if len({r["name"] for r in rows}) != len(rows):
        raise ValueError("Duplicate central member names require review")
    ordered = sorted(rows, key=lambda r: r["offset"])
    for i, row in enumerate(ordered):
        stop = ordered[i + 1]["offset"] if i + 1 < len(ordered) else fields[6]
        row["local"] = raw[row["offset"]:stop]
        if not row["local"].startswith(b"PK\x03\x04"):
            raise ValueError("Invalid FLA local record offset")
        n, e = struct.unpack_from("<2H", row["local"], 26)
        flags = struct.unpack_from("<H", row["local"], 6)[0]
        if decode_zip_name(row["local"][30:30 + n], flags) != row["name"]:
            raise ValueError("Local/central member identity mismatch")
    return rows, raw[:ordered[0]["offset"]], raw[end:]


def replace_member(row, data):
    local, central = bytearray(row["local"]), bytearray(row["central"])
    flags, method = struct.unpack_from("<2H", local, 6)
    if flags & 1:
        raise ValueError("Encrypted FLA member")
    if method == 0:
        payload = data
    elif method == 8:
        encoder = zlib.compressobj(6, zlib.DEFLATED, -15)
        payload = encoder.compress(data) + encoder.flush()
    else:
        raise ValueError("Unsupported FLA compression")
    n, e = struct.unpack_from("<2H", local, 26)
    old_size = struct.unpack_from("<I", central, 20)[0]
    crc = binascii.crc32(data) & 0xffffffff
    tail = bytearray(local[30 + n + e + old_size:])
    if flags & 8:
        start = 4 if tail[:4] == b"PK\x07\x08" else 0
        if len(tail) < start + 12:
            raise ValueError("Missing FLA data descriptor")
        struct.pack_into("<3I", tail, start, crc, len(payload), len(data))
    for off, value in ((14, crc), (18, len(payload)), (22, len(data))):
        if not flags & 8 or struct.unpack_from("<I", local, off)[0] != 0:
            struct.pack_into("<I", local, off, value)
    struct.pack_into("<3I", central, 16, crc, len(payload), len(data))
    return {**row, "central": bytes(central),
            "local": bytes(local[:30 + n + e]) + payload + bytes(tail)}


def patch_members(raw, updates):
    rows, prefix, end = records(raw)
    directory_size_bias = struct.unpack_from("<I", end, 12)[0] - sum(len(r["central"]) for r in rows)
    names = {r["name"] for r in rows}
    if not set(updates) <= names:
        raise ValueError("Unexpected FLA mutation set")
    changed = [replace_member(r, updates[r["name"]]) if r["name"] in updates else dict(r)
               for r in rows]
    output = bytearray(prefix)
    for row in sorted(changed, key=lambda r: r["offset"]):
        row["new_offset"] = len(output)
        output.extend(row["local"])
    start = len(output)
    for row in changed:
        central = bytearray(row["central"])
        struct.pack_into("<I", central, 42, row["new_offset"])
        output.extend(central)
    end = bytearray(end)
    struct.pack_into("<2I", end, 12, len(output) - start + directory_size_bias, start)
    output.extend(end)
    candidate = bytes(output)
    after_rows, _, _ = records(candidate)
    after_records = {r["name"]: r for r in after_rows}
    original_payloads, _ = local_zip_members(raw)
    candidate_payloads, _ = local_zip_members(candidate)
    if set(original_payloads) != set(candidate_payloads):
        raise ValueError("FLA member set changed")
    for row in rows:
        name = row["name"]
        if name not in updates and row["local"] != after_records[name]["local"]:
            raise ValueError("Unrelated local record changed: " + name)
        if candidate_payloads[name] != updates.get(name, original_payloads[name]):
            raise ValueError("FLA payload mismatch: " + name)
    return candidate, {"changed_members": sorted(updates),
                       "unchanged_local_records_byte_identical": len(rows) - len(updates),
                       "preserved_directory_size_bias": directory_size_bias,
                       "member_crc_verified": True}
