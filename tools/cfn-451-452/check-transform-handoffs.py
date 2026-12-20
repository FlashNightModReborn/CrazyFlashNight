#!/usr/bin/env python3
"""Check this patch's exact transform source/output/manifest boundary, not redraw art."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
cases = [
    ("cf6-guard-assets", "GuardTransform.as", "Codex光头保安素材", [
        "LIBRARY/Codex/光头保安/敌人-CF6光头保安.xml",
        "LIBRARY/Codex/光头保安/敌人-CF6变身光头保安.xml"]),
    ("cf6-elder-assets", "ElderTransform.as", "Codex老头素材", [
        "LIBRARY/Codex/老头/敌人-CF6老头人形.xml"]),
]
checks = []
for package, source_name, author, output_paths in cases:
    source_path = ROOT / "tools" / package / source_name
    source = source_path.read_bytes()
    manifest = json.loads((source_path.parent / "native-manifest.json").read_text())
    expected = next(row for row in manifest["buildInputs"] if row["path"] == source_path.relative_to(ROOT).as_posix())
    assert expected["sha256"] == hashlib.sha256(source).hexdigest(), source_path
    source_text = source.decode("utf-8-sig").replace("\r\n", "\n")
    assert source_text.count("转移波次容量(this, child)") == 1
    for output in output_paths:
        target = ROOT / "flashswf/arts/new" / author / output
        data = target.read_bytes()
        assert source_text in data.decode("utf-8-sig").replace("\r\n", "\n"), target
        row = next(row for row in manifest["outputs"] if row["path"] == output)
        assert row["sha256"] == hashlib.sha256(data).hexdigest() and row["bytes"] == len(data), target
        checks.append(target.relative_to(ROOT).as_posix())
legacy = [
    ("flashswf/arts/things4/LIBRARY/个人编辑单位/浮士德的一堆相关或是不相关/Symbol 597.xml", "_parent"),
    ("flashswf/arts/things5/LIBRARY/Symbol 687.xml", "_parent"),
    ("flashswf/arts/things5/LIBRARY/Symbol 2151.xml", "_parent._parent"),
]
for relative, receiver in legacy:
    text = (ROOT / relative).read_text(encoding="utf-8-sig")
    assert "var waveSuccessor:MovieClip = _root.加载游戏世界人物" in text
    assert f"_root.敌人函数.转移波次容量({receiver}, waveSuccessor)" in text
    checks.append(relative)
controller = "scripts/类定义/org/flashNight/arki/unit/UnitAI/Custom/ArmorBreakZombieController.as"
controller_text = (ROOT / controller).read_text(encoding="utf-8-sig")
assert "WaveSpawnLedger.transfer(target, child)" in controller_text
checks.append(controller)
print(json.dumps({"ok": True, "boundaries": len(checks), "outputs": checks,
    "scope": "six art handoffs plus one AS2 controller; exact changed generator inputs and three generated symbol identities; controller lifecycle is source-executed by test-armor-break-handoff.js; no full drawing regeneration claim"}, ensure_ascii=False, indent=2))
