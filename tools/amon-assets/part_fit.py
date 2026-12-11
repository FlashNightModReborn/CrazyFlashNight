"""Compare a donor XFL symbol with its replacement and report fit metrics.

Renders both symbols (recursively, masks skipped) in the same local coordinate
space, optionally excluding decorative fill colors from the replacement, then
reports bbox/area/centroid ratios and writes an overlay image.

Exit code 0 when the chosen axis ratio is within tolerance and the centroid
offset is small; 1 otherwise.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image, ImageDraw

NS = '{http://ns.adobe.com/xfl/2008/}'
NUM = re.compile(r'[-+]?(?:\d*\.\d+|\d+\.?\d*(?:[eE][-+]?\d+)?)')
SCALE = 2.0
PAD_UNITS = 12


def parse_edge(s: str):
    polys, cur = [], []
    for part in re.split(r'(?=[!|[])', s):
        part = part.strip()
        if not part:
            continue
        if part[0] == '!':
            if cur:
                polys.append(cur)
            n = [float(x) for x in NUM.findall(part[1:])]
            cur = [(n[0], n[1])]
        elif part[0] == '|':
            n = [float(x) for x in NUM.findall(part[1:])]
            cur.append((n[0], n[1]))
        elif part[0] == '[':
            n = [float(x) for x in NUM.findall(part[1:])]
            p0 = cur[-1]
            q = (n[0], n[1])
            p3 = (n[2], n[3])
            for k in range(1, 9):
                t = k / 8
                u = 1 - t
                cur.append((u * u * p0[0] + 2 * u * t * q[0] + t * t * p3[0],
                            u * u * p0[1] + 2 * u * t * q[1] + t * t * p3[1]))
    if cur:
        polys.append(cur)
    return polys


def library_of(path: Path) -> Path:
    path = path.parent
    while path.name != 'LIBRARY' and path.parent != path:
        path = path.parent
    return path


def collect(xml_path: Path, matrix=(1, 0, 0, 1, 0, 0), out=None, depth=0):
    if out is None:
        out = []
    if depth > 8:
        return out
    root = ET.parse(xml_path).getroot()
    for layer in root.iter(NS + 'DOMLayer'):
        if layer.get('layerType') == 'mask':
            continue
        for shape in layer.iter(NS + 'DOMShape'):
            fills = {}
            for f in shape.iter(NS + 'FillStyle'):
                idx = f.get('index')
                col = None
                for c in f.iter():
                    if c.tag == NS + 'SolidColor':
                        col = c.get('color')
                        break
                    if c.tag == NS + 'GradientEntry' and col is None:
                        col = c.get('color')
                fills[idx] = col
            for edge in shape.iter(NS + 'Edge'):
                fs = edge.get('fillStyle0') or edge.get('fillStyle1')
                col = fills.get(fs)
                if not col:
                    continue
                for poly in parse_edge(edge.get('edges', '')):
                    pts = [((x / 20.0) * matrix[0] + (y / 20.0) * matrix[2] + matrix[4],
                            (x / 20.0) * matrix[1] + (y / 20.0) * matrix[3] + matrix[5])
                           for x, y in poly]
                    out.append((col, pts))
        for inst in layer.iter(NS + 'DOMSymbolInstance'):
            ref = inst.get('libraryItemName')
            mat = inst.find('.//' + NS + 'Matrix')
            m = (1, 0, 0, 1, 0, 0)
            if mat is not None:
                m = tuple(float(mat.get(k, 0)) for k in ('a', 'b', 'c', 'd', 'tx', 'ty'))
            a, b, c, d, tx, ty = m
            composed = (matrix[0] * a + matrix[2] * b, matrix[1] * a + matrix[3] * b,
                        matrix[0] * c + matrix[2] * d, matrix[1] * c + matrix[3] * d,
                        matrix[0] * tx + matrix[2] * ty + matrix[4],
                        matrix[1] * tx + matrix[3] * ty + matrix[5])
            target = library_of(xml_path) / (ref + '.xml')
            if target.exists():
                collect(target, composed, out, depth + 1)
    return out


def bounds(items):
    xs = [p[0] for _, poly in items for p in poly]
    ys = [p[1] for _, poly in items for p in poly]
    return min(xs), min(ys), max(xs), max(ys)


def raster(items, origin, shape, exclude=frozenset()):
    im = Image.new('L', (shape[1], shape[0]), 0)
    d = ImageDraw.Draw(im)
    for col, poly in items:
        if col in exclude:
            continue
        pts = [((x - origin[0]) * SCALE, (y - origin[1]) * SCALE) for x, y in poly]
        if len(pts) >= 3:
            d.polygon(pts, fill=255)
    return im


def stats(mask, origin=(0.0, 0.0)):
    import numpy as np
    a = np.array(mask) > 0
    ys, xs = np.where(a)
    if len(xs) == 0:
        return None
    x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    return {
        'bbox_units': [round(x0 / SCALE + origin[0], 2), round(y0 / SCALE + origin[1], 2),
                       round(x1 / SCALE + origin[0], 2), round(y1 / SCALE + origin[1], 2)],
        'width': round((x1 - x0) / SCALE, 2),
        'height': round((y1 - y0) / SCALE, 2),
        'area': round(float(a.sum()) / (SCALE * SCALE), 1),
        'centroid': [round(xs.mean() / SCALE + origin[0], 2),
                     round(ys.mean() / SCALE + origin[1], 2)],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--donor', required=True)
    ap.add_argument('--repl', required=True)
    ap.add_argument('--exclude', default='', help='comma-separated #RRGGBB fills skipped in replacement')
    ap.add_argument('--axis', choices=('width', 'height', 'area'), default='width')
    ap.add_argument('--tolerance', type=float, default=0.12)
    ap.add_argument('--no-centroid-gate', action='store_true',
                    help='pivot-anchored parts: check size only, position is fixed by the pivot')
    ap.add_argument('--out-dir', default='tmp/amon-src/part-fit')
    ap.add_argument('--name', default='part')
    args = ap.parse_args()

    donor_path = Path(args.donor)
    repl_path = Path(args.repl)
    donor = collect(donor_path)
    repl = collect(repl_path)
    if not donor or not repl:
        raise SystemExit('empty donor or replacement art')
    exclude = {c.strip().upper() for c in args.exclude.split(',') if c.strip()}

    dx0, dy0, dx1, dy1 = bounds(donor)
    rx0, ry0, rx1, ry1 = bounds(repl)
    ox = min(dx0, rx0) - PAD_UNITS
    oy = min(dy0, ry0) - PAD_UNITS
    w = max(dx1, rx1) + PAD_UNITS - ox
    h = max(dy1, ry1) + PAD_UNITS - oy
    shape = (int(h * SCALE) + 2, int(w * SCALE) + 2)
    origin = (ox, oy)

    dm = raster(donor, origin, shape)
    rm = raster(repl, origin, shape, exclude)
    ds, rs = stats(dm, origin), stats(rm, origin)
    if not ds or not rs:
        raise SystemExit('empty raster')

    axis = args.axis
    if axis == 'area':
        ratio = (ds['area'] / rs['area']) ** 0.5
    else:
        ratio = ds[axis] / rs[axis]
    centroid_delta = [round(ds['centroid'][0] - rs['centroid'][0], 2),
                      round(ds['centroid'][1] - rs['centroid'][1], 2)]
    centroid_ok = (args.no_centroid_gate or
                   abs(centroid_delta[0]) <= ds[axis] * 0.05)
    ok = abs(ratio - 1) <= args.tolerance and centroid_ok

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    overlay = Image.new('RGB', (shape[1], shape[0]), (24, 24, 24))
    d = ImageDraw.Draw(overlay)
    d.bitmap((0, 0), Image.eval(dm, lambda v: v // 3), fill=(220, 60, 60))
    d.bitmap((0, 0), Image.eval(rm, lambda v: v // 3), fill=(60, 180, 220))
    import numpy as np
    inter = (np.array(dm) > 0) & (np.array(rm) > 0)
    mask = Image.fromarray((inter * 255).astype('uint8'))
    d.bitmap((0, 0), Image.eval(mask, lambda v: v // 2), fill=(240, 220, 80))
    overlay.save(out_dir / f'{args.name}-overlay.png')

    report = {
        'donor': str(donor_path), 'replacement': str(repl_path),
        'excluded': sorted(exclude), 'axis': axis, 'tolerance': args.tolerance,
        'donor': ds, 'replacement': rs,
        'ratio': round(ratio, 3), 'suggested_scale': round(ratio, 3),
        'centroid_delta': centroid_delta, 'pass': bool(ok),
        'overlay': str(out_dir / f'{args.name}-overlay.png'),
    }
    print(json.dumps(report, ensure_ascii=False, indent=1))
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
