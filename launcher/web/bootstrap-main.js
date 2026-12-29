// Bootstrap main IIFE — launcher ↔ WebView2 protocol + view switcher + welcome flow
// 从 bootstrap.html 抽出，方便读写。所有 DOM id 依赖 bootstrap.html。

(function() {
  'use strict';

  // ── 元素引用 ──
  var logEl = document.getElementById('log');
  var stateBadge = document.getElementById('state-badge');
  var retryBtn = document.getElementById('btn-retry');
  var cancelLaunchBtn = document.getElementById('btn-cancel-launch');
  var stage = document.getElementById('launcher-stage');
  var stageScale = PanelScale.attach(stage, 1024, 576);
  window.addEventListener('pagehide', function(event) { if (!event.persisted) stageScale.detach(); });
  var fullscreenButton = document.getElementById('btn-fullscreen');
  var hostFullscreen = null;
  function displayFullscreen(enabled) {
    fullscreenButton.textContent = enabled ? '退出全屏' : '全屏';
    fullscreenButton.setAttribute('aria-pressed', String(enabled));
  }
  var viewWelcome = document.getElementById('view-welcome');
  var viewSlots = document.getElementById('view-slots');
  var viewCharacterCreate = document.getElementById('view-character-create');
  var welcomeSlotNameEl = document.getElementById('welcome-slot-name');
  var welcomeSlotTimeEl = document.getElementById('welcome-slot-time');
  var btnConfirmStart = document.getElementById('btn-confirm-start');
  var btnSwitchSlot = document.getElementById('btn-switch-slot');
  var btnWelcomeNew = document.getElementById('btn-welcome-new');
  var btnWelcomeNewSep = document.querySelector('#view-welcome .hero-link-sep');
  var chkIntro = document.getElementById('chk-intro');
  var fontPackBox = document.getElementById('welcome-fontpack');
  var fontPackText = document.getElementById('welcome-fontpack-text');
  var fontPackBtn = document.getElementById('welcome-fontpack-install');
  var fontPackCancelBtn = document.getElementById('welcome-fontpack-cancel');
  var fontPackSkip = document.getElementById('welcome-fontpack-skip');
  var fontPackProgressBox = document.getElementById('welcome-fontpack-progress');
  var fontPackBarFill = document.getElementById('welcome-fontpack-bar-fill');
  var fontPackBytesEl = document.getElementById('welcome-fontpack-bytes');
  var storageAlertEl = document.getElementById('welcome-storage-alert');
  var storageAlertTitleEl = document.getElementById('welcome-storage-title');
  var storageAlertDetailEl = document.getElementById('welcome-storage-detail');
  var storageAlertFixBtn = document.getElementById('welcome-storage-fix');

  // ── Phase D Step D12: launch-in-flight 本地状态 ──
  var _launchInFlight = false;
  function setLaunchInFlight(flag) {
    _launchInFlight = flag;
    refreshBackendSwitch();
    if (flag) document.body.classList.add('launch-in-flight');
    else document.body.classList.remove('launch-in-flight');
  }

  // 原版 10 个预设槽位
  var PRESET_SLOTS = [
    'crazyflasher7_saves',  'crazyflasher7_saves1', 'crazyflasher7_saves2',
    'crazyflasher7_saves3', 'crazyflasher7_saves4', 'crazyflasher7_saves5',
    'crazyflasher7_saves6', 'crazyflasher7_saves7', 'crazyflasher7_saves8',
    'crazyflasher7_saves9'
  ];
  var SLOT_NAME_RE = /^[a-zA-Z0-9_-]{1,32}$/;

  var lastSlotsFromLauncher = [];
  var _lastLaunchState = 'Idle';
  // 主片、档案根和重启资格都由宿主决定。网页只请求切换，不转交槽位或启动参数。
  var backendBox = document.getElementById('dev-backend');
  var modeButtons = Array.from(backendBox.querySelectorAll('[data-player]'));
  var backendNote = document.getElementById('dev-backend-note');
  var backend = null, available = {}, backendBusy = false, backendTimer = null;
  var trialLocked = false, rememberChoice = false, backendNotice = '';
  var labels = { 'fp20':'FP20', 'swf2es-0.1.75':'swf2es 0.1.75 WGC 窗口捕获',
    'swf2es-0.1.75-visual':'swf2es 0.1.75 DComp 直显（实验）' };
  var visualWarning = document.getElementById('dev-visual-warning');
  var interpolationBox = document.getElementById('dev-interpolation');

  function refreshBackendSwitch() {
    if (!backend) return;
    var locked = backendBusy || _launchInFlight || _lastLaunchState !== 'Idle';
    btnConfirmStart.disabled = btnSwitchSlot.disabled = btnWelcomeNew.disabled = retryBtn.disabled = backendBusy;
    modeButtons.forEach(function(button) {
      var key = button.dataset.player, current = key === backend;
      button.hidden = trialLocked && !current;
      button.setAttribute('aria-pressed', String(current));
      button.disabled = trialLocked || current || locked || !available[key];
      button.title = labels[key] + (trialLocked ? ' · 试验槽已锁定主片' : current ? ' · 当前主片' : available[key] ? ' · 切换并重启' : ' · 请更新播放器组件');
    });
  }

  function showBackendState(busy, error) {
    backendBusy = busy;
    backendBox.hidden = false;
    backendBox.dataset.state = busy ? 'busy' : error ? 'error' : 'idle';
    // Keep the visual limitation visible even while locked, switching or reporting an error.
    visualWarning.hidden = backend !== 'swf2es-0.1.75-visual';
    interpolationBox.hidden = backend === 'fp20';
    var profile = trialLocked ? '试验槽 · 主片已锁定' : '角色进度互通 · SOL 独立';
    if (backend !== 'fp20') profile += ' · 插帧关';
    var memory = trialLocked ? '' : rememberChoice ? ' · 预热或启动成功后记住选择' : ' · 仅本次';
    backendNote.textContent = busy ? '正在校验并重启…' : error || backendNotice || profile;
    backendNote.title = error || [backendNotice, labels[backend], profile].filter(Boolean).join(' · ') + memory;
    clearTimeout(backendTimer);
    if (busy) backendTimer = setTimeout(function() {
      backendNote.textContent = '仍在等待重启，请勿重复启动';
    }, 60000);
    refreshBackendSwitch();
  }

  function acceptBackendStatus(msg) {
    if (msg.type !== 'bootstrap' || typeof msg.backend !== 'string'
        || !Object.prototype.hasOwnProperty.call(labels, msg.backend)
        || typeof msg.available !== 'boolean' || typeof msg.busy !== 'boolean') return;
    var error = typeof msg.error === 'string' ? msg.error : '';
    if (backendBusy && msg.backend === backend && !msg.busy && !error) return;
    var failed = backendBusy && !msg.busy && error;
    backend = msg.backend;
    available = { 'fp20':msg.fpAvailable === true, 'swf2es-0.1.75':msg.wgcAvailable === true,
      'swf2es-0.1.75-visual':msg.visualAvailable === true };
    trialLocked = msg.trialLocked === true;
    rememberChoice = msg.remember === true;
    backendNotice = typeof msg.notice === 'string' ? msg.notice : '';
    setFlashStorageApplicable(backend === 'fp20');
    showBackendState(msg.busy, error);
    if (failed && window.BootstrapAlert) window.BootstrapAlert(error, {title:'主片切换未完成'});
  }

  modeButtons.forEach(function(button) {
    button.onclick = async function() {
      if (!backend || trialLocked || button.disabled || viewWelcome.hidden || !window.BootstrapConfirm) return;
      var target = button.dataset.player, from = backend;
      var ok = await window.BootstrapConfirm('主片将从 ' + labels[from] + ' 切换至 ' + labels[target] + '。', {
        title:'切换主运行时并重启',
        detail:'FP20 与 swf2es 角色进度互通 · SOL 独立。'
          + (rememberChoice ? '预热或启动成功后，本机将记住此项目的选择。' : '本次切换不会修改已记住的选择。')
          + (target === 'swf2es-0.1.75-visual' ? '直显仍在实验中，世界特效尚不完整。' : '')
          + '校验期间请勿重复启动。',
        okText:'切换并重启', danger:false
      });
      if (!ok || trialLocked || button.disabled || viewWelcome.hidden || backend !== from) return;
      showBackendState(true, '');
      if (!send({cmd:'dev_backend_switch', backend:target})) showBackendState(false, '未能发送切换请求，请重试');
    };
  });
  var _welcomeSlot = null;        // 当前欢迎页展示的默认槽位对象
  var _introActive = false;       // 片头视频是否正在播
  var _characterCreatePrepToken = null; // 建角揭幕租约；只允许当前 openRequestId 解除
  var _handlers = {};             // onMessage 注册表
  // 仅保留启动阶段的小型权威状态，供晚加载的 ESM 消费者补收最新值。
  // 不缓存任意消息，避免长期持有导入数据、诊断结果等大 payload。
  var _replayMessages = {};
  var _renamePending = '';
  var _deletePending = '';
  var _deleteRequestId, _deleteOp;
  var _archiveRequestIds = false;
  var _archiveFileDeletion = false;
  var _archiveSequence = 0;
  function nextArchiveRequestId() { return _archiveRequestIds ? ++_archiveSequence : undefined; }
  var saveManager = window.BootstrapSaveManager.create({
    primaryName: slotPrimaryName, displayName: slotDisplayName,
    formatBytes: fmtBytes, run: runSlotAction, canDeleteFiles: function () { return _archiveFileDeletion; },
    canCleanResidue: function () { return _archiveRequestIds; }
  });

  // Phase 2b: UserPrefs 字段, 初次 list_resp 前是未初始化占位 —
  //   lastPlayedSlot: null 表示"没有已记录的上次槽位" (新玩家 / 偏好文件不存在)
  //   introEnabled:   默认 false, 与 Flash 原版"加载片头动画默认关"一致
  // 这俩跟 list_resp 一起从 launcher 推过来.
  var _prefsLastPlayedSlot = null;
  var _prefsIntroEnabled = false;
  var _prefsSfxEnabled = true;
  var _prefsAmbientEnabled = false;
  var FIXED_UI_FONT_SCALE = 1.35; // 1024×576 固定画布已由 PanelScale 等比缩放，前门字号锁定校准基线
  var _prefsReceived = false;     // 首个 list_resp 到达前不做任何 config_set (避免 init 时被 onchange 回写 false 覆盖)

  // config_set 的"服务端权威对齐"机制 (Plan A+).
  // 每次 sendConfigSet(key, value, applyFn) 生成独立 requestId, applyFn 按 id 登记、按 id 消费.
  //
  // applyFn(authoritative) 的语义:
  //   无条件把 UI 对齐到参数值 (= resp.currentValue = 服务端真实值).
  //   不是"回滚到本地 prior", 不依赖客户端记忆. 失败/成功都调 applyFn, 成功下通常是
  //   幂等 no-op (optimistic UI 已经对上), 失败下把漂移的 UI 拉回服务端 rollback 后的真值.
  //
  // 协议:
  //   out: {cmd:'config_set', key, value, requestId:N}
  //   in:  {cmd:'config_set_resp', requestId:N, key, ok, error?, currentValue?}
  //   约定: 除未知 key / userPrefs 不可用外, 服务端总是附带 currentValue.
  //
  // 这一层消灭了"连续失败级联导致 UI 停在乐观中间态"的所有场景 —— 即便 optimistic prior
  // 捕获时机错位、响应乱序、多请求并发, UI 最终状态只信服务端, 不信本地记忆.
  var _configSetNextId = 1;
  var _configSetApplies = {};  // Map<requestId, applyFn(authoritative)>

  function sendConfigSet(key, value, applyFn) {
    var reqId = _configSetNextId++;
    if (applyFn) _configSetApplies[reqId] = applyFn;
    send({ cmd: 'config_set', key: key, value: value, requestId: reqId });
    return reqId;
  }

  // 用户在 slot 页主动选择的槽位 + 模式 ('normal' = 加载现有存档 / 'fresh' = 新建或重建).
  // 设置后回到欢迎页, _welcomeSlot 优先使用该槽位; 「确认」按 mode 分发到 start_game / rebuild.
  // null = 未主动选择, 欢迎页走 pickDefaultSlot 默认规则 (lastPlayedSlot / 第一个健康 preset ...).
  var _userSelectedSlot = null;
  var _userSelectedMode = null;

  // ── Web Audio 捷径 (BootstrapAudio 由 modules/audio.js 在 main 之前注入) ──
  // Autoplay policy 下 AudioContext 初始 suspended, 首次用户交互后需手动 resume.
  // audio.js 缺失或无 AudioContext 时 Audio 为 null, 所有调用点需 if (Audio) 守卫.
  var Audio = window.BootstrapAudio || null;

  function playUiCue(name) {
    if (!Audio || !name) return;
    var fn = Audio[name];
    if (typeof fn !== 'function') return;
    try {
      Audio.resume();
      fn.call(Audio);
    } catch (e) {
      logLine('tag-err', '[Audio] cue failed: ' + name + ' ' + e.message);
    }
  }

  // ── 工具 ──
  function logLine(cls, text) {
    var d = new Date(), ts = d.toTimeString().slice(0, 8);
    var span = document.createElement('span');
    span.className = cls;
    span.textContent = '[' + ts + '] ' + text + '\n';
    logEl.appendChild(span);
    logEl.scrollTop = logEl.scrollHeight;
  }

  function send(obj) {
    obj.type = 'bootstrap';
    var json = JSON.stringify(obj);
    logLine('tag-out', '→ ' + json);
    try {
      window.chrome.webview.postMessage(json);
      return true;
    }
    catch (e) {
      logLine('tag-err', 'postMessage failed: ' + e.message);
      return false;
    }
  }

  function escapeHtml(s) {
    if (s == null) return '';
    return String(s).replace(/[&<>"']/g, function(c) {
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }

  function fmtBytes(n) {
    if (!n) return '';
    if (n < 1024) return n + 'B';
    return (n / 1024).toFixed(1) + 'KB';
  }

  function presetDisplayName(slot) {
    var m = /^crazyflasher7_saves(\d*)$/.exec(slot);
    if (!m) return slot;
    var idx = m[1] === '' ? 0 : parseInt(m[1], 10);
    return '存档 ' + (idx + 1);
  }

  function slotDisplayName(slot) {
    if (slot && slot.__newEntry) return '新建存档';
    if (slot && typeof slot.displayName === 'string' && slot.displayName.trim()) return slot.displayName.trim();
    return presetDisplayName(slot && slot.slot || '');
  }

  function slotPrimaryName(slot) {
    if (slot && slot.__newEntry) return '新建存档';
    if (slot && typeof slot.characterName === 'string' && slot.characterName.trim()) {
      return slot.characterName.trim();
    }
    return slotDisplayName(slot);
  }

  function normalizeSlotDisplayName(value) {
    var runtime = window.BootstrapCharacterCreateRuntime;
    if (!runtime || typeof runtime.normalizeDisplayName !== 'function') return null;
    return runtime.normalizeDisplayName(value);
  }

  function finishRenamePending() {
    _renamePending = '';
    saveManager.setRenamePending('');
  }

  async function renameSlot(slot) {
    if (!slot || !slot.slot || slot.__newEntry) return false;
    if (_renamePending) {
      window.BootstrapAlert('已有存档正在重命名，请等待本地服务响应。');
      return false;
    }
    var current = slotDisplayName(slot);
    var input = await window.BootstrapPrompt('为“' + slotPrimaryName(slot) + '”设置存档名。', {
      archive:true, title:'重命名存档', field:'存档名', value:current, okText:'保存', danger:false,
      detail:'留空时使用角色名。'
    });
    if (input == null) return false;
    var restoreFollow = input.replace(/^\s+|\s+$/g, '') === '';
    var displayName = restoreFollow ? '' : normalizeSlotDisplayName(input);
    if (!restoreFollow && displayName === null) {
      window.BootstrapAlert('存档名须为 1–32 个可见字符，且不能包含控制字符。', {archive:true});
      playUiCue('playError');
      return false;
    }
    _renamePending = slot.slot;
    saveManager.setRenamePending(slot.slot);
    if (!send({cmd:'rename_slot', slotKey:slot.slot, displayName:displayName})) {
      finishRenamePending();
      window.BootstrapAlert('无法发送重命名请求。');
      playUiCue('playError');
      return false;
    }
    return true;
  }

  function orderedSlots(slots) {
    return slots.slice().sort(function (left, right) {
      var a = PRESET_SLOTS.indexOf(left.slot.toLowerCase());
      var b = PRESET_SLOTS.indexOf(right.slot.toLowerCase());
      if (a !== b) return (a < 0 ? PRESET_SLOTS.length : a) - (b < 0 ? PRESET_SLOTS.length : b);
      return left.slot < right.slot ? -1 : left.slot > right.slot ? 1 : 0;
    });
  }

  function findPhysicalSlot(slots, key) {
    if (!key) return null;
    var folded = key.toLowerCase();
    return slots.find(function (entry) { return entry.slot.toLowerCase() === folded; });
  }

  function newCharacterPlaceholder() {
    return {
      slot: '', corrupt: false, tombstoned: false, inconsistent: false,
      mainProgress: null, size: 0, lastModified: null, __empty: true, __newEntry: true
    };
  }

  // ── 视图切换 ──
  // 顶级视图使用同一画布；减少动态效果时立即切换。
  var _reducedMotion = false;
  try {
    var _rmQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    _reducedMotion = _rmQuery.matches;
    var _rmOnChange = function(e) { _reducedMotion = e.matches; };
    if (typeof _rmQuery.addEventListener === 'function') _rmQuery.addEventListener('change', _rmOnChange);
    else if (typeof _rmQuery.addListener === 'function') _rmQuery.addListener(_rmOnChange);
  } catch (e) {}

  var currentView = viewWelcome;
  function clearViewEnter(event) {
    if (event.animationName === 'viewEnter' || event.animationName === 'viewEnterBack') {
      event.target.classList.remove('view-enter');
    }
  }
  stage.addEventListener('animationend', clearViewEnter);
  stage.addEventListener('animationcancel', clearViewEnter);
  var homeOpener = null;
  var createOrigin = null;
  var createOpener = null;
  var hudToggle = document.getElementById('hud-toggle');

  if (hudToggle) {
    hudToggle.onclick = function() {
      var hud = document.getElementById('welcome-hud');
      if (hud && hud.dataset.tone === 'error') {
        openModal('diagnostic-log');
        return;
      }
      if (window.Factions && typeof window.Factions.cycleNext === 'function') {
        window.Factions.cycleNext(window.__factionIds || { dividerId: 'rune-divider', activeBrandId: 'welcome-hud' });
        if (Audio && Audio.playRadioTune) Audio.playRadioTune();
        if (!_reducedMotion) {
          pulseLoadingNode(document.getElementById('rune-divider'), 'is-channel-swap');
          pulseLoadingNode(document.getElementById('hud-faction'), 'is-channel-swap');
        }
      }
    };
  }

  function switchView(target, source) {
    if (window.BootTooltip) window.BootTooltip.hide();
    if (window.PanelTooltip) window.PanelTooltip.hide();
    if (source !== target && source === viewWelcome) homeOpener = document.activeElement;
    if (source !== target && source) {
      source.hidden = true;
      source.classList.remove('view-enter');
    }
    var dir = (source === viewSlots && target === viewWelcome)
      || (source === viewCharacterCreate && (target === viewWelcome || target === viewSlots))
      ? 'back' : 'forward';
    currentView = target;
    document.body.dataset.fdView = target === viewWelcome ? 'welcome' : target === viewSlots ? 'slots' : 'create';
    target.dataset.enterDir = dir;
    target.hidden = false;
    // 建角视图在 preparation 期间处于 visibility:hidden，改由揭幕接力 cc-just-revealed 负责入场，避免动画在幕后空跑。
    if (target !== source && !_reducedMotion && target !== viewCharacterCreate) target.classList.add('view-enter');
  }

  function activeView() { return currentView; }

  function showWelcome() {
    var source = activeView();
    var changed = source !== viewWelcome;
    renderWelcomeSlot();
    document.body.classList.remove('character-create-active');
    if (changed) playUiCue('playTransition');
    switchView(viewWelcome, source);
    if (changed) {
      var opener = homeOpener && viewWelcome.contains(homeOpener) && !homeOpener.disabled ? homeOpener : btnConfirmStart;
      opener.focus({preventScroll:true});
    }
  }
  function showSlots() {
    var source = activeView();
    var changed = source !== viewSlots;
    document.body.classList.remove('character-create-active');
    if (changed) playUiCue('playTransition');
    switchView(viewSlots, source);
    saveManager.open(source === viewWelcome, _welcomeSlot && _welcomeSlot.slot);
  }

  function showCharacterCreate() {
    var source = activeView();
    document.body.classList.add('character-create-active');
    if (source !== viewCharacterCreate) playUiCue('playTransition');
    switchView(viewCharacterCreate, source);
  }

  function openCharacterCreate(mode, slotKey) {
    if (!window.BootstrapCharacterCreate) return false;
    if (mode === 'rebuild' && window.BootstrapApp.getSlotMeta(slotKey)?.runtimeHandoffProtected === true) {
      window.BootstrapAlert(window.BootstrapSaveManager.handoffNotice);
      return false;
    }
    createOrigin = activeView();
    createOpener = document.activeElement;
    return window.BootstrapCharacterCreate.open(mode, slotKey);
  }

  // ── A 期翻新: 侧栏真实数据 ──
  // BUILD 块: 从 config/version.js 的 window.APP_META 派生 (v + version + channel / 第二行 tail).
  // 在 WebView2 listener 注册之前尽早调用 — 无宿主环境 (静态预览) 下 listener 注册会 throw,
  // 提前填充保证 BUILD 块仍有真实数据; APP_META 缺失时保留 HTML 占位, 不报错.
  function fillBuildMeta() {
    try {
      var meta = window.APP_META;
      if (!meta) return;
      var heroVer = document.getElementById('hero-version');
      if (heroVer) heroVer.textContent = 'v' + (meta.version || '?');
      var buildEl = document.getElementById('build-val');
      if (buildEl) {
        buildEl.innerHTML = 'v' + escapeHtml(meta.version || '?')
          + ' &middot; ' + escapeHtml(meta.channel || '?')
          + '<br>' + escapeHtml(meta.tail || '?');
      }
    } catch (e) {}
  }
  fillBuildMeta();

  // The character and archive workbenches share the launcher scene behind their surfaces.

  // 首页读数条默认展示世界观切片，仅在异常态切为宿主故障提示；#hud-chan / #hud-last 持续保底真实宿主回执。
  function channelEvent(label, detail, tone) {
    var list = document.getElementById('hud-chan');
    if (!list || !label) return;
    var entry = document.createElement('li');
    entry.textContent = label;
    if (detail) entry.title = detail;
    if (tone) entry.dataset.tone = tone;
    list.appendChild(entry);
    while (list.children.length > 5) list.firstElementChild.remove();
    var last = document.getElementById('hud-last');
    last.textContent = label;
    last.title = detail || label;
    var hud = document.getElementById('welcome-hud');
    if (tone) hud.dataset.tone = tone;
    else delete hud.dataset.tone;
    if (hudToggle) {
      if (tone === 'error') {
        hudToggle.setAttribute('aria-label', '查看启动失败诊断日志');
        hudToggle.title = (detail || label) + '（点击查看诊断日志）';
      } else {
        hudToggle.setAttribute('aria-label', '切换世界观频道');
        var fname = document.getElementById('hud-faction-name');
        var fquote = document.getElementById('hud-faction');
        if (fname && fquote && fquote.textContent) {
          hudToggle.title = fname.textContent + ' · ' + fquote.textContent + '（点击切换频道）';
        }
      }
    }
  }

  var _lastWelcomeSigSlot = '';

  function updateDecor() {
    var decor = window.PM19Decor;
    if (!decor || !decor.ready) return;
    var orbitEl = document.getElementById('hud-orbit');
    if (orbitEl) {
      orbitEl.textContent = '轨道 #' + (decor.orbit.index + 1)
        + ' · 中心 ' + decor.orbit.center.toLocaleString('zh-CN');
    }
    var badge = document.getElementById('welcome-slot-sig');
    var slotKey = (_welcomeSlot && _welcomeSlot.slot) || '';
    var slotChanged = !!slotKey && slotKey !== _lastWelcomeSigSlot && _lastWelcomeSigSlot !== '';
    window.BootstrapSaveManager.paintSignature(badge, slotKey);
    if (slotKey) _lastWelcomeSigSlot = slotKey;
    if (badge && slotChanged && !_reducedMotion) {
      badge.classList.remove('is-sig-relock');
      void badge.offsetWidth;
      badge.classList.add('is-sig-relock');
    }
    if (lastLaunchSlotKey) paintLoadingSignature(lastLaunchSlotKey);
  }

  window.addEventListener('pm19-decor-ready', updateDecor);

  // ── 欢迎页默认 slot 选择 ──
  function pickDefaultSlot() {
    var viable = orderedSlots(lastSlotsFromLauncher).filter(function (s) {
      return !window.BootstrapSaveManager.isDeleted(s) && !s.corrupt;
    });
    var selected = findPhysicalSlot(viable, _userSelectedSlot);
    if (selected) return selected;
    _userSelectedSlot = null;
    _userSelectedMode = null;
    return findPhysicalSlot(viable, _prefsLastPlayedSlot)
      || viable[0] || newCharacterPlaceholder();
  }

  // 当前 effective mode: 用户显式 mode 优先; 未显式时按 slot 状态降级 (空槽 → fresh, 否则 normal).
  function effectiveMode(s) {
    if (_userSelectedMode) return _userSelectedMode;
    if (s && s.__empty) return 'fresh';
    return 'normal';
  }

  function renderWelcomeSlot() {
    var s = pickDefaultSlot();
    _welcomeSlot = s;
    updateDecor();
    var plate = document.getElementById('welcome-slot');
    var kicker = document.getElementById('welcome-slot-kicker');
    var avatar = document.getElementById('welcome-slot-avatar');
    var levelEl = document.getElementById('welcome-slot-level');
    var hasRecords = lastSlotsFromLauncher.some(function (row) {
      return !window.BootstrapSaveManager.isDeleted(row) || window.BootstrapSaveManager.needsAttention(row);
    });
    // 首启只保留一个“新建角色”主动作；次级入口改为存档库（导入和待处理项仍在那里）。
    btnWelcomeNew.hidden = !!(s && s.__empty);
    btnWelcomeNewSep.hidden = btnWelcomeNew.hidden;
    btnSwitchSlot.textContent = s && !s.__empty ? '选择其他存档' : '导入或管理存档';
    if (!s) {
      plate.dataset.state = 'none';
      plate.dataset.slotKey = '';
      kicker.textContent = '存档';
      welcomeSlotNameEl.textContent = '无可用存档';
      if (levelEl) { levelEl.textContent = ''; levelEl.hidden = true; }
      welcomeSlotTimeEl.textContent = '—';
      welcomeSlotTimeEl.title = '';
      if (avatar) {
        avatar.hidden = true;
        if (window.BootstrapAppearance) window.BootstrapAppearance.releasePortrait(avatar);
      }
      applyConfirmLabel('normal', null);
      return;
    }
    var mode = effectiveMode(s);
    if (s.__empty) {
      plate.dataset.state = 'empty';
      plate.dataset.slotKey = '';
      kicker.textContent = '新的开始';
      welcomeSlotNameEl.textContent = hasRecords ? '暂无可继续的角色' : '还没有佣兵档案';
      if (levelEl) { levelEl.textContent = ''; levelEl.hidden = true; }
      welcomeSlotTimeEl.textContent = hasRecords ? '可以建立新角色，也可以前往存档库查看记录。' : '建立你的第一个角色，开始佣兵生涯。';
      welcomeSlotTimeEl.title = '';
      if (avatar) {
        avatar.hidden = true;
        if (window.BootstrapAppearance) window.BootstrapAppearance.releasePortrait(avatar);
      }
      applyConfirmLabel(mode, s);
      return;
    }
    var primary = slotPrimaryName(s);
    welcomeSlotNameEl.textContent = primary;
    plate.dataset.state = mode === 'fresh' ? 'rebuild' : 'live';
    plate.dataset.slotKey = s.slot || '';
    kicker.textContent = mode === 'fresh' ? '原槽重建' : '继续上次';
    if (avatar) {
      avatar.hidden = false;
      if (window.BootstrapAppearance) window.BootstrapAppearance.bindPortrait(avatar, s, primary);
    }

    var display = slotDisplayName(s);
    var progress = window.BootstrapSaveManager.progressLabel(s, primary);
    if (levelEl) {
      levelEl.textContent = progress || '';
      levelEl.hidden = !progress;
    }
    var stamp = s.lastPlayed || s.lastModified;
    var exactTime = window.BootstrapSaveManager.localTime(stamp);
    var relTime = stamp ? window.BootstrapSaveManager.relativeTime(stamp) : '';
    var parts = [
      display !== primary ? display : '',
      s.difficulty || '',
      Number.isInteger(s.storyProgress) ? '主线 ' + s.storyProgress : '',
      relTime || exactTime
    ].filter(Boolean);
    var metaHtml = parts.map(function (part) { return escapeHtml(part); })
      .join('<span class="slot-meta-sep" aria-hidden="true">&middot;</span>');
    welcomeSlotTimeEl.title = exactTime ? ((s.lastPlayed ? '最近游玩 ' : '最近保存 ') + exactTime) : '';
    if (mode === 'fresh') {
      welcomeSlotTimeEl.innerHTML = '<span class="slot-warn-tag">原数据将丢弃</span>'
        + (metaHtml ? '<span class="slot-meta-sep" aria-hidden="true">&middot;</span><span class="slot-meta-line">' + metaHtml + '</span>' : '');
    } else if (metaHtml) {
      welcomeSlotTimeEl.innerHTML = metaHtml;
    } else {
      welcomeSlotTimeEl.textContent = '—';
    }
    applyConfirmLabel(mode, s);
  }

  // 按 mode + slot 状态调整「确认」按钮文案 (Error 态由 applyState 负责 .retry 样式, 这里不动).
  function applyConfirmLabel(mode, s) {
    if (!btnConfirmStart) return;
    if (_lastLaunchState === 'Error') return;
    if (mode === 'fresh') {
      btnConfirmStart.textContent = (s && s.__empty) ? '新建角色' : '原槽重建';
    } else {
      btnConfirmStart.textContent = '继续游戏';
    }
  }

  // 需要继续在欢迎页操作的重建流程保留所选槽位。
  // showWelcome() 内部会触发 renderWelcomeSlot → applyConfirmLabel 自动反映 mode.
  function selectSlotAndReturn(slotName, mode) {
    _userSelectedSlot = slotName;
    _userSelectedMode = mode;
    showWelcome();
  }

  // ── 片头视频 / 加载 overlay (Phase 2b-ext: 并行 Flash 加载) ──
  // 两相 overlay:
  //   [video 相] ov.on (无 loading 类): 视频播放, 跳过按钮可见, ESC=跳过→onVideoDone
  //   [loading 相] ov.on.loading: spinner + "启动中", ESC=cancel_launch
  //
  // 关键设计: start_game 在点"确认"的瞬间立即发 (而非视频结束后), 带上:
  //   deferReveal:true          — launcher 到 Ready 时不立即 panel swap
  //   requireFlashReveal:true   — 等 Flash 封面帧 bootstrap_reveal_ready 才 swap
  // 视频播放期间 Flash 并行完成 embed / asset 加载 / AS2 init / 封面渲染.
  // onVideoDone (视频结束/跳过/错误) 时 send reveal_ok: launcher 清 _revealWaitingJs,
  // 若 Flash 也已发过 reveal_ready (通常已到达), 立即 panel swap; 否则等 Flash.
  // Panel swap 让 BootstrapPanel 不可见 → overlay 随之隐藏 (无需 JS 主动 hide).
  //
  // 无片头路径类似: start_game 也带 requireFlashReveal:true (不带 deferReveal),
  // loading spinner 覆盖 Flash 初始化期, 等 Flash 封面帧到达自动 swap.

  var lastLaunchTitle = '';
  var lastLaunchSlotKey = '';
  var lastLaunchSlotMeta = null;
  var loadingSlowTimer;
  var loadingIndicator = document.getElementById('loading-indicator');
  var loadingAvatarEl = document.getElementById('loading-avatar');
  var loadingSigEl = document.getElementById('loading-sig');
  var loadingStages = document.getElementById('loading-stages');
  var loadingStageLabels = document.getElementById('loading-stage-labels');
  var loadingCancel = document.getElementById('loading-cancel');
  var loadingSlow = document.getElementById('loading-slow');
  var _ccRevealTimer = null;
  var _modalEnterTimer = null;
  var LAUNCH_STAGE_LABELS = ['连接引擎', '载入画面', '同步场景'];
  var CC_PREP_STAGE_LABELS = ['连接引擎', '读取目录', '生成预览'];
  var launchStages = {
    Spawning:[1, '正在启动游戏'], WaitingConnect:[1, '正在连接游戏'],
    WaitingHandshake:[1, '正在连接游戏'], Embedding:[2, '正在载入游戏画面'],
    WaitingGameReady:[2, '正在准备游戏场景'], Ready:[3, '正在等待游戏画面']
  };

  function setLoadingStageLabels(labels) {
    if (!loadingStageLabels || !labels) return;
    var spans = loadingStageLabels.children;
    for (var i = 0; i < spans.length && i < labels.length; i++) {
      spans[i].textContent = labels[i];
    }
  }

  function pulseLoadingNode(node, cls) {
    if (!node || _reducedMotion) return;
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
  }

  function setLoadingStage(stage, label) {
    var textEl = loadingIndicator.querySelector('.loading-text');
    var changed = textEl && textEl.textContent !== label;
    loadingStages.dataset.stage = String(stage);
    if (textEl) textEl.textContent = label;
    if (changed) pulseLoadingNode(textEl, 'is-stage-pulse');
  }

  function paintLoadingSignature(slotKey) {
    if (!loadingSigEl) return;
    if (loadingIndicator) loadingIndicator.dataset.launchSlot = slotKey || '';
    if (slotKey && window.BootstrapSaveManager && window.BootstrapSaveManager.paintSignature) {
      window.BootstrapSaveManager.paintSignature(loadingSigEl, slotKey);
    } else {
      loadingSigEl.dataset.signature = '';
      loadingSigEl.replaceChildren();
    }
  }

  function resetLoadingCopy() {
    document.getElementById('recovery-notice').hidden = true;
    clearTimeout(loadingSlowTimer);
    loadingSlow.hidden = true;
    var preparing = !!_characterCreatePrepToken;
    var titleEl = loadingIndicator.querySelector('.loading-title');
    titleEl.textContent = preparing ? '建立角色' : lastLaunchTitle || '正在进入游戏';
    if (loadingAvatarEl) {
      if (!preparing && lastLaunchSlotMeta && window.BootstrapAppearance) {
        loadingAvatarEl.hidden = false;
        window.BootstrapAppearance.bindPortrait(loadingAvatarEl, lastLaunchSlotMeta, slotPrimaryName(lastLaunchSlotMeta));
      } else {
        loadingAvatarEl.hidden = true;
        if (window.BootstrapAppearance) window.BootstrapAppearance.releasePortrait(loadingAvatarEl);
      }
    }
    paintLoadingSignature(preparing ? '' : lastLaunchSlotKey);
    loadingStages.hidden = false;
    setLoadingStageLabels(preparing ? CC_PREP_STAGE_LABELS : LAUNCH_STAGE_LABELS);
    if (loadingIndicator) loadingIndicator.classList.remove('is-locked');
    setLoadingStage(1, preparing ? '正在准备角色' : '正在启动游戏');
    if (!_reducedMotion) {
      pulseLoadingNode(loadingIndicator, 'is-entering');
      pulseLoadingNode(titleEl, 'is-focus-lock');
    }
  }

  function watchLoadingDelay() {
    clearTimeout(loadingSlowTimer);
    if (!_characterCreatePrepToken) {
      loadingSlowTimer = setTimeout(function () { loadingSlow.hidden = false; }, 15000);
    }
  }

  function cancelOverlay() {
    if (!_introActive) return;
    if (_characterCreatePrepToken) {
      if (window.BootstrapCharacterCreate) window.BootstrapCharacterCreate.handleEscape();
    } else {
      if (Audio) Audio.playCancel();
      send({cmd:'cancel_launch'});
    }
  }
  loadingCancel.onclick = cancelOverlay;

  function playIntroThenStart(slot) {
    var ov = document.getElementById('intro-ov');
    var vid = document.getElementById('intro-video');
    var skipBtn = document.getElementById('intro-skip');
    resetLoadingCopy();
    _introActive = true;
    document.body.classList.add('intro-playing', 'intro-video');
    ov.classList.remove('loading');
    ov.classList.add('on');
    skipBtn.style.display = '';
    try {
      vid.preload = 'auto';
      vid.load();
      vid.currentTime = 0;
    } catch (e) {}
    // 立即 send 启动命令 + defer flags, 让视频播放与 Flash 加载并行。
    // 新建/重建已由独立建角协议接管，本路径只加载已有存档。
    setLaunchInFlight(true);
    send({ cmd: 'start_game', slot: slot.slot, deferReveal: true, requireFlashReveal: true });
    var fired = false;
    function onVideoDone(reason) {
      if (fired || !_introActive || skipBtn.onclick !== skipIntro) return;
      fired = true;
      if (reason) logLine('tag-in', 'intro handoff: ' + reason);
      try { vid.pause(); vid.onended = null; vid.onerror = null; } catch (e) {}
      skipBtn.onclick = null;
      // 切到 loading 相: 视频淡出, spinner 淡入; 若 Flash 已 reveal_ready, 下一刻即 panel swap.
      // 片头结束, 恢复背景层栈显示.
      document.body.classList.remove('intro-video');
      ov.classList.add('loading');
      watchLoadingDelay();
      send({ cmd: 'reveal_ok' });
    }
    vid.onended = function() { onVideoDone('video_end'); };
    vid.onerror = function(e) {
      var err = (vid.error && vid.error.message) || (e && e.message) || 'unknown';
      logLine('tag-err', 'intro video error: ' + err);
      onVideoDone('video_error');
    };
    function skipIntro() { onVideoDone('user_skip'); }
    skipBtn.onclick = skipIntro;
    var p = vid.play();
    if (p && typeof p.then === 'function') {
      p.catch(function(e) {
        logLine('tag-err', 'intro play rejected: ' + (e && e.message || e));
        onVideoDone('play_rejected');
      });
    }
  }

  function showLoadingOverlay() {
    var ov = document.getElementById('intro-ov');
    var skipBtn = document.getElementById('intro-skip');
    resetLoadingCopy();
    _introActive = true;
    document.body.classList.add('intro-playing');
    ov.classList.add('on', 'loading');
    watchLoadingDelay();
    skipBtn.onclick = null;
    skipBtn.style.display = 'none';
  }

  function beginCharacterCreatePreparation(token) {
    token = String(token || '');
    if (!token) return false;
    clearTimeout(_ccRevealTimer);
    document.body.classList.remove('cc-just-revealed');
    _characterCreatePrepToken = token;
    showLoadingOverlay();
    document.body.classList.add('character-create-preparing');
    viewCharacterCreate.setAttribute('inert', '');
    viewCharacterCreate.setAttribute('aria-busy', 'true');
    var active = document.activeElement;
    if (active && typeof active.blur === 'function') active.blur();
    return true;
  }

  function updateCharacterCreatePreparationStage(token, stage, label) {
    token = String(token || '');
    if (!token || token !== _characterCreatePrepToken) return false;
    setLoadingStage(stage, label);
    if (loadingIndicator && stage >= 3) loadingIndicator.classList.add('is-locked');
    return true;
  }

  function finishCharacterCreatePreparation(token, degraded, isCancel) {
    token = String(token || '');
    if (!token || token !== _characterCreatePrepToken) return false;
    _characterCreatePrepToken = null;
    document.body.classList.remove('character-create-preparing');
    viewCharacterCreate.removeAttribute('inert');
    viewCharacterCreate.removeAttribute('aria-busy');
    hideLaunchOverlay();
    if (!isCancel && !_reducedMotion) {
      clearTimeout(_ccRevealTimer);
      document.body.classList.remove('cc-just-revealed');
      void viewCharacterCreate.offsetWidth;
      document.body.classList.add('cc-just-revealed');
      _ccRevealTimer = setTimeout(function () {
        document.body.classList.remove('cc-just-revealed');
        _ccRevealTimer = null;
      }, 420);
    }
    return true;
  }

  function hideLaunchOverlay() {
    if (!_introActive) return;
    var ov = document.getElementById('intro-ov');
    var vid = document.getElementById('intro-video');
    var skipBtn = document.getElementById('intro-skip');
    _introActive = false;
    clearTimeout(loadingSlowTimer);
    if (_currentModal === 'diagnostic-log' && loadingSlow.contains(_modalReturnFocus)) closeModal();
    loadingSlow.hidden = true;
    try { vid.pause(); vid.onended = null; vid.onerror = null; } catch (e) {}
    ov.classList.remove('on', 'loading');
    document.body.classList.remove('intro-playing', 'intro-video');
    skipBtn.onclick = null;
    skipBtn.style.display = '';
    // 复位 flash-ready 样式 (下一 attempt 全新开始)
    skipBtn.classList.remove('flash-ready');
    skipBtn.textContent = '跳 过 · ESC';
    if (loadingAvatarEl) {
      loadingAvatarEl.hidden = true;
      if (window.BootstrapAppearance) window.BootstrapAppearance.releasePortrait(loadingAvatarEl);
    }
  }

  function launchSlot(slot) {
    if (_launchInFlight || backendBusy) return;
    var character = slotPrimaryName(slot);
    var display = slotDisplayName(slot);
    lastLaunchTitle = character + (display !== character ? ' · ' + display : '');
    lastLaunchSlotKey = slot && slot.slot || '';
    lastLaunchSlotMeta = slot || null;
    if (chkIntro.checked) { playIntroThenStart(slot); return; }
    showLoadingOverlay();
    setLaunchInFlight(true);
    send({cmd:'start_game', slot:slot.slot, requireFlashReveal:true});
  }
  function saveNotice(text) { document.getElementById('save-notice').textContent = text; }

  function requestRecovery(slot, selection) {
    if (_launchInFlight || backendBusy) return;
    lastLaunchSlotKey = slot;
    lastLaunchSlotMeta = null;
    lastLaunchTitle = selection ? '正在建立恢复副本' : '正在检查可用版本';
    showLoadingOverlay();
    setLaunchInFlight(true);
    if (!send(Object.assign({cmd:'start_game', slot:slot, requireFlashReveal:true}, selection || {recoveryView:true}))) {
      hideLaunchOverlay();
      setLaunchInFlight(false);
      window.BootstrapAlert('无法联系启动器，未发送恢复请求。');
    }
  }

  function receiveRecovery(msg) {
    if (msg.applied === true) {
      var notice = document.getElementById('recovery-notice');
      notice.textContent = msg.reason === 'copy' ? '已建立独立副本，原角色保留' :
        msg.reason === 'settings_confirmed' ? '已备份原件，按确认的设置恢复存档' :
        '角色进度一致，已备份原件并修复交接记录';
      notice.hidden = false;
      lastLaunchSlotKey = msg.slot;
      paintLoadingSignature(msg.slot);
      return;
    }
    if (!Array.isArray(msg.versions) || typeof msg.ticket !== 'string') return;
    hideLaunchOverlay();
    setLaunchInFlight(false);
    var dialog = document.getElementById('save-recovery');
    var list = document.getElementById('recovery-list');
    var next = document.getElementById('recovery-continue');
    var chosen = -1;
    next.disabled = true;
    list.replaceChildren();
    document.getElementById('recovery-title').textContent = !msg.versions.length ? '没有通过校验的版本' :
      msg.reason === 'history_only' ? '当前存档无法读取，请选择备份' :
      msg.reason === 'one_copy' ? '上次交接未完成，仍有可用存档' :
      msg.reason === 'browse' ? '查看存档版本' : '发现不同的角色进度';
    document.getElementById('recovery-note').textContent = msg.versions.length ?
      '核对角色和进度后选择一个版本。启动器会保留原件，在独立槽位创建恢复副本。' :
      '原始文件仍保留。请从「关于与帮助」查看诊断信息，保留本地备份。';
    msg.versions.forEach(function (version, index) {
      var row = document.createElement('label');
      var input = document.createElement('input');
      input.type = 'radio';
      input.name = 'recovery-version';
      input.onchange = function () { if (input.checked) { chosen = index; next.disabled = false; } };
      var body = document.createElement('span');
      var title = document.createElement('strong');
      title.textContent = version.name + '　Lv.' + version.level;
      var detail = document.createElement('span');
      detail.textContent = [version.saved, version.story != null ? '主线 ' + version.story : '',
        version.zoom ? '镜头 ' + version.zoom + '×' : ''].filter(Boolean).join(' · ');
      var source = document.createElement('small');
      source.textContent = version.source;
      body.append(title, detail);
      row.append(input, body, source);
      list.appendChild(row);
    });
    next.hidden = !msg.versions.length;
    next.onclick = function () {
      if (chosen < 0 || next.disabled || !dialog.open) return;
      next.disabled = true;
      dialog.close('continue');
      requestRecovery(msg.slot, {recoveryTicket:msg.ticket, recoveryVersion:chosen});
    };
    document.getElementById('recovery-cancel').onclick = function () { dialog.close('cancel'); };
    dialog.returnValue = '';
    dialog.onclose = function () {
      if (dialog.returnValue !== 'continue') { showSlots(); send({cmd:'list'}); }
    };
    if (!dialog.open) dialog.showModal();
  }

  var pendingUndo = null;

  function runSlotAction(action, s, catalogLabel) {
    if ((action === 'delete' || action === 'rebuild' || action === 'reset') && s.runtimeHandoffProtected === true) {
      saveNotice(window.BootstrapSaveManager.handoffNotice);
      return;
    }
    var isDeleted = window.BootstrapSaveManager.isDeleted;
    var name = isDeleted(s) && catalogLabel ? catalogLabel : slotDisplayName(s);
    if (action === 'recovery' && s.runtimeRecovery && !isDeleted(s)) requestRecovery(s.slot);
    if (action === 'start' && !isDeleted(s) && !s.corrupt && !_launchInFlight) {
      selectSlotAndReturn(s.slot, 'normal');
      launchSlot(s);
    }
    if (action === 'repair' && s.corrupt && !isDeleted(s)) openModal('repair-card', {slot:s.slot, catalog:true});
    if (action === 'edit') openModal('archive-editor', {slot:s.slot, slotMeta:s});
    if (action === 'undo' && s.editUndoToken && !pendingUndo) {
      window.BootstrapConfirm('撤销“' + name + '”的上次编辑？', {archive:true, title:'撤销存档编辑', okText:'撤销编辑', detail:'恢复这个槽位在上次编辑前的副本。'}).then(function (ok) {
        var current = window.BootstrapApp.getSlotMeta(s.slot);
        if (!ok || pendingUndo || !current || current.editUndoToken !== s.editUndoToken) return;
        var request = {cmd:'undo_edit', slot:s.slot, undoToken:s.editUndoToken, requestId:++_archiveSequence};
        pendingUndo = request;
        if (!send(request)) { pendingUndo = null; saveNotice('撤销请求未能发送。'); }
        else saveNotice('正在恢复编辑前的副本…');
      });
    }
    if (action === 'rename') renameSlot(s);
    if (action === 'export') {
      var date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      send({cmd:'export', slot:s.slot, defaultName:name + '_' + date + '.json', forceRaw:!!(s.corrupt || s.inconsistent)});
    }
    if (action === 'rebuild') {
      window.BootstrapConfirm('使用“' + name + '”的位置建立新角色？', {
        archive:true, title:'在原位置新建角色', danger:false, okText:'开始建角', detail:'新角色将从头开始。'
      }).then(function (ok) {
        var current = window.BootstrapApp.getSlotMeta(s.slot);
        if (ok && current && isDeleted(current)) openCharacterCreate('rebuild', s.slot);
      });
    }
    if (action === 'delete' && !_deletePending) {
      var cleanup = !!(s.inconsistent || s.cleanupPending) && _archiveRequestIds;
      var label = cleanup ? '清理残留副本' : _archiveFileDeletion ? '删除存档' : '移出存档库';
      var question = cleanup ? '清理“' + name + '”的残留副本？' : _archiveFileDeletion
        ? '删除“' + name + '”？' : '将“' + name + '”移出存档库？';
      var detail = cleanup ? '确认后将清理这份存档剩余的本地副本。'
        : '角色将从存档库移除，进度无法恢复。如需保留，请先导出。';
      if (!_archiveFileDeletion) detail = '此版本会清理启动器副本并阻止旧进度载入。清理 Flash 副本需要更新启动器。';
      window.BootstrapConfirm(question, {
        archive:true, title:label, danger:true, okText:label, detail:detail
      }).then(function (ok) {
        var current = window.BootstrapApp.getSlotMeta(s.slot);
        if (ok && current?.runtimeHandoffProtected === true) {
          saveNotice(window.BootstrapSaveManager.handoffNotice);
          return;
        }
        if (!ok || !current || _deletePending || (cleanup ? !(current.inconsistent || current.cleanupPending) || current.rebuildPending || current.rebuildInProgress : isDeleted(current))) return;
        _deletePending = s.slot;
        _deleteOp = cleanup ? 'reset' : 'delete';
        _deleteRequestId = nextArchiveRequestId();
        saveManager.setDeletePending(s.slot);
        saveNotice((cleanup ? '正在清理“' : '正在删除“') + name + '”…');
        var request = {cmd:_deleteOp, slot:s.slot, requestId:_deleteRequestId};
        if (cleanup) { request.confirm = true; request.residueOnly = true; }
        if (!send(request)) finishDelete(false, '请求未能发送');
      });
    }
  }

  function finishDelete(ok, error, warning) {
    var key = _deletePending;
    var cleanup = _deleteOp === 'reset';
    _deletePending = '';
    _deleteOp = _deleteRequestId = undefined;
    saveManager.setDeletePending('');
    if (ok) {
      var pending = warning === 'shadow_cleanup_pending' || warning === 'slot_cleanup_pending';
      // The exact delete receipt commits the tombstone; the following list reconciles the full entry.
      var meta = window.BootstrapApp.getSlotMeta(key);
      if (meta) {
        lastSlotsFromLauncher = lastSlotsFromLauncher.map(function (s) {
          return s.slot === key ? Object.assign({}, s, {tombstoned:true, cleanupPending:pending, inconsistent:warning === 'shadow_cleanup_pending'}) : s;
        });
      }
      saveManager.update(orderedSlots(lastSlotsFromLauncher));
      renderWelcomeSlot();
      saveNotice(pending ? '角色已移除，仍有副本待清理。请在“待处理”中检查后重试。'
        : !_archiveFileDeletion ? '角色已移出存档库。更新启动器后可清理残留的 Flash 副本。'
        : cleanup ? '残留副本已清理。' : '存档已删除。');
      playUiCue('playSuccess');
    } else {
      saveNotice((cleanup ? '清理失败：' : '删除失败：') + (error === 'shadow_in_use'
        ? '副本仍被占用，删除保护已保留。' : error || '请刷新后检查存档状态'));
      playUiCue('playError');
    }
    send({cmd:'list'});
  }

  function handleNewCharacterClick() {
    if (_launchInFlight) return;
    openCharacterCreate('new');
  }

  // ── State 广播 ──
  var launchLabels = {
    Idle: '就绪', Spawning: '正在启动', WaitingConnect: '正在连接',
    WaitingHandshake: '正在连接', PrewarmHandshakeHeld: '准备就绪',
    Embedding: '正在载入画面', RepairPending: '等待修复存档', WaitingGameReady: '正在连接游戏',
    Ready: '正在准备场景', Error: '启动失败', Resetting: '正在重置'
  };
  function friendlyErrorSummary(msg) {
    var raw = String(msg || '').trim();
    if (!raw) return '可重试或查看日志。';
    if (raw === 'runtime_handoff_conflict')
      return '存档交接已暂停。同一槽位两端各有进度，或上次写入尚未确认。两端数据均已保留，请查看启动日志，勿手动覆盖 SOL。';
    if (/timeout/i.test(raw)) return '游戏响应超时，可重试或查看日志。';
    if (/handshake/i.test(raw)) return '与游戏连接握手失败，可重试或查看日志。';
    if (/exit|crash|terminated/i.test(raw)) return '游戏进程意外退出，可重试或查看日志。';
    if (/not found|missing|enoent/i.test(raw)) return '缺少必要启动组件，请查看日志。';
    if (/[\u4e00-\u9fa5]/.test(raw)) return raw;
    return '链路中断（' + raw + '），可重试或查看日志。';
  }

  function applyState(state, msg) {
    var label = launchLabels[state] || state;
    // 失败沿用 lore 的“链路中断”语气，技术原因留在悬停详情里。
    if (_lastLaunchState !== state) {
      if (state === 'Error') channelEvent(label + ' · 链路中断', msg || label, 'error');
      else channelEvent(label, msg || '');
    }
    var prevState = _lastLaunchState;
    _lastLaunchState = state;
    refreshBackendSwitch();
    // 音频反馈: Error 进入时 tap, Idle 从非 Idle 回来时恢复 ambient.
    // Ready 不单独播 — flash_ready 消息专门负责 ready 和弦 (更精确的时机).
    if (Audio) {
      if (state === 'Error' && prevState !== 'Error') Audio.playError();
      if (state === 'Idle' && prevState !== 'Idle' && _prefsAmbientEnabled) Audio.startAmbient();
    }
    stateBadge.textContent = label;
    stateBadge.title = msg ? label + ' · ' + msg : label;
    document.body.classList.toggle('launch-error', state === 'Error');
    var errorSummary = state === 'Error' ? friendlyErrorSummary(msg) : '可重试或查看日志。';
    document.querySelectorAll('.launch-feedback').forEach(function(node) {
      node.hidden = state !== 'Error';
      var span = node.querySelector('span');
      if (span) {
        span.textContent = errorSummary;
        span.title = msg === 'runtime_handoff_conflict' ? errorSummary : msg || errorSummary;
      }
    });
    stateBadge.className = 'state-badge';
    if (state === 'Ready')       stateBadge.className += ' ready';
    else if (state === 'Error')  stateBadge.className += ' error';
    else if (state !== 'Idle')   stateBadge.className += ' running';
    retryBtn.style.display = (state === 'Error') ? '' : 'none';
    var launchInProgress = (state === 'Spawning' || state === 'WaitingConnect'
                         || state === 'WaitingHandshake' || state === 'Embedding'
                         || state === 'WaitingGameReady');
    cancelLaunchBtn.style.display = launchInProgress ? '' : 'none';
    // PM19 V3: loading 相阶段文字随真实 state 更新；建角准备文案优先；容忍跳态（只写最新到达的）。
    var currentStage = launchStages[state];
    if (!_characterCreatePrepToken && currentStage) setLoadingStage(currentStage[0], currentStage[1]);

    // 欢迎页确认按钮在 Error 态切成重试样式
    if (btnConfirmStart) {
      btnConfirmStart.classList.toggle('retry', state === 'Error');
      if (state === 'Error') btnConfirmStart.textContent = '重试启动';
      else if (prevState === 'Error') applyConfirmLabel(effectiveMode(_welcomeSlot), _welcomeSlot);
    }

    if (state === 'Idle') {
      setLaunchInFlight(false);
      if (_flashStorageStatus && _flashStorageStatus.canModifyNow === false) {
        requestFlashStorageStatus();
      }
      // 只在 loading 相 (start_game 已发 + 正等 reveal) 才 hide overlay —
      // 视频相期间的 Idle 广播 (不会再出现了, 因为并行路径下 prewarm deadline 在 start_game
      // 发出后自动 cancel; 仍保留保险, 万一 launcher 异常回到 Idle 也能退出 overlay).
      var ovIdle = document.getElementById('intro-ov');
      if (!_characterCreatePrepToken && ovIdle && ovIdle.classList.contains('loading')) hideLaunchOverlay();
    } else if (state === 'Ready') {
      // Phase 2b-ext: Ready 广播不再立即 hide overlay. panel swap 被 launcher 按 defer flags
      // gate 住 (_revealWaitingJs / _revealWaitingFlash). 真正 swap 发生时 BootstrapPanel 不可见,
      // overlay 随之自然隐藏, 无需 JS 操心.
      // 注意: 视频相看到 Ready 是正常情况 (Flash 先 Ready 才发 reveal_ready, 视频还在播),
      // JS 不该动 overlay — 继续视频播放.
    } else if (state === 'Error') {
      // 建角遮罩由 exact openRequestId 的 character_create_state/snapshot 收口；
      // 全局 Error 不得误关 cancel/reopen 后的新租约。
      if (!_characterCreatePrepToken) hideLaunchOverlay();
      // The one-line welcome banner may truncate the data-preservation warning.
      if (!_characterCreatePrepToken && msg === 'runtime_handoff_conflict'
          && prevState !== 'Error' && window.BootstrapAlert)
        window.BootstrapAlert(errorSummary, {title:'存档交接已暂停'});
      // 错误后 welcome 再可见, 确认按钮 .retry 样式 + 顶栏重试按钮
    }
  }

  // ── 字体扩展条 ──
  // 启动期通过 fontpack_status 询问 launcher：哪些 group 缺失。
  // 缺失 → 显示一键安装按钮；安装中由 fontpack_progress (push) 驱动进度条 + fontpack_install_resp 切完成/失败态。
  // 取消按钮发 fontpack_cancel；× 按钮 = 本次启动 6h 抑制。
  // 与 intelligence 面板内的 FontPackBanner 共享同一 localStorage 抑制 key。
  var FONTPACK_SUPPRESS_KEY = 'cfn_font_pack_banner_suppressed_until';
  var FONTPACK_SUPPRESS_HOURS = 6;
  var _fontPackMissingGroups = [];   // [{name,label,totalBytes}]
  var _fontPackInstalling = false;
  var _fontPackQueried = false;
  var _fontPackCurrentGroupBytesTotal = 0;
  var _fontPackCurrentGroupName = null;
  var _fontPackCancelRequested = false;

  function fontPackIsSuppressed() {
    try {
      var until = parseInt(window.localStorage.getItem(FONTPACK_SUPPRESS_KEY) || '0', 10);
      return until && Date.now() < until;
    } catch (e) { return false; }
  }
  function fontPackSuppress() {
    try { window.localStorage.setItem(FONTPACK_SUPPRESS_KEY, String(Date.now() + FONTPACK_SUPPRESS_HOURS * 3600 * 1000)); } catch (e) {}
  }
  function fontPackClearSuppress() {
    try { window.localStorage.removeItem(FONTPACK_SUPPRESS_KEY); } catch (e) {}
  }
  function fontPackFmtBytes(b) {
    if (b == null || b <= 0) return '0KB';
    if (b < 1024) return b + 'B';
    if (b < 1024 * 1024) return Math.round(b / 1024) + 'KB';
    return (b / (1024 * 1024)).toFixed(1) + 'MB';
  }
  function fontPackHide() { if (fontPackBox) fontPackBox.hidden = true; }
  function fontPackShow() { if (fontPackBox) fontPackBox.hidden = false; }
  function fontPackSetText(text, cls) {
    if (!fontPackText) return;
    fontPackText.textContent = text;
    fontPackText.className = 'welcome-fontpack-text' + (cls ? ' ' + cls : '');
  }
  function fontPackShowProgress(visible) {
    if (fontPackProgressBox) fontPackProgressBox.hidden = !visible;
  }
  function fontPackSetProgress(downloaded, total) {
    if (!fontPackBarFill || !fontPackBytesEl) return;
    var pct = (total > 0) ? Math.min(100, Math.floor(downloaded * 100 / total)) : 0;
    fontPackBarFill.style.width = pct + '%';
    fontPackBytesEl.textContent = fontPackFmtBytes(downloaded) + ' / ' + fontPackFmtBytes(total) + ' · ' + pct + '%';
  }
  function fontPackSetButtonsForState(state) {
    // state: 'idle' | 'installing' | 'done' | 'failed'
    if (fontPackBtn) {
      if (state === 'idle')           { fontPackBtn.hidden = false; fontPackBtn.textContent = '安装'; fontPackBtn.disabled = false; }
      else if (state === 'installing'){ fontPackBtn.hidden = true; }
      else if (state === 'done')      { fontPackBtn.hidden = true; }
      else if (state === 'failed')    { fontPackBtn.hidden = false; fontPackBtn.textContent = '重试'; fontPackBtn.disabled = false; }
    }
    if (fontPackCancelBtn) {
      fontPackCancelBtn.hidden = (state !== 'installing');
      fontPackCancelBtn.disabled = false;
    }
    if (fontPackSkip) {
      fontPackSkip.hidden = (state === 'installing' || state === 'done');
    }
  }

  function requestFontPackStatus() {
    if (_fontPackQueried) return;
    _fontPackQueried = true;
    if (fontPackIsSuppressed()) { fontPackHide(); return; }
    send({ cmd: 'fontpack_status' });
  }

  // ── Flash 本地存储配额状态（#local\settings.sol + #SharedObjects\*\localhost）──
  var _flashStorageApplicable = true;
  var _flashStorageStatus = null;
  var _flashStorageBusy = false;
  var _flashStorageLastSetResult = null;
  var _flashStorageStatusReqId = null;
  var _flashStorageLastSetReqId = 0;
  var _flashStorageLegacyReadAccepted = false;
  var _flashStorageNextReqId = 1;
  var _flashStorageInFlightReqId = null;
  var _flashStorageStatusTimer = null;
  var _flashStorageSetTimer = null;
  var _flashStorageStatusTimeoutMs = 10000;
  var _flashStorageSetTimeoutMs = 15000;
  var _flashStorageListeners = [];

  function clearFlashStorageTimer(which) {
    if (which === 'status') {
      if (_flashStorageStatusTimer != null && typeof clearTimeout === 'function') clearTimeout(_flashStorageStatusTimer);
      _flashStorageStatusTimer = null;
    } else {
      if (_flashStorageSetTimer != null && typeof clearTimeout === 'function') clearTimeout(_flashStorageSetTimer);
      _flashStorageSetTimer = null;
    }
  }

  function fmtStorageSize(bytes) {
    var b = Number(bytes) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(b < 10 * 1024 ? 1 : 0) + ' KB';
    return (b / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function fmtStorageLimit(status) {
    if (!status || status.quotaKnown === false || typeof status.limitKb !== 'number') return '未知';
    if (status.unlimited) return '无限制';
    var kb = Number(status.limitKb);
    if (!isFinite(kb) || kb <= 0) return '已禁用 (0 KB)';
    if (kb >= 1024) return (kb / 1024 === Math.floor(kb / 1024) ? (kb / 1024) : (kb / 1024).toFixed(1)) + ' MB';
    return Math.round(kb) + ' KB';
  }

  function formatFlashStorageError(code) {
    if (!code) return '';
    if (code === 'not_idle') return '游戏或建角正在运行，请先取消返回首页后再调整。';
    if (code === 'invalid_limit') return '不支持的存储上限档位。';
    if (String(code).indexOf('write_unconfirmed') >= 0) return '写入结果尚未确认；重新读取只反映当前配置，不代表上次调整成功。';
    if (String(code).indexOf('readback_mismatch') >= 0 || String(code).indexOf('readback_failed') >= 0) return '写入后回读结果与目标不一致，未确认生效；请检查当前配额或诊断日志。';
    if (String(code).indexOf('partial_write_failed') >= 0) return '本地配额已写入，全局标记更新未完成。';
    if (String(code).indexOf('sol_parse_failed') >= 0 || code === 'global_domains_unsupported') return '现有 Flash 配置无法安全修改，已保留原文件。';
    if (code === 'quota_unknown') return '暂时无法确认 Flash 配额，原文件保持不变，可重新读取。';
    if (code === 'protocol_mismatch') return '存储查询回包缺少关联标识，请使用配套启动器重新打开。';
    if (String(code).indexOf('write_failed') >= 0) return '无法写入 Flash 配置文件，请检查磁盘空间与权限。';
    return '暂时无法确认 Flash 存储配置，请重新读取或检查诊断日志。';
  }

  // 仅由明确的开发主片状态改变适用性。配额读取失败不能证明当前是隔离存档。
  function setFlashStorageApplicable(applicable) {
    if (_flashStorageApplicable === applicable) return;
    _flashStorageApplicable = applicable;
    clearFlashStorageTimer('status');
    clearFlashStorageTimer('set');
    _flashStorageStatusReqId = _flashStorageInFlightReqId = null;
    _flashStorageStatus = _flashStorageLastSetResult = null;
    _flashStorageBusy = false;
    renderWelcomeStorageAlert();
    notifyFlashStorageListeners();
    if (applicable) requestFlashStorageStatus();
  }

  function flashStorageSnapshot() {
    return {
      applicable: _flashStorageApplicable,
      status: _flashStorageStatus,
      busy: _flashStorageBusy,
      error: _flashStorageStatus && _flashStorageStatus.error,
      lastSetResult: _flashStorageLastSetResult
    };
  }

  function notifyFlashStorageListeners() {
    var snap = flashStorageSnapshot();
    for (var i = 0; i < _flashStorageListeners.length; i++) {
      try { _flashStorageListeners[i](snap); } catch (e) {}
    }
  }

  function renderWelcomeStorageAlert() {
    if (!storageAlertEl) return;
    var st = _flashStorageStatus;
    if (!_flashStorageApplicable || !st || (!st.needsAttention && (!_flashStorageLastSetResult || _flashStorageLastSetResult.ok))) {
      storageAlertEl.hidden = true;
      return;
    }
    var tone = (st.status === 'exceeded' || st.status === 'blocked') ? 'danger' : 'warn';
    storageAlertEl.dataset.tone = tone;
    var usedStr = fmtStorageSize(st.usedBytes);
    var limitStr = fmtStorageLimit(st);
    if (storageAlertTitleEl) {
      storageAlertTitleEl.textContent = !st.quotaKnown ? 'Flash 本地存储配额未知'
        : (st.status === 'blocked' ? 'Flash 本地存储已禁用'
          : (st.status === 'exceeded' ? 'Flash 估算用量达到配置上限'
            : (st.status === 'low_headroom' ? 'Flash 本地存储余量偏低' : 'Flash 本地存储提示')));
    }
    if (storageAlertDetailEl) {
      if (!st.quotaKnown) {
        storageAlertDetailEl.textContent = '估算用量 ' + usedStr + '，当前配额未确认；不据此判断已超限。'
          + (_flashStorageLastSetResult && !_flashStorageLastSetResult.ok
            ? '上次调整：' + formatFlashStorageError(_flashStorageLastSetResult.error) : '');
      } else if (_flashStorageLastSetResult && !_flashStorageLastSetResult.ok) {
        storageAlertDetailEl.textContent = '当前读取上限 ' + limitStr + '。上次调整：' + formatFlashStorageError(_flashStorageLastSetResult.error);
      } else if (st.status === 'blocked') {
        storageAlertDetailEl.textContent = '配置上限 0 KB；请调整后重启核对 Flash 保存结果。';
      } else if (st.status === 'exceeded') {
        storageAlertDetailEl.textContent = '估算用量 ' + usedStr + ' / 配置上限 ' + limitStr + '，建议调整后核对实际保存结果。';
      } else {
        storageAlertDetailEl.textContent = st.globalError
          ? '本地配置上限 ' + limitStr + '；全局默认配额读取失败，原文件保持不变。'
          : '估算用量 ' + usedStr + ' / 配置上限 ' + limitStr + '，可调整配额后核对实际保存结果。';
      }
    }
    if (storageAlertFixBtn) {
      var blockedByRun = st.canModifyNow === false;
      storageAlertFixBtn.disabled = _flashStorageBusy || blockedByRun;
      storageAlertFixBtn.textContent = _flashStorageBusy
        ? '正在设置…'
        : (blockedByRun ? '退出游戏后可设' : '设为无限制');
    }
    storageAlertEl.hidden = false;
  }

  function requestFlashStorageStatus() {
    if (!_flashStorageApplicable || _flashStorageBusy || _flashStorageStatusReqId != null) return false;
    var reqId = _flashStorageNextReqId++;
    _flashStorageStatusReqId = reqId;
    clearFlashStorageTimer('status');
    if (typeof setTimeout === 'function') {
      _flashStorageStatusTimer = setTimeout(function() {
        if (_flashStorageStatusReqId !== reqId) return;
        _flashStorageStatusReqId = null;
        _flashStorageStatusTimer = null;
        notifyFlashStorageListeners();
      }, _flashStorageStatusTimeoutMs);
    }
    if (!send({ cmd: 'flash_storage_status', requestId: reqId })) {
      clearFlashStorageTimer('status');
      _flashStorageStatusReqId = null;
      return false;
    }
    return true;
  }

  function setFlashStorageLimit(limitKb) {
    if (!_flashStorageApplicable || _flashStorageBusy) return false;
    var reqId = _flashStorageNextReqId++;
    _flashStorageBusy = true;
    _flashStorageInFlightReqId = reqId;
    _flashStorageLastSetResult = null;
    clearFlashStorageTimer('status');
    clearFlashStorageTimer('set');
    _flashStorageStatusReqId = null; // 写入开始后，先前只读采样不再可投影
    _flashStorageLastSetReqId = reqId;
    if (typeof setTimeout === 'function') {
      _flashStorageSetTimer = setTimeout(function() {
        if (!_flashStorageBusy || _flashStorageInFlightReqId !== reqId) return;
        _flashStorageBusy = false;
        _flashStorageInFlightReqId = null;
        _flashStorageSetTimer = null;
        // 超时后只释放忙态以允许只读重查，绝不自动重写或伪造成功。
        _flashStorageLastSetResult = { ok: false, error: 'write_unconfirmed:timeout', writeState: 'unknown', requestId: reqId };
        playUiCue('playError');
        renderWelcomeStorageAlert();
        notifyFlashStorageListeners();
      }, _flashStorageSetTimeoutMs);
    }
    renderWelcomeStorageAlert();
    notifyFlashStorageListeners();
    if (!send({ cmd: 'flash_storage_set', limitKb: limitKb, requestId: reqId })) {
      clearFlashStorageTimer('set');
      _flashStorageBusy = false;
      _flashStorageInFlightReqId = null;
      _flashStorageLastSetResult = { ok: false, error: 'send_failed', writeState: 'not_started', requestId: reqId };
      renderWelcomeStorageAlert();
      notifyFlashStorageListeners();
      return false;
    }
    return true;
  }

  function applyFlashStorageResponse(msg, isSet) {
    if (!_flashStorageApplicable || !msg) return;
    var reqId = typeof msg.requestId === 'number' ? msg.requestId : null;
    if (isSet) {
      if (_flashStorageInFlightReqId == null || reqId !== _flashStorageInFlightReqId) return;
      clearFlashStorageTimer('set');
      _flashStorageBusy = false;
      _flashStorageInFlightReqId = null;
      _flashStorageLastSetResult = {
        ok: msg.ok === true, error: msg.error || null,
        writeState: msg.writeState || (msg.ok ? 'completed' : 'unknown'), requestId: reqId
      };
      if (msg.ok === true) {
        playUiCue('playConfirm');
        channelEvent('Flash 存储上限 · ' + fmtStorageLimit(msg));
      } else playUiCue('playError');
    } else {
      if (_flashStorageBusy || _flashStorageStatusReqId == null) return;
      if (reqId == null) {
        // 旧 Host 只允许一次无写入的初始观察。其无身份回包不能在新写入后覆盖状态。
        if (_flashStorageLastSetReqId > 0 || _flashStorageLegacyReadAccepted) {
          clearFlashStorageTimer('status');
          _flashStorageStatusReqId = null;
          return;
        }
        _flashStorageLegacyReadAccepted = true;
      } else if (reqId !== _flashStorageStatusReqId) return;
      clearFlashStorageTimer('status');
      _flashStorageStatusReqId = null;
    }
    var known = typeof msg.limitKb === 'number' && isFinite(msg.limitKb)
      && (msg.limitKb === -2 || msg.limitKb >= 0) && msg.quotaKnown !== false
      && (msg.quotaKnown === true || msg.ok === true);
    _flashStorageStatus = {
      ok: known,
      quotaKnown: known,
      limitKb: known ? msg.limitKb : null,
      unlimited: known && msg.unlimited === true && msg.limitKb === -2,
      limitBytes: known && typeof msg.limitBytes === 'number' ? msg.limitBytes : null,
      usedBytes: Number(msg.usedBytes) || 0,
      usedFiles: Number(msg.usedFiles) || 0,
      source: known ? (msg.source || 'flash_default') : 'unknown',
      status: known ? (msg.status || 'ok') : 'unknown',
      needsAttention: !known || msg.needsAttention === true,
      canModifyNow: msg.canModifyNow !== false,
      globalError: msg.globalError || null,
      error: known ? null : (isSet ? 'quota_unknown' : (msg.error || 'quota_unknown'))
    };
    renderWelcomeStorageAlert();
    notifyFlashStorageListeners();
  }

  if (storageAlertFixBtn) {
    storageAlertFixBtn.onclick = function() {
      setFlashStorageLimit(-2);
    };
  }

  function applyFontPackStatus(msg) {
    if (!fontPackBox) {
      logLine('tag-err', 'fontpack: status arrived but DOM missing');
      return;
    }
    if (!msg || msg.ok === false) {
      logLine('tag-err', 'fontpack: status not ok: ' + (msg && msg.error || 'unknown'));
      fontPackHide();
      return;
    }
    var groups = msg.groups || [];
    var missing = [];
    var totalBytes = 0;
    var labels = [];
    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      if (g && g.allInstalled === false) {
        missing.push({ name: g.name, label: g.label || g.name, totalBytes: g.totalBytes || 0 });
        totalBytes += g.totalBytes || 0;
        labels.push(g.label || g.name);
      }
    }
    _fontPackMissingGroups = missing;
    if (missing.length === 0) {
      fontPackHide();
      fontPackBox.classList.remove('is-done', 'is-failed');
      return;
    }
    if (fontPackIsSuppressed()) { fontPackHide(); return; }
    fontPackShow();
    fontPackBox.classList.remove('is-done', 'is-failed');
    var bytesStr = fontPackFmtBytes(totalBytes);
    fontPackSetText('字体扩展可选：' + labels.join(' / ') + '（' + bytesStr + '）', null);
    fontPackShowProgress(false);
    fontPackSetButtonsForState('idle');
  }

  function applyFontPackProgress(msg) {
    if (!fontPackBox || !_fontPackInstalling) return;
    var fileBytesDownloaded = Number(msg.fileBytesDownloaded) || 0;
    var fileBytesTotal = Number(msg.fileBytesTotal) || 0;
    var groupBytesDownloaded = Number(msg.groupBytesDownloaded) || 0;
    var groupBytesTotal = Number(msg.groupBytesTotal) || 0;
    if (groupBytesTotal <= 0) groupBytesTotal = _fontPackCurrentGroupBytesTotal;
    // 进度条按 group 累计字节，文字在多文件 group 时附带 (fileIdx/fileTotal)
    var label = '下载中：' + (msg.fileName || '');
    if (Number(msg.fileTotal) > 1) label += ' (' + msg.fileIdx + '/' + msg.fileTotal + ')';
    fontPackSetText(label, 'installing');
    fontPackShowProgress(true);
    fontPackSetProgress(groupBytesDownloaded, groupBytesTotal);
  }

  function applyFontPackInstallResp(msg) {
    if (!fontPackBox) return;
    _fontPackInstalling = false;
    var cancelled = msg && msg.cancelled === true;
    if (cancelled) {
      fontPackSetText('已取消下载', 'cancelled');
      fontPackShowProgress(false);
      fontPackBox.classList.remove('is-done', 'is-failed');
      fontPackSetButtonsForState('idle');
      _fontPackCancelRequested = false;
      return;
    }
    if (msg && msg.ok) {
      fontPackSetText('已安装，下次启动生效', 'done');
      fontPackShowProgress(false);
      fontPackBox.classList.add('is-done');
      fontPackBox.classList.remove('is-failed');
      fontPackSetButtonsForState('done');
      fontPackClearSuppress();
      setTimeout(fontPackHide, 4000);
    } else {
      var failedNames = '';
      if (msg && msg.failed && msg.failed.length) {
        var names = [];
        for (var i = 0; i < msg.failed.length; i++) names.push(msg.failed[i].name);
        failedNames = '（' + names.join(', ') + '）';
      }
      fontPackSetText('安装失败' + failedNames + '，可重试', 'failed');
      fontPackBox.classList.add('is-failed');
      fontPackBox.classList.remove('is-done');
      fontPackSetButtonsForState('failed');
      // 进度条保留在最后位置作为视觉残留，直观告诉玩家哪步断的
    }
  }

  // 已发送但未拿到 resp 的安装请求队列（FIFO 匹配）
  var pendingInstalls = [];

  function startFontPackInstall() {
    logLine('tag-out', 'fontpack: install clicked, missing=' + _fontPackMissingGroups.length
      + ' installing=' + _fontPackInstalling);
    if (_fontPackInstalling || _fontPackMissingGroups.length === 0) {
      logLine('tag-err', 'fontpack: install no-op (already installing or no missing groups)');
      return;
    }
    _fontPackInstalling = true;
    _fontPackCancelRequested = false;
    fontPackBox.classList.remove('is-done', 'is-failed');
    fontPackSetText('准备下载…', 'installing');
    fontPackShowProgress(true);
    fontPackSetProgress(0, _fontPackMissingGroups[0].totalBytes || 0);
    fontPackSetButtonsForState('installing');

    var idx = 0;
    function next() {
      if (idx >= _fontPackMissingGroups.length) return;
      var g = _fontPackMissingGroups[idx++];
      _fontPackCurrentGroupName = g.name;
      _fontPackCurrentGroupBytesTotal = g.totalBytes || 0;
      pendingInstalls.push({ group: g.name, onResp: function(respMsg) {
        if (!respMsg || respMsg.ok === false || respMsg.cancelled) {
          applyFontPackInstallResp(respMsg);
          return;
        }
        if (idx < _fontPackMissingGroups.length) {
          next();
        } else {
          applyFontPackInstallResp(respMsg);
        }
      }});
      send({ cmd: 'fontpack_install', group: g.name });
    }
    next();
  }

  function cancelFontPackInstall() {
    if (!_fontPackInstalling || _fontPackCancelRequested) return;
    _fontPackCancelRequested = true;
    if (fontPackCancelBtn) { fontPackCancelBtn.disabled = true; }
    fontPackSetText('正在取消…', 'cancelled');
    send({ cmd: 'fontpack_cancel' });
  }

  // 启动期一次性诊断：哪些 DOM 元素被绑定。失败 → 可立刻看出 HTML/JS 不匹配
  logLine('tag-in', 'fontpack DOM: box=' + !!fontPackBox + ' btn=' + !!fontPackBtn
    + ' cancel=' + !!fontPackCancelBtn + ' skip=' + !!fontPackSkip
    + ' progress=' + !!fontPackProgressBox + ' bar=' + !!fontPackBarFill);

  if (fontPackBtn) {
    fontPackBtn.addEventListener('click', function() {
      logLine('tag-out', 'fontpack: install button click event fired');
      if (Audio) Audio.playClick && Audio.playClick();
      startFontPackInstall();
    });
  }
  if (fontPackCancelBtn) {
    fontPackCancelBtn.addEventListener('click', function() {
      logLine('tag-out', 'fontpack: cancel button click event fired');
      if (Audio) Audio.playClick && Audio.playClick();
      cancelFontPackInstall();
    });
  }
  if (fontPackSkip) {
    fontPackSkip.addEventListener('click', function() {
      logLine('tag-out', 'fontpack: skip button click event fired');
      fontPackSuppress();
      fontPackHide();
    });
  }

  // ── onMessage 分发 ──
  function dispatchMessage(msg) {
    var cmd = msg.cmd;
    if (!cmd) return;
    if (cmd === 'list_resp' || cmd === 'flash_ready') _replayMessages[cmd] = msg;
    else if (cmd === 'state') {
      _replayMessages.state = msg;
      // flash_ready 只对当前 Ready 周期有效，离开 Ready 后不得向新订阅者重放旧事件。
      if (msg.state !== 'Ready') delete _replayMessages.flash_ready;
    }
    var arr = _handlers[cmd] && _handlers[cmd].slice();
    if (arr) for (var i = 0; i < arr.length; i++) {
      try { arr[i](msg); } catch (e) { logLine('tag-err', 'handler error [' + cmd + ']: ' + e.message); }
    }
  }

  // ── WebView2 listener ──
  window.chrome.webview.addEventListener('message', function(e) {
    var data = e.data, msg;
    try { msg = (typeof data === 'string') ? JSON.parse(data) : data; }
    catch (err) { logLine('tag-err', 'bad JSON from C#: ' + err.message); return; }
    logLine('tag-in', '← ' + JSON.stringify(msg));

    if (msg.cmd === 'state')            applyState(msg.state, msg.msg);
    else if (msg.cmd === 'save_recovery') receiveRecovery(msg);
    else if (msg.cmd === 'dev_backend_status_resp') acceptBackendStatus(msg);
    else if (msg.cmd === 'fullscreen_state' && typeof msg.enabled === 'boolean') {
      hostFullscreen = msg.enabled;
      displayFullscreen(hostFullscreen);
    }
    else if (msg.cmd === 'list_resp') {
      if (msg.ok === false || !Array.isArray(msg.slots)) {
        saveNotice('目录读取失败，可刷新重试。');
        return;
      }
      if (msg.archiveRequestIds === true) _archiveRequestIds = true;
      _archiveFileDeletion = msg.archiveFileDeletion === true;
      lastSlotsFromLauncher = msg.slots;
      channelEvent('目录同步 · ' + msg.slots.length + ' 个槽位');
      // Phase 2b: 接收 launcher 推的 UserPrefs
      if (typeof msg.lastPlayedSlot === 'string') _prefsLastPlayedSlot = msg.lastPlayedSlot;
      if (typeof msg.introEnabled === 'boolean')  _prefsIntroEnabled   = msg.introEnabled;
      if (typeof msg.sfxEnabled === 'boolean')    _prefsSfxEnabled     = msg.sfxEnabled;
      if (typeof msg.ambientEnabled === 'boolean') _prefsAmbientEnabled = msg.ambientEnabled;
      _prefsReceived = true;
      chkIntro.checked = _prefsIntroEnabled;
      if (Audio) {
        Audio.setSfxEnabled(_prefsSfxEnabled);
        // Ambient 的实际启停: AudioContext suspended 时 startAmbient 是 no-op, 等首次交互时恢复.
        Audio.setAmbientEnabled(_prefsAmbientEnabled);
      }
      saveManager.update(orderedSlots(lastSlotsFromLauncher));
      renderWelcomeSlot();
      // 首次 list_resp 拿到 prefs 后查一次字体扩展状态（幂等：requestFontPackStatus 内部去重）
      requestFontPackStatus();
      // 同步探测本机 Flash 本地存储配额（只读、零副作用）
      if (!_flashStorageStatus) requestFlashStorageStatus();
    }
    else if (msg.cmd === 'config_set_resp') {
      // 按 requestId 取 applyFn (每个请求独立槽位, 连点/乱序都互不覆盖).
      // 取完即删, 无论 ok/fail 都清理, 避免内存泄漏.
      var reqId = (typeof msg.requestId === 'number') ? msg.requestId : null;
      var applyFn = (reqId != null) ? _configSetApplies[reqId] : null;
      if (reqId != null && _configSetApplies.hasOwnProperty(reqId)) delete _configSetApplies[reqId];

      if (!msg.ok) {
        logLine('tag-err', 'config_set failed: key=' + (msg.key || '?') + ' err=' + (msg.error || ''));
        playUiCue('playError');
      }

      // 权威对齐: applyFn 无条件按 currentValue 设 UI, 保持与服务端真实值一致.
      // hasOwnProperty 用来区分"字段缺失" (null/undefined 都通不过 hasOwnProperty) 和"显式 null"
      // (比如 lastPlayedSlot 可以合法地是 null).
      var hasCur = msg && Object.prototype.hasOwnProperty.call(msg, 'currentValue');
      if (applyFn && hasCur) {
        try {
          applyFn(msg.currentValue);
        } catch (e) {
          logLine('tag-err', 'config_set apply failed: ' + e.message + ' (fallback to list)');
          send({ cmd: 'list' });  // 兜底: 让 list_resp 把全量权威状态推回来
        }
      } else if (!msg.ok) {
        // 失败但我们没法 apply (缺 requestId / applyFn / currentValue), 用 list 兜底刷全量.
        // 正常路径不会走这里 — 到这条说明协议对端不匹配或调用方没传 applyFn.
        logLine('tag-err', 'config_set resp missing apply context (reqId=' + reqId + ' hasCurrent=' + hasCur + '), fallback to list');
        send({ cmd: 'list' });
      }
    }
    else if (msg.cmd === 'flash_ready') {
      var sk = document.getElementById('intro-skip');
      sk.classList.add('flash-ready');
      sk.textContent = '进入游戏 · ESC';
      // Flash 封面就绪: 同步响一次就绪和弦, 并关掉环境 hum 让位给 Flash BGM.
      if (Audio) { Audio.playReady(); Audio.stopAmbient(); }
      if (_introActive && !_characterCreatePrepToken && !msg.degraded
          && document.getElementById('intro-ov').classList.contains('loading')) {
        setLoadingStage(3, '正在进入游戏场景');
      }
    }
    else if (msg.cmd === 'delete_resp' || msg.cmd === 'reset_resp') {
      if (_deletePending && msg.cmd === _deleteOp + '_resp'
          && (msg.ok === true || msg.ok === false)
          && (_deleteRequestId === undefined || msg.requestId === _deleteRequestId)
          && (msg.slot === _deletePending || (_deleteRequestId === undefined && !msg.ok && !msg.slot))) {
        finishDelete(msg.ok === true, msg.error, msg.warning);
      }
    }
    else if (msg.cmd === 'rename_slot_resp') {
      var pendingSlot = _renamePending;
      if (!pendingSlot || (msg.slotKey && msg.slotKey !== pendingSlot) || (msg.ok && !msg.slotKey)) return;
      finishRenamePending();
      if (msg.ok) {
        playUiCue('playSuccess');
        send({ cmd: 'list' });
      } else {
        var renameError = msg.error || '本地服务拒绝了重命名请求';
        logLine('tag-err', 'rename failed: slot=' + (msg.slotKey || pendingSlot || '?') + ' err=' + renameError);
        window.BootstrapAlert('重命名失败：' + renameError, {archive:true});
        playUiCue('playError');
      }
    }
    else if (msg.cmd === 'fontpack_status_resp') {
      applyFontPackStatus(msg);
    }
    else if (msg.cmd === 'fontpack_progress') {
      applyFontPackProgress(msg);
    }
    else if (msg.cmd === 'fontpack_cancel_resp') {
      // 真正的"已取消"态由 fontpack_install_resp(cancelled=true) 接管，这里只是 ack
    }
    else if (msg.cmd === 'fontpack_install_resp') {
      // FIFO 匹配 pending 请求；若没 pending（异常），就直接当作终结态处理
      if (pendingInstalls.length > 0) {
        var p = pendingInstalls.shift();
        try { p.onResp(msg); } catch (e) { logLine('tag-err', 'fontpack handler error: ' + e.message); }
      } else {
        applyFontPackInstallResp(msg);
      }
    }
    else if (msg.cmd === 'error') {
      if (msg.code === 'recovery_expired') {
        hideLaunchOverlay();
        setLaunchInFlight(false);
        window.BootstrapAlert('版本列表已过期，请重新打开存档库核对。');
      }
      logLine('tag-err', msg.code + ': ' + msg.msg);
      if (_deletePending && _deleteRequestId === undefined && msg.msg === 'delete needs an exact slot key') finishDelete(false, msg.code);
      else playUiCue('playError');
    }
    else if (msg.cmd === 'pong')        logLine('tag-in', 'pong');
    else if (msg.cmd === 'undo_edit_resp') {
      if (!pendingUndo || msg.slot !== pendingUndo.slot || msg.requestId !== pendingUndo.requestId) return;
      pendingUndo = null;
      saveNotice(msg.ok ? '已恢复编辑前的副本。' : '无法撤销，副本可能已经变化，请刷新核对。');
      send({cmd:'list'});
    }
    else if (msg.cmd === 'export_resp') {
      if (msg.ok) {
        saveNotice('已导出备份');
        logLine('tag-in', '导出成功: ' + (msg.path || ''));
        playUiCue('playSuccess');
      } else if (msg.error !== 'cancelled') {
        saveNotice('导出失败' + ' · ' + (msg.error || '请重试'));
        logLine('tag-err', '导出失败: ' + (msg.error || ''));
        playUiCue('playError');
      }
    }
    else if (msg.cmd === 'import_resp') {
      if (msg.ok) {
        saveNotice('已导入存档' + ' · ' + (msg.slot || ''));
        logLine('tag-in', '导入成功: ' + (msg.slot || ''));
        playUiCue('playSuccess');
        send({ cmd: 'list' });
      } else if (msg.error !== 'cancelled') {
        saveNotice('导入失败' + ' · ' + (msg.error || '请重试'));
        logLine('tag-err', '导入失败: ' + (msg.error || ''));
        playUiCue('playError');
      }
    }
    else if (msg.cmd === 'flash_storage_status_resp') applyFlashStorageResponse(msg, false);
    else if (msg.cmd === 'flash_storage_set_resp')    applyFlashStorageResponse(msg, true);
    else if (msg.cmd === 'import_target') handleImportTarget(msg);
    else if (msg.cmd === 'repair_required') {
      // C2-β: launcher 决议 saveDecision="repairable" 时主动推; 立即打开修复卡片让用户处理.
      // 卡片自身会发 repair_detect 拉完整 plan; 这里只负责 modal 入口.
      logLine('tag-in', 'repair_required slot=' + (msg.slot || '?')
        + ' totalFffd=' + (msg.summary && msg.summary.totalFffd) || '?');
      // 隐藏 launch overlay (intro 视频 / loading 圈) — 否则修复卡片会被压在底下.
      hideLaunchOverlay();
      openModal('repair-card', { slot: msg.slot, summary: msg.summary });
    }

    dispatchMessage(msg);
  });

  async function handleImportTarget(msg) {
    var sourceData = msg.sourceData;
    var suggestedSlot = msg.suggestedSlot || '';
    playUiCue('playModalOpen');
    var slot = await window.BootstrapPrompt('选择导入目标', {
      archive:true, title:'导入存档', field:'目标槽位', value:suggestedSlot, okText:'继续', danger:false,
      detail:'可输入已有槽号。新槽号可用 1–32 个英文字母、数字、下划线或短横线。'
    });
    if (slot == null) { playUiCue('playCancel'); return; }
    slot = slot.trim();
    if (!slot) { logLine('tag-err', '导入取消: 未输入槽位名'); playUiCue('playCancel'); return; }
    // Import is the only path that lets the user type a physical key. Windows matches
    // these ASCII filenames case-insensitively; keep the catalog spelling on the wire.
    var meta = findPhysicalSlot(lastSlotsFromLauncher, slot);
    if (!meta && !SLOT_NAME_RE.test(slot)) { playUiCue('playError'); window.BootstrapAlert('槽位名不合法: "' + slot + '"'); return; }
    if (meta == null) {
      send({ cmd: 'import_commit', slot: slot, data: sourceData });
      return;
    }
    if (!window.BootstrapSaveManager.isDeleted(meta)) {
      var ok = await window.BootstrapConfirm(meta.corrupt ? '此存档已损坏，覆盖？' : '存档已存在，覆盖？', {
        archive:true, title:'覆盖存档', danger:true, okText:'覆盖', detail:'槽位 ' + meta.slot
      });
      if (!ok) return;
      var current = window.BootstrapApp.getSlotMeta(meta.slot);
      if (current && !window.BootstrapSaveManager.isDeleted(current)) {
        send({ cmd:'import_commit', slot:meta.slot, data:sourceData });
        return;
      }
    }
    window.BootstrapAlert('该槽位已删除。请导入到新的槽位，或选择其他现有存档。', {archive:true});
  }

  // ── Modal 管理 ──
  var _currentModal = null, _currentModule = null, _moduleRegistry = {};
  var _modalReturnFocus = null, _modalBackgroundState = null;

  function setModalBackgroundInert(active) {
    if (active) {
      if (_modalBackgroundState) return;
      _modalBackgroundState = Array.prototype.slice.call(
        stage.querySelectorAll(':scope > .topbar, :scope > .view, :scope > .bottom, #log, #intro-ov, #intro-skip')
      ).map(function(node) {
        var state = {node:node, inert:node.inert, ariaHidden:node.getAttribute('aria-hidden')};
        node.inert = true;
        node.setAttribute('aria-hidden', 'true');
        return state;
      });
      return;
    }
    (_modalBackgroundState || []).forEach(function(state) {
      state.node.inert = state.inert;
      if (state.ariaHidden == null) state.node.removeAttribute('aria-hidden');
      else state.node.setAttribute('aria-hidden', state.ariaHidden);
    });
    _modalBackgroundState = null;
  }

  function modalFocusables() {
    var content = document.getElementById('modal-content');
    return Array.prototype.slice.call(content.querySelectorAll(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), '
      + 'a[href], [tabindex]:not([tabindex="-1"])'
    )).filter(function(node) { return node.getClientRects().length > 0; });
  }

  function focusModalStart() {
    var focusables = modalFocusables();
    var target = focusables[0] || document.getElementById('modal-content');
    try { target.focus({preventScroll:true}); } catch (e) { target.focus(); }
  }

  function trapModalTab(event) {
    if (!_currentModal || event.key !== 'Tab') return false;
    var content = document.getElementById('modal-content');
    var focusables = modalFocusables();
    if (!focusables.length) {
      event.preventDefault();
      content.focus();
      return true;
    }
    var first = focusables[0], last = focusables[focusables.length - 1];
    if (!content.contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
    return true;
  }

  function openModal(name, initData) {
    if (_currentModal) {
      if (_currentModule && _currentModule.canClose && !_currentModule.canClose()) return;
      closeModal();
    }
    var mod = _moduleRegistry[name];
    if (!mod) { logLine('tag-err', '[Modal] unknown: ' + name); return; }
    if (window.BootTooltip) window.BootTooltip.hide();
    if (window.PanelTooltip) window.PanelTooltip.hide();
    _currentModal = name;
    _currentModule = mod;
    var host = document.getElementById('modal-host');
    var content = document.getElementById('modal-content');
    _modalReturnFocus = document.activeElement;
    var archiveView = document.getElementById('archive-modal-view');
    var archive = name === 'archive-editor' || (name === 'confirm-dialog' && initData && initData.archive);
    archiveView.hidden = !archive;
    if (archive) document.getElementById('archive-modal-anchor').appendChild(content);
    content.innerHTML = '';
    mod.mount(content, initData);
    var heading = content.querySelector('.modal-header h1, .modal-header h2, .modal-header h3');
    if (heading) {
      if (!heading.id) heading.id = 'bootstrap-modal-title';
      content.setAttribute('aria-labelledby', heading.id);
      content.removeAttribute('aria-label');
    } else {
      content.removeAttribute('aria-labelledby');
      content.setAttribute('aria-label', '启动器对话框');
    }
    host.style.display = '';
    if (!_reducedMotion) {
      clearTimeout(_modalEnterTimer);
      host.classList.remove('modal-entering');
      void host.offsetWidth;
      host.classList.add('modal-entering');
      _modalEnterTimer = setTimeout(function () {
        host.classList.remove('modal-entering');
        _modalEnterTimer = null;
      }, 240);
    }
    content.scrollTop = 0;
    focusModalStart();
    setModalBackgroundInert(true);
    var field = content.querySelector('#confirm-field');
    if (field) { field.focus(); field.select(); }
    playUiCue('playModalOpen');
    return true;
  }
  function closeModal() {
    if (!_currentModal) return;
    var returnFocus = _modalReturnFocus;
    if (_currentModule && _currentModule.unmount) _currentModule.unmount();
    var host = document.getElementById('modal-host');
    clearTimeout(_modalEnterTimer);
    host.classList.remove('modal-entering');
    host.style.display = 'none';
    var archiveView = document.getElementById('archive-modal-view');
    if (!archiveView.hidden) {
      host.appendChild(document.getElementById('modal-content'));
      archiveView.hidden = true;
    }
    setModalBackgroundInert(false);
    _currentModal = null;
    _currentModule = null;
    _modalReturnFocus = null;
    if (returnFocus && returnFocus.isConnected && typeof returnFocus.focus === 'function') {
      try { returnFocus.focus({preventScroll:true}); } catch (e) { returnFocus.focus(); }
    }
  }
  function tryCloseModal() {
    if (!_currentModal) return;
    if (_currentModule && _currentModule.canClose && !_currentModule.canClose()) return;
    closeModal();
  }
  document.getElementById('modal-backdrop').onclick = function() { tryCloseModal(); };
  document.addEventListener('keydown', function(e) {
    if (trapModalTab(e)) return;
    if (e.key !== 'Escape') return;
    if (_currentModal) {
      if (Audio) Audio.playCancel();
      tryCloseModal();
      return;
    }
    if (_introActive) {
      if (document.getElementById('intro-ov').classList.contains('loading')) {
        if (!e.repeat) cancelOverlay();
      } else {
        if (Audio) Audio.playCancel();
        document.getElementById('intro-skip').click();
      }
      return;
    }
    var more = document.getElementById('save-more');
    if (!viewSlots.hidden && more.open) {
      more.open = false;
      more.querySelector('summary').focus();
      return;
    }
    if (window.PanelTooltip && window.PanelTooltip.isVisible && window.PanelTooltip.isVisible()) {
      window.PanelTooltip.hide();
      return;
    }
    if (window.BootTooltip) window.BootTooltip.hide();
    if (!viewCharacterCreate.hidden && window.BootstrapCharacterCreate
        && window.BootstrapCharacterCreate.handleEscape()) return;
    if (!viewSlots.hidden) {
      showWelcome();
      return;
    }
    if (hostFullscreen) send({cmd:'set_fullscreen', enabled:false});
  });

  // ── 全局桥 ──
  window.BootstrapApp = {
    send: function(obj) { return send(obj); },
    playUiCue: playUiCue,
    onMessage: function(cmd, handler, options) {
      if (!_handlers[cmd]) _handlers[cmd] = [];
      _handlers[cmd].push(handler);
      if (options && options.replayLatest && _replayMessages[cmd]) {
        try { handler(_replayMessages[cmd]); }
        catch (e) { logLine('tag-err', 'replay handler error [' + cmd + ']: ' + e.message); }
      }
      return function unsubscribe() {
        var arr = _handlers[cmd]; if (!arr) return;
        var i = arr.indexOf(handler); if (i >= 0) arr.splice(i, 1);
      };
    },
    getLaunchState: function() { return _lastLaunchState; },
    getSlots: function() { return lastSlotsFromLauncher.slice(); },
    nextArchiveRequestId: nextArchiveRequestId,
    getSlotMeta: function(slot) {
      for (var i = 0; i < lastSlotsFromLauncher.length; i++)
        if (lastSlotsFromLauncher[i].slot === slot) return lastSlotsFromLauncher[i];
      return null;
    },
    refreshList: function() { send({ cmd: 'list' }); },
    openCharacterCreate: openCharacterCreate,
    openModal: openModal,
    closeModal: closeModal,
    tryCloseModal: tryCloseModal,
    registerModule: function(name, mod) { _moduleRegistry[name] = mod; },
    // 带持久化失败回退的 config_set 发送: revertFn 在 config_set_resp.ok===false 时被调,
    // 用来把前端 UI / 音效引擎等可见状态回滚到请求前, 保持与 C# 端回滚后的内存一致.
    sendConfigSet: function(key, value, revertFn) { sendConfigSet(key, value, revertFn); },
    // 前门字号已锁定 1024×576 单一校准基线，保留只读/空操作兼容壳供旧调用点平稳过渡
    getUiFontScale: function() { return FIXED_UI_FONT_SCALE; },
    getUiFontScalePresets: function() { return []; },
    setUiFontScale: function() {},
    // Flash 本地存储配额 API（供 display.js 等模块消费）
    getFlashStorageState: flashStorageSnapshot,
    refreshFlashStorageStatus: requestFlashStorageStatus,
    setFlashStorageLimit: setFlashStorageLimit,
    formatFlashStorageSize: fmtStorageSize,
    formatFlashStorageLimit: fmtStorageLimit,
    formatFlashStorageError: formatFlashStorageError,
    onFlashStorageChange: function(fn) {
      if (typeof fn !== 'function') return function() {};
      _flashStorageListeners.push(fn);
      return function unsubscribe() {
        var idx = _flashStorageListeners.indexOf(fn);
        if (idx >= 0) _flashStorageListeners.splice(idx, 1);
      };
    }
  };

  function initCharacterCreate() {
    if (!window.BootstrapCharacterCreate || !viewCharacterCreate) {
      logLine('tag-err', 'character-create controller missing');
      return;
    }
    window.BootstrapCharacterCreate.init({
      root: document.getElementById('character-create-root'),
      send: send,
      onShow: showCharacterCreate,
      onPrepare: beginCharacterCreatePreparation,
      onPrepareProgress: updateCharacterCreatePreparationStage,
      onReady: finishCharacterCreatePreparation,
      onCancel: function(token) {
        finishCharacterCreatePreparation(token, false, true);
        if (createOrigin === viewWelcome) showWelcome();
        else showSlots();
        if (createOpener && createOpener.isConnected && activeView().contains(createOpener)) {
          createOpener.focus({preventScroll:true});
        }
        createOpener = createOrigin = null;
      },
      onLoadDurable: function(slotKey) {
        var entry = window.BootstrapApp.getSlotMeta(slotKey);
        lastLaunchTitle = entry ? slotPrimaryName(entry) : '正在载入新角色';
        lastLaunchSlotKey = slotKey || '';
        lastLaunchSlotMeta = entry || null;
        showLoadingOverlay();
        setLaunchInFlight(true);
        if (send({cmd:'retry'})) return true;
        setLaunchInFlight(false);
        hideLaunchOverlay();
        return false;
      },
      playUiCue: playUiCue
    });
    window.BootstrapApp.onMessage('character_create_snapshot', function(msg) {
      window.BootstrapCharacterCreate.handleSnapshot(msg);
    });
    window.BootstrapApp.onMessage('character_create_state', function(msg) {
      window.BootstrapCharacterCreate.handleState(msg);
    });
  }
  initCharacterCreate();

  // ── Welcome 视图事件 ──
  // Phase 2b: chkIntro 初值由首个 list_resp 推来（默认 false, 和 Flash 原版对齐）; 这里只给个
  // 保守初值, 真正值在 list_resp 回调里 set. onchange 用 config_set 协议落盘.
  chkIntro.checked = false;
  chkIntro.onchange = function() {
    if (!_prefsReceived) return;  // 首个 list_resp 前不发 config_set, 避免冲掉 launcher 侧值
    var desired = chkIntro.checked;
    _prefsIntroEnabled = desired;  // optimistic
    sendConfigSet('introEnabled', desired, function(authoritative) {
      // 服务端权威对齐: success 下 authoritative === desired (no-op), failure 下服务端 rollback 的真值
      if (typeof authoritative === 'boolean') {
        _prefsIntroEnabled = authoritative;
        chkIntro.checked = authoritative;
      }
    });
  };

  btnConfirmStart.onclick = function() {
    if (backendBusy) return;
    // Error 态 → retry 协议 + loading overlay 覆盖等待期
    if (_lastLaunchState === 'Error') {
      showLoadingOverlay();
      send({ cmd: 'retry' });
      return;
    }
    if (_launchInFlight) return;
    var s = _welcomeSlot;
    if (!s) { window.BootstrapAlert('没有可启动的存档，请进入存档库选择或新建角色'); return; }
    var mode = effectiveMode(s);
    if (s.corrupt) {
      if (s.runtimeRecovery) { requestRecovery(s.slot); return; }
      window.BootstrapAlert('存档已损坏，无法启动；请进入存档库检查修复');
      return;
    }
    if (mode === 'normal' && (s.__empty || s.tombstoned || s.inconsistent)) {
      // 这些状态下不应该是 normal 模式 — pickDefaultSlot 已做降级, 这里兜底防御
      window.BootstrapAlert('当前默认存档处于异常状态，请进入存档库处理');
      return;
    }
    if (mode === 'fresh') {
      openCharacterCreate(s.__empty ? 'new' : 'rebuild', s.__empty ? null : s.slot);
    } else {
      launchSlot(s);
    }
  };

  btnSwitchSlot.onclick = showSlots;
  document.getElementById('btn-back-welcome').onclick = showWelcome;
  document.getElementById('briefing-about').onclick = function() { this.focus(); openModal('about', {}); };

  // Topbar 按钮
  document.getElementById('btn-display').onclick = function() { openModal('display', {}); };
  document.getElementById('btn-about').onclick = function() { openModal('about', {}); };
  fullscreenButton.onclick = function() {
    if (hostFullscreen !== null) { send({cmd:'set_fullscreen', enabled:!hostFullscreen}); return; }
    var action = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    action.catch(function(error) { logLine('tag-err', 'fullscreen: ' + error.message); });
  };
  document.addEventListener('fullscreenchange', function() {
    if (hostFullscreen === null) displayFullscreen(!!document.fullscreenElement);
  });
  // 诊断日志不再占顶栏：从“关于与帮助”或启动失败提示进入。
  document.addEventListener('click', function(event) {
    var trigger = event.target && event.target.closest && event.target.closest('[data-open-logs]');
    if (trigger && !trigger.disabled) openModal('diagnostic-log', {});
  });

  // Slots 视图工具栏
  document.getElementById('btn-refresh').onclick = function() { send({ cmd: 'list' }); };
  document.getElementById('btn-new').onclick = handleNewCharacterClick;
  document.getElementById('btn-import').onclick = function() { send({ cmd: 'import_start' }); };
  document.getElementById('btn-open-dir').onclick = function() { send({ cmd: 'open_saves_dir' }); };
  retryBtn.onclick = function() { showLoadingOverlay(); send({ cmd: 'retry' }); };
  cancelLaunchBtn.onclick = function() { send({ cmd: 'cancel_launch' }); };

  // ── Audio 初始化 + 全局事件委托 ──
  // 首次用户交互触发 AudioContext.resume (浏览器 autoplay policy).
  // Hover/click 走 document-level delegation: 一次挂钩覆盖所有动态生成的卡片/tabs/modal 按钮.
  function initAudioBindings() {
    if (!Audio) return;
    Audio.init();   // new AudioContext (可能 suspended)
    // 首次交互 → resume + 按 UserPrefs 启动 ambient
    function onFirstInteraction() {
      Audio.resume();
      if (_prefsAmbientEnabled) Audio.startAmbient();
      document.removeEventListener('pointerdown', onFirstInteraction, true);
      document.removeEventListener('keydown', onFirstInteraction, true);
    }
    document.addEventListener('pointerdown', onFirstInteraction, true);
    document.addEventListener('keydown', onFirstInteraction, true);

    // 操作与存档列表行都是原生按钮；按按钮引用去重，跨子节点移动不重复触发悬停音。
    var _lastHoverBtn = null;
    document.addEventListener('mouseover', function (e) {
      var t = e.target;
      var btn = (t && t.closest) ? t.closest('button') : null;
      if (btn === _lastHoverBtn) return;
      _lastHoverBtn = btn;
      if (btn && !btn.disabled) Audio.playHover();
    });
    document.addEventListener('mouseout', function (e) {
      if (!_lastHoverBtn) return;
      var rel = e.relatedTarget;
      if (!rel || !_lastHoverBtn.contains(rel)) _lastHoverBtn = null;
    });

    // Click 分类: primary (btn-go) → confirm; back/cancel/close → cancel;
    //   slot select (start/rebuild/btn-new) → select; hud-toggle 走专属电台音效; 其他 button → click.
    document.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var btn = t.closest('button');
      if (btn && !btn.disabled) {
        if (btn.id === 'hud-toggle') return;
        if (btn.matches('.btn-go')) { Audio.playConfirm(); return; }
        if (btn.matches('.btn-back, .modal-close, #btn-cancel-launch, .intro-skip')) { Audio.playCancel(); return; }
        if (btn.matches('.btn-start, .btn-rebuild, #btn-new, #btn-switch-slot')) { Audio.playSelect(); return; }
        Audio.playClick();
        return;
      }
      var check = t.closest('input[type="checkbox"], input[type="radio"]');
      if (check && !check.disabled) {
        Audio.playSelect();
      }
    });
  }

  // ── C 期: 交互语言 (BootTooltip 绑定 + 键盘导航) ──
  function initBootTooltips() {
    var TT = window.BootTooltip;
    if (!TT) return;
    TT.bind(document.querySelector('#save-columns .save-sig-column'), '每个存档都有固定的柱形，改名和换装后仍可用来辨认。');
    TT.bind(document.getElementById('welcome-slot-sig'), function () {
      return ['存档指纹', document.getElementById('welcome-slot-sig').dataset.lineLabel].filter(Boolean).join(' · ');
    });
    TT.bind(document.getElementById('btn-display'), function() {
      return _flashStorageApplicable ? '设置：音频、背景动态、Flash 本地存储与启动选项' : '设置：音频、背景动态与启动选项';
    });
    TT.bind(document.getElementById('btn-fullscreen'), '全屏：切换窗口全屏');
    TT.bind(document.getElementById('btn-about'), '关于与帮助：项目说明、作者与致谢、版本记录、音频与诊断日志');
    TT.bind(retryBtn, '重试：按上次参数重新启动');
    TT.bind(cancelLaunchBtn, '取消启动：中止当前启动流程');
    TT.bind(btnSwitchSlot, '存档库：选择、导入或管理存档');
    TT.bind(document.querySelector('.chk-intro'), '加载片头动画：启动时播放开场视频');
    TT.bind(document.getElementById('btn-back-welcome'), '返回：回到欢迎页 (ESC)');
    TT.bind(document.getElementById('btn-refresh'), '刷新：重新扫描存档槽位');
    TT.bind(document.getElementById('btn-new'), '新建角色：由本地服务自动分配槽位');
    TT.bind(document.getElementById('btn-import'), '导入存档：从 JSON 备份导入');
    TT.bind(document.getElementById('btn-open-dir'), '在资源管理器中查看启动器的 JSON 副本');
    // 详情区的操作按钮共用一组提示。
    if (TT.bindDelegate) TT.bindDelegate(document.getElementById('save-actions'), {
      'btn-start': '直接启动所选存档，沿用片头设置',
      'btn-edit': '编辑：打开存档数据编辑器',
      'btn-export': '导出：备份为 JSON 文件',
      'btn-delete': '管理此存档的本地副本',
      'btn-rebuild': '重建：清空并重新开始（原数据丢弃）',
      'btn-rename': '重命名：修改启动器中的存档显示名（允许重名）'
    });
  }

  function initKeyboardNav() {
    // welcome 页: 焦点不在任何可交互元素上 (activeElement 是 body) 时 Enter = 点「确认」
    document.addEventListener('keydown', function(e) {
      if (e.key !== 'Enter') return;
      if (_introActive || _currentModal) return;
      if (viewWelcome.hidden) return;
      var ae = document.activeElement;
      if (ae && ae !== document.body && ae !== document.documentElement) return;
      e.preventDefault();
      if (btnConfirmStart) btnConfirmStart.click();
    });
  }

  // ── 初始化 ──
  initAudioBindings();
  showWelcome();   // 默认欢迎视图
  document.getElementById('btn-welcome-new').onclick = handleNewCharacterClick;
  window.BootstrapApp.onMessage('flash_ready', function () { channelEvent('游戏连接成功'); });
  // Keep the original Flash event available on hover and in the diagnostic log.
  var bootLabels = {
    'socket ready, firing handshake': '连接就绪，开始握手',
    'handshake hs=Success': '握手成功',
    'firing preload': '开始预载资源',
    'sending ready ack': '已发送就绪回执',
    'bootstrap complete, jumping boot_check': '正在载入游戏数据',
    'shim missing, stopped': '启动组件缺失'
  };
  function bootLabel(line) {
    if (line.indexOf('handshake stage entered,') === 0) return '进入握手阶段';
    if (line.indexOf('socket timeout after ') === 0) return '等待连接超时';
    if (line.indexOf('handshake FAILED = ') === 0) return '握手失败';
    if (line.indexOf('HALT: ') === 0) return '启动已中止';
    return bootLabels[line] || line;
  }
  window.BootstrapApp.onMessage('boot', function (msg) {
    String(msg.messages || '').split('|').filter(function (line) {
      return line.indexOf('[BootstrapAS]') === 0;
    }).slice(-5).forEach(function (line) {
      var detail = line.slice(13).trim();
      channelEvent(bootLabel(detail), detail);
    });
  });
  initBootTooltips();         // C 期: tooltip 绑定 (模块缺失时空转)
  initKeyboardNav();          // C 期: 方向键 / Enter 导航

  logLine('tag-in', 'Bootstrap loaded');
  send({ cmd: 'list' });
  requestAnimationFrame(function() {
    requestAnimationFrame(function() { send({ cmd: 'ready' }); });
  });
})();
