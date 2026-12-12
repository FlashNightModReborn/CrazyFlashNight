#!/usr/bin/env python3
"""
Direct XFL DOMSymbolItem (.xml) -> Interpolated SVG -> Contact Sheet PNG + 30fps GIF Renderer & QA Validator.
Renders actual exported Flash CS6 XFL animation clips using the exact same affine matrices CS6 uses.
Works inside Codex sandbox (Node sharp + Python PIL) and on host (PyMuPDF fitz / Node sharp + PIL).
"""
from __future__ import annotations
import argparse
import json
import math
import os
import pathlib
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from typing import Dict, List, Optional, Tuple
from PIL import Image, ImageDraw, ImageFont

NS = {"x": "http://ns.adobe.com/xfl/2008/"}

# Map things1 libraryItemName -> SVG stem
SYMBOL_TO_SVG = {
    "Symbol 4": "s004",
    "Symbol 6": "s006",
    "Symbol 8": "s008",
    "Symbol 9": "s009",
    "Symbol 10": "s010",
    "Symbol 88": "s088",
    "Symbol 116": "s116",
    "Symbol 118": "s118",
    "Symbol 120": "s120",
    "Symbol 121": "s121",
    "Symbol 122": "s122",
    "Symbol 123": "s123",
    "Symbol 128": "s128",
}

# Standard weapon silhouette SVGs in the mount's local coordinate space (matching things1 mounts!)
# Symbol 127 has inner gun at tx=44.95, ty=-5.5; gun barrel points +X in gun space (flipped by mount a=-0.28 -> faces -X in clip -> +X in game!)
WEAPON_PROPS = {
    "Symbol 127": """
      <g transform="translate(45,-6)">
        <!-- Tactical heavy assault rifle silhouette matching CF7 long-gun mount scale -->
        <path d="M-125,-22 L-58,-22 L-48,-30 L105,-30 L120,-20 L195,-18 L195,-6 L120,-4 L95,12 L42,12 L34,68 L-8,64 L0,14 L-44,14 L-62,55 L-92,52 L-78,10 L-128,16 Z"
              fill="#394049" stroke="#111418" stroke-width="6" stroke-linejoin="round"/>
        <rect x="-32" y="-44" width="96" height="14" rx="3" fill="#4f5864" stroke="#111418" stroke-width="5"/>
        <rect x="195" y="-17" width="38" height="10" rx="2" fill="#23282e" stroke="#111418" stroke-width="4"/>
        <circle cx="233" cy="-12" r="5" fill="#ff7a2e"/>
      </g>
    """,
    "终结者双持/主手枪架": """
      <g>
        <path d="M-38,-22 L88,-22 L100,-12 L100,4 L24,6 L14,44 L-22,42 L-14,4 L-38,4 Z"
              fill="#444c57" stroke="#111418" stroke-width="6" stroke-linejoin="round"/>
        <circle cx="102" cy="-8" r="5" fill="#ff7a2e"/>
      </g>
    """,
    "终结者双持/副手枪架": """
      <g>
        <path d="M-38,-22 L88,-22 L100,-12 L100,4 L24,6 L14,44 L-22,42 L-14,4 L-38,4 Z"
              fill="#353c45" stroke="#111418" stroke-width="6" stroke-linejoin="round"/>
        <circle cx="102" cy="-8" r="5" fill="#ff7a2e"/>
      </g>
    """,
    "终结者兵器/刀架": """
      <g>
        <!-- Heavy Cyber-Cleaver / Wasteland Heavy Blade: handle at (0,0), pointing UP (-Y), cutting edge on -X (= forward +X in game!) -->
        <rect x="-10" y="-20" width="20" height="72" rx="4" fill="#3a2f27" stroke="#111418" stroke-width="5"/>
        <rect x="-26" y="-26" width="52" height="14" rx="3" fill="#636b75" stroke="#111418" stroke-width="5"/>
        <path d="M16,-26 L24,-255 L-14,-295 L-32,-240 L-26,-26 Z"
              fill="#7c8794" stroke="#111418" stroke-width="6" stroke-linejoin="round"/>
        <path d="M-14,-295 L-32,-240 L-26,-26 L-12,-26 L-16,-240 Z"
              fill="#d2dbe5" opacity="0.85"/>
        <line x1="6" y1="-44" x2="10" y2="-230" stroke="#e08b2c" stroke-width="5"/>
        <!-- Edge markers 刀口位置1 / 刀口位置2 -->
        <circle cx="-24" cy="-95" r="6" fill="#ff3b30" opacity="0.85"/>
        <circle cx="-24" cy="-240" r="6" fill="#ff3b30" opacity="0.85"/>
      </g>
    """,
}

ALLOWED_LEAF_SYMS = set(SYMBOL_TO_SVG.keys()) | set(WEAPON_PROPS.keys()) | {
    "终结者双持/躯干", "终结者双持/状态标志", "Symbol 19", "Symbol 195", "Symbol 234",
    "Symbol 126", "Symbol 2", "Symbol 32", "Symbol 15", "Symbol 150", "Symbol 151",
}


def mat_mul(m1: Tuple[float, ...], m2: Tuple[float, ...]) -> Tuple[float, ...]:
    a1, b1, c1, d1, tx1, ty1 = m1
    a2, b2, c2, d2, tx2, ty2 = m2
    return (
        a1 * a2 + c1 * b2,
        b1 * a2 + d1 * b2,
        a1 * c2 + c1 * d2,
        b1 * c2 + d1 * d2,
        a1 * tx2 + c1 * ty2 + tx1,
        b1 * tx2 + d1 * ty2 + ty1,
    )


def parse_matrix(el: ET.Element) -> Tuple[float, float, float, float, float, float]:
    m = el.find("x:matrix/x:Matrix", NS)
    if m is None:
        return (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
    return (
        float(m.attrib.get("a", 1.0)),
        float(m.attrib.get("b", 0.0)),
        float(m.attrib.get("c", 0.0)),
        float(m.attrib.get("d", 1.0)),
        float(m.attrib.get("tx", 0.0)),
        float(m.attrib.get("ty", 0.0)),
    )


def decompose_2d(m: Tuple[float, ...]):
    a, b, c, d, tx, ty = m
    sx = math.hypot(a, b)
    det = a * d - b * c
    sy = math.hypot(c, d) * (-1.0 if det < 0 else 1.0)
    rot = math.atan2(b, a)
    # skew check
    return sx, sy, rot, tx, ty, det


def compose_2d(sx: float, sy: float, rot: float, tx: float, ty: float) -> Tuple[float, ...]:
    cr, sr = math.cos(rot), math.sin(rot)
    return (sx * cr, sx * sr, -sy * sr, sy * cr, tx, ty)


def lerp_angle(a0: float, a1: float, t: float) -> float:
    diff = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
    return a0 + diff * t


def apply_flash_ease(t: float, intensity: float) -> float:
    # Flash classic tween Ease intensity in [-100, 100]: positive = ease out, negative = ease in
    if abs(intensity) < 1e-6:
        return t
    k = max(-1.0, min(1.0, intensity / 100.0))
    if k > 0:
        return t + k * t * (1.0 - t)
    else:
        return t + k * t * (1.0 - t)


def interp_matrix(m0: Tuple[float, ...], m1: Tuple[float, ...], t: float, ease: float = 0.0) -> Tuple[float, ...]:
    t = apply_flash_ease(t, ease)
    sx0, sy0, r0, tx0, ty0, det0 = decompose_2d(m0)
    sx1, sy1, r1, tx1, ty1, det1 = decompose_2d(m1)
    if (det0 < 0) != (det1 < 0):
        # fallback linear matrix interp when reflected
        return tuple(m0[i] + (m1[i] - m0[i]) * t for i in range(6))
    return compose_2d(
        sx0 + (sx1 - sx0) * t,
        sy0 + (sy1 - sy0) * t,
        lerp_angle(r0, r1, t),
        tx0 + (tx1 - tx0) * t,
        ty0 + (ty1 - ty0) * t,
    )


def load_svg_inner(svg_path: pathlib.Path) -> str:
    txt = svg_path.read_text(encoding="utf-8")
    # Remove outer <svg ...> and </svg> plus XML declaration
    txt = re.sub(r"<\?xml[^>]*\?>", "", txt)
    m = re.search(r"<svg[^>]*>(.*)</svg>", txt, flags=re.S)
    return m.group(1) if m else txt


def load_torso_children(ref_dir: pathlib.Path) -> List[Tuple[str, Tuple[float, ...]]]:
    torso_xml = ref_dir / "终结者双持" / "躯干.xml"
    if not torso_xml.exists():
        # exact fallback from things1/LIBRARY/终结者双持/躯干.xml
        return [
            ("Symbol 9", (0.3743, -0.0436, 0.0436, 0.3743, 58.05, 12.85)),
            ("Symbol 10", (0.3743, -0.0436, 0.0436, 0.3743, 56.0, 2.05)),
            ("Symbol 118", (0.3769, 0.0, 0.0, 0.3769, 68.5, 73.9)),
            ("Symbol 8", (0.3763, -0.0204, 0.0204, 0.3763, 70.1, 57.5)),
        ]
    root = ET.parse(torso_xml).getroot()
    layers = root.findall(".//x:DOMLayer", NS)
    # Flash draws bottom-to-top, so reverse DOMLayer order
    items = []
    for l in reversed(layers):
        for s in l.findall(".//x:DOMSymbolInstance", NS):
            items.append((s.attrib["libraryItemName"], parse_matrix(s)))
    return items


class XFLClip:
    def __init__(self, xml_path: pathlib.Path, ref_dir: Optional[pathlib.Path] = None):
        self.xml_path = xml_path
        self.root = ET.parse(xml_path).getroot()
        self.name = self.root.attrib.get("name", xml_path.stem)
        self.layers = self.root.findall(".//x:DOMLayer", NS)
        self.total_frames = 1
        self.labels: Dict[int, str] = {}
        self.scripts: Dict[int, List[str]] = {}
        self.layer_tracks = []
        self.ref_dir = ref_dir or xml_path.parent
        self.torso_children = load_torso_children(self.ref_dir)

        for l in self.layers:
            lname = l.attrib.get("name", "")
            frames = []
            for fr in l.findall(".//x:DOMFrame", NS):
                idx = int(fr.attrib.get("index", 0))
                dur = int(fr.attrib.get("duration", 1))
                end = idx + dur
                if end > self.total_frames:
                    self.total_frames = end
                lbl = fr.attrib.get("name", "")
                if lbl:
                    self.labels[idx] = lbl
                sc = fr.find("x:Actionscript/x:script", NS)
                if sc is not None and sc.text and sc.text.strip():
                    self.scripts.setdefault(idx, []).append(sc.text.strip())
                tween = fr.attrib.get("tweenType", "")
                ease = 0.0
                e_el = fr.find(".//x:Ease", NS)
                if e_el is not None:
                    ease = float(e_el.attrib.get("intensity", 0.0))
                elems = []
                for s in fr.findall(".//x:DOMSymbolInstance", NS):
                    elems.append({
                        "sym": s.attrib.get("libraryItemName", ""),
                        "inst": s.attrib.get("name", ""),
                        "mat": parse_matrix(s),
                    })
                frames.append({
                    "index": idx,
                    "duration": dur,
                    "tween": tween,
                    "ease": ease,
                    "elems": elems,
                })
            self.layer_tracks.append((lname, frames))

    def eval_frame(self, f: int) -> List[Tuple[str, str, str, Tuple[float, ...]]]:
        """Return draw list bottom-to-top: (layer_name, sym_name, inst_name, matrix)."""
        draws = []
        for lname, frames in reversed(self.layer_tracks):
            for i, fr in enumerate(frames):
                if fr["index"] <= f < fr["index"] + fr["duration"]:
                    elems = fr["elems"]
                    if not elems:
                        break
                    if fr["tween"] == "motion" and i + 1 < len(frames) and frames[i + 1]["elems"]:
                        nxt = frames[i + 1]
                        t = (f - fr["index"]) / max(1, fr["duration"])
                        # match first element with same sym
                        for e0 in elems:
                            e1 = next((x for x in nxt["elems"] if x["sym"] == e0["sym"]), None)
                            mat = interp_matrix(e0["mat"], e1["mat"], t, fr["ease"]) if e1 else e0["mat"]
                            draws.append((lname, e0["sym"], e0["inst"], mat))
                    else:
                        for e0 in elems:
                            draws.append((lname, e0["sym"], e0["inst"], e0["mat"]))
                    break
        return draws

    def audit(self) -> Dict:
        warnings = []
        unknown_syms = set()
        foot_y_min = []
        angle_jumps = []
        hit_frames = []

        for lname, frames in self.layer_tracks:
            for i, fr in enumerate(frames):
                for e in fr["elems"]:
                    sym = e["sym"]
                    if sym not in ALLOWED_LEAF_SYMS:
                        unknown_syms.add(sym)
                    sx, sy, rot, tx, ty, det = decompose_2d(e["mat"])
                    if any(math.isnan(v) or math.isinf(v) for v in e["mat"]):
                        warnings.append(f"NaN/Inf in layer {lname} f={fr['index']+1}")
                    if sym == "Symbol 195":
                        hit_frames.append(fr["index"] + 1)
                if fr["tween"] == "motion" and i + 1 < len(frames) and fr["elems"] and frames[i + 1]["elems"]:
                    e0 = fr["elems"][0]
                    e1 = next((x for x in frames[i + 1]["elems"] if x["sym"] == e0["sym"]), None)
                    if e1:
                        _, _, r0, _, _, det0 = decompose_2d(e0["mat"])
                        _, _, r1, _, _, det1 = decompose_2d(e1["mat"])
                        if (det0 < 0) != (det1 < 0):
                            warnings.append(f"Determinant flip in {lname} f={fr['index']+1}->{frames[i+1]['index']+1}")
                        diff_deg = abs(math.degrees((r1 - r0 + math.pi) % (2 * math.pi) - math.pi))
                        if diff_deg > 120:
                            angle_jumps.append((lname, fr["index"] + 1, round(diff_deg, 1)))
                            warnings.append(f"Large rotation jump {diff_deg:.1f}deg in {lname} f={fr['index']+1}")

        # Foot ground contact audit across all frames (in clip local space, ground is y~171.7; Symbol 123 bottom is ~+46*0.3769 = +17.3 from origin, so ty~165 => bottom~182? Let's measure real bottom!)
        for f in range(self.total_frames):
            fy = []
            for lname, sym, inst, mat in self.eval_frame(f):
                if sym == "Symbol 123":
                    # Foot sole point in Symbol 123 local space is approximately (18, 17.5) -> let's compute mat*(18,17.5)
                    a, b, c, d, tx, ty = mat
                    sole_y = b * 18.0 + d * 17.5 + ty
                    fy.append(sole_y)
            if fy:
                foot_y_min.append(max(fy))  # lowest foot (largest Y)

        if unknown_syms:
            warnings.append(f"Unknown symbols: {sorted(unknown_syms)}")

        return {
            "clip": self.name,
            "file": str(self.xml_path.name),
            "frames": self.total_frames,
            "fps": 30,
            "duration_sec": round(self.total_frames / 30.0, 2),
            "layers": len(self.layers),
            "labels": {k + 1: v for k, v in sorted(self.labels.items())},
            "script_frames": sorted(k + 1 for k in self.scripts.keys()),
            "hitbox_frames": sorted(set(hit_frames)),
            "lowest_foot_y_range": [round(min(foot_y_min), 1), round(max(foot_y_min), 1)] if foot_y_min else None,
            "angle_jumps_over_120": angle_jumps,
            "warnings": warnings,
            "ok": len(warnings) == 0,
        }


def build_frame_svg(
    clip: XFLClip,
    frame_idx: int,
    svg_cache: Dict[str, str],
    width: int = 300,
    height: int = 260,
    bg: str = "#1a1f27",
    dark_1x: bool = False,
    show_guides: bool = True,
    show_weapons: bool = True,
    onion_frames: Optional[List[int]] = None,
    origin_x: float = 150.0,
    origin_y: float = 222.0,
    zoom: float = 1.0,
    master: Optional[Tuple[float, float, float, float, float, float]] = None,
) -> str:
    # Master transform from 敌人-终结者T800.xml Layer 9: mat=(-0.9702, 0, 0, 0.9702, 85.75, -166.55)
    # This places character facing RIGHT (+X) with feet on y=0!
    master = master or (-0.9702, 0.0, 0.0, 0.9702, 85.75, -166.55)
    view_m = (zoom, 0.0, 0.0, zoom, origin_x, origin_y)
    root_m = mat_mul(view_m, master)

    def render_pose(f_i: int, opacity: float = 1.0, tint_ghost: bool = False) -> str:
        draws = clip.eval_frame(f_i)
        parts = []
        for lname, sym, inst, mat in draws:
            if sym == "终结者双持/躯干":
                for csym, cmat in clip.torso_children:
                    svg_key = SYMBOL_TO_SVG.get(csym)
                    if svg_key and svg_key in svg_cache:
                        fm = mat_mul(root_m, mat_mul(mat, cmat))
                        parts.append(f'<g transform="matrix({fm[0]:.5f} {fm[1]:.5f} {fm[2]:.5f} {fm[3]:.5f} {fm[4]:.3f} {fm[5]:.3f})">{svg_cache[svg_key]}</g>')
            elif sym in SYMBOL_TO_SVG:
                svg_key = SYMBOL_TO_SVG[sym]
                if svg_key in svg_cache:
                    fm = mat_mul(root_m, mat)
                    parts.append(f'<g transform="matrix({fm[0]:.5f} {fm[1]:.5f} {fm[2]:.5f} {fm[3]:.5f} {fm[4]:.3f} {fm[5]:.3f})">{svg_cache[svg_key]}</g>')
            elif show_weapons and not tint_ghost and sym in WEAPON_PROPS:
                fm = mat_mul(root_m, mat)
                parts.append(f'<g transform="matrix({fm[0]:.5f} {fm[1]:.5f} {fm[2]:.5f} {fm[3]:.5f} {fm[4]:.3f} {fm[5]:.3f})">{WEAPON_PROPS[sym]}</g>')
            elif show_guides and not tint_ghost and sym == "Symbol 195":
                # Render hitbox area box! Symbol 195 wraps Symbol 19 (approx 100x100 centered or 0..100 box)
                fm = mat_mul(root_m, mat)
                parts.append(
                    f'<g transform="matrix({fm[0]:.5f} {fm[1]:.5f} {fm[2]:.5f} {fm[3]:.5f} {fm[4]:.3f} {fm[5]:.3f})">'
                    f'<rect x="-50" y="-50" width="100" height="100" fill="#ff2d2d" fill-opacity="0.28" stroke="#ff5544" stroke-width="4" stroke-dasharray="10,6"/>'
                    f'<circle cx="0" cy="0" r="8" fill="#ff3b30"/></g>'
                )
        body = "\n".join(parts)
        if opacity < 0.999:
            return f'<g opacity="{opacity:.2f}">{body}</g>'
        return body

    layers_svg = [f'<rect width="{width}" height="{height}" fill="{bg}"/>']
    if show_guides:
        # Subtle grid + ground plane y=0 + center plumb line x=0
        layers_svg.append(
            f'<line x1="0" y1="{origin_y:.1f}" x2="{width}" y2="{origin_y:.1f}" stroke="#4b5a6e" stroke-width="1.5"/>'
            f'<line x1="{origin_x:.1f}" y1="10" x2="{origin_x:.1f}" y2="{origin_y+12:.1f}" stroke="#334050" stroke-width="1" stroke-dasharray="4,4"/>'
            f'<ellipse cx="{origin_x:.1f}" cy="{origin_y+2:.1f}" rx="{40*zoom:.1f}" ry="{7*zoom:.1f}" fill="#000000" fill-opacity="0.35"/>'
        )
    if onion_frames:
        for idx_o, of in enumerate(onion_frames):
            if 0 <= of < clip.total_frames and of != frame_idx:
                layers_svg.append(render_pose(of, opacity=0.18 + 0.08 * idx_o, tint_ghost=True))
    layers_svg.append(render_pose(frame_idx, opacity=1.0))

    if show_guides:
        lbl = ""
        for k in sorted(clip.labels.keys()):
            if k <= frame_idx:
                lbl = clip.labels[k]
        badge = f"F{frame_idx+1:02d}/{clip.total_frames:02d}" + (f" [{lbl}]" if lbl else "")
        layers_svg.append(
            f'<rect x="6" y="6" width="{max(70, len(badge)*7.8+12):.0f}" height="20" rx="4" fill="#0d1117" fill-opacity="0.78"/>'
            f'<text x="12" y="20" font-family="Consolas,monospace" font-size="12" fill="#e6edf3">{badge}</text>'
        )
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">\n' + "\n".join(layers_svg) + "\n</svg>"


def rasterize_svgs(svg_files: List[pathlib.Path], png_files: List[pathlib.Path]) -> None:
    """Fast batch SVG->PNG rasterization using PyMuPDF fitz (host) or Node sharp (Codex sandbox)."""
    try:
        import fitz
        for sf, pf in zip(svg_files, png_files):
            doc = fitz.open(str(sf))
            pix = doc[0].get_pixmap(alpha=False)
            pix.save(str(pf))
            doc.close()
        return
    except ImportError:
        pass

    # Fallback: Node sharp (installed inside Codex primary runtime)
    node_modules = pathlib.Path(os.environ.get("USERPROFILE", r"C:\Users\fs")) / ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules"
    env = os.environ.copy()
    if node_modules.exists():
        env["NODE_PATH"] = str(node_modules)
    js_script = r"""
const sharp = require('sharp');
const fs = require('fs');
const pairs = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
(async () => {
  await Promise.all(pairs.map(([s, p]) => sharp(s).png().toFile(p)));
})().catch(e => { console.error(e); process.exit(1); });
"""
    with tempfile.TemporaryDirectory() as td:
        jp = pathlib.Path(td) / "pairs.json"
        sp = pathlib.Path(td) / "run.js"
        jp.write_text(json.dumps([[str(s), str(p)] for s, p in zip(svg_files, png_files)]), encoding="utf-8")
        sp.write_text(js_script, encoding="utf-8")
        res = subprocess.run(["node", str(sp), str(jp)], env=env, capture_output=True, text=True)
        if res.returncode != 0:
            raise RuntimeError(f"Node sharp failed:\n{res.stderr}\n{res.stdout}")


def render_clip(
    xml_path: pathlib.Path,
    skin_dir: pathlib.Path,
    out_dir: pathlib.Path,
    ref_dir: Optional[pathlib.Path] = None,
    sheet_cols: int = 8,
    max_sheet_frames: int = 16,
    make_gif: bool = True,
    show_weapons: bool = True,
    prefix: Optional[str] = None,
    bg: str = "#1a1f27",
) -> Dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    clip = XFLClip(xml_path, ref_dir=ref_dir)
    audit = clip.audit()
    svg_cache = {p.stem: load_svg_inner(p) for p in skin_dir.glob("s*.svg")}
    stem = prefix or xml_path.stem

    # 1) Render ALL frames for 30fps GIF (or up to 120 frames, stepping by 1)
    with tempfile.TemporaryDirectory() as td:
        td_path = pathlib.Path(td)
        all_svgs, all_pngs = [], []
        step = 1 if clip.total_frames <= 120 else 2
        frame_indices = list(range(0, clip.total_frames, step))
        for fi in frame_indices:
            sf = td_path / f"f_{fi:04d}.svg"
            pf = td_path / f"f_{fi:04d}.png"
            sf.write_text(build_frame_svg(
                clip, fi, svg_cache,
                width=320, height=260, bg=bg,
                show_guides=True, show_weapons=show_weapons,
                origin_x=138.0, origin_y=220.0, zoom=0.88,
            ), encoding="utf-8")
            all_svgs.append(sf)
            all_pngs.append(pf)

        rasterize_svgs(all_svgs, all_pngs)
        imgs = [Image.open(p).convert("RGB") for p in all_pngs]

        # Save 30 FPS GIF
        gif_path = out_dir / f"{stem}.gif"
        if make_gif and imgs:
            dur_ms = int(round(1000.0 * step / 30.0))
            imgs[0].save(
                str(gif_path),
                save_all=True,
                append_images=imgs[1:],
                duration=dur_ms,
                loop=0,
                optimize=False,
            )

        # Build Contact Sheet PNG (evenly sampled frames + always include label starts & hitbox frames)
        if len(frame_indices) <= max_sheet_frames:
            pick = list(range(len(frame_indices)))
        else:
            must = set()
            for k in clip.labels.keys():
                if k in frame_indices:
                    must.add(frame_indices.index(k))
            for hf in audit["hitbox_frames"]:
                if (hf - 1) in frame_indices:
                    must.add(frame_indices.index(hf - 1))
            evenly = [int(round(i * (len(frame_indices) - 1) / (max_sheet_frames - 1))) for i in range(max_sheet_frames)]
            pick = sorted(set(evenly) | must)
            if len(pick) > max_sheet_frames + 4:
                pick = evenly

        cols = min(sheet_cols, len(pick))
        rows = math.ceil(len(pick) / cols)
        cw, ch = imgs[0].size
        header_h = 34
        sheet = Image.new("RGB", (cols * cw, header_h + rows * ch), (14, 18, 24))
        draw = ImageDraw.Draw(sheet)
        font = None
        for fp in [r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simhei.ttf", r"C:\Windows\Fonts\consola.ttf"]:
            if pathlib.Path(fp).exists():
                try:
                    font = ImageFont.truetype(fp, 15)
                    break
                except Exception:
                    pass
        status = "PASS" if audit["ok"] else f"WARN({len(audit['warnings'])})"
        title = f"{clip.name} | {clip.total_frames}f @ 30fps ({audit['duration_sec']}s) | skin={skin_dir.name} | footY={audit['lowest_foot_y_range']} | {status}"
        draw.text((10, 7), title, fill=(230, 237, 243), font=font)
        for idx_p, pi in enumerate(pick):
            r, c = divmod(idx_p, cols)
            sheet.paste(imgs[pi], (c * cw, header_h + r * ch))
        sheet_path = out_dir / f"{stem}_sheet.png"
        sheet.save(str(sheet_path))

    audit["sheet_png"] = str(sheet_path)
    audit["gif"] = str(gif_path) if make_gif else None
    return audit


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("xml", type=pathlib.Path)
    ap.add_argument("--skin", type=pathlib.Path, required=True)
    ap.add_argument("--out", type=pathlib.Path, required=True)
    ap.add_argument("--ref-dir", type=pathlib.Path, default=None)
    ap.add_argument("--prefix", default=None)
    ap.add_argument("--cols", type=int, default=8)
    ap.add_argument("--max-frames", type=int, default=16)
    ap.add_argument("--no-weapons", action="store_true")
    ap.add_argument("--no-gif", action="store_true")
    args = ap.parse_args()
    res = render_clip(
        args.xml, args.skin, args.out,
        ref_dir=args.ref_dir,
        sheet_cols=args.cols,
        max_sheet_frames=args.max_frames,
        make_gif=not args.no_gif,
        show_weapons=not args.no_weapons,
        prefix=args.prefix,
    )
    print(json.dumps(res, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
