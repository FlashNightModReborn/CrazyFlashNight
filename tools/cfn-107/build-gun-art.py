#!/usr/bin/env python3
"""Preview or regenerate the player and cowboy gun artwork from CS6 sources.

Run without arguments to check. --apply saves a copy of every file it will
replace under tmp/gun-art-backups and updates source files only. No SWF writes.
"""
from datetime import datetime
import argparse
import importlib.util
from pathlib import Path
import shutil
import subprocess
import tempfile

from lxml import etree as ET


ROOT = Path(__file__).resolve().parents[2]
UTILS = ROOT / "flashswf/arts/new/cowboy_utils"
COWBOY = UTILS.parent / "素材库-牛仔支线"


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


def sample_rifle(cowboy, *, stderr=None):
    # Keep the original PS sampler as the only owner of shoulder-space keys.
    shell = shutil.which("powershell.exe") or shutil.which("pwsh")
    if not shell:
        raise RuntimeError("生成牛仔长枪姿势需要 PowerShell")
    with tempfile.TemporaryDirectory(prefix="gun-art-") as temp:
        table = Path(temp) / "CowboyLongGunPoseData.as"
        subprocess.run([shell, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                        str(UTILS / "build_long_gun_pose_table.ps1"), "-PoseOnly",
                        "-XflRoot", str(cowboy), "-OutFile", str(table)], check=True, stderr=stderr)
        return table.read_bytes()


def render():
    hero = module("player_gun_art", Path(__file__).with_name("build-persistent-assets.py"))
    rifle = module("cowboy_gun_guides", UTILS / "build_long_gun_author_guides.py")
    hero_files, profiles = hero.build(ROOT)
    hero.verify_linkages(ROOT, profiles)
    outputs = {ROOT / p: content for p, content in hero_files.items()}
    outputs.update(hero.cb.build(outputs))
    document = COWBOY / "DOMDocument.xml"
    guides, _, _ = rifle.plan(COWBOY, outputs[document])
    outputs.update(guides)

    outputs[UTILS / "CowboyLongGunPoseData.as"] = sample_rifle(COWBOY)
    for p, data in outputs.items():
        if p.suffix == ".xml":
            ET.fromstring(data, ET.XMLParser(resolve_entities=False))
        elif p.suffix == ".as":
            if not data.startswith(b"\xef\xbb\xbf") or data.count(b"\xef\xbb\xbf") != 1:
                raise ValueError("AS2 编码异常 " + str(p))
        elif p != rifle.MANIFEST:
            raise ValueError("未登记的输出 " + str(p))
    return outputs


def update(outputs, apply, root=ROOT):
    changed = {}
    for path, data in outputs.items():
        before = path.read_bytes() if path.exists() else None
        if before != data:
            print("更新" if apply else "待更新", path.relative_to(root))
            changed[path] = before
    if apply and changed:
        backup = root / "tmp/gun-art-backups" / datetime.now().strftime("%Y%m%d-%H%M%S-%f")
        backup.mkdir(parents=True)
        print("备份", backup)
        for path, previous in changed.items():
            if previous is not None:
                copy = backup / path.relative_to(root)
                copy.parent.mkdir(parents=True, exist_ok=True)
                copy.write_bytes(previous)
        for path, previous in changed.items():
            if (path.read_bytes() if path.exists() else None) != previous:
                raise RuntimeError("文件已被其他程序更改，请重新检查 " + str(path))
            path.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
                tmp.write(outputs[path])
            staged = Path(tmp.name)
            try:
                staged.replace(path)
            finally:
                staged.unlink(missing_ok=True)
    print("检查", len(outputs), "项，差异", len(changed), "项")
    return len(changed)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="只读检查（默认）")
    mode.add_argument("--apply", action="store_true", help="备份后同步派生文件")
    options = parser.parse_args()
    differences = update(render(), options.apply)
    raise SystemExit(1 if differences and not options.apply else 0)
