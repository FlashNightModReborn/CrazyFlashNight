# -*- coding: utf-8 -*-
"""参考图切帧 v2（自动格线）：按 qwen 实际画出的格线而非等分切。

qwen 复刻 4×4/4×5 版式时行线会漂移（实测 253/510/760，等分 256/512/768
会把下面几行整体切偏最多 9px，逐行动画之间出现纵向跳变）。
做法：
  1. 对每条期望的内部格线（等分位置 ±12% 格宽窗口）取前景覆盖度峰值 →
     该峰值附近连续行/列的中心作为真实格线。
  2. 按真实格线 ± inset 裁格（inset 默认 4 吃掉 1~2px 框线）。
  3. 抹左上角序号：实测序号只占 x∈[4,25], y∈[4,15]，按 13%×9% 抹即可，
     不会碰到从 y≈20 起的角色。
  4. 输出 RGBA(alpha=前景) + meta.json（bbox 仍用剩余像素重算）。
"""
import json
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))


def mode_color(rgb):
    q = (rgb.astype(np.int32) // 8) * 8
    flat = q.reshape(-1, 3)
    key = flat[:, 0] * 65536 + flat[:, 1] * 256 + flat[:, 2]
    uniq, cnt = np.unique(key, return_counts=True)
    k = uniq[int(np.argmax(cnt))]
    return np.median(flat[key == k], axis=0)


def _peak_center(cov, expect, span):
    lo = max(1, int(expect - span))
    hi = min(len(cov) - 1, int(expect + span) + 1)
    if hi <= lo:
        return float(expect)
    seg = cov[lo:hi]
    mx = seg.max()
    if mx < 0.5 * cov.max():
        return float(expect)
    idx = np.where(seg >= mx - 1)[0] + lo
    return float(idx.mean())


def detect_axes(fg, rows, cols):
    H, W = fg.shape
    rc = fg.sum(axis=1)
    cc = fg.sum(axis=0)
    ys = [0.0]
    for r in range(1, rows):
        ys.append(_peak_center(rc, r * H / rows, H / rows * 0.12))
    ys.append(float(H))
    xs = [0.0]
    for c in range(1, cols):
        xs.append(_peak_center(cc, c * W / cols, W / cols * 0.12))
    xs.append(float(W))
    return xs, ys


def inner_bg_holes(rgb, fg, bg, tol=38.0, sat_max=18.0, mean_tol=22.0, min_area=6):
    """闭合在前景内部的「本底色」镂空（参考图背景从火焰/肢体环里露出来的洞）。

    只按与格边连通的背景会被漏掉：这些洞被前景包围，必须按颜色认。
    判据保守：像素近本底色 + 低饱和（防误删偏暖的亮黄/近白高光），
    且整块连通域均值也近本底色；返回应置透明的 mask。
    """
    import cv2
    rgb_f = rgb.astype(np.float32)
    bg_f = np.asarray(bg, np.float32)
    dev = rgb_f - bg_f
    dist = np.sqrt((dev * dev).sum(axis=2))
    rgb_i = rgb.astype(np.int16)
    sat = rgb_i.max(axis=2) - rgb_i.min(axis=2)
    cand = fg & (dist <= tol) & (sat <= sat_max)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(cand.astype(np.uint8), 8)
    holes = np.zeros_like(cand)
    for i in range(1, n):
        if stats[i, cv2.CC_STAT_AREA] < min_area:
            continue
        m = lab == i
        mc = rgb_f[m].mean(axis=0)
        if float(np.sqrt(((mc - bg_f) ** 2).sum())) <= mean_tol:
            holes |= m
    return holes


def cut_cell(cell, bg, tol=24, inset=4, label_w=0.13, label_h=0.09):
    arr = np.array(cell)
    rgb = arr[:, :, :3]
    h, w = rgb.shape[:2]
    dist = np.sqrt(((rgb.astype(np.float32) - bg) ** 2).sum(axis=2))
    fg = dist > tol
    if inset:
        fg[:inset, :] = False
        fg[-inset:, :] = False
        fg[:, :inset] = False
        fg[:, -inset:] = False
    fg[:max(1, int(h * label_h)), :max(1, int(w * label_w))] = False
    # 只把与格边连通的本底色当透明：内部白高光/火心虽然接近底色，但被前景包围，必须保留
    import cv2
    n, lab = cv2.connectedComponents((~fg).astype(np.uint8), connectivity=4)
    edge = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]])).tolist())
    keep_bg = np.isin(lab, list(edge))
    fg = ~keep_bg
    fg[:max(1, int(h * label_h)), :max(1, int(w * label_w))] = False
    # 内部闭合的本底色镂空（被前景包围的背景洞）去掉，避免描成白色色块
    fg = fg & ~inner_bg_holes(rgb, fg, bg)
    if fg.sum() < 150:
        return None, None
    ys, xs = np.where(fg)
    bbox = [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1]
    out = arr.copy()
    out[:, :, 3] = np.where(fg, 255, 0)
    return Image.fromarray(out, 'RGBA'), bbox


def slice_sheet(path, cols, rows, out_dir, prefix, inset=4):
    im = Image.open(path).convert('RGBA')
    arr = np.array(im)
    bg = mode_color(arr[:, :, :3])
    fg = np.sqrt(((arr[:, :, :3].astype(np.float32) - bg) ** 2).sum(axis=2)) > 24
    xs, ys = detect_axes(fg, rows, cols)
    print('%s bg=%s xs=%s ys=%s' % (os.path.basename(path), bg,
                                    [round(v, 1) for v in xs], [round(v, 1) for v in ys]))
    os.makedirs(out_dir, exist_ok=True)
    meta = []
    idx = 0
    for r in range(rows):
        for c in range(cols):
            idx += 1
            x0, x1 = int(round(xs[c])) + inset, int(round(xs[c + 1])) - inset
            y0, y1 = int(round(ys[r])) + inset, int(round(ys[r + 1])) - inset
            cell = im.crop((x0, y0, x1, y1))
            out, bbox = cut_cell(cell, bg, inset=0)
            if out is None:
                meta.append({'cell': idx, 'row': r, 'col': c, 'empty': True})
                continue
            name = '%s-c%02d.png' % (prefix, idx)
            out.save(os.path.join(out_dir, name))
            meta.append({'cell': idx, 'row': r, 'col': c, 'empty': False,
                         'file': name, 'size': list(out.size), 'bbox': bbox})
    with open(os.path.join(out_dir, prefix + '-meta.json'), 'w', encoding='utf-8') as fh:
        json.dump({'source': os.path.basename(path), 'grid': [cols, rows],
                   'cell_bounds': {'xs': xs, 'ys': ys}, 'inset': inset, 'frames': meta},
                  fh, ensure_ascii=False, indent=1)
    print('%s: %d 帧' % (prefix, sum(1 for m in meta if not m['empty'])))


if __name__ == '__main__':
    src, cols, rows, out_dir, prefix = (sys.argv[1], int(sys.argv[2]), int(sys.argv[3]),
                                        sys.argv[4], sys.argv[5])
    slice_sheet(src, cols, rows, out_dir, prefix)
