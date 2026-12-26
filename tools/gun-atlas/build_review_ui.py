"""Generate self-contained offline HTML Visual Audit & Pin-Nudge Workbench (review.html).

Features:
- Filter by risk/status (Needs Human Review, Escalated, Adjusted, High Confidence, Special/Tube/Multi-frame)
- Filter by weaponType, feedMechanism, reloadFamilyId, SVG Tier A/B/C, or search query
- Click any gun to inspect full-res overlay + interactive SVG pin editor on top of original PNG
- Click to adjust art points in Flash local coordinates. SWF muzzle coordinates are read-only.
- Export overrides.json (and reload previously saved overrides.json) — 100% offline, zero backend
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT_ROOT = ROOT / "tmp/gun-atlas"

HTML_TEMPLATE = r"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>CF7 Gun Structural & Anchor Atlas — 离线可视化审阅与微调台</title>
<style>
  :root {
    --bg: #11151d; --panel: #19202c; --card: #202938; --border: #2f3b52;
    --text: #e6edf7; --muted: #93a3bc; --accent: #38bdf8;
    --ok: #22c55e; --warn: #f59e0b; --err: #ef4444; --purple: #a855f7;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Segoe UI", "Microsoft YaHei", sans-serif; background: var(--bg); color: var(--text); display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
  header { background: var(--panel); border-bottom: 1px solid var(--border); padding: 10px 16px; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }
  header h1 { margin: 0; font-size: 16px; font-weight: 600; display: flex; align-items: center; gap: 8px; }
  .stats { display: flex; gap: 10px; font-size: 12px; flex-wrap: wrap; }
  .pill { padding: 3px 8px; border-radius: 999px; background: #263145; border: 1px solid var(--border); }
  .pill.err { background: rgba(239,68,68,.18); border-color: var(--err); color: #fca5a5; }
  .pill.warn { background: rgba(245,158,11,.18); border-color: var(--warn); color: #fcd34d; }
  .pill.ok { background: rgba(34,197,94,.18); border-color: var(--ok); color: #86efac; }
  .toolbar { background: #151b26; border-bottom: 1px solid var(--border); padding: 8px 16px; display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  input, select, button { background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 6px; padding: 5px 10px; font-size: 12px; }
  button { cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button.primary { background: #0284c7; border-color: #38bdf8; color: #fff; font-weight: 600; }
  button.ok-btn { background: #15803d; border-color: #22c55e; color: #fff; }
  .main { display: grid; grid-template-columns: 360px 1fr; flex: 1; min-height: 0; }
  .sidebar { border-right: 1px solid var(--border); overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 6px; }
  .gun-row { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; cursor: pointer; display: flex; flex-direction: column; gap: 4px; }
  .gun-row:hover { border-color: var(--accent); }
  .gun-row.active { border-color: var(--accent); background: #263449; box-shadow: 0 0 0 1px var(--accent) inset; }
  .gun-row .top { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-weight: 600; font-size: 13px; }
  .gun-row .meta { font-size: 11px; color: var(--muted); display: flex; gap: 6px; flex-wrap: wrap; }
  .badge { font-size: 10px; padding: 1px 6px; border-radius: 4px; font-weight: 600; }
  .badge.red { background: rgba(239,68,68,.25); color: #fca5a5; }
  .badge.amber { background: rgba(245,158,11,.25); color: #fcd34d; }
  .badge.green { background: rgba(34,197,94,.25); color: #86efac; }
  .badge.blue { background: rgba(56,189,248,.22); color: #7dd3fc; }
  .detail { overflow-y: auto; padding: 14px 18px; display: flex; flex-direction: column; gap: 14px; }
  .viewer-box { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
  .viewer-tabs { display: flex; gap: 8px; margin-bottom: 10px; align-items: center; flex-wrap: wrap; }
  .stage-wrap { position: relative; overflow: auto; background: #1e2430; border: 1px solid var(--border); border-radius: 8px; max-height: 520px; display: flex; justify-content: center; align-items: center; padding: 8px; }
  .stage-wrap img { max-width: 100%; height: auto; display: block; }
  .editor-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .panel-card { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 12px; font-size: 12px; }
  .panel-card h3 { margin: 0 0 8px 0; font-size: 13px; color: var(--accent); }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { border-bottom: 1px solid #253044; padding: 4px 6px; text-align: left; }
  td input[type="number"] { width: 72px; padding: 2px 5px; font-family: Consolas, monospace; }
  .anchor-row { cursor: pointer; }
  .anchor-row.selected { background: rgba(56,189,248,.16); }
  .dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 5px; vertical-align: middle; }
  svg.interactive { background: repeating-conic-gradient(#2a2f3a 0% 25%, #323846 0% 50%) 50% / 24px 24px; cursor: crosshair; max-width: 100%; border-radius: 6px; }
  .kbd { background: #2b3549; padding: 1px 5px; border-radius: 4px; font-family: Consolas, monospace; font-size: 11px; }
</style>
</head>
<body>
<header>
  <h1>CF7 Gun Structural &amp; Anchor Atlas <span id="subtitle" style="font-weight:400;color:var(--muted);font-size:12px;"></span></h1>
  <div class="stats" id="statsBar"></div>
</header>
<div class="toolbar">
  <input id="searchBox" type="text" placeholder="搜索枪名 / dressup / 原型 / 换弹族..." style="width:220px;" />
  <select id="filterRisk">
    <option value="all">全部状态</option>
    <option value="review">仅需人工复核</option>
    <option value="error">硬校验报错</option>
    <option value="adjusted">Critic 已纠偏</option>
    <option value="approved">已人工确认/编辑</option>
    <option value="special">特殊机构 (tube/lifecycle/多帧)</option>
  </select>
  <select id="filterType"><option value="all">全部枪类</option></select>
  <select id="filterFamily"><option value="all">全部换弹族</option></select>
  <select id="filterTier">
    <option value="all">全部 SVG 分级</option>
    <option value="A">Tier A (直接分件)</option>
    <option value="B">Tier B (需拆件)</option>
    <option value="C">Tier C (原生/复杂)</option>
  </select>
  <span style="flex:1"></span>
  <button id="btnImport">导入 overrides.json</button>
  <input id="fileImport" type="file" accept=".json" style="display:none" />
  <button class="primary" id="btnExport">导出 overrides.json (<span id="overrideCount">0</span>)</button>
</div>
<div class="main">
  <div class="sidebar" id="gunList"></div>
  <div class="detail" id="detailPane">
    <div style="color:var(--muted);padding:40px;text-align:center;">请从左侧选择一把枪查看叠加图与锚点编辑。快捷键：<span class="kbd">J</span>/<span class="kbd">K</span> 切换下一把/上一把，<span class="kbd">A</span> 标记已通过。</div>
  </div>
</div>

<script>
const ATLAS = __ATLAS_JSON__;
const STORAGE_KEY = "cf7_gun_atlas_overrides_v1";
let overrides = {};
try { overrides = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"); } catch {}

let filtered = [];
let activeId = null;
let viewMode = "interactive"; // interactive | overlay | zoom | grid
let selectedAnchorKey = "ejectionPort";

const ANCHOR_DEFS = [
  { key: "muzzle.visualTip", label: "可见枪口与配件", color: "#ff3737", get: a => a.anchors.muzzle.visualTip },
  { key: "ejectionPort", label: "Ejection Port (抛壳窗)", color: "#ffa000", get: a => a.anchors.ejectionPort },
  { key: "magazine.wellCenter", label: "Mag Well (弹匣井)", color: "#46f55a", get: a => a.anchors.magazine.wellCenter },
  { key: "magazine.topSeat", label: "Mag Top (弹匣上沿)", color: "#22c55e", get: a => a.anchors.magazine.topSeat },
  { key: "magazine.bottomTip", label: "Mag Bottom (弹匣底端)", color: "#86efac", get: a => a.anchors.magazine.bottomTip },
  { key: "chargingHandle", label: "Charging Handle (拉机柄)", color: "#fff032", get: a => a.anchors.chargingHandle },
  { key: "hands.mainHandGrip", label: "H1 Main Grip (主手握把)", color: "#50beff", get: a => a.anchors.hands.mainHandGrip },
  { key: "hands.offHandSupport", label: "H2 Off-Hand (副手护木)", color: "#828cff", get: a => a.anchors.hands.offHandSupport },
  { key: "hands.reloadHandTarget", label: "HR Reload Target (换弹手位)", color: "#c882ff", get: a => a.anchors.hands.reloadHandTarget },
  { key: "modSockets.opticRail", label: "Optic Rail (瞄具)", color: "#ff50dc", get: a => a.anchors.modSockets.opticRail.mountPoint },
  { key: "modSockets.underbarrelRail", label: "Underbarrel (下导轨)", color: "#00dca0", get: a => a.anchors.modSockets.underbarrelRail.mountPoint },
  { key: "modSockets.sideRail", label: "Side Rail (侧导轨)", color: "#ff7896", get: a => a.anchors.modSockets.sideRail.mountPoint },
  { key: "modSockets.railBase", label: "导轨基座", color: "#fb7185", get: a => a.anchors.modSockets.railBase.mountPoint },
  { key: "modSockets.barrelPeripheral", label: "枪管外设", color: "#fed7aa", get: a => a.anchors.modSockets.barrelPeripheral.mountPoint },
  { key: "modSockets.magExtension", label: "Mag Ext (加长弹匣)", color: "#a3e635", get: a => a.anchors.modSockets.magExtension.mountPoint },
  { key: "modSockets.charm", label: "Charm (挂饰)", color: "#ffd2a0", get: a => a.anchors.modSockets.charm.mountPoint },
];

function getEffectiveEntry(id) {
  const base = ATLAS.entries[id];
  const ov = overrides[id];
  if (!ov) return base;
  const copy = JSON.parse(JSON.stringify(base));
  if (ov.anchors) {
    for (const [k, pt] of Object.entries(ov.anchors)) {
      const def = ANCHOR_DEFS.find(d => d.key === (k === "modSockets.muzzleDevice" ? "muzzle.visualTip" : k));
      if (def) {
        let tgt = def.get(copy.annotation);
        if (!tgt && k === "chargingHandle") {
          copy.annotation.anchors.chargingHandle = { x: pt.x, y: pt.y, pullDirDeg: 180, pullTravelPx: 12 };
        } else if (tgt) {
          tgt.x = pt.x; tgt.y = pt.y;
          if (def.key === "muzzle.visualTip") copy.annotation.anchors.modSockets.muzzleDevice.mountPoint = { ...pt };
        }
      }
    }
  }
  if (ov.humanStatus) copy.audit.humanStatus = ov.humanStatus;
  if (ov.humanNote !== undefined) copy.audit.humanNote = ov.humanNote;
  return copy;
}

function saveOverrides() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
  document.getElementById("overrideCount").textContent = Object.keys(overrides).length;
}

function initFilters() {
  const types = new Set(), fams = new Set();
  Object.values(ATLAS.entries).forEach(e => {
    types.add(e.meta.weaponType);
    if (e.annotation?.classification?.reloadFamilyId) fams.add(e.annotation.classification.reloadFamilyId);
  });
  const ft = document.getElementById("filterType");
  [...types].sort().forEach(t => { const o = document.createElement("option"); o.value = t; o.textContent = t; ft.appendChild(o); });
  const ff = document.getElementById("filterFamily");
  [...fams].sort().forEach(f => { const o = document.createElement("option"); o.value = f; o.textContent = f; ff.appendChild(o); });
}

function renderStats() {
  const all = Object.keys(ATLAS.entries).map(getEffectiveEntry);
  const needRev = all.filter(e => e.audit.needsHumanReview && e.audit.humanStatus === "unreviewed").length;
  const errs = all.filter(e => !e.audit.invariantChecks.passed).length;
  const approved = all.filter(e => e.audit.humanStatus === "approved" || e.audit.humanStatus === "edited").length;
  document.getElementById("subtitle").textContent = `(${ATLAS.title || "Atlas"} · ${all.length} 外观)`;
  document.getElementById("statsBar").innerHTML = `
    <span class="pill">总计 ${all.length}</span>
    <span class="pill ${errs ? 'err' : 'ok'}">硬校验异常 ${errs}</span>
    <span class="pill ${needRev ? 'warn' : 'ok'}">待人工复核 ${needRev}</span>
    <span class="pill ok">已确认/微调 ${approved}</span>
  `;
  document.getElementById("overrideCount").textContent = Object.keys(overrides).length;
}

function applyFilters() {
  const q = document.getElementById("searchBox").value.trim().toLowerCase();
  const risk = document.getElementById("filterRisk").value;
  const wtype = document.getElementById("filterType").value;
  const fam = document.getElementById("filterFamily").value;
  const tier = document.getElementById("filterTier").value;

  filtered = Object.keys(ATLAS.entries).map(getEffectiveEntry).filter(e => {
    if (wtype !== "all" && e.meta.weaponType !== wtype) return false;
    if (fam !== "all" && e.annotation?.classification?.reloadFamilyId !== fam) return false;
    if (tier !== "all" && e.meta.svgAudit?.tier !== tier) return false;
    if (risk === "review" && !(e.audit.needsHumanReview && e.audit.humanStatus === "unreviewed")) return false;
    if (risk === "error" && e.audit.invariantChecks.passed) return false;
    if (risk === "adjusted" && e.audit.criticVerdict !== "ADJUSTED") return false;
    if (risk === "approved" && e.audit.humanStatus === "unreviewed") return false;
    if (risk === "special" && !(e.meta.gameplayFlags.reloadType === "tube" || e.meta.gameplayFlags.hasLifecycle || e.meta.asset.frameCount > 1)) return false;
    if (q) {
      const hay = `${e.meta.dressupId} ${e.meta.primaryItem} ${e.meta.weaponType} ${e.annotation?.classification?.realWorldPrototype || ""} ${e.annotation?.classification?.reloadFamilyId || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Sort by risk score descending
  filtered.sort((a, b) => (b.audit.riskScore || 0) - (a.audit.riskScore || 0));
  renderList();
  renderStats();
}

function renderList() {
  const el = document.getElementById("gunList");
  el.innerHTML = "";
  filtered.forEach(e => {
    const id = e.meta.dressupId;
    const div = document.createElement("div");
    div.className = "gun-row" + (id === activeId ? " active" : "");
    const statusBadge = e.audit.humanStatus !== "unreviewed"
      ? `<span class="badge green">${e.audit.humanStatus}</span>`
      : (!e.audit.invariantChecks.passed ? `<span class="badge red">ERR</span>`
      : (e.audit.needsHumanReview ? `<span class="badge amber">REVIEW</span>` : `<span class="badge blue">${e.audit.criticVerdict || "OK"}</span>`));
    div.innerHTML = `
      <div class="top"><span>${e.meta.primaryItem}</span>${statusBadge}</div>
      <div class="meta">
        <span>${e.meta.weaponType}</span>
        <span>· ${e.annotation?.classification?.reloadFamilyId || "?"}</span>
        <span>· Tier ${e.meta.svgAudit?.tier || "?"}</span>
        ${e.audit.criticMaxDeltaPx ? `<span>· Δ${e.audit.criticMaxDeltaPx}px</span>` : ""}
      </div>
    `;
    div.onclick = () => { activeId = id; renderList(); renderDetail(); };
    el.appendChild(div);
  });
}

function renderInteractiveSvg(e) {
  const a = e.meta.asset;
  const ann = e.annotation;
  const pad = 45;
  const bb = a.contentBboxFlash;
  const vx = Math.floor(Math.min(bb.xMin, 0) - pad);
  const vy = Math.floor(Math.min(bb.yMin, 0) - pad);
  const vw = Math.ceil(Math.max(bb.xMax, 0) + pad) - vx;
  const vh = Math.ceil(Math.max(bb.yMax, 0) + pad) - vy;

  const imgX = -a.originX / a.zoom;
  const imgY = -a.originY / a.zoom;
  const imgW = a.pngWidth / a.zoom;
  const imgH = a.pngHeight / a.zoom;

  let pins = "";
  // Grid lines every 20px
  for (let gx = Math.floor(vx / 20) * 20; gx <= vx + vw; gx += 20) {
    pins += `<line x1="${gx}" y1="${vy}" x2="${gx}" y2="${vy + vh}" stroke="${gx === 0 ? '#00ebff' : '#ffffff'}" stroke-opacity="${gx === 0 ? 0.5 : 0.1}" stroke-width="${gx === 0 ? 0.8 : 0.4}" />`;
  }
  for (let gy = Math.floor(vy / 20) * 20; gy <= vy + vh; gy += 20) {
    pins += `<line x1="${vx}" y1="${gy}" x2="${vx + vw}" y2="${gy}" stroke="${gy === 0 ? '#00ebff' : '#ffffff'}" stroke-opacity="${gy === 0 ? 0.5 : 0.1}" stroke-width="${gy === 0 ? 0.8 : 0.4}" />`;
  }
  // Receiver bbox
  const rbb = ann.anchors.receiverBbox;
  if (rbb) {
    pins += `<rect x="${rbb.xMin}" y="${rbb.yMin}" width="${rbb.xMax - rbb.xMin}" height="${rbb.yMax - rbb.yMin}" fill="none" stroke="#dce1eb" stroke-opacity="0.45" stroke-dasharray="3 2" stroke-width="0.7" />`;
  }
  // Mag bbox
  const mbb = ann.anchors.magazine?.magBbox;
  if (mbb) {
    pins += `<rect x="${mbb.xMin}" y="${mbb.yMin}" width="${mbb.xMax - mbb.xMin}" height="${mbb.yMax - mbb.yMin}" fill="none" stroke="#46f55a" stroke-opacity="0.7" stroke-width="0.9" />`;
  }
  // Ejection vector
  const ep = ann.anchors.ejectionPort;
  if (ep && ann.classification.hasShellEjection) {
    const rad = (ep.ejectDirDeg || -55) * Math.PI / 180;
    pins += `<line x1="${ep.x}" y1="${ep.y}" x2="${ep.x + Math.cos(rad)*22}" y2="${ep.y + Math.sin(rad)*22}" stroke="#ffa000" stroke-width="1.6" />`;
  }
  // Anchor pins
  const muzzle = ann.anchors.muzzle;
  pins += '<circle cx="' + muzzle.x + '" cy="' + muzzle.y + '" r="4" stroke="#ffdfdf" fill="none" pointer-events="none" />';
  ANCHOR_DEFS.forEach(def => {
    const pt = def.get(ann);
    if (!pt) return;
    const sel = def.key === selectedAnchorKey;
    pins += `<circle cx="${pt.x}" cy="${pt.y}" r="${sel ? 4.2 : 2.6}" fill="${def.color}" stroke="${sel ? '#ffffff' : '#000000'}" stroke-width="${sel ? 1.2 : 0.6}" data-key="${def.key}" style="cursor:pointer" />`;
    if (sel) {
      pins += `<text x="${pt.x + 5}" y="${pt.y - 4}" fill="#ffffff" font-size="7" font-family="Consolas">${def.key}(${pt.x},${pt.y})</text>`;
    }
  });

  return `
    <svg id="interactiveSvg" class="interactive" viewBox="${vx} ${vy} ${vw} ${vh}" width="${Math.min(980, vw * 2.5)}" height="${Math.min(480, vh * 2.5)}">
      <image href="${e.paths.rawPng}" x="${imgX}" y="${imgY}" width="${imgW}" height="${imgH}" />
      ${pins}
    </svg>
  `;
}

function updateAnchor(id, key, x, y) {
  if (!overrides[id]) overrides[id] = { anchors: {}, humanStatus: "edited" };
  if (!overrides[id].anchors) overrides[id].anchors = {};
  if (key === "muzzle.visualTip") delete overrides[id].anchors["modSockets.muzzleDevice"];
  overrides[id].anchors[key] = { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
  overrides[id].humanStatus = "edited";
  saveOverrides();
  renderDetail();
  renderStats();
  renderList();
}

function markApproved(id) {
  if (!overrides[id]) overrides[id] = {};
  overrides[id].humanStatus = "approved";
  saveOverrides();
  renderDetail();
  renderStats();
  renderList();
}

function renderDetail() {
  const pane = document.getElementById("detailPane");
  if (!activeId || !ATLAS.entries[activeId]) return;
  const e = getEffectiveEntry(activeId);
  const ann = e.annotation;
  const cls = ann.classification;

  let stageHtml = "";
  if (viewMode === "interactive") stageHtml = renderInteractiveSvg(e);
  else if (viewMode === "overlay") stageHtml = `<img src="${e.paths.overlayFinal}" alt="overlay" />`;
  else if (viewMode === "zoom") stageHtml = `<img src="${e.paths.overlayZoom || e.paths.overlayFinal}" alt="zoom" />`;
  else stageHtml = `<img src="${e.paths.gridPng}" alt="grid" />`;

  const rows = ANCHOR_DEFS.map(def => {
    const pt = def.get(ann);
    const sel = def.key === selectedAnchorKey ? " selected" : "";
    return `
      <tr class="anchor-row${sel}" data-anchor="${def.key}">
        <td><span class="dot" style="background:${def.color}"></span>${def.label}</td>
        <td><input type="number" step="0.5" value="${pt ? pt.x : ''}" data-coord="x" data-anchor="${def.key}" /></td>
        <td><input type="number" step="0.5" value="${pt ? pt.y : ''}" data-coord="y" data-anchor="${def.key}" /></td>
      </tr>
    `;
  }).join("");

  const warns = [...(e.audit.invariantChecks.errors || []).map(x => `<li style="color:#fca5a5">[ERR] ${x}</li>`),
                 ...(e.audit.invariantChecks.warnings || []).map(x => `<li style="color:#fcd34d">[WARN] ${x}</li>`),
                 ...(e.audit.reviewReasons || []).map(x => `<li style="color:#7dd3fc">[REVIEW] ${x}</li>`)].join("");

  pane.innerHTML = `
    <div class="viewer-box">
      <div class="viewer-tabs">
        <strong>${e.meta.dressupId}</strong>
        <span style="color:var(--muted)">(${e.meta.primaryItem} · ${e.meta.asset.swf})</span>
        <span style="flex:1"></span>
        <button class="${viewMode==='interactive'?'primary':''}" onclick="setView('interactive')">交互微调图</button>
        <button class="${viewMode==='overlay'?'primary':''}" onclick="setView('overlay')">最终叠加图</button>
        <button class="${viewMode==='zoom'?'primary':''}" onclick="setView('zoom')">机匣放大图</button>
        <button class="${viewMode==='grid'?'primary':''}" onclick="setView('grid')">原始坐标网格</button>
        <button class="ok-btn" onclick="markApproved('${activeId.replace(/'/g, "\\'")}')">✓ 标记已通过 (A)</button>
      </div>
      <div class="stage-wrap">${stageHtml}</div>
      ${viewMode==='interactive' ? `<div style="margin-top:6px;font-size:11px;color:var(--muted)">提示：在右侧锚点表中选中任意锚点（当前：<b>${selectedAnchorKey}</b>），然后在上方交互图中点击即可精准落点到 Flash 局部坐标。</div>` : ''}
    </div>
    <div class="editor-grid">
      <div class="panel-card">
        <h3>锚点表（Flash 局部坐标 px，原点 0,0 = 握持注册点）</h3>
        <table><thead><tr><th>锚点</th><th>X</th><th>Y</th></tr></thead><tbody>${rows}</tbody></table>
      </div>
      <div class="panel-card">
        <h3>结构分类、审计与继承信息</h3>
        <p>原始 SWF 枪口（只读） <b>(${ann.anchors.muzzle.x}, ${ann.anchors.muzzle.y})</b>。SVG 分级仅为静态风险提示。</p>
        ${e.meta.asset.sourceConflict ? '<p style="color:#ffbe72">存在同名来源，需确认战斗实例' + (e.meta.asset.sourceConflict.muzzleMismatch ? '，枪口坐标存在冲突' : '') + '。</p>' : ''}
        <p><b>现实原型：</b>${cls.realWorldPrototype} | <b>朝向：</b>facingX=${cls.facingX}, angle=${cls.barrelAngleDeg}°</p>
        <p><b>供弹机构：</b>${cls.feedMechanism} | <b>枪机动作：</b>${cls.actionType}</p>
        <p><b>换弹族：</b>${cls.reloadFamilyId} | <b>抛壳：</b>${cls.hasShellEjection} (${cls.shellEjectionTiming})</p>
        <p><b>换弹阶段：</b>${(ann.reloadEvents?.stages || []).join(" → ")}</p>
        <p><b>继承链：</b>role=${e.meta.variantRole}, inheritsFrom=${e.meta.inheritsFrom || "-"} | <b>SVG 分级：</b>Tier ${e.meta.svgAudit.tier} (${(e.meta.svgAudit.blockers||[]).join(", ") || "clean"})</p>
        <p><b>Critic 审计：</b>${e.audit.criticVerdict || "-"} (maxΔ=${e.audit.criticMaxDeltaPx || 0}px, conf=${ann.confidence})</p>
        <p><b>备注：</b>${ann.notes || "-"}</p>
        ${warns ? `<ul style="padding-left:18px;margin:6px 0">${warns}</ul>` : '<p style="color:#86efac">✓ 全部确定性硬校验通过</p>'}
      </div>
    </div>
  `;

  pane.querySelectorAll(".anchor-row").forEach(tr => {
    tr.onclick = () => { selectedAnchorKey = tr.dataset.anchor; renderDetail(); };
  });
  pane.querySelectorAll("input[data-coord]").forEach(inp => {
    inp.onchange = () => {
      const k = inp.dataset.anchor;
      const def = ANCHOR_DEFS.find(d => d.key === k);
      const cur = def.get(e.annotation) || { x: 0, y: 0 };
      const nx = inp.dataset.coord === "x" ? parseFloat(inp.value) : cur.x;
      const ny = inp.dataset.coord === "y" ? parseFloat(inp.value) : cur.y;
      if (Number.isFinite(nx) && Number.isFinite(ny)) updateAnchor(activeId, k, nx, ny);
    };
  });
  const svg = document.getElementById("interactiveSvg");
  if (svg) {
    svg.addEventListener("click", ev => {
      if (ev.target.dataset.key) {
        selectedAnchorKey = ev.target.dataset.key;
        renderDetail();
        return;
      }
      const pt = svg.createSVGPoint();
      pt.x = ev.clientX; pt.y = ev.clientY;
      const loc = pt.matrixTransform(svg.getScreenCTM().inverse());
      updateAnchor(activeId, selectedAnchorKey, loc.x, loc.y);
    });
  }
}

window.setView = mode => { viewMode = mode; renderDetail(); };
window.markApproved = markApproved;

document.getElementById("searchBox").oninput = applyFilters;
document.getElementById("filterRisk").onchange = applyFilters;
document.getElementById("filterType").onchange = applyFilters;
document.getElementById("filterFamily").onchange = applyFilters;
document.getElementById("filterTier").onchange = applyFilters;

document.getElementById("btnExport").onclick = () => {
  const blob = new Blob([JSON.stringify({ schemaVersion: "1.0.0", overrides }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "gun-atlas-overrides.json";
  a.click();
};
document.getElementById("btnImport").onclick = () => document.getElementById("fileImport").click();
document.getElementById("fileImport").onchange = async ev => {
  const f = ev.target.files[0];
  if (!f) return;
  const parsed = JSON.parse(await f.text());
  overrides = Object.assign(overrides, parsed.overrides || parsed);
  saveOverrides();
  applyFilters();
  renderDetail();
};

window.addEventListener("keydown", ev => {
  if (ev.target.tagName === "INPUT" || ev.target.tagName === "SELECT") return;
  const idx = filtered.findIndex(e => e.meta.dressupId === activeId);
  if (ev.key === "j" || ev.key === "J") {
    const next = filtered[Math.min(filtered.length - 1, idx + 1)];
    if (next) { activeId = next.meta.dressupId; renderList(); renderDetail(); }
  } else if (ev.key === "k" || ev.key === "K") {
    const prev = filtered[Math.max(0, idx - 1)];
    if (prev) { activeId = prev.meta.dressupId; renderList(); renderDetail(); }
  } else if ((ev.key === "a" || ev.key === "A") && activeId) {
    markApproved(activeId);
  }
});

initFilters();
applyFilters();
if (filtered.length) { activeId = filtered[0].meta.dressupId; renderList(); renderDetail(); }
</script>
</body>
</html>
"""


def build_review_html(inventory_path: Path, merged_entries: dict[str, dict], out_html: Path, title: str = "Gun Atlas") -> None:
    inv = json.loads(inventory_path.read_text(encoding="utf-8"))
    out_dir = out_html.parent.resolve()

    def rel_url(p: Path) -> str:
        try:
            return p.resolve().relative_to(out_dir).as_posix()
        except ValueError:
            import os
            return Path(os.path.relpath(p.resolve(), out_dir)).as_posix()

    packets_dir = inventory_path.parent / "packets"
    payload_entries = {}
    for did, entry in sorted(merged_entries.items()):
        meta = inv["dressups"][did]
        slug = meta["slug"]
        pkt = packets_dir / slug
        ov_final = pkt / "overlay_v2.png"
        if not ov_final.is_file():
            ov_final = pkt / "overlay_v1.png"
        ov_zoom = pkt / "overlay_v2_zoom.png"
        if not ov_zoom.is_file():
            ov_zoom = pkt / "overlay_v1_zoom.png"
        payload_entries[did] = {
            "meta": meta,
            "annotation": entry["annotation"],
            "audit": entry["audit"],
            "paths": {
                "rawPng": rel_url(ROOT / meta["asset"]["pngUri"]),
                "gridPng": rel_url(pkt / "grid.png"),
                "overlayFinal": rel_url(ov_final) if ov_final.is_file() else rel_url(pkt / "grid.png"),
                "overlayZoom": rel_url(ov_zoom) if ov_zoom.is_file() else "",
            },
        }

    payload = {"title": title, "entries": payload_entries}
    html = HTML_TEMPLATE.replace("__ATLAS_JSON__", json.dumps(payload, ensure_ascii=False))
    out_html.parent.mkdir(parents=True, exist_ok=True)
    out_html.write_text(html, encoding="utf-8")
    print(f"Wrote offline review workbench: {out_html} ({len(payload_entries)} entries)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build offline review.html from merged shard outputs.")
    parser.add_argument("--inventory", type=Path, default=OUT_ROOT / "inventory.json")
    parser.add_argument("--merged", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--title", default="CF7 Gun Atlas")
    args = parser.parse_args()
    merged = json.loads(args.merged.read_text(encoding="utf-8"))
    build_review_html(args.inventory, merged["entries"], args.out, title=args.title)


if __name__ == "__main__":
    main()
