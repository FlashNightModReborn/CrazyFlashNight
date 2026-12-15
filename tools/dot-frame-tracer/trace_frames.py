# -*- coding: utf-8 -*-
"""点阵/参考图逐帧描矢量（v3 定型，2026-12-15）。

输入：slice_sheet.py 切出来的 <prefix>-cNN.png（RGBA，alpha=前景，RGB 仍带浅底混色）
输出：<stem>.svg + <stem>-flat.png（1024 尺度量化图，便于对照）

关键点（每条都踩过）：
  1. vtracer `filter_speckle=4`，绝不能回到 18：18 会把 1024 尺度下的小色块删光
     （234 paths/72KB vs 2445 paths/236KB，脸、鳞、爪全没了）。
  2. 轮廓 1px 抗锯齿混了浅底颜色：只对最外一圈（band）按亮度估覆盖率反混合
     （a<0.30 丢弃，bg+（c-bg)/a），内部米色翼膜等浅色主体一律不动。
  3. 透明区 RGB 用最近前景色填充后再 LANCZOS，避免把底色拉进轮廓。
  4. 共用色板（MEDIANCUT + 强制近黑/近白 + 灰阶三档 + 冷色强调），
     再对每帧离色板远的成片颜色补最多 6 个帧内强调色（只出现在 c05 的亮黄火焰靠它）。
  5. 放大 4 倍 + UnsharpMask(3,90,0) 只锐 RGB；polygon 模式体积是多边形的 spline 1/3.6。
"""
import glob
import os
import re
import sys

import cv2
import numpy as np
import vtracer
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
UP = int(os.environ.get('TRACE_UP', '4'))
SHARP_R, SHARP_P = 3, 90
DARK = '#221410'
LIGHT = '#FDF8EC'
SPEC = dict(filter_speckle=int(os.environ.get('TRACE_SPECKLE', '4')),
            layer_difference=1,
            corner_threshold=int(os.environ.get('TRACE_CORNER', '45')),
            length_threshold=float(os.environ.get('TRACE_LENGTH', '4')),
            splice_threshold=int(os.environ.get('TRACE_SPLICE', '35')),
            max_iterations=10)


def collect(indir, prefix):
    out = []
    for f in sorted(glob.glob(os.path.join(indir, prefix + '-c*.png'))):
        if re.fullmatch(r'c\d+', os.path.basename(f)[len(prefix) + 1:-4]):
            out.append(f)
    return out


def lum(p):
    return 0.299 * p[..., 0] + 0.587 * p[..., 1] + 0.114 * p[..., 2]


def defringe(im):
    """RGBA(二进制 alpha, RGB 仍混着浅底) → (去混色 RGB, 新 alpha)。

    只动轮廓最外一圈（band），内部像素一律原样——米色翼膜等浅色主体不是混色像素！"""
    a = np.array(im).astype(np.float32)
    mask = a[:, :, 3] > 0
    if not mask.any():
        return a[:, :, :3], mask
    bg = np.median(a[~mask][:, :3], axis=0) if (~mask).any() else np.array([236, 233, 228], np.float32)
    rgb = a[:, :, :3]
    dist = np.sqrt(((rgb - bg) ** 2).sum(axis=2))
    Lb = float(lum(bg))
    k = np.ones((3, 3), np.uint8)
    er = cv2.erode(mask.astype(np.uint8), k).astype(bool)
    band = mask & ~er
    out = rgb.copy()
    if band.any():
        # 该圈里每个像素，用 5x5 邻域里最深的前景亮度当描边参考亮度
        dark = cv2.erode(np.where(mask, lum(rgb), 255.0).astype(np.float32),
                         np.ones((5, 5), np.uint8))
        Lf = np.minimum(dark, Lb - 30.0)
        Lp = lum(rgb)
        cov = np.clip((Lb - Lp) / np.maximum(Lb - Lf, 1.0), 0.0, 1.0)
        ok = band & (cov >= 0.30) & (dist > 45)
        c = np.maximum(cov, 0.30)[..., None]
        out[ok] = np.clip(bg + (rgb[ok] - bg) / c[ok], 0, 255)
        newmask = (mask & ~band) | ok
    else:
        newmask = mask
    return out, newmask


def bleed(img, mask):
    """透明区 RGB 填最近前景色：不让 LANCZOS 把底色拉进轮廓。"""
    m = mask.astype(np.uint8)
    if m.all() or not m.any():
        return img
    inv = (1 - m).astype(np.uint8)
    dist, labels = cv2.distanceTransformWithLabels(inv, cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    # labels 给的是最近零像素的标签（零像素=前景 mask），建立标签→颜色表
    ys, xs = np.where(mask)
    lut = np.zeros((labels.max() + 1, 3), np.float32)
    lut[labels[ys, xs]] = img[ys, xs]
    return lut[labels]


def upscale(im):
    rgb, mask = defringe(im)
    rgb = bleed(rgb, mask)
    U = UP
    H, W = mask.shape
    rgb_big = Image.fromarray(rgb.astype(np.uint8), 'RGB').resize((W * U, H * U), Image.LANCZOS)
    rgb_big = rgb_big.filter(ImageFilter.UnsharpMask(radius=SHARP_R, percent=SHARP_P, threshold=0))
    a_big = np.array(Image.fromarray((mask * 255).astype(np.uint8), 'L').resize((W * U, H * U), Image.LANCZOS))
    return np.array(rgb_big), a_big


def gray_accent(files, bands=(60, 110, 160), tol=40, min_px=200):
    px = []
    for f in files:
        rgb, mask = defringe(Image.open(f).convert('RGBA'))
        p3 = rgb[mask].astype(int)
        if not len(p3):
            continue
        mx = p3.max(axis=1); mn = p3.min(axis=1)
        sat = (mx - mn) * 100 / np.maximum(mx, 1)
        px.append(p3[sat < 14])
    if not px:
        return []
    allp = np.concatenate(px, axis=0)
    if len(allp) < min_px:
        return []
    l = lum(allp)
    out = []
    for b in bands:
        sel = allp[np.abs(l - b) < tol]
        if len(sel) >= min_px // 3:
            med = np.median(sel, axis=0).astype(int)
            out.append('#%02X%02X%02X' % tuple(med))
    return out


def cool_accent(files, min_px=40):
    acc = []
    for f in files:
        rgb, mask = defringe(Image.open(f).convert('RGBA'))
        px = rgb[mask].astype(int)
        if not len(px):
            continue
        b = px[:, 2]; r = px[:, 0]; g = px[:, 1]
        cool = px[(b - r > 30) & (b - g > 8) & (b > 90)]
        if len(cool):
            acc.append(cool)
    if not acc:
        return None
    allc = np.concatenate(acc, axis=0)
    if len(allc) < min_px:
        return None
    l = lum(allc)
    bright = allc[l >= np.percentile(l, 75)]
    src = bright if len(bright) >= 20 else allc
    med = np.median(src, axis=0).astype(int)
    return '#%02X%02X%02X' % tuple(med)


def shared_palette(files, n=32, min_share=0.0004):
    px = []
    for f in files:
        rgb, mask = defringe(Image.open(f).convert('RGBA'))
        sel = rgb[mask]
        if len(sel):
            px.append(sel[::2].astype(np.uint8))
    allpx = np.concatenate(px, axis=0)
    im = Image.fromarray(allpx.reshape(-1, 1, 3), 'RGB')
    q = im.quantize(colors=max(2, n - 2), method=Image.MEDIANCUT)
    pal = np.array(q.getpalette()[:max(2, n - 2) * 3]).reshape(-1, 3)
    counts = np.bincount(np.array(q).reshape(-1), minlength=len(pal))
    keep = [i for i in range(len(pal)) if counts[i] > min_share * counts.sum()]
    cols = [tuple(int(v) for v in pal[i]) for i in keep]
    cols.sort(key=lambda c: 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2])
    hexes = ['#%02X%02X%02X' % c for c in cols]
    for force in (DARK, LIGHT):
        if force not in hexes:
            hexes.append(force)
    for g in gray_accent(files):
        if g not in hexes:
            hexes.append(g)
    acc = cool_accent(files)
    if acc:
        hexes.append(acc)
    return hexes


def frame_accents(im, base, k=6, dist_min=55.0, min_px=40):
    """帧内离共用色板很远的成片颜色（如只在 c05 出现的亮黄火焰）：给该帧补强调色。"""
    rgb, mask = defringe(im)
    px = rgb[mask].astype(np.int32)
    if len(px) < min_px:
        return []
    parr = np.array([[int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)] for h in base], np.int32)
    d = ((px[:, None, :] - parr[None, :, :]) ** 2).sum(axis=2).min(axis=1)
    far = px[d > dist_min ** 2]
    if len(far) < min_px:
        return []
    im2 = Image.fromarray(far.astype(np.uint8).reshape(-1, 1, 3), 'RGB')
    q = im2.quantize(colors=k, method=Image.MEDIANCUT)
    pal = np.array(q.getpalette()[:k * 3]).reshape(-1, 3)
    cnt = np.bincount(np.array(q).reshape(-1), minlength=len(pal))
    out = []
    for i in range(len(pal)):
        if cnt[i] >= min_px:
            hx = '#%02X%02X%02X' % tuple(int(v) for v in pal[i])
            if hx not in base and hx not in out:
                out.append(hx)
    return out


def quantize(rgb_big, a_big, pal):
    parr = np.array([[int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)] for h in pal], np.int32)
    a = rgb_big.astype(np.int32)
    d = ((a[:, :, None, :] - parr[None, None, :, :]) ** 2).sum(axis=3)
    idx = d.argmin(axis=2)
    out = np.zeros(a.shape[:2] + (3,), np.uint8)
    out[:] = parr[idx]
    mask = a_big >= 110
    out = cv2.medianBlur(out, 3)
    return out, mask


def trace(flat, mask, out_svg, pal):
    rgba = np.dstack([flat, np.where(mask, 255, 0).astype(np.uint8)])
    Image.fromarray(rgba, 'RGBA').save(out_svg + '.png')
    cfg = vtracer.Config(hierarchical='stacked', mode='polygon', color_precision=8,
                         palette=pal, max_colors=len(pal), **SPEC)
    vtracer.convert_file(out_svg + '.png', out_svg, cfg)


def paths_of(t):
    return re.findall(r'<path\b[^>]*/>', t)


def build(src, outdir, stem, base_pal):
    os.makedirs(outdir, exist_ok=True)
    im = Image.open(src).convert('RGBA')
    extra = frame_accents(im, base_pal)
    pal = list(base_pal) + extra
    if extra:
        print('   %s 补色: %s' % (stem, extra))
    rgb_big, a_big = upscale(im)
    flat, mask = quantize(rgb_big, a_big, pal)
    flatp = os.path.join(outdir, stem + '-flat.png')
    Image.fromarray(np.dstack([flat, (mask * 255).astype(np.uint8)]), 'RGBA').save(flatp)
    body = os.path.join(outdir, stem + '.body.svg')
    trace(flat, mask, body, pal)
    paths = paths_of(open(body, encoding='utf-8').read())
    h, w = a_big.shape
    svg = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d">' % (w, h, w, h)]
    svg += paths + ['</svg>']
    final = os.path.join(outdir, stem + '.svg')
    open(final, 'w', encoding='utf-8').write('\n'.join(svg))
    if os.path.exists(body):
        os.remove(body)
    return len(paths), os.path.getsize(final)


def main():
    import argparse
    ap = argparse.ArgumentParser(description='slice 后的逐帧 PNG → SVG（v3 描图）')
    ap.add_argument('indir', help='slice_sheet.py 的输出目录（内含 <prefix>-cNN.png）')
    ap.add_argument('prefix', help='帧文件名前缀，如 dragonfly')
    ap.add_argument('--colors', type=int, default=32, help='共用色板主色数（默认 32）')
    ap.add_argument('--outdir', default='', help='输出目录（默认同 indir）')
    a = ap.parse_args()
    files = collect(a.indir, a.prefix)
    if not files:
        raise SystemExit('没找到帧：%s/%s-c*.png' % (a.indir, a.prefix))
    pal = shared_palette(files, a.colors)
    print('palette(%d): %s' % (len(pal), pal))
    for f in files:
        stem = os.path.basename(f)[:-4]
        p, sz = build(f, a.outdir or a.indir, stem, pal)
        print('  %-16s paths=%d %dKB' % (stem, p, sz // 1024))


if __name__ == '__main__':
    main()
