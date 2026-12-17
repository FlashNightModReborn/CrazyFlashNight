"""从睡眠 XFL 派生透明日月、原版卡框与沙漏；--check 只读核对完整闭包。

日月与卡框按图层元素序号过滤：月亮只取夜晚卡上的新月脸（剥离卡底、星轨与沙漏），
太阳只取金色太阳的光芒与脸（剥离几何辅助线），卡框保留原卡底、边饰与沙漏、去掉中央日月。
每个过滤配方都核对图层元素总数，XFL 变动导致序号漂移时立即失败而不是静默导出错图。
"""
import argparse
import hashlib
import importlib.util
import json
import re
import sys
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
LIB = ROOT / "flashswf/UI/睡觉界面/LIBRARY"
OUTPUT = ROOT / "launcher/web/assets/sleep"
ENGINE = ROOT / "tools/xfl-ui-svg/xfl_to_svg.py"
PALETTE = ROOT / "launcher/web/css/sleep/tokens.css"
PAD = 4


def spans(*items):
    out = []
    for item in items:
        if isinstance(item, tuple):
            out.extend(range(item[0], item[1] + 1))
        else:
            out.append(item)
    return out


# name -> (symbol, filter)；filter=None 为整符号导出。
# filter: {"layer": 图层名, "count": 该图层本帧元素总数, "include"|"exclude": 元素序号}
RECIPES = {
    "sun.svg": ("金色太阳", {"layer": "图层_1", "count": 12, "include": spans((6, 11))}),
    "moon.svg": ("夜晚选项", {"layer": "图层_1", "count": 124, "include": spans((111, 115))}),
    "day-frame.svg": ("清晨选项", {"layer": "图层_1", "count": 33, "exclude": [30], "pad": 0}),
    "night-frame.svg": ("夜晚选项", {"layer": "图层_1", "count": 124, "exclude": spans((5, 90), (111, 115)), "pad": 0}),
    "hourglass-day.svg": ("沙漏-昼", None),
    "hourglass-night.svg": ("沙漏-夜", None),
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def load_engine():
    spec = importlib.util.spec_from_file_location("sleep_xfl_svg", ENGINE)
    engine = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(engine)
    return engine


def svg_document(view, defs, body):
    attrs = 'viewBox="%s" width="%g" height="%g"' % (" ".join("%g" % round(n, 3) for n in view), round(view[2], 3), round(view[3], 3))
    return '<svg xmlns="http://www.w3.org/2000/svg" %s>\n<defs>%s</defs>\n%s</svg>\n' % (attrs, defs, body)


def export_full(engine, symbol):
    renderer, svg, _ = engine.export(LIB, symbol, 0, (1200, 1600), OUTPUT, [], {})
    bounds = renderer.symbol_bbox(symbol)
    view = (bounds[0], bounds[1], bounds[2] - bounds[0], bounds[3] - bounds[1])
    attrs = 'viewBox="%s" width="%g" height="%g"' % (" ".join("%g" % n for n in view), view[2], view[3])
    svg = re.sub(r'viewBox="[^"]+"\s+width="[^"]+"\s+height="[^"]+"', attrs, svg, count=1)
    return renderer, svg, list(view)


def export_filtered(engine, symbol, rule):
    renderer = engine.Renderer(LIB, [])
    root = renderer.load(symbol)
    parts, points, matched = [], [], False
    for index, layer, elements in renderer.frame_elements(root, 0, symbol):
        if layer.get("layerType") == "mask" or layer.get("parentLayerIndex") is not None:
            raise RuntimeError(f"{symbol}: filtered recipe does not support mask layers")
        if elements is None or not len(elements):
            continue
        items = list(elements)
        if layer.get("name") == rule["layer"]:
            matched = True
            if len(items) != rule["count"]:
                raise RuntimeError(f"{symbol}/{rule['layer']}: expected {rule['count']} elements, found {len(items)}; recipe is stale")
            if "include" in rule:
                items = [el for i, el in enumerate(items) if i in set(rule["include"])]
            else:
                items = [el for i, el in enumerate(items) if i not in set(rule["exclude"])]
        elif "include" in rule:
            continue
        body = renderer.elements_to_svg(items, symbol + ":" + layer.get("name", "layer%d" % index))
        renderer._bbox_elements(items, engine.IDENTITY, (symbol,), points)
        if body:
            parts.append((index, layer.get("name", ""), body))
    if not matched:
        raise RuntimeError(f"{symbol}: layer {rule['layer']} not found")
    parts.sort(key=lambda t: -t[0])
    body = "".join('<g data-layer="%s">%s</g>' % (engine.escape(name), b) for _, name, b in parts)
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    pad = rule.get("pad", PAD)
    view = [min(xs) - pad, min(ys) - pad, max(xs) - min(xs) + 2 * pad, max(ys) - min(ys) + 2 * pad]
    return renderer, svg_document(view, "".join(renderer.defs), body), view


def generate():
    engine = load_engine()
    outputs, sources, recipes = {}, set(), {}
    for name, (symbol, rule) in RECIPES.items():
        renderer, svg, view = export_filtered(engine, symbol, rule) if rule else export_full(engine, symbol)
        if renderer.unsupported or renderer.skipped:
            raise RuntimeError(f"{symbol}: unsupported/skipped art: {renderer.unsupported} {renderer.skipped}")
        outputs[name] = svg.encode("utf-8")
        sources.update(renderer.sources)
        recipe = {"symbol": symbol, "frame": 0, "viewBox": [round(n, 3) for n in view], "textFieldsExcluded": len(renderer.fields)}
        if rule:
            recipe["filter"] = {k: v for k, v in rule.items() if k != "pad"}
        recipes[name] = recipe
    colors = {}
    for key, value in re.findall(r"--sleep-([a-z0-9-]+):\s*#([0-9a-fA-F]{3,6});", PALETTE.read_text(encoding="utf-8")):
        if len(value) == 3:
            value = "".join(c * 2 for c in value)
        colors[key] = [int(value[i:i+2], 16) for i in (0, 2, 4)]
    palette = json.dumps({"v": 2, "colors": colors}, ensure_ascii=False, separators=(",", ":"))
    outputs["palette.js"] = ("/* Generated by tools/export-sleep-art.py from sleep/tokens.css. */\n"
        + "(function(root){var palette=" + palette + ";"
        + "if(typeof module!=='undefined'&&module.exports)module.exports=palette;"
        + "if(root)root.SleepArtPalette=palette;})(typeof window!=='undefined'?window:null);\n").encode("utf-8")
    sources.update([ENGINE, PALETTE, Path(__file__).resolve()])
    manifest = {
        "version": 2,
        "authority": "flashswf/UI/睡觉界面/LIBRARY",
        "generator": "tools/export-sleep-art.py",
        "sourceHashEncoding": "utf8-lf",
        "sources": {Path(p).relative_to(ROOT).as_posix(): digest(Path(p).read_bytes().replace(b"\r\n", b"\n")) for p in sorted(sources, key=str)},
        "recipes": recipes,
        "files": {name: {"sha256": digest(data), "bytes": len(data)} for name, data in outputs.items()},
    }
    outputs["manifest.json"] = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    return outputs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    expected = generate()
    if args.check:
        actual = {p.name for p in OUTPUT.iterdir() if p.is_file()} if OUTPUT.exists() else set()
        if actual != set(expected) or any((OUTPUT / name).read_bytes() != data for name, data in expected.items()):
            raise SystemExit("sleep art closure is stale; run python tools/export-sleep-art.py")
    else:
        OUTPUT.mkdir(parents=True, exist_ok=True)
        for stale in OUTPUT.iterdir():
            if stale.is_file() and stale.name not in expected:
                stale.unlink()
        for name, data in expected.items():
            (OUTPUT / name).write_bytes(data)
    print(f"Sleep art {'verified' if args.check else 'exported'}: {len(expected)} files, {sum(map(len, expected.values()))} bytes")


if __name__ == "__main__":
    main()
