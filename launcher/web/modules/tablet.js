/** 平板电脑 Web 面板（替代 Flash 平板电脑界面）
 *  视图：hub（主屏三入口+退出）→ infrastructure / contacts / encyclopedia
 *        encyclopedia → materials（材料大全只读）等六子项
 *  素材：launcher/web/assets/tablet/（tools/bake-tablet-assets.js 烘焙）
 *  数据：contacts.json / materials.json / infrastructure.json 静态烘焙；
 *        基建等级经 domain 'tablet' 的 snapshot/upgrade 走 AS2 权威
 *        （initData.infrastructure{name:level} 只是打开时的乐观注入，仍以回包为准）。
 *  跨层链路：Bridge.send {type:'panel', panel:'tablet', domain:'tablet', cmd, callId,
 *        panelInstanceId, payload:{v:1,...}} → Host TabletTask → AS2 gameCommands →
 *        socket task 'tablet_response' → panel_resp 回包（PanelRequestMux 关联）。
 */
(function () {
  'use strict';

  if (typeof Panels === 'undefined') return;

  var ASSETS = (typeof window !== 'undefined' && window.CF7_TABLET_ASSET_ROOT) || 'assets/tablet/';
  var VIEW_ORDER = ['hub', 'infrastructure', 'contacts', 'encyclopedia', 'materials'];

  var shell = null, stage = null, bg = null, bgView = null, bgAlt = null, overlay = null, hoverImg = null;
  var introWrap = null;             // 启动动画层（原版「平板初始化」逐元件 DOM 重放）
  var iconLayer = null, statusEl = null;
  var navIcons = {};                // DOM 化图标层（原 XFL 按钮与图标分离，迁移后同样分离才能复现位移/淡入）
  var ambientImgs = {};             // 常驻动画层（帧序列：退出乱码闪变；无人机单帧+CSS摆动）
  var ambientTimer = null;
  var manifest = null, initData = {}, mux = null;
  var disposers = [];
  var currentView = 'hub';
  var switching = false;            // 转场在途（原 XFL 按钮占用）
  var closingOnce = false;
  var NAV_KEYS = ['infrastructure', 'contacts', 'encyclopedia'];
  // 子视图里仅当前页图标保留（左上 = 重按返回），其余图标淡出；材料页图鉴图标作面包屑
  var VIEW_ACTIVE_ICON = {
    infrastructure: 'infrastructure', contacts: 'contacts',
    encyclopedia: 'encyclopedia', materials: 'encyclopedia'
  };
  var AMBIENT_KEYS = ['exitGlow', 'drone'];
  var TRANS_MS = 380;               // 原 XFL 进入/返回约 15 帧@30fps ≈ 0.5s，取 0.38s 近似
  var INTRO_MS = 3000;              // 原版初始化组装段 90 帧@30fps（spin 等待段由点击结束）
  var data = { contacts: [], materials: [], infrastructure: [] };
  var infraLevels = {};           // name→level；{} = 未同步快照
  var infraSynced = false;        // 是否已收到 AS2 基建快照
  var infraAssets = null;         // AS2 权威物资快照 {money, materials{name→n}, skills{name→lv}}
  var ragAvailable = false;       // AS2 终端可用性（Host 按 exe 存在判定；本地 JSON 为启动兜底）
  var upgradeBusy = false;        // 升级命令在途（防重发）
  var selectedContact = -1, selectedInfra = -1, selectedMaterial = -1;
  var infraViewRevision = 0;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function listen(node, ev, fn) {
    node.addEventListener(ev, fn);
    disposers.push(function () { node.removeEventListener(ev, fn); });
  }
  function status(text) { if (statusEl) statusEl.textContent = text || ''; }

  // ── 原版音效：从 SWF LIBRARY/音效 恢复（button_01 按下进入、button_02 返回/退出、
  //    intro1+expand 唤起）；Audio 元素复用，播放失败静默忽略 ──
  var sfxCache = {};
  function sfx(name) {
    try {
      var a = sfxCache[name];
      if (!a) { a = new Audio(ASSETS + 'sounds/' + name); sfxCache[name] = a; }
      a.currentTime = 0;
      var p = a.play();
      if (p && typeof p.catch === 'function') p.catch(function () {});
    } catch (e) {}
  }
  // 语义音效复用通用工作台合成层（BootstrapAudio.cue，与 crafting 同入口）：
  // 平板 wav 只有按下/返回两声，悬停与错误音没有原版素材，统一走合成 cue
  function cue(name) {
    var A = window.BootstrapAudio;
    if (A && typeof A.cue === 'function') A.cue(name);
  }

  function vb(view) {
    var raw = manifest && manifest.viewBoxes && manifest.viewBoxes[view];
    if (!raw) return { x: 0, y: 0, w: 100, h: 100 };
    var p = String(raw).split(/[\s,]+/).map(Number);
    return { x: p[0], y: p[1], w: p[2] || 100, h: p[3] || 100 };
  }
  function hsStyle(view, box) {
    var v = vb(view);
    return 'left:' + ((box.x - v.x) / v.w * 100).toFixed(3) + '%;top:'
      + ((box.y - v.y) / v.h * 100).toFixed(3) + '%;width:'
      + (box.w / v.w * 100).toFixed(3) + '%;height:'
      + (box.h / v.h * 100).toFixed(3) + '%;';
  }
  // hoverKey：hub 三入口悬停时显示烘焙的悬停说明浮层（原 XFL 悬停说明 sprite，
  // 烘成 hover-*.svg 单件按烘焙包围盒盖在图标旁），其余热点无悬停说明
  function hotspot(view, box, label, fn, disabled, hoverKey) {
    var b = el('button', 'tablet-hotspot' + (disabled ? ' disabled' : ''));
    b.type = 'button';
    b.style.cssText = hsStyle(view, box);
    b.setAttribute('aria-label', label);
    if (hoverKey) {
      listen(b, 'mouseenter', function () { showHover(hoverKey); });
      listen(b, 'mouseleave', hideHover);
    }
    if (disabled) { b.setAttribute('aria-disabled', 'true'); }
    else listen(b, 'click', fn);
    return b;
  }
  function showHover(key) {
    var hb = manifest && manifest.hovers && manifest.hovers[key];
    if (!hb || !hoverImg) return;
    hoverImg.src = ASSETS + 'hover-' + key + '.svg';
    hoverImg.style.cssText = hsStyle('hub', hb);
    hoverImg.hidden = false;
    // 引导线遮罩扫入的近似：clip-path 左→右展开
    hoverImg.classList.remove('on');
    requestAnimationFrame(function () { hoverImg.classList.add('on'); });
  }
  function hideHover() {
    if (!hoverImg) return;
    hoverImg.classList.remove('on');
    hoverImg.hidden = true;
  }

  // ── 受管域信封（domain:'tablet'）──
  function createMux() {
    if (typeof PanelRuntime === 'undefined' || !PanelRuntime.PanelRequestMux) return null;
    var m = new PanelRuntime.PanelRequestMux({
      send: function (msg) { return Bridge.send(msg); },
      router: PanelRuntime.sharedResponseRouter,
      callPrefix: 'tablet',
      timeoutMs: 8000,
      createMessage: function (context) {
        return {
          type: 'panel', panel: 'tablet', domain: 'tablet',
          panelInstanceId: String(initData.panelInstanceId || ''),
          cmd: context.entry.cmd,
          callId: context.entry.callId,
          payload: context.payload
        };
      },
      validateResponse: function (data, entry) {
        return !!data && data.type === 'panel_resp' && data.domain === 'tablet'
          && data.callId === entry.callId
          && (!data.cmd || data.cmd === entry.cmd);
      }
    });
    m.openSession({ panel: 'tablet' });
    return m;
  }
  function domainRequest(cmd, payload, options, callback) {
    if (!mux) return null;
    var body = { v: 1 };
    if (payload) for (var k in payload) if (payload.hasOwnProperty(k)) body[k] = payload[k];
    return mux.request(cmd, body, options, callback);
  }
  // 看门狗：受理类命令（商店/终端）若 Host 真开了新面板，本 webview 会被替换，
  // 计时器随文档一起死；6s 后仍活着说明没开出来，才补提示
  function armSwitchWatchdog(failText) {
    setTimeout(function () {
      if (!shell || !shell.isConnected) return;
      status(failText);
    }, 6000);
  }
  function respErrorText(resp) {
    var err = resp && resp.error;
    var map = {
      unknown_infra: '未知基建项目', not_unlocked: '尚未解锁', max_level: '已达最大等级',
      skill_required: '技能等级不足', money_shortage: '金币不足', material_shortage: '材料不足',
      transaction_error: '操作未完成，物资已保持原样', shop_unavailable: '商店不可用',
      tablet_unavailable: '平板服务不可用', inventory_full: '物品空间不足',
      domain_cap: '该物品已达持有上限', quantity_overflow: '该物品的堆叠数量已达上限',
      domain_rejected: '该物品无法远程交付', invalid_plan: '无法核对交付位置，请刷新后重试',
      future_drug_loadout_version: '当前版本无法读取药剂栏配置', authority_unavailable: '背包尚未就绪，请稍后重试',
      stale_state: '报价已失效，请重新核算'
    };
    if (Object.prototype.hasOwnProperty.call(map, err)) return map[err];
    return (typeof PlayerCopy !== 'undefined' && PlayerCopy)
      ? PlayerCopy.text(err, { domain: 'tablet', fallback: '操作未完成，请稍后重试。' })
      : '操作未完成，请稍后重试。';
  }

  function clearStage() {
    overlay.textContent = '';
    overlay.querySelectorAll('.tablet-hotspot,.tablet-dom').forEach(function (n) { n.remove(); });
  }

  function setView(name) {
    currentView = name;
    status('');
    shell.setAttribute('data-view', name);
    // 背景帧是各视图共享的同一幅（烘焙时已从视图里拆出为 frame.svg），
    // 常驻不动；换的只有内容层
    bgView.src = ASSETS + (name === 'hub' ? 'hub.svg' : 'view-' + name + '.svg');
    hideHover();
    render();
  }

  // ── 转场动画：复现原 XFL"图标飞到左上 + 内容淡入"——
  //    图标是独立 DOM 层（烘焙已把图标从背景剥离），切视图时先动图标位置，
  //    同时背景交叉淡化，转场结束才提交新视图的热点/内容 ──
  function viewBgSrc(name) { return ASSETS + (name === 'hub' ? 'hub.svg' : 'view-' + name + '.svg'); }
  function iconBoxCss(box) { return hsStyle('hub', box); } // 各视图共用同一 viewBox

  function applyIconPlaces(view) {
    var pl = (manifest.iconPlaces || {})[view] || {};
    NAV_KEYS.forEach(function (k) {
      var img = navIcons[k];
      if (!img || !pl[k]) return;
      img.style.cssText = iconBoxCss(pl[k]);
      if (img.hidden) return;   // 唤起交错未完成前只定位，点亮交给 onOpen 的 stagger
      // 子页中非当前图标淡出（原版这些图标在子视图 _visible=0 / 不可见）
      img.classList.toggle('shown', !VIEW_ACTIVE_ICON[view] || VIEW_ACTIVE_ICON[view] === k);
    });
  }

  // ── 常驻动画：帧序列按视图摆放（叉的「退出」乱码闪变、联络页无人机），
  //    单一计时器驱动全部在屏图层，原速 = SWF 帧率；meta.anim 标记的单帧件
  //    （原版旋翼补间）交给 CSS transform 摆动，不走帧序列 ──
  function applyAmbient(view) {
    var amb = (manifest && manifest.ambient) || {};
    AMBIENT_KEYS.forEach(function (key) {
      var meta = amb[key];
      var pl = meta && meta.places && meta.places[view];
      var img = ambientImgs[key];
      if (!pl) { if (img) img.hidden = true; return; }
      if (!img) {
        img = el('img', 'tablet-ambient' + (meta.anim ? ' tablet-ambient-' + meta.anim : ''));
        img.alt = ''; img.draggable = false;
        stage.insertBefore(img, overlay);
        ambientImgs[key] = img;
        for (var i = 1; i <= meta.frames; i++) {  // 预载，免首轮逐张取图
          var pre = new Image();
          pre.src = ASSETS + 'ambient/' + key + '/f' + (i < 10 ? '0' : '') + i + '.png';
        }
      }
      img.style.cssText = hsStyle(view, pl);
      img.src = ASSETS + 'ambient/' + key + '/f01.png';
      img.hidden = false;
    });
  }
  function startAmbient() {
    if (ambientTimer) return;
    ambientTimer = setInterval(function () {
      var now = Date.now();
      for (var key in ambientImgs) {
        var img = ambientImgs[key];
        var meta = manifest && manifest.ambient && manifest.ambient[key];
        if (!img || img.hidden || !meta || !meta.frames || meta.anim) continue;
        var fi = Math.floor(now * meta.fps / 1000) % meta.frames;
        if (img._fi !== fi) {
          img._fi = fi;
          img.src = ASSETS + 'ambient/' + key + '/f' + (fi + 1 < 10 ? '0' : '') + (fi + 1) + '.png';
        }
      }
    }, 40);
  }
  function crossfadeBg(name) {
    var src = viewBgSrc(name);
    if (!bgAlt) { bgView.src = src; return; }
    bgAlt.classList.remove('on');
    bgAlt.src = src;
    bgAlt.hidden = false;
    requestAnimationFrame(function () { bgAlt.classList.add('on'); });
    // 只交叉内容层：共享背景帧不参与淡化
  }
  function goTo(name) {
    if (switching || remoteModal || name === currentView) return;
    infraViewRevision++;
    // 原 XFL 背景时间线按钮音：进入子页 button_01，返回主屏 button_02
    sfx(name === 'hub' ? 'button_02.wav' : 'button_01.wav');
    switching = true;
    stage.classList.add('switching', 'entered');
    applyIconPlaces(name);   // 图标位移先行，正是原版的飞行效果
    crossfadeBg(name);
    setTimeout(function () {
      setView(name);           // bgView.src 同帧切为新视图内容
      switching = false;
      stage.classList.remove('switching');
      // bgAlt 同步 hidden 撤下（display:none 无过渡），不留叠印窗口
      if (bgAlt) { bgAlt.hidden = true; bgAlt.classList.remove('on'); }
    }, TRANS_MS);
    // entered 保留到 DOM 淡入播完再摘，避免选行重渲染也重播入场
    setTimeout(function () { stage.classList.remove('entered'); }, TRANS_MS + 350);
  }
  // 关闭动画：原 XFL 按来源页播收起动画；近似为整体缩小淡出
  function exitWithAnim() {
    if (shell && !closingOnce) {
      sfx('button_02.wav');
      closingOnce = true;
      shell.classList.add('closing');
      setTimeout(requestClose, 280);
    } else {
      requestClose();
    }
  }

  // ── 各视图 ──
  function render() {
    clearStage();
    applyIconPlaces(currentView);
    applyAmbient(currentView);
    ({ hub: renderHub, infrastructure: renderInfra, contacts: renderContacts,
       encyclopedia: renderEnc, materials: renderMaterials })[currentView]();
    if (remoteModal && !remoteBuyFocusTarget(remoteModal.item, false)) closeRemoteModal();
  }

  function renderHub() {
    var h = manifest.hotspots || {};
    overlay.appendChild(hotspot('hub', h.nav_infrastructure, '基建', function () { goTo('infrastructure'); }, false, 'nav_infrastructure'));
    overlay.appendChild(hotspot('hub', h.nav_contacts, '联络', function () { goTo('contacts'); }, false, 'nav_contacts'));
    overlay.appendChild(hotspot('hub', h.nav_encyclopedia, '图鉴', function () { goTo('encyclopedia'); }, false, 'nav_encyclopedia'));
    overlay.appendChild(hotspot('hub', h.exit, '退出', exitWithAnim));
  }

  // 子视图导航与原版一致（XFL 透明按钮层）：
  // 当前页图标移到左上充当"重按返回上一层"（材料页图鉴图标作面包屑返回图鉴页），
  // 叉除材料页外保留为退出；其余烘进背景的图标只作展示，不响应点击
  function wireSubNav() {
    var back = (manifest.viewBack || {})[currentView];
    if (back) {
      overlay.appendChild(hotspot(currentView, back, '重按按钮以返回选择界面', function () {
        goTo(currentView === 'materials' ? 'encyclopedia' : 'hub');
      }));
    }
    var exit = (manifest.exits || {})[currentView];
    if (exit) overlay.appendChild(hotspot(currentView, exit, '退出', exitWithAnim));
  }

  // 图鉴六分类按键暂不接入（用户要求先移除）：图鉴页只保留左上返回与退出
  function renderEnc() { wireSubNav(); }

  function renderMaterials() {
    wireSubNav();
    var list = el('div', 'tablet-dom tablet-mat-list');
    list.style.cssText = 'left:6%;top:18%;width:34%;bottom:14%;';
    var detail = el('div', 'tablet-dom tablet-mat-detail');
    detail.style.cssText = 'left:44%;top:18%;width:44%;bottom:14%;';
    data.materials.forEach(function (m, i) {
      var row = el('button', 'tablet-row' + (i === selectedMaterial ? ' selected' : ''));
      row.type = 'button';
      var ic = el('img', 'tablet-mat-icon'); ic.alt = '';
      if (typeof Icons !== 'undefined' && Icons.resolveStatic) {
        var u = Icons.resolveStatic(m.name); if (u) ic.src = u;
      }
      row.appendChild(ic);
      row.appendChild(el('span', '', m.name));
      if (m.infra) row.appendChild(el('em', 'tablet-mat-tag', '基建'));
      listen(row, 'click', function () { selectedMaterial = i; status(''); render(); });
      list.appendChild(row);
    });
    overlay.appendChild(list); overlay.appendChild(detail);
    var m = data.materials[selectedMaterial];
    if (m) {
      detail.appendChild(el('h3', '', m.name));
      detail.appendChild(el('p', 'tablet-dim', '类别 ' + m.typeId + (m.infra ? ' · 基建用途' : '')));
      var info = el('pre', 'tablet-mat-info', m.info || '暂无掉落情报');
      detail.appendChild(info);
    } else {
      detail.appendChild(el('p', 'tablet-dim', '← 选择左侧材料查看掉落情报'));
    }
    if (selectedMaterial < 0 && data.materials.length) { selectedMaterial = 0; render(); return; }
  }

  // 联络页（原 XFL 联络列表）：行点击只换 NPC头像；进入商店/终端通信是
  // 两个固定透明按钮盖在烘焙文字上（无 web 外框、无侧栏按钮）
  function renderContacts() {
    wireSubNav();
    var cb = (manifest.contactBounds || {});
    var rows = cb.rows || [];
    // 行直接挂 overlay：% 定位以舞台为锚（空容器会塌成 0×0 导致行不可见）
    data.contacts.forEach(function (c, i) {
      var row = el('button', 'tablet-dom tablet-contact-row' + (i === selectedContact ? ' selected' : ''));
      row.type = 'button'; row.textContent = c.name;
      if (rows[i]) row.style.cssText = hsStyle('contacts', rows[i]);
      listen(row, 'click', function () { selectedContact = i; status(''); render(); });
      overlay.appendChild(row);
    });
    if (selectedContact < 0 && data.contacts.length) selectedContact = 0;
    var c = data.contacts[selectedContact];
    if (!c) return;
    var face = el('div', 'tablet-dom tablet-contact-face');
    if (cb.portrait) face.style.cssText = hsStyle('contacts', cb.portrait);
    if (c.portrait) {
      // 原 XFL：loadMovie 原图 + 头像框 overflow 裁剪（不压缩原图）。
      // PNG 是 400×400 原尺寸，天然比例 1:1，等比 cover 铺满 200×200 框。
      var img = el('img'); img.alt = c.name; img.draggable = false;
      img.src = ASSETS + c.portrait;
      face.appendChild(img);
    }
    overlay.appendChild(face);
    // domain 'tablet' → AS2 tabletOpenNpcShop → openNpcShop(source='tablet_contacts')
    // 按钮字形在原版是 EditText（ffdec 帧导出不产 text def，烘焙只剩边框），
    // 用 DOM 文字盖在烘焙边框上补回标签
    if (cb.shop) {
      overlay.appendChild(hotspot('contacts', cb.shop, '进入商店', function () {
        sfx('button_01.wav');
        status('正在呼叫商店…');
        domainRequest('open_npc_shop', { shopId: c.shopId }, {}, function (resp) {
          if (resp && resp.success === false) {
            status('商店链路：' + respErrorText(resp));
            return;
          }
          status('商店面板已受理');
          // 回执只证明 AS2 已发出 panel_request；受理成功后本 webview 会被
          // npcshop 面板换掉。6s 后本文档仍活着 = 未开出来，给真实原因提示
          armSwitchWatchdog('商店面板未打开：商店不存在或入口被占用');
        });
      }));
      var shopText = el('div', 'tablet-dom tablet-contact-btnlabel', '进入商店');
      shopText.style.cssText = hsStyle('contacts', cb.shop);
      overlay.appendChild(shopText);
    }
    // domain 'tablet' → AS2 openRagTerminal → agent.启动外部RAG工具
    // 按终端可用性显隐：快照未给出可用信号时不渲染按钮
    if (cb.ragchat && ragAvailable) {
      overlay.appendChild(hotspot('contacts', cb.ragchat, '终端通信', function () {
        sfx('button_01.wav');
        status('正在接通终端…');
        domainRequest('open_ragchat', {}, {}, function (resp) {
          if (resp && resp.success === false) {
            status('终端链路：' + respErrorText(resp));
            return;
          }
          status('通信终端已受理');
          // 就绪失败（CFN-RAG-v*.exe 缺失/未就绪）原本只回 AS2 toast，
          // 被 WebView 挡住不可见——6s 未换面板即在状态栏给出可执行提示
          armSwitchWatchdog('终端未响应：请确认 CFN-RAG 通讯终端程序已就绪');
        });
      }));
      var ragText = el('div', 'tablet-dom tablet-contact-btnlabel', '终端通信');
      ragText.style.cssText = hsStyle('contacts', cb.ragchat);
      overlay.appendChild(ragText);
    }
  }

  // 升级需求行（原 XFL 打印基建升级需求：当前等级数据=Level[当前等级]，即升到下一级的成本）
  // 金币/材料/技能逐行列出 所需/拥有，拥有数来自权威 assets 快照；未同步时 own=null
  function infraCostRows(it, lv) {
    var d = it.levels[lv] || {};
    var rows = [];
    if (d.price > 0) {
      rows.push({ label: '金币', icon: '金钱', need: d.price,
        own: infraAssets ? (infraAssets.money || 0) : null });
    }
    (d.materials || []).forEach(function (m) {
      rows.push({ label: m.name, icon: m.name, need: m.count,
        own: infraAssets && infraAssets.materials ? (infraAssets.materials[m.name] || 0) : null });
    });
    (d.skills || []).forEach(function (s) {
      rows.push({ skill: true, label: '技能[' + s.name + ']', need: s.level,
        own: infraAssets && infraAssets.skills ? infraAssets.skills[s.name] : null });
    });
    return rows;
  }
  // 本地只做可见的缺口预判；AS2 仍是升级事务的最终权威。
  function infraShortageText(rows) {
    if (!infraAssets) return '物资数量尚未同步，请稍后重试';
    var firstShort = '', unknown = false;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (r.own == null) { unknown = true; continue; }
      if (r.own >= r.need) continue;
      var unit = r.skill ? '级' : '';
      var msg = r.label + '不足（需要' + r.need + unit + '，当前' + r.own + unit + '）';
      if (r.skill) return msg; // 技能门槛优先于材料，避免长材料列表遮挡根因
      if (!firstShort) firstShort = msg;
    }
    return unknown ? '部分资源与技能持有量未同步，请稍后重试' : firstShort;
  }
  function infraCostRowEl(r) {
    var known = r.own != null;
    var ok = known && r.own >= r.need;
    var row = el('div', 'tablet-infra-cost' + (known ? (ok ? ' ok' : ' short') : ''));
    if (r.icon) {
      var ic = el('img', 'tablet-infra-cost-icon'); ic.alt = '';
      var u = (typeof Icons !== 'undefined' && Icons.resolveStatic) ? Icons.resolveStatic(r.icon) : null;
      if (u) ic.src = u; else ic.style.display = 'none';
      row.appendChild(ic);
    }
    row.appendChild(el('span', 'tablet-infra-cost-name', r.label));
    row.appendChild(el('span', 'tablet-infra-cost-qty',
      r.need + (known ? '/' + r.own : '/?') + (r.skill ? '级' : '')));
    return row;
  }
  function infraHasMissingMaterials(it, lv) {
    if (!infraSynced || !infraAssets || lv == null || lv >= it.maxLevel) return false;
    var rows = infraCostRows(it, lv);
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r || r.skill || r.label === '金币') continue;
      if (r.own != null && r.own < r.need) return true;
    }
    return false;
  }
  function renderInfraReq(reqEl, it, lv) {
    reqEl.textContent = '';
    var head = '当前等级：' + (lv == null ? 0 : lv);
    if (lv == null || lv >= it.maxLevel) {
      reqEl.appendChild(el('div', 'tablet-infra-req-head', head + '，已达到最大等级。'));
      return;
    }
    var headRow = el('div', 'tablet-infra-req-head tablet-infra-req-head-row');
    headRow.appendChild(el('span', 'tablet-infra-req-title', head + '，升到下一级需要：'));
    if (infraHasMissingMaterials(it, lv)) {
      var buyBtn = el('button', 'tablet-infra-remote-buy-btn', remoteBuyBusy ? '核算中…' : '补齐材料');
      buyBtn.type = 'button';
      buyBtn.disabled = !!(upgradeBusy || remoteBuyBusy);
      buyBtn.title = '从已解锁金币 NPC 商店远程补齐可购材料（另收 30% 免跑腿费）';
      buyBtn.setAttribute('data-tablet-remote-buy', 'true');
      listen(buyBtn, 'mouseenter', function () { cue('hover'); });
      listen(buyBtn, 'click', function () {
        cue('toggle');
        requestRemoteBuyPreview(it);
      });
      headRow.appendChild(buyBtn);
    }
    reqEl.appendChild(headRow);
    var rows = infraCostRows(it, lv);
    var skillGate = el('div', 'tablet-infra-req-head');
    var list = el('div', 'tablet-infra-req-list');
    rows.forEach(function (r) {
      // 固定显示技能门槛，只有材料/金币滚动；长列表不会藏起技能要求。
      (r.skill ? skillGate : list).appendChild(infraCostRowEl(r));
    });
    if (skillGate.childNodes.length) reqEl.appendChild(skillGate);
    reqEl.appendChild(list);
  }
  var remoteBuyBusy = false, remoteModal = null;
  function remoteBuyFocusTarget(it, allowProjectRow) {
    if (currentView !== 'infrastructure' || switching || closingOnce) return null;
    var row = overlay.querySelector('.tablet-infra-row.selected');
    if (!row || row.textContent !== it.name) return null;
    // 基建反馈可能重建入口；补齐后入口消失时还给同一项目行。
    return overlay.querySelector('[data-tablet-remote-buy]:enabled') || (allowProjectRow ? row : null);
  }
  function restoreRemoteBuyFocus(it) {
    var target = remoteBuyFocusTarget(it, true);
    if (target) target.focus({ preventScroll: true });
  }
  function closeRemoteModal(restoreFocus) {
    if (!remoteModal) return;
    var modal = remoteModal;
    remoteModal = null;
    modal.scope.destroy();
    modal.backdrop.remove();
    if (restoreFocus !== false) restoreRemoteBuyFocus(modal.item);
  }
  function dismissRemoteModal() {
    if (!remoteModal) return false;
    cue('back');
    closeRemoteModal();
    return true;
  }
  function fmtNum(v) {
    var n = Number(v || 0);
    return isNaN(n) ? '0' : n.toLocaleString();
  }
  function showRemoteBuyModal(it, quote) {
    closeRemoteModal(false);
    if (!stage || !stage.isConnected || !quote) return;
    var backdrop = el('div', 'tablet-remote-modal-backdrop');
    var dialog = el('div', 'tablet-remote-modal');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');

    var title = el('h3', 'tablet-remote-modal-title', (it.name || '基建') + ' · 补齐所需材料');
    title.id = 'tablet-remote-modal-title';
    dialog.setAttribute('aria-labelledby', title.id);
    dialog.appendChild(title);
    var buyList = quote.purchasableItems || [];
    var cantList = quote.unpurchasableItems || [];
    var msgText = '';
    if (!buyList.length) {
      msgText = '当前缺失材料均无法从已解锁金币 NPC 商店购买，请查看下方原因说明。';
    } else if (!quote.canAfford) {
      msgText = '以上可购材料与 30% 免跑腿费合计需要 ' + fmtNum(quote.totalCost) + ' 金币，当前持有金币不足。';
    } else if (cantList.length) {
      msgText = '将为您代购所有可从已解锁金币 NPC 商店买到的材料（其余不可购项保留缺口）。';
    } else {
      msgText = '将为您从已解锁金币 NPC 商店补齐全部缺失材料，并另收 30% 免跑腿费（向上取整）。';
    }
    dialog.appendChild(el('div', 'tablet-remote-modal-msg', msgText));

    var detailLines = [];
    if (buyList.length) {
      detailLines.push('【可远程代购清单】');
      buyList.forEach(function (item) {
        detailLines.push('・' + item.displayName + ' ×' + fmtNum(item.quantity)
          + '（' + item.shopLabel + ' · 单价 ' + fmtNum(item.unitPrice)
          + ' 金币，小计 ' + fmtNum(item.lineTotal) + ' 金币）');
      });
      detailLines.push('');
      var rateNote = quote.buyRatePermille !== 1000
        ? '（含商店折扣倍率 ' + (quote.buyRatePermille / 10).toFixed(1).replace(/\.0$/, '') + '%）'
        : '';
      detailLines.push('材料原价小计：' + fmtNum(quote.baseTotal) + ' 金币' + rateNote);
      detailLines.push('免跑腿费（+30% 向上取整）：' + fmtNum(quote.errandFee) + ' 金币');
      detailLines.push('合计需支付：' + fmtNum(quote.totalCost) + ' 金币（当前持有 ' + fmtNum(quote.balance) + ' 金币）');
    }
    if (detailLines.length) {
      dialog.appendChild(el('div', 'tablet-remote-modal-body', detailLines.join('\n')));
    }
    if (cantList.length) {
      var warnLines = ['【无法远程购买的缺失材料】'];
      cantList.forEach(function (cant) {
        warnLines.push('・' + cant.displayName + '（缺 ' + fmtNum(cant.missingQty) + '）：' + cant.reasonLabel);
      });
      dialog.appendChild(el('div', 'tablet-remote-modal-warn', warnLines.join('\n')));
    }

    var actions = el('div', 'tablet-remote-modal-actions');
    var initialFocus;
    if (quote.canCommit === true) {
      var cancelBtn = el('button', 'tablet-remote-modal-btn', '取消');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', dismissRemoteModal);
      actions.appendChild(cancelBtn);

      var confirmBtn = el('button', 'tablet-remote-modal-btn primary',
        '确认支付 ' + fmtNum(quote.totalCost) + ' 金币');
      confirmBtn.type = 'button';
      confirmBtn.addEventListener('click', function () {
        cue('activate');
        commitRemoteBuy(it, quote);
      });
      actions.appendChild(confirmBtn);
      initialFocus = cancelBtn;
    } else {
      var closeBtn = el('button', 'tablet-remote-modal-btn primary', '知道了');
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', dismissRemoteModal);
      actions.appendChild(closeBtn);
      initialFocus = closeBtn;
    }
    dialog.appendChild(actions);
    backdrop.appendChild(dialog);
    backdrop.addEventListener('click', function (ev) {
      if (ev.target === backdrop) dismissRemoteModal();
    });
    var scope = new WorkbenchFocus.FocusScope({
      root: dialog, initialFocus: initialFocus, underlay: overlay, restoreFocus: false,
      onEscape: dismissRemoteModal
    });
    stage.appendChild(backdrop);
    remoteModal = { backdrop: backdrop, scope: scope, item: it, quote: quote };
    scope.activate();
  }
  function requestRemoteBuyPreview(it) {
    if (!it || upgradeBusy || remoteBuyBusy) return;
    var viewRevision = infraViewRevision;
    remoteBuyBusy = true;
    render();
    status('正在核算可补齐材料…');
    domainRequest('remote_buy_preview', { name: it.name },
      { kind: 'remote_buy_preview', singleFlight: true },
      function (resp) {
        remoteBuyBusy = false;
        if (currentView === 'infrastructure' && !switching) render();
        if (viewRevision !== infraViewRevision || !remoteBuyFocusTarget(it, true)) return;
        if (resp && resp.success) {
          status('');
          if (remoteBuyFocusTarget(it, false)) showRemoteBuyModal(it, resp);
          else restoreRemoteBuyFocus(it);
        } else {
          cue('illegal');
          status('补齐核算失败：' + respErrorText(resp));
          restoreRemoteBuyFocus(it);
        }
      });
  }
  function commitRemoteBuy(it, quote) {
    if (!remoteModal || remoteModal.quote !== quote || upgradeBusy || remoteBuyBusy
        || !quote.quoteToken) return;
    var viewRevision = infraViewRevision;
    closeRemoteModal(false);
    remoteBuyBusy = true;
    render();
    status('正在远程采购材料…');
    domainRequest('remote_buy_commit', { name: it.name, expectedQuoteToken: quote.quoteToken },
      { kind: 'remote_buy_commit', write: true, singleFlight: true },
      function (resp) {
        remoteBuyBusy = false;
        if (resp && resp.infrastructure && typeof resp.infrastructure === 'object') {
          infraLevels = resp.infrastructure; infraSynced = true;
        }
        if (resp && resp.assets && typeof resp.assets === 'object') infraAssets = resp.assets;
        if (resp && resp.success) {
          cue('activate');
          status((resp.name || it.name) + ' 已补齐可购材料，花费 ' + fmtNum(resp.totalCost) + ' 金币');
        } else {
          cue('illegal');
          status(resp && resp.unknown
            ? '补齐结果未知——以基地实际资产为准'
            : '补齐失败：' + respErrorText(resp));
        }
        if (currentView === 'infrastructure') {
          var restoreFocus = document.activeElement === document.body;
          render();
          if (restoreFocus && viewRevision === infraViewRevision) restoreRemoteBuyFocus(it);
        }
      });
  }

  // 写权走 AS2 tabletInfraUpgrade 回环；unknown 结果不乐观显示
  function doUpgrade(it) {
    if (!it || upgradeBusy || remoteBuyBusy) return;
    closeRemoteModal();
    upgradeBusy = true;
    domainRequest('upgrade', { name: it.name },
      { kind: 'upgrade', write: true, singleFlight: true },
      function (resp) {
        upgradeBusy = false;
        if (resp && resp.infrastructure && typeof resp.infrastructure === 'object') {
          infraLevels = resp.infrastructure; infraSynced = true;
        }
        if (resp && resp.assets && typeof resp.assets === 'object') infraAssets = resp.assets;
        if (resp && resp.ragAvailable === true) ragAvailable = true;
        if (resp && resp.ragAvailable === false) ragAvailable = false;
        if (resp && resp.success) {
          status((resp.name || it.name) + ' 已升级' + (resp.level != null ? '至 LV ' + resp.level : ''));
        } else {
          cue('illegal');
          status(resp && resp.unknown
            ? '升级结果未知——以基地实际状态为准'
            : '升级失败：' + respErrorText(resp));
        }
        if (currentView === 'infrastructure') render();
      });
    render();
    status('升级请求已发送…');
  }

  // 基建页（原 XFL 基建内容整体）：左 = 滑动按钮栏行覆盖槽位，
  // 右 = 名字/简介/升级需求对准烘焙文本框，升级 = 透明按钮盖在烘焙按钮上
  function renderInfra() {
    wireSubNav();
    var ib = manifest.infraBounds || {};
    var rowBoxes = manifest.infraRows || [];
    var entries = infraSynced
      ? data.infrastructure.filter(function (it) { return infraLevels[it.name] != null; })
      : data.infrastructure;
    var list = el('div', 'tablet-dom tablet-infra-list');
    if (ib.list) list.style.cssText = hsStyle('infrastructure', ib.list);
    // 行高/行距沿用烘焙槽位几何（% 相对列表容器高），超出 8 项在槽位容器内滚动
    if (rowBoxes.length > 1 && ib.list) {
      list.style.setProperty('--row-h', (rowBoxes[0].h / ib.list.h * 100).toFixed(3) + '%');
      list.style.setProperty('--row-gap',
        ((rowBoxes[1].y - rowBoxes[0].y - rowBoxes[0].h) / ib.list.h * 100).toFixed(3) + '%');
    }
    entries.forEach(function (it, i) {
      var row = el('button', 'tablet-infra-row' + (i === selectedInfra ? ' selected' : ''));
      row.type = 'button'; row.textContent = it.name;
      listen(row, 'click', function () {
        if (selectedInfra !== i) infraViewRevision++;
        selectedInfra = i;
        status('');
        render();
      });
      list.appendChild(row);
    });
    overlay.appendChild(list);

    // 烘焙滚动条（rail/thumb）只作视觉底；在其上叠透明拖拽热点驱动 list.scrollTop——
    // 原版 scrollbutton 拖动语义；无内容可滚时拖拽自然无位移
    if (ib.thumb && ib.rail) {
      var maxScrollTop = function () { return Math.max(0, list.scrollHeight - list.clientHeight); };
      // 可见滑块：烘焙 thumb 只是初始帧，滚动时需要跟随 thumb 位置的可视层
      var thumbEl = el('div', 'tablet-dom tablet-infra-thumb');
      var vbInfra = vb('infrastructure');
      var railY = (ib.rail.y - vbInfra.y) / vbInfra.h * 100;
      var thumbH = ib.thumb.h / vbInfra.h * 100;
      thumbEl.style.left = ((ib.thumb.x - vbInfra.x) / vbInfra.w * 100).toFixed(3) + '%';
      thumbEl.style.width = (ib.thumb.w / vbInfra.w * 100).toFixed(3) + '%';
      thumbEl.style.height = thumbH.toFixed(3) + '%';
      var railRange = ib.rail.h - ib.thumb.h;
      var syncThumb = function () {
        var frac = maxScrollTop() > 0 ? list.scrollTop / maxScrollTop() : 0;
        thumbEl.style.top = ((ib.rail.y + railRange * frac - vbInfra.y) / vbInfra.h * 100).toFixed(3) + '%';
      };
      syncThumb();
      listen(list, 'scroll', syncThumb);
      overlay.appendChild(thumbEl);
      var drag = hotspot('infrastructure', ib.rail, '滚动条', function () {});
      drag.style.cursor = 'ns-resize';
      var dragStartY = 0, dragStartScroll = 0, dragging = false;
      var onMove = function (ev) {
        if (!dragging) return;
        var scrollable = maxScrollTop();
        var trackPx = Math.max(1, drag.clientHeight - thumbEl.clientHeight);
        list.scrollTop = dragStartScroll + (ev.clientY - dragStartY) / trackPx * scrollable;
      };
      var onUp = function () { dragging = false; };
      listen(drag, 'mousedown', function (ev) {
        dragging = true; dragStartY = ev.clientY; dragStartScroll = list.scrollTop;
        ev.preventDefault();
      });
      listen(document, 'mousemove', onMove);
      listen(document, 'mouseup', onUp);
      overlay.appendChild(drag);
    }

    if (selectedInfra < 0) selectedInfra = 0;
    var it = entries[selectedInfra];
    var lv = it ? infraLevels[it.name] : null;
    var nameEl = el('div', 'tablet-dom tablet-infra-name', it ? it.name : '');
    if (ib.name) nameEl.style.cssText = hsStyle('infrastructure', ib.name);
    overlay.appendChild(nameEl);
    var descEl = el('div', 'tablet-dom tablet-infra-desc');
    if (ib.desc) descEl.style.cssText = hsStyle('infrastructure', ib.desc);
    overlay.appendChild(descEl);
    var reqEl = el('div', 'tablet-dom tablet-infra-req');
    if (ib.req) reqEl.style.cssText = hsStyle('infrastructure', ib.req);
    overlay.appendChild(reqEl);
    if (it) {
      var cur = it.levels[lv] || it.levels[0];
      descEl.textContent = (cur && cur.description) || '';
      renderInfraReq(reqEl, it, lv);
    } else {
      descEl.textContent = infraSynced ? '尚未发现任何基建项目' : '点击左侧列表查看基建内容';
    }
    // 升级：透明热点盖烘焙的基建升级按钮；无快照/未解锁/满级/在途禁点。
    // 音走通用工作台合成 cue：悬停 hover、可升级点击 toggle、
    // 条件不足点击 illegal（本地按 assets 快照预判，不发请求）
    if (ib.upgrade) {
      var canAct = !!(it && infraSynced && lv != null && lv < it.maxLevel && !upgradeBusy);
      var upHot = hotspot('infrastructure', ib.upgrade, '升级', function () {
        if (upgradeBusy || remoteBuyBusy) return;
        var shortage = infraShortageText(infraCostRows(it, lv));
        if (shortage) {
          cue('illegal');
          status(shortage);
          return;
        }
        cue('toggle');
        doUpgrade(it);
      }, !canAct);
      if (canAct) listen(upHot, 'mouseenter', function () { cue('hover'); });
      overlay.appendChild(upHot);
    }
  }

  // domain snapshot：向 AS2 拉取权威基建等级快照
  function requestSnapshot() {
    domainRequest('snapshot', {}, { kind: 'snapshot', latestWins: true }, function (resp) {
      if (resp && resp.infrastructure && typeof resp.infrastructure === 'object') {
        infraLevels = resp.infrastructure;
        infraSynced = true;
      }
      if (resp && resp.assets && typeof resp.assets === 'object') infraAssets = resp.assets;
      if (resp && resp.ragAvailable === true) ragAvailable = true;
      if (resp && resp.ragAvailable === false) ragAvailable = false;
      if (resp && resp.success === false) {
        status('基建信息同步失败：' + respErrorText(resp));
      }
      // 基建页刷新需求行；联络页按 ragAvailable 补/撤终端通信按钮
      if (currentView === 'infrastructure' || currentView === 'contacts') render();
    });
  }

  // ── 启动动画：manifest.intro 逐元件 WAAPI 重放原版「平板初始化」──
  //    两段式：①组装补间（bg 淡入 → WP logo 扫入淡出 → 环件组装）播完 3s；
  //    ②带 spin 标记的元件转入绕心自旋常驻等待，点击屏幕才整体淡出 →
  //    hub 底图与三图标淡入（原 XFL"轻按屏幕唤起按键"语义）。
  //    keys: o=时间占比 a=透明度 tx/ty=自身%位移 s=缩放 r=旋转度 c=裁剪窗
  var introAnims = [];
  function keyTransform(k) {
    return 'translate(' + (k.tx || 0) + '%,' + (k.ty || 0) + '%)'
      + ' scale(' + (k.s != null ? k.s : 1) + ') rotate(' + (k.r || 0) + 'deg)';
  }
  function introDone(wrap) {
    if (wrap._done) return;
    wrap._done = true;
    // 点击屏幕：只去掉动画元件——环件/膜/红字各自淡出；bg.png 保持原位
    // 作背景不动，淡出结束才一次性换 hub.svg（同一帧艺术单次切图）。
    // 旧做法是 bg.png 淡出与 hub.svg 淡入双层交叉，两幅近似但不重合的
    // 面板边框错位重影 → 明显闪烁/位置跳变
    sfx('button_01.wav');
    startAmbient();
    introAnims.forEach(function (a) { try { a.cancel(); } catch (e) {} });
    introAnims.length = 0;
    var els = wrap.querySelectorAll('.tablet-intro-el');
    for (var i = 0; i < els.length; i++) {
      if (els[i].src && els[i].src.indexOf('frame.svg') >= 0) continue; // 背景不动
      (function (e2) {
        if (getComputedStyle(e2).display === 'none') return;
        try {
          // 从当前透明度起播——强制 1 起点会把已淡出的元件拉回再闪
          e2.animate([{ opacity: getComputedStyle(e2).opacity }, { opacity: 0 }],
            { duration: 300, fill: 'forwards', easing: 'ease-out' });
        } catch (e) { e2.style.opacity = '0'; }
      })(els[i]);
    }
    setTimeout(function () {
      bg.style.visibility = '';                 // frame + hub 内容一次性就位
      if (bgView) bgView.style.visibility = '';
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      if (introWrap === wrap) introWrap = null;
      NAV_KEYS.forEach(function (k, i) {        // 图标交错淡入（也是淡入）
        var img = navIcons[k];
        if (!img) return;
        img.hidden = false;
        img.style.transitionDelay = (i * 70) + 'ms';
        requestAnimationFrame(function () { img.classList.add('shown'); });
      });
      setTimeout(function () {
        NAV_KEYS.forEach(function (k) { if (navIcons[k]) navIcons[k].style.transitionDelay = '0ms'; });
      }, 900);
    }, 340);
  }
  function playIntro() {
    var spec = manifest && manifest.intro;
    if (!spec || !spec.elements || !stage || !stage.isConnected) return;
    if (introWrap) { try { introWrap.remove(); } catch (e) {} }
    var wrap = el('div', 'tablet-intro-wrap');
    var dur = spec.duration || 3000;
    spec.elements.forEach(function (e2) {
      var img;
      if (e2.text != null) {
        img = el('div', 'tablet-intro-el' + (e2.cls ? ' ' + e2.cls : ''), e2.text);
      } else {
        img = el('img', 'tablet-intro-el');
        img.alt = ''; img.draggable = false;
        img.src = ASSETS + e2.img;
      }
      // 元件坐标是 XFL sprite 局部空间；hub.svg 的 viewBox 里该 sprite 偏置
      // (+205.05,+5.2)，viewBox 本体 (195.75,-7.20,467.45,324.61)——不换算
      // 则 intro 元件整体偏大且与 hub 底图面板错位
      var r = e2.rect;
      img.style.cssText = e2.full
        ? 'inset:0;width:100%;height:100%;object-fit:contain;'   // 整幅 viewBox 画布
        : 'left:' + ((r[0] + 9.3) / 467.45 * 100) + '%;top:'
        + ((r[1] + 12.4) / 324.61 * 100) + '%;width:' + (r[2] / 467.45 * 100)
        + '%;height:' + (r[3] / 324.61 * 100) + '%;';
      if (e2.blend) img.style.cssText += 'mix-blend-mode:' + e2.blend + ';';
      var keys = e2.keys.map(function (k) {
        return { offset: k.o, opacity: (k.a != null ? k.a : 1), transform: keyTransform(k) };
      });
      try {
        var a = img.animate(keys, {
          duration: dur, fill: 'both',
          easing: 'cubic-bezier(.22,.61,.36,1)'   // 原 XFL CustomEase ≈ 缓出
        });
        introAnims.push(a);
        // 第二阶段：组装落位后绕心自旋常驻（等待点按）
        if (e2.spin) {
          var lastK = e2.keys[e2.keys.length - 1];
          var fromT = keyTransform(lastK);
          var toT = keyTransform({ tx: lastK.tx, ty: lastK.ty, s: lastK.s,
            r: (lastK.r || 0) + e2.spin.r });
          var loopSpec = { duration: e2.spin.ms, iterations: Infinity, easing: 'linear' };
          a.finished.then(function () {
            if (!img.isConnected) return;
            try {
              var loop = img.animate(
                [{ transform: fromT }, { transform: toT }], loopSpec);
              introAnims.push(loop);
            } catch (e) {}
          }).catch(function () {});
        }
      } catch (e) {}
      // gone：只在一阶段露面的元件——动画结束即把 opacity 钉 0 再隐藏，
      // 否则 fill 落地与 setTimeout 隐藏之间的窗口会回闪一帧
      if (e2.gone) {
        var hide = function () { img.style.opacity = '0'; img.style.display = 'none'; };
        if (a) a.finished.then(hide).catch(function () {});
        setTimeout(hide, dur + 60);
      }
      wrap.appendChild(img);
    });
    stage.appendChild(wrap);
    introWrap = wrap;
    listen(wrap, 'click', function () { introDone(wrap); });
  }

  // ── 生命周期 ──
  function requestClose(reason) {
    if (reason === 'escape' && dismissRemoteModal()) return;
    var instance = initData && initData.panelInstanceId;
    try { Panels.close(); } catch (e) {}
    try { Bridge.send({ type: 'panel', cmd: 'close', panel: 'tablet', panelInstanceId: instance }); } catch (e) {}
  }

  function createDOM() {
    shell = el('div', 'panel-scale-shell tablet-shell');
    stage = el('div', 'tablet-stage');
    // 三层底图：frame=共享背景常驻 / bgView=当前视图内容 / bgAlt=淡入中内容
    bg = el('img', 'tablet-frame'); bg.alt = ''; bg.draggable = false;
    bg.src = ASSETS + 'frame.svg';
    bgView = el('img', 'tablet-view'); bgView.alt = ''; bgView.draggable = false;
    bgAlt = el('img', 'tablet-view tablet-view-alt'); bgAlt.alt = ''; bgAlt.draggable = false; bgAlt.hidden = true;
    iconLayer = el('div', 'tablet-icons');
    NAV_KEYS.forEach(function (k) {
      var img = el('img', 'tablet-icon');
      img.alt = ''; img.draggable = false; img.hidden = true;
      img.src = ASSETS + 'nav-' + k + '.svg';
      navIcons[k] = img;
      iconLayer.appendChild(img);
    });
    overlay = el('div', 'tablet-overlay');
    hoverImg = el('img', 'tablet-hoverdesc'); hoverImg.alt = ''; hoverImg.draggable = false; hoverImg.hidden = true;
    statusEl = el('div', 'tablet-status');
    stage.appendChild(bg); stage.appendChild(bgView); stage.appendChild(bgAlt); stage.appendChild(iconLayer);
    stage.appendChild(overlay); stage.appendChild(hoverImg); stage.appendChild(statusEl);
    shell.appendChild(stage);
    return shell;
  }

  function loadData() {
    return Promise.all([
      fetch(ASSETS + 'manifest.json').then(function (r) { return r.json(); }),
      fetch(ASSETS + 'contacts.json').then(function (r) { return r.json(); }),
      fetch(ASSETS + 'materials.json').then(function (r) { return r.json(); }),
      fetch(ASSETS + 'infrastructure.json').then(function (r) { return r.json(); })
    ]).then(function (r) {
      manifest = r[0]; data.contacts = r[1]; data.materials = r[2]; data.infrastructure = r[3];
    });
  }

  function onOpen(element, data) {
    initData = data || {};
    infraLevels = (initData.infrastructure && typeof initData.infrastructure === 'object')
      ? initData.infrastructure : {};
    infraSynced = !!initData.infrastructure;
    upgradeBusy = false; remoteBuyBusy = false; closeRemoteModal(false);
    mux = createMux();
    status('载入平板数据…');
    loadData().then(function () {
      if (!shell.isConnected) return;
      status('');
      setView('hub');
      // 启动动画 = 原版「平板初始化」(cid88) 逐元件重建：manifest.intro 各元件
      // 按原 XFL 关键帧重放透明度/位移/旋转/裁剪扫入（WAAPI）。开场舞台应全透
      // ——intro 自带的空面板背景从 alpha0 淡入，期间藏起 hub 底图，INTRO_MS 后
      // 撤层归位
      // 唤起音 = XFL 初始化时间线 soundlayer（帧1 intro1、帧70 expand≈2333ms）
      sfx('intro1.wav');
      setTimeout(function () { sfx('expand.wav'); }, 2330);
      bg.style.visibility = 'hidden';
      if (bgView) bgView.style.visibility = 'hidden';  // 内容层（hub 环件）同样藏住
      playIntro();
      // 第二阶段常驻等待点按：introDone 里才恢复 hub 底图并淡入图标
      // 始终向 AS2 拉一次权威快照：initData 注入仅作打开前乐观投影
      requestSnapshot();
    }).catch(function () { status('平板数据载入失败'); });
    if (typeof PanelScale !== 'undefined') PanelScale.attach(shell, 1024, 576);
  }

  function cleanup() {
    if (mux) { try { mux.destroy(); } catch (e) {} mux = null; }
    disposers.splice(0).forEach(function (f) { try { f(); } catch (e) {} });
    manifest = null; selectedContact = selectedInfra = selectedMaterial = -1; currentView = 'hub';
    infraLevels = {}; infraSynced = false; upgradeBusy = false; remoteBuyBusy = false;
    infraViewRevision++;
    closeRemoteModal(false);
    switching = false; closingOnce = false;
    if (ambientTimer) { clearInterval(ambientTimer); ambientTimer = null; }
    for (var key in ambientImgs) { try { ambientImgs[key].remove(); } catch (e) {} }
    ambientImgs = {};
    if (shell) shell.classList.remove('closing');
    if (stage) stage.classList.remove('switching');
    if (introWrap) { try { introWrap.remove(); } catch (e) {} introWrap = null; }
    introAnims.forEach(function (a) { try { a.cancel(); } catch (e) {} });
    introAnims.length = 0;
    if (bg) bg.style.visibility = '';
    if (bgView) bgView.style.visibility = '';
    NAV_KEYS.forEach(function (k) {
      var img = navIcons[k];
      if (img) { img.classList.remove('shown'); img.hidden = true; }
    });
    if (bgAlt) { bgAlt.classList.remove('on'); bgAlt.hidden = true; }
    if (hoverImg) hoverImg.classList.remove('on');
  }

  Panels.register('tablet', {
    create: createDOM,
    onOpen: onOpen,
    onRequestClose: requestClose,
    onClose: cleanup,
    onForceClose: cleanup
  });
})();
