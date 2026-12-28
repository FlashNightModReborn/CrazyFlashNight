"""Deterministic Pillow renderer for Stage 0 calibrated grids, Stage 2/3 render-back overlays,
receiver zoom crops, and family contact sheets.
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
OUT_ROOT = ROOT / "tmp/gun-atlas"

# High-contrast semantic palette for render-back overlays
COLORS = {
    "origin": (0, 235, 255, 255),        # Cyan
    "muzzle": (255, 55, 55, 255),        # Red
    "ejection": (255, 160, 0, 255),      # Orange
    "magazine": (70, 245, 90, 255),      # Lime green
    "charging": (255, 240, 50, 255),     # Yellow
    "hand_main": (80, 190, 255, 255),    # Sky blue
    "hand_off": (130, 140, 255, 255),    # Periwinkle
    "hand_reload": (200, 130, 255, 255), # Lavender
    "optic": (255, 80, 220, 255),        # Magenta
    "underbarrel": (0, 220, 160, 255),   # Mint
    "side": (255, 120, 150, 255),        # Coral pink
    "charm": (255, 210, 160, 255),       # Peach
    "receiver": (220, 225, 235, 180),    # Light slate
}


def _load_font(size: int = 13, cjk: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        ["C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simhei.ttf", "C:/Windows/Fonts/arial.ttf"]
        if cjk
        else ["C:/Windows/Fonts/consola.ttf", "C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/msyh.ttc"]
    )
    for fp in candidates:
        if Path(fp).is_file():
            try:
                return ImageFont.truetype(fp, size)
            except Exception:
                continue
    return ImageFont.load_default()


FONT_SM = _load_font(11)
FONT_MD = _load_font(13)
FONT_HDR = _load_font(15, cjk=True)
FONT_TAG = _load_font(12, cjk=False)


def _draw_checkerboard(w: int, h: int, cell: int = 16) -> Image.Image:
    im = Image.new("RGBA", (w, h), (42, 47, 58, 255))
    draw = ImageDraw.Draw(im)
    c2 = (52, 58, 71, 255)
    for y in range(0, h, cell):
        for x in range(0, w, cell):
            if ((x // cell) + (y // cell)) % 2 == 1:
                draw.rectangle([x, y, min(x + cell - 1, w - 1), min(y + cell - 1, h - 1)], fill=c2)
    return im


def _snap_down(v: float, step: int) -> int:
    return int(math.floor(v / step) * step)


def _snap_up(v: float, step: int) -> int:
    return int(math.ceil(v / step) * step)


def _compute_canvas_spec(rec: dict, extra_pts: list[tuple[float, float]] | None = None,
                         min_plot_w: int = 760, max_scale: float = 4.0) -> dict:
    bb = rec["asset"]["contentBboxFlash"]
    xs = [bb["xMin"], bb["xMax"], 0.0]
    ys = [bb["yMin"], bb["yMax"], 0.0]
    for m in rec.get("existingMarkers", {}).values():
        xs.append(float(m["x"]))
        ys.append(float(m["y"]))
    if extra_pts:
        for px, py in extra_pts:
            xs.append(px)
            ys.append(py)

    span_x = max(xs) - min(xs)
    major = 20 if span_x <= 360 else 40
    minor = 10 if major == 20 else 20
    pad = major * 1.5
    x_min = _snap_down(min(xs) - pad, major)
    x_max = _snap_up(max(xs) + pad, major)
    y_min = _snap_down(min(ys) - pad, major)
    y_max = _snap_up(max(ys) + pad, major)

    flash_w = max(40.0, float(x_max - x_min))
    flash_h = max(40.0, float(y_max - y_min))

    # Choose crisp integer/half-integer scale so compact pistols are enlarged cleanly
    target_scale = max(2.0, min(max_scale, min_plot_w / flash_w))
    scale = round(target_scale * 2.0) / 2.0
    # Cap huge canvas width at ~1400px so PNGs stay snappy for multimodal vision
    if flash_w * scale > 1320:
        scale = max(1.0, round((1320.0 / flash_w) * 4.0) / 4.0)

    plot_w = int(round(flash_w * scale))
    plot_h = int(round(flash_h * scale))
    return {
        "xMin": x_min,
        "xMax": x_max,
        "yMin": y_min,
        "yMax": y_max,
        "major": major,
        "minor": minor,
        "scale": scale,
        "plotW": plot_w,
        "plotH": plot_h,
        "marginL": 52,
        "marginR": 52,
        "marginT": 62,  # header + top ticks
        "marginB": 48,  # bottom ticks + legend
    }


def _build_base_canvas(rec: dict, spec: dict, header_extra: str = "", faint_grid: bool = False) -> tuple[Image.Image, Any]:
    ml, mr, mt, mb = spec["marginL"], spec["marginR"], spec["marginT"], spec["marginB"]
    pw, ph = spec["plotW"], spec["plotH"]
    W, H = ml + pw + mr, mt + ph + mb
    scale = spec["scale"]
    x_min, x_max, y_min, y_max = spec["xMin"], spec["xMax"], spec["yMin"], spec["yMax"]

    def f2p(fx: float, fy: float) -> tuple[float, float]:
        return (ml + (fx - x_min) * scale, mt + (fy - y_min) * scale)

    canvas = Image.new("RGBA", (W, H), (22, 26, 33, 255))
    plot_bg = _draw_checkerboard(pw, ph, cell=16)
    canvas.paste(plot_bg, (ml, mt))

    # Draw grid BEFORE compositing gun so lines don't obscure art, then subtle alpha grid OVER edges
    grid_overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(grid_overlay)

    minor_col = (255, 255, 255, 18 if faint_grid else 28)
    major_col = (255, 255, 255, 38 if faint_grid else 68)
    axis_col = (0, 220, 255, 110 if faint_grid else 160)

    for fx in range(x_min, x_max + 1, spec["minor"]):
        px, _ = f2p(fx, y_min)
        col = axis_col if fx == 0 else (major_col if fx % spec["major"] == 0 else minor_col)
        width = 2 if fx == 0 else 1
        gdraw.line([(px, mt), (px, mt + ph)], fill=col, width=width)
    for fy in range(y_min, y_max + 1, spec["minor"]):
        _, py = f2p(x_min, fy)
        col = axis_col if fy == 0 else (major_col if fy % spec["major"] == 0 else minor_col)
        width = 2 if fy == 0 else 1
        gdraw.line([(ml, py), (ml + pw, py)], fill=col, width=width)

    canvas = Image.alpha_composite(canvas, grid_overlay)

    # Paste gun PNG aligned accurately by originX/Y and zoom
    asset = rec["asset"]
    gun_img = Image.open(ROOT / asset["pngUri"]).convert("RGBA")
    src_zoom = float(asset["zoom"])
    ox, oy = float(asset["originX"]), float(asset["originY"])
    ratio = scale / src_zoom
    new_w = max(1, int(round(gun_img.width * ratio)))
    new_h = max(1, int(round(gun_img.height * ratio)))
    if abs(ratio - 1.0) > 1e-3:
        gun_img = gun_img.resize((new_w, new_h), Image.Resampling.LANCZOS)

    # Top-left of PNG in Flash coords is (-ox/src_zoom, -oy/src_zoom)
    gx, gy = f2p(-ox / src_zoom, -oy / src_zoom)
    gun_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gun_layer.paste(gun_img, (int(round(gx)), int(round(gy))), gun_img)
    canvas = Image.alpha_composite(canvas, gun_layer)

    # Subtle front grid lines over gun (very faint so exact coordinate reading works even on dark steel)
    if not faint_grid:
        front_grid = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        fg = ImageDraw.Draw(front_grid)
        for fx in range(x_min, x_max + 1, spec["major"]):
            px, _ = f2p(fx, y_min)
            fg.line([(px, mt), (px, mt + ph)], fill=(255, 255, 255, 24), width=1)
        for fy in range(y_min, y_max + 1, spec["major"]):
            _, py = f2p(x_min, fy)
            fg.line([(ml, py), (ml + pw, py)], fill=(255, 255, 255, 24), width=1)
        canvas = Image.alpha_composite(canvas, front_grid)

    draw = ImageDraw.Draw(canvas)
    # Border around plot
    draw.rectangle([ml, mt, ml + pw, mt + ph], outline=(110, 125, 150, 255), width=1)

    # Numeric tick labels on ALL FOUR edges
    for fx in range(x_min, x_max + 1, spec["major"]):
        px, _ = f2p(fx, y_min)
        lbl = str(fx)
        tcol = (0, 235, 255, 255) if fx == 0 else (200, 210, 225, 255)
        draw.line([(px, mt - 4), (px, mt)], fill=tcol, width=1)
        draw.line([(px, mt + ph), (px, mt + ph + 4)], fill=tcol, width=1)
        draw.text((px - 10, mt - 18), lbl, fill=tcol, font=FONT_SM)
        draw.text((px - 10, mt + ph + 6), lbl, fill=tcol, font=FONT_SM)

    for fy in range(y_min, y_max + 1, spec["major"]):
        _, py = f2p(x_min, fy)
        lbl = str(fy)
        tcol = (0, 235, 255, 255) if fy == 0 else (200, 210, 225, 255)
        draw.line([(ml - 4, py), (ml, py)], fill=tcol, width=1)
        draw.line([(ml + pw, py), (ml + pw + 4, py)], fill=tcol, width=1)
        draw.text((6, py - 6), lbl, fill=tcol, font=FONT_SM)
        draw.text((ml + pw + 7, py - 6), lbl, fill=tcol, font=FONT_SM)

    # Top Header
    gf = rec["gameplayFlags"]
    tags_s = ",".join(gf.get("inherentTags", [])) or "-"
    hdr = f"{rec['dressupId']} | {rec['primaryItem']} ({rec['weaponType']}) | reload={gf['reloadType']} cap={gf['capacity']} | tags={tags_s}"
    if header_extra:
        hdr += f" | {header_extra}"
    draw.text((10, 8), hdr, fill=(240, 245, 255, 255), font=FONT_HDR)

    # Origin (0,0) crosshair
    ox_p, oy_p = f2p(0.0, 0.0)
    r = 8
    draw.line([(ox_p - r, oy_p), (ox_p + r, oy_p)], fill=COLORS["origin"], width=2)
    draw.line([(ox_p, oy_p - r), (ox_p, oy_p + r)], fill=COLORS["origin"], width=2)
    draw.ellipse([ox_p - 4, oy_p - 4, ox_p + 4, oy_p + 4], outline=COLORS["origin"], width=2)

    return canvas, f2p


def _draw_diamond(draw: ImageDraw.ImageDraw, x: float, y: float, r: int, color: tuple, width: int = 2) -> None:
    pts = [(x, y - r), (x + r, y), (x, y + r), (x - r, y)]
    draw.polygon(pts, outline=color, width=width)


def _draw_arrow(draw: ImageDraw.ImageDraw, x: float, y: float, angle_deg: float, length: float, color: tuple, width: int = 3) -> None:
    rad = math.radians(angle_deg)
    ex = x + math.cos(rad) * length
    ey = y + math.sin(rad) * length
    draw.line([(x, y), (ex, ey)], fill=color, width=width)
    # Arrowhead
    hl = 8
    for off in (150, -150):
        ar = math.radians(angle_deg + off)
        draw.line([(ex, ey), (ex + math.cos(ar) * hl, ey + math.sin(ar) * hl)], fill=color, width=width)


def _draw_tag(draw: ImageDraw.ImageDraw, x: float, y: float, text: str, bg: tuple, fg: tuple = (15, 18, 22, 255)) -> None:
    bbox = draw.textbbox((0, 0), text, font=FONT_TAG)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    pad = 2
    draw.rectangle([x - pad, y - pad, x + tw + pad, y + th + pad], fill=bg)
    draw.text((x, y - 1), text, fill=fg, font=FONT_TAG)


def render_grid(rec: dict, out_png: Path) -> None:
    """Render Stage 0 calibrated coordinate grid PNG with SWF ground-truth markers."""
    spec = _compute_canvas_spec(rec)
    canvas, f2p = _build_base_canvas(rec, spec, header_extra=f"tier={rec['svgAudit']['tier']} frames={rec['asset']['frameCount']}")
    draw = ImageDraw.Draw(canvas)

    # Plot SWF ground-truth markers
    for nm, mk in rec.get("existingMarkers", {}).items():
        mx, my = float(mk["x"]), float(mk["y"])
        px, py = f2p(mx, my)
        if nm.startswith("枪口位置"):
            _draw_diamond(draw, px, py, 9, COLORS["muzzle"], width=3)
            draw.ellipse([px - 2, py - 2, px + 2, py + 2], fill=COLORS["muzzle"])
            tag = f"{'MZ' if nm == '枪口位置' else nm}({mx:g},{my:g})"
            _draw_tag(draw, min(canvas.width - 130, px + 10), max(spec["marginT"] + 2, py - 18), tag, COLORS["muzzle"], (255, 255, 255, 255))
        elif nm == "弹匣":
            draw.rectangle([px - 6, py - 6, px + 6, py + 6], outline=COLORS["magazine"], width=2)
            _draw_tag(draw, px + 8, py + 6, f"SWF_MAG({mx:g},{my:g})", COLORS["magazine"])
        else:
            draw.rectangle([px - 5, py - 5, px + 5, py + 5], outline=COLORS["charging"], width=2)
            _draw_tag(draw, px + 8, py - 14, f"{nm}({mx:g},{my:g})", COLORS["charging"])

    # Footer legend
    fy = canvas.height - 20
    draw.text((10, fy), "Units: Flash dressup local px (+X right, +Y down) | Cyan + = Origin (0,0) | Red <> = SWF Muzzle Fiducial",
              fill=(180, 195, 215, 255), font=FONT_SM)

    out_png.parent.mkdir(parents=True, exist_ok=True)
    canvas.convert("RGB").save(out_png, optimize=True)


def render_overlay(rec: dict, ann: dict, out_png: Path, zoom_png: Path | None = None, badge: str = "") -> None:
    """Render Stage 2/3 render-back overlay + optional 2x receiver zoom crop."""
    anc = ann["anchors"]
    extra_pts: list[tuple[float, float]] = []

    def _collect(pt: dict | None):
        if isinstance(pt, dict) and "x" in pt and "y" in pt:
            extra_pts.append((float(pt["x"]), float(pt["y"])))

    _collect(anc.get("muzzle"))
    _collect(anc.get("ejectionPort"))
    _collect(anc.get("chargingHandle"))
    mag = anc.get("magazine") or {}
    _collect(mag.get("wellCenter"))
    _collect(mag.get("topSeat"))
    _collect(mag.get("bottomTip"))
    hands = anc.get("hands") or {}
    _collect(hands.get("mainHandGrip"))
    _collect(hands.get("offHandSupport"))
    _collect(hands.get("reloadHandTarget"))
    for sock in (anc.get("modSockets") or {}).values():
        if isinstance(sock, dict) and sock.get("supported"):
            _collect(sock.get("mountPoint"))

    spec = _compute_canvas_spec(rec, extra_pts=extra_pts)
    cls = ann["classification"]
    hdr_extra = f"{cls['feedMechanism']} | {cls['reloadFamilyId']} | conf={ann.get('confidence', '?')}"
    if badge:
        hdr_extra += f" | {badge}"

    canvas, f2p = _build_base_canvas(rec, spec, header_extra=hdr_extra, faint_grid=True)
    draw = ImageDraw.Draw(canvas)

    # 1. Receiver bbox (dashed/subtle outline)
    rbb = anc.get("receiverBbox")
    if rbb:
        p1 = f2p(rbb["xMin"], rbb["yMin"])
        p2 = f2p(rbb["xMax"], rbb["yMax"])
        draw.rectangle([p1[0], p1[1], p2[0], p2[1]], outline=COLORS["receiver"], width=1)

    # 2. Magazine bbox, wellCenter, topSeat, bottomTip, insert vector
    if mag:
        mbb = mag.get("magBbox")
        if mbb:
            p1 = f2p(mbb["xMin"], mbb["yMin"])
            p2 = f2p(mbb["xMax"], mbb["yMax"])
            draw.rectangle([p1[0], p1[1], p2[0], p2[1]], outline=COLORS["magazine"], width=2)
        wc = mag.get("wellCenter")
        ts = mag.get("topSeat")
        bt = mag.get("bottomTip")
        if ts and bt:
            draw.line([f2p(ts["x"], ts["y"]), f2p(bt["x"], bt["y"])], fill=COLORS["magazine"], width=2)
        if wc:
            px, py = f2p(wc["x"], wc["y"])
            draw.ellipse([px - 5, py - 5, px + 5, py + 5], fill=COLORS["magazine"], outline=(0, 0, 0, 255))
            _draw_arrow(draw, px, py, float(mag.get("insertDirDeg", -90)), 26, COLORS["magazine"], width=2)
            _draw_tag(draw, px + 7, py + 6, f"MAG({wc['x']:g},{wc['y']:g})", COLORS["magazine"])

    # 3. Ejection port + eject arrow
    ep = anc.get("ejectionPort")
    if ep and cls.get("hasShellEjection", True):
        px, py = f2p(ep["x"], ep["y"])
        draw.ellipse([px - 6, py - 6, px + 6, py + 6], fill=COLORS["ejection"], outline=(0, 0, 0, 255))
        _draw_arrow(draw, px, py, float(ep.get("ejectDirDeg", -60)), 34, COLORS["ejection"], width=3)
        _draw_tag(draw, px + 8, py - 20, f"EP({ep['x']:g},{ep['y']:g})", COLORS["ejection"])

    # 4. Charging handle + pull arrow
    ch = anc.get("chargingHandle")
    if ch:
        px, py = f2p(ch["x"], ch["y"])
        pts = [(px, py - 6), (px + 6, py + 5), (px - 6, py + 5)]
        draw.polygon(pts, fill=COLORS["charging"], outline=(0, 0, 0, 255))
        _draw_arrow(draw, px, py, float(ch.get("pullDirDeg", 180)), max(16, float(ch.get("pullTravelPx", 12)) * spec["scale"] * 0.6), COLORS["charging"], width=2)
        _draw_tag(draw, px - 28, py - 20, f"CH({ch['x']:g},{ch['y']:g})", COLORS["charging"])

    # 5. Hands (H1 main, H2 off, HR reload)
    for key, col, lbl, dy in [
        ("mainHandGrip", COLORS["hand_main"], "H1", 12),
        ("offHandSupport", COLORS["hand_off"], "H2", 12),
        ("reloadHandTarget", COLORS["hand_reload"], "HR", -18),
    ]:
        h = hands.get(key)
        if h and (key != "offHandSupport" or h.get("role") != "none"):
            px, py = f2p(h["x"], h["y"])
            draw.ellipse([px - 6, py - 6, px + 6, py + 6], outline=col, width=3)
            _draw_tag(draw, px - 14, py + dy, f"{lbl}({h['x']:g},{h['y']:g})", col)

    # 6. Mod sockets
    socks = anc.get("modSockets") or {}
    opt = socks.get("opticRail") or {}
    if opt.get("supported"):
        span = opt.get("railSpan")
        if span:
            draw.line([f2p(span["x1"], span["y1"]), f2p(span["x2"], span["y2"])], fill=COLORS["optic"], width=3)
        mp = opt["mountPoint"]
        px, py = f2p(mp["x"], mp["y"])
        _draw_diamond(draw, px, py, 6, COLORS["optic"], width=2)
        _draw_tag(draw, px - 18, py - 20, f"OPT({mp['x']:g},{mp['y']:g})", COLORS["optic"], (255, 255, 255, 255))

    ub = socks.get("underbarrelRail") or {}
    if ub.get("supported"):
        span = ub.get("railSpan")
        if span:
            draw.line([f2p(span["x1"], span["y1"]), f2p(span["x2"], span["y2"])], fill=COLORS["underbarrel"], width=3)
        mp = ub["mountPoint"]
        px, py = f2p(mp["x"], mp["y"])
        _draw_diamond(draw, px, py, 6, COLORS["underbarrel"], width=2)
        _draw_tag(draw, px - 14, py + 10, f"UB({mp['x']:g},{mp['y']:g})", COLORS["underbarrel"])

    sd = socks.get("sideRail") or {}
    if sd.get("supported"):
        mp = sd["mountPoint"]
        px, py = f2p(mp["x"], mp["y"])
        _draw_diamond(draw, px, py, 5, COLORS["side"], width=2)
        _draw_arrow(draw, px, py, float(sd.get("emitDirDeg", 0)), 22, COLORS["side"], width=2)
        _draw_tag(draw, px + 6, py - 14, "SIDE", COLORS["side"])

    chm = socks.get("charm") or {}
    if chm.get("supported"):
        mp = chm["mountPoint"]
        px, py = f2p(mp["x"], mp["y"])
        draw.ellipse([px - 4, py - 4, px + 4, py + 4], outline=COLORS["charm"], width=2)
        _draw_tag(draw, px - 16, py + 7, "CHM", COLORS["charm"])

    # 7. Muzzle (drawn last so it's unmistakable)
    mz = anc.get("muzzle")
    if mz:
        px, py = f2p(mz["x"], mz["y"])
        _draw_diamond(draw, px, py, 8, COLORS["muzzle"], width=3)
        _draw_arrow(draw, px, py, float(mz.get("angleDeg", 0)), 24, COLORS["muzzle"], width=2)
        _draw_tag(draw, min(canvas.width - 115, px + 8), py - 18, f"MZ({mz['x']:g},{mz['y']:g})", COLORS["muzzle"], (255, 255, 255, 255))
        if mz.get("swfMarkerMisaligned") and mz.get("visualTip"):
            vx, vy = f2p(mz["visualTip"]["x"], mz["visualTip"]["y"])
            draw.ellipse([vx - 5, vy - 5, vx + 5, vy + 5], outline=(255, 255, 255, 255), width=2)
            _draw_tag(draw, vx + 6, vy + 6, "VIS_TIP", (255, 255, 255, 255))

    # Footer legend
    fy = canvas.height - 20
    draw.text(
        (10, fy),
        "RED=Muzzle | ORG=Ejection+Dir | GRN=Mag+Box+Dir | YEL=Charge | BLU=H1/H2/HR | MAG=Optic | MNT=Underbarrel | PNK=Side",
        fill=(195, 208, 225, 255),
        font=FONT_SM,
    )

    out_png.parent.mkdir(parents=True, exist_ok=True)
    rgb = canvas.convert("RGB")
    rgb.save(out_png, optimize=True)

    # Optional zoomed crop centered on receiver / mag / ejection port
    if zoom_png is not None:
        focus_xs, focus_ys = [], []
        if rbb:
            focus_xs.extend([rbb["xMin"], rbb["xMax"]])
            focus_ys.extend([rbb["yMin"], rbb["yMax"]])
        for pt in [ep, ch, mag.get("wellCenter"), mag.get("topSeat"), mag.get("bottomTip")]:
            if pt and "x" in pt:
                focus_xs.append(float(pt["x"]))
                focus_ys.append(float(pt["y"]))
        if focus_xs:
            p_x1, p_y1 = f2p(min(focus_xs) - 25, min(focus_ys) - 25)
            p_x2, p_y2 = f2p(max(focus_xs) + 25, max(focus_ys) + 25)
            cx1 = max(0, int(p_x1))
            cy1 = max(spec["marginT"] - 20, int(p_y1))
            cx2 = min(rgb.width, int(p_x2))
            cy2 = min(rgb.height - 22, int(p_y2))
            if cx2 - cx1 >= 40 and cy2 - cy1 >= 40:
                crop = rgb.crop((cx1, cy1, cx2, cy2))
                zoomed = crop.resize((crop.width * 2, crop.height * 2), Image.Resampling.LANCZOS)
                zoom_png.parent.mkdir(parents=True, exist_ok=True)
                zoomed.save(zoom_png, optimize=True)


def render_contact_sheet(image_paths: list[Path], out_png: Path, cols: int = 3, tile_w: int = 560) -> None:
    """Stitch multiple overlay PNGs into a clean multi-column contact sheet."""
    imgs = [Image.open(p).convert("RGB") for p in image_paths if p.is_file()]
    if not imgs:
        return
    resized = []
    for im in imgs:
        th = max(1, int(round(im.height * (tile_w / im.width))))
        resized.append(im.resize((tile_w, th), Image.Resampling.LANCZOS))
    rows = math.ceil(len(resized) / cols)
    row_heights = []
    for r in range(rows):
        row_imgs = resized[r * cols : (r + 1) * cols]
        row_heights.append(max(im.height for im in row_imgs))
    pad = 12
    total_w = cols * tile_w + (cols + 1) * pad
    total_h = sum(row_heights) + (rows + 1) * pad
    sheet = Image.new("RGB", (total_w, total_h), (18, 21, 28))
    y = pad
    for r in range(rows):
        x = pad
        for im in resized[r * cols : (r + 1) * cols]:
            sheet.paste(im, (x, y))
            x += tile_w + pad
        y += row_heights[r] + pad
    out_png.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_png, optimize=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Render Stage 0 calibrated grids for inventory dressups.")
    parser.add_argument("--inventory", type=Path, default=OUT_ROOT / "inventory.json")
    parser.add_argument("--only", nargs="*", help="Optional subset of dressupIds")
    args = parser.parse_args()

    inv = json.loads(args.inventory.read_text(encoding="utf-8"))
    dressups = inv["dressups"]
    targets = args.only if args.only else sorted(dressups.keys())
    packets_dir = args.inventory.parent / "packets"

    rendered = 0
    for did in targets:
        rec = dressups[did]
        out_png = packets_dir / rec["slug"] / "grid.png"
        render_grid(rec, out_png)
        rendered += 1
    print(f"Rendered {rendered} calibrated grid PNGs under {packets_dir}")


if __name__ == "__main__":
    main()
