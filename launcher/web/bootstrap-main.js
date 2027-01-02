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

  // ── Phase D Step D12: launch-in-flight 本地状态 ──
  var _launchInFlight = false;
  function setLaunchInFlight(flag) {
    _launchInFlight = flag;
    if (!flag) pendingStart = null;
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
  // The same web files can run on old Git installations. Only a Core that
  // advertises gpuAvailable replaces its DComp choice with GPU direct delivery.
  var wgcKey, gpuKey, visualKey, gpuCore, switchableTrial = false, labels = { 'fp20':'FP20' };
  function bindPlayer(msg) {
    var key = msg.wgcBackend, modern = typeof msg.gpuAvailable === 'boolean';
    if (msg.gpuAvailable !== undefined && !modern) return false;
    if (key === undefined && !modern) {
      // The original 175 Core omitted wgcBackend, even while on FP20.
      key = wgcKey || (msg.backend === 'fp20' ? 'swf2es-0.1.75' : msg.backend.replace(/-visual$/, ''));
    }
    if (key !== 'swf2es-0.1.75' && key !== 'swf2es-0.1.78') return false;
    if (msg.backend !== 'fp20' && msg.backend !== key && msg.backend !== key + '-visual'
        && !(modern && msg.backend === key + '-gpu')) return false;
    if (wgcKey) return wgcKey === key && gpuCore === modern;
    wgcKey = key;
    gpuCore = modern;
    gpuKey = key + '-gpu';
    visualKey = key + '-visual';
    var version = key.slice('swf2es-'.length), short = version.slice(2).replace('.', '');
    var name = 'swf2es ' + version;
    labels[wgcKey] = name + ' WGC 窗口捕获' + (modern ? '（推荐）' : '');
    labels[gpuKey] = name + ' GPU 直送（实验）';
    labels[visualKey] = name + ' DComp 直显（实验）';
    var keys = { fp20:'fp20', wgc:wgcKey, gpu:gpuKey, visual:visualKey };
    modeButtons.forEach(function(button) {
      var role = button.dataset.player;
      button.dataset.player = keys[role];
      if (role === 'wgc') button.textContent = short + ' 窗口捕获' + (modern ? ' · 推荐' : '');
      if (role === 'gpu') button.textContent = short + ' GPU 直送 · 实验';
    });
    interpolationBox.textContent = name + ' 测试期间固定关闭主片插帧。';
    return true;
  }
  var visualWarning = document.getElementById('dev-visual-warning');
  var interpolationBox = document.getElementById('dev-interpolation');

  function refreshBackendSwitch() {
    if (!backend) return;
    var locked = backendBusy || _launchInFlight || _lastLaunchState !== 'Idle';
    btnConfirmStart.disabled = backendBusy || (!_prefsReceived && !_listFailed);
    btnSwitchSlot.disabled = btnWelcomeNew.disabled = retryBtn.disabled = backendBusy;
    modeButtons.forEach(function(button) {
      var key = button.dataset.player, current = key === backend;
      button.hidden = !current && (trialLocked || (key === gpuKey && !gpuCore) || (key === visualKey && gpuCore));
      button.setAttribute('aria-pressed', String(current));
      button.disabled = trialLocked || current || locked || !available[key];
      button.title = labels[key] + (trialLocked ? ' · 试验槽已锁定主片' : current ? ' · 当前主片' : available[key] ? ' · 切换并重启' : ' · 请更新播放器组件');
    });
  }

  function sharedProfile() {
    if (switchableTrial) return '共用隔离试玩存档和设置';
    return gpuCore ? '共用本机存档和设置' : '两种渲染模式共用本机存档';
  }

  function showBackendState(busy, error) {
    backendBusy = busy;
    backendBox.hidden = false;
    backendBox.dataset.state = busy ? 'busy' : error ? 'error' : 'idle';
    // Keep the visual limitation visible even while locked, switching or reporting an error.
    visualWarning.hidden = backend !== visualKey;
    interpolationBox.hidden = backend === 'fp20';
    var profile = trialLocked ? '试验槽 · 主片已锁定' : sharedProfile();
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
        || typeof msg.available !== 'boolean' || typeof msg.busy !== 'boolean'
        || !bindPlayer(msg)) return;
    var error = typeof msg.error === 'string' ? msg.error : '';
    if (backendBusy && msg.backend === backend && !msg.busy && !error) return;
    var failed = backendBusy && !msg.busy && error;
    backend = msg.backend;
    available = { 'fp20':msg.fpAvailable === true, [wgcKey]:msg.wgcAvailable === true,
      [visualKey]:!gpuCore && msg.visualAvailable === true, [gpuKey]:gpuCore && msg.gpuAvailable === true };
    switchableTrial = msg.switchableTrial === true;
    trialLocked = msg.trialLocked === true;
    var storageHint = document.getElementById('dev-storage-hint');
    if (gpuCore && storageHint) {
      storageHint.textContent = (trialLocked ? '试验槽已锁定主运行时' : '三种模式' + sharedProfile())
        + '。画面只在本机处理，不录制或上传。';
    }
    rememberChoice = msg.remember === true;
    backendNotice = typeof msg.notice === 'string' ? msg.notice : '';
    showBackendState(msg.busy, error);
    if (failed && window.BootstrapAlert) window.BootstrapAlert(error, {title:'主片切换未完成'});
  }

  modeButtons.forEach(function(button) {
    button.onclick = async function() {
      if (!backend || trialLocked || button.hidden || button.disabled || viewWelcome.hidden || !window.BootstrapConfirm) return;
      var target = button.dataset.player, from = backend;
      if (available[target] !== true || target === from) return;
      var ok = await window.BootstrapConfirm('主片将从 ' + labels[from] + ' 切换至 ' + labels[target] + '。', {
        title:'切换主运行时并重启',
        detail:sharedProfile() + '。'
          + (rememberChoice ? '预热或启动成功后，本机将记住此选择。' : '本次切换不会修改已记住的选择。')
          + (target === visualKey ? '直显仍在实验中，世界特效尚不完整。' : '')
          + (target === gpuKey ? 'GPU 直送仍在实验中，遇到显示异常可切回窗口捕获。' : '')
          + '校验期间请勿重复启动。',
        okText:'切换并重启', danger:false
      });
      if (!ok || trialLocked || button.hidden || button.disabled || viewWelcome.hidden || backend !== from || target !== button.dataset.player || available[target] !== true) return;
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
  var _deleteRequestId;
  var _archiveSequence = 0;
  function nextArchiveRequestId() { return ++_archiveSequence; }
  var _listGeneration = 0;
  var _inspectedInGen = {};
  var _inspectTimer = null;
  var _pendingInspect = null;
  var _pendingSlotDiagnostic = null;

  function scheduleInspectSlot(slot) {
    if (!slot || !slot.slot || window.BootstrapSaveManager.isDeleted(slot)) return;
    if (viewSlots.hidden) return;
    var key = slot.slot;
    if (_inspectedInGen[key] === _listGeneration) return;
    clearTimeout(_inspectTimer);
    _inspectTimer = setTimeout(function () {
      _inspectTimer = null;
      if (viewSlots.hidden || _launchInFlight) return;
      var current = window.BootstrapApp.getSlotMeta(key);
      if (!current || window.BootstrapSaveManager.isDeleted(current)) return;
      if (_inspectedInGen[key] === _listGeneration) return;
      var req = { cmd: 'inspect_slot', slot: key, requestId: nextArchiveRequestId() };
      _pendingInspect = req;
      send(req);
    }, 180);
  }

  var saveManager = window.BootstrapSaveManager.create({
    primaryName: slotPrimaryName, displayName: slotDisplayName,
    formatBytes: fmtBytes, run: runSlotAction, onSelect: scheduleInspectSlot
  });

  // Phase 2b: UserPrefs 字段, 初次 list_resp 前是未初始化占位 —
  //   lastPlayedSlot: null 表示"没有已记录的上次槽位" (新玩家 / 偏好文件不存在)
  //   introEnabled:   默认 false, 与 Flash 原版"加载片头动画默认关"一致
  // 这俩跟 list_resp 一起从 launcher 推过来.
  var _prefsLastPlayedSlot = null;
  var _listFailed = false;
  var partialNotice = '正在读取其余存档，已显示的角色可以先进入。';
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
    if (mode === 'rebuild' && !window.BootstrapApp.getSlotMeta(slotKey)?.saveToken) {
      window.BootstrapAlert('无法核实当前角色。请刷新后重试。');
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
    var s = _prefsReceived ? pickDefaultSlot() : null;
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
      welcomeSlotNameEl.textContent = _listFailed ? '存档目录读取失败' : '正在读取存档…';
      btnWelcomeNew.hidden = btnWelcomeNewSep.hidden = true;
      if (levelEl) { levelEl.textContent = ''; levelEl.hidden = true; }
      welcomeSlotTimeEl.textContent = '—';
      welcomeSlotTimeEl.title = '';
      if (avatar) {
        avatar.hidden = true;
        if (window.BootstrapAppearance) window.BootstrapAppearance.releasePortrait(avatar);
      }
      btnConfirmStart.disabled = backendBusy || !_listFailed;
      btnConfirmStart.textContent = _listFailed ? '重新读取' : '读取中…';
      return;
    }
    btnConfirmStart.disabled = backendBusy;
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
      welcomeSlotTimeEl.innerHTML = '<span class="slot-warn-tag">将备份并替换当前角色</span>'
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
    if (!sendStart(slot.slot, true)) return;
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
    sendStart(slot.slot, false);
  }

  var pendingStart, pendingHistory, focusAfterRefresh;
  function sendStart(slot, intro) {
    var request = {cmd:'start_game', slot:slot, requestId:nextArchiveRequestId(), requireFlashReveal:true};
    if (intro) request.deferReveal = true;
    setLaunchInFlight(true);
    pendingStart = request;
    if (send(request)) return true;
    setLaunchInFlight(false);
    hideLaunchOverlay();
    window.BootstrapAlert('无法联系启动器，未发送启动请求。');
    return false;
  }

  function saveNotice(text) { document.getElementById('save-notice').textContent = text; }

  function reloadSlotList(slot, text) {
    showSlots();
    focusAfterRefresh = slot;
    saveNotice(text);
    if (!send({cmd:'list'})) {
      focusAfterRefresh = null;
      saveNotice('无法刷新，请重新打开存档库核对。');
    }
  }

  function bookDisplayTitle(bookId) {
    if (bookId === 'cf6-sting') return '《毒刺行动》';
    if (bookId === 'wasteland-recruit') return '《废城肉鸽》';
    if (bookId === 'repair-campus') return '《修理大学》';
    if (bookId === 'lee-trial') return 'Lee 试炼';
    if (bookId === 'cowboy-test') return '牛仔试炼';
    return '临时局';
  }

  function patchCachedSlot(slotKey, patch) {
    if (!slotKey || !patch) return;
    lastSlotsFromLauncher = lastSlotsFromLauncher.map(function (s) {
      return s.slot === slotKey ? Object.assign({}, s, patch) : s;
    });
    saveManager.patchSlot(slotKey, patch);
  }

  function updateSettingsJournalBanner(journalError) {
    var banner = document.getElementById('save-journal-banner');
    if (!banner) return;
    if (!journalError) {
      banner.hidden = true;
      banner.replaceChildren();
      return;
    }
    banner.hidden = false;
    banner.replaceChildren();
    var text = document.createElement('span');
    text.textContent = '设置写入日志状态异常（' + journalError + '）：健康角色仍可只读浏览，但启动与写入已暂时保护性锁定，请勿手动删改目录文件。';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'term-btn';
    btn.textContent = '导出诊断包';
    btn.onclick = function () {
      _pendingSlotDiagnostic = (_welcomeSlot && _welcomeSlot.slot) || '';
      saveNotice('正在导出诊断包…');
      send({ cmd: 'diagnostic', slot: _pendingSlotDiagnostic || null });
    };
    banner.append(text, btn);
  }

  function describeImportDetail(detailCode) {
    switch (detailCode) {
      case 'has_store_header':
        return '这是启动器内部签名文件（含 _store 头），无法直接导入。请使用「导出便携副本」生成的文件。';
      case 'has_raw_export':
        return '这是排障用原始导出件（含 _rawExport），不可直接导入。请先排查修复或使用便携备份。';
      case 'has_active_bookrun':
        return '该备份仍处于未结束的临时局/肉鸽状态，无法直接导入。请先结清或放弃故障临时局后再导出。';
      case 'has_fffd':
        return '该文件包含损坏字符（U+FFFD），无法直接导入。请先使用修复向导或清理损坏字符。';
      case 'unsupported_schema':
        return '该文件版本或数据结构与当前启动器不兼容（需要完整 3.0 存档格式）。';
      case 'book_identity_conflict':
        return '该存档包含未核实的临时局结算记录，无法作为便携备份导入。';
      case 'settings_receipt_schema_unsupported':
        return '该存档的设置凭据版本高于当前启动器，请更新启动器后再导入。';
      case 'duplicate_json_key':
        return 'JSON 文件存在重复字段名，无法安全导入。';
      case 'invalid_json':
        return '文件不是有效的 JSON 格式。';
      case 'oversize':
        return '文件体积超过 16 MB 上限。';
      case 'invalid_utf8':
        return '文件编码不是有效的 UTF-8。';
      default:
        return '无法读取该存档。请使用从存档库「导出便携副本」生成的完整角色文件。';
    }
  }

  function receiveInspectSlot(msg) {
    if (!msg || !msg.slot) return;
    if (_pendingInspect && _pendingInspect.slot === msg.slot && _pendingInspect.requestId === msg.requestId) {
      _pendingInspect = null;
    }
    if (!msg.ok) return;
    _inspectedInGen[msg.slot] = _listGeneration;
    if (msg.status === 'ready') {
      patchCachedSlot(msg.slot, {
        corrupt: false,
        canAbandonBook: false,
        errorCode: null,
        detailCode: null,
        errorCategory: null,
        bookId: null,
        runSlot: null,
        routeId: null,
        jsonHistory: msg.jsonHistory === true
      });
      return;
    }
    if (msg.status === 'blocked') {
      var patch = {
        corrupt: !msg.tombstoned && (msg.repairable === true || msg.errorCategory !== 'settings_journal'),
        repairable: msg.repairable === true,
        errorCode: msg.errorCode || msg.detailCode || null,
        detailCode: msg.detailCode || msg.errorCode || null,
        errorCategory: msg.errorCategory || null,
        bookId: msg.bookId || null,
        runSlot: msg.runSlot || null,
        routeId: msg.routeId || null,
        canAbandonBook: msg.canAbandonBook === true,
        jsonHistory: msg.jsonHistory === true
      };
      patchCachedSlot(msg.slot, patch);
    }
  }

  function receiveStartRefusal(msg) {
    if (!pendingStart || msg.slot !== pendingStart.slot || msg.requestId !== pendingStart.requestId
        || msg.ok !== false) return;
    setLaunchInFlight(false);
    hideLaunchOverlay();
    if (msg.error === 'slot_not_found') {
      var missingText = '选中的角色已不在存档库，请重新选择。';
      reloadSlotList(msg.slot, missingText);
      window.BootstrapAlert(missingText, { title: '未能进入角色' });
      return;
    }
    if (msg.error === 'not_idle' || msg.error === 'flash_start_failed') {
      var simpleText = msg.error === 'not_idle' ? '启动器尚未空闲，请稍后再选。' : '播放器无法启动，请查看诊断日志。';
      showSlots();
      saveNotice(simpleText);
      window.BootstrapAlert(simpleText, { title: '未能进入角色' });
      return;
    }

    // Codex N4: Never fire a full-library {cmd:'list'} scan on start refusal.
    // Patch only this slot in-place, keep selection, and surface structured recovery UX.
    var isSettingsErr = msg.error === 'settings_metadata_unavailable'
      || msg.error === 'settings_recovery_required'
      || msg.error === 'settings_operation_unresolved'
      || msg.error === 'settings_receipt_schema_unsupported';

    patchCachedSlot(msg.slot, {
      corrupt: !isSettingsErr,
      settingsJournalBlocked: isSettingsErr,
      errorCode: msg.detailCode || msg.error,
      detailCode: msg.detailCode || msg.error,
      errorCategory: msg.errorCategory || (isSettingsErr ? 'settings_journal' : null),
      bookId: msg.bookId || null,
      runSlot: msg.runSlot || null,
      routeId: msg.routeId || null,
      canAbandonBook: msg.canAbandonBook === true,
      jsonHistory: msg.jsonHistory === true ? true : (window.BootstrapApp.getSlotMeta(msg.slot)?.jsonHistory === true)
    });
    _inspectedInGen[msg.slot] = _listGeneration;
    showSlots();
    var summary = friendlyErrorSummary(msg.error, msg);
    saveNotice(summary);

    var title = msg.error === 'cf6_progress_conflict' ? '《毒刺行动》进度冲突'
      : msg.error === 'book_progress_conflict' ? bookDisplayTitle(msg.bookId) + '进度冲突'
      : msg.error === 'settings_metadata_unavailable' ? '无法读取设置状态'
      : isSettingsErr ? '设置保存需核对'
      : '未能进入角色';
    var detailLine = msg.detailCode
      ? '错误码：' + msg.detailCode + (msg.runSlot ? ' · 关联子槽：' + msg.runSlot : '')
      : '原存档未改动，可导出诊断包或查看可用恢复选项。';
    var extraActions = [
      {
        label: '导出诊断包',
        onClick: function () {
          _pendingSlotDiagnostic = msg.slot;
          saveNotice('正在导出诊断包…');
          send({ cmd: 'diagnostic', slot: msg.slot });
        }
      }
    ];
    if (!isSettingsErr) {
      extraActions.push({
        label: msg.canAbandonBook ? '放弃故障临时局 / 恢复' : '排查与恢复',
        primary: true,
        onClick: function () {
          openModal('repair-card', { slot: msg.slot, catalog: true, failure: msg });
        }
      });
    }
    window.BootstrapAlert(summary, {
      title: title,
      archive: true,
      detail: detailLine,
      extraActions: extraActions
    });
    if (!msg.detailCode) {
      var req = { cmd: 'inspect_slot', slot: msg.slot, requestId: nextArchiveRequestId() };
      _pendingInspect = req;
      send(req);
    }
  }

  // History is a slot operation. A prewarmed player may return to Idle before the
  // archive replies, and that event says nothing about whether the edit succeeded.
  function requestRecovery(slot, selection) {
    if (_launchInFlight || backendBusy || pendingHistory) return;
    var dialog = document.getElementById('save-recovery');
    pendingHistory = Object.assign({cmd:selection ? 'history_restore' : 'history_list',
      slot:slot, requestId:nextArchiveRequestId()}, selection);
    document.getElementById('recovery-title').textContent = selection ? '正在恢复存档' : '正在检查可用版本';
    document.getElementById('recovery-note').textContent = selection ? '请等待启动器确认写入结果。' : '';
    document.getElementById('recovery-list').replaceChildren();
    document.getElementById('recovery-continue').disabled = true;
    var cancel = document.getElementById('recovery-cancel');
    cancel.disabled = !!selection;
    dialog.oncancel = function (e) {
      if (cancel.disabled) { e.preventDefault(); return; }
      pendingHistory = null;
      showSlots();
    };
    cancel.onclick = function () { pendingHistory = null; dialog.close(); showSlots(); };
    if (!dialog.open) dialog.showModal();
    if (!send(pendingHistory)) {
      pendingHistory = null;
      dialog.close();
      window.BootstrapAlert('无法联系启动器，未发送恢复请求。');
    }
  }

  function receiveRecovery(msg) {
    var request = pendingHistory;
    if (!request || request.slot !== msg.slot || request.requestId !== msg.requestId
        || msg.cmd !== request.cmd + '_resp') return;
    pendingHistory = null;
    var dialog = document.getElementById('save-recovery');
    if (request.cmd === 'history_restore' || msg.ok !== true || !Array.isArray(msg.versions) || !msg.ticket) {
      dialog.close();
      var confirmed = request.cmd === 'history_restore' && msg.ok === true && !!msg.saveToken;
      reloadSlotList(msg.slot, confirmed ? '已恢复所选版本。请确认角色进度后进入。'
        : '版本未获确认。请刷新列表并重新核对。');
      return;
    }
    var list = document.getElementById('recovery-list');
    var next = document.getElementById('recovery-continue');
    var chosen = -1;
    next.disabled = true;
    list.replaceChildren();
    document.getElementById('recovery-title').textContent = !msg.versions.length ? '没有通过校验的版本' : '查看存档版本';
    document.getElementById('recovery-note').textContent = msg.versions.length ?
      '确认后，所选进度将替换当前进度。启动器会先备份当前版本。' :
      '原始文件仍保留。请从「关于与帮助」查看诊断信息，保留本地备份。';
    function formatDelta(label, delta) {
      if (typeof delta !== 'number' || !isFinite(delta) || delta === 0) return '';
      return label + ' ' + (delta > 0 ? '+' + delta : String(delta));
    }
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
        version.money != null ? '金币 ' + version.money : '',
        version.kpoint != null ? 'K点 ' + version.kpoint : '',
        version.zoom ? '镜头 ' + version.zoom + '×' : ''].filter(Boolean).join(' · ');
      body.append(title, detail);
      if (version.bookRunState) {
        var metaLine = document.createElement('span');
        metaLine.className = 'recovery-meta-line';
        metaLine.textContent = '临时局状态：' + version.bookRunState;
        body.appendChild(metaLine);
      }
      if (version.diff) {
        var diffParts = [];
        if (version.diff.corruptPrimary) {
          diffParts.push('当前主档受损，恢复前将自动备份原主档至 .quarantine/');
        } else {
          diffParts = [
            formatDelta('等级', version.diff.levelDelta),
            formatDelta('金币', version.diff.moneyDelta),
            formatDelta('K点', version.diff.kpointDelta),
            formatDelta('主线', version.diff.storyDelta)
          ].filter(Boolean);
          if (diffParts.length) diffParts = ['较当前变化：' + diffParts.join(' · ')];
        }
        if (diffParts.length) {
          var diffLine = document.createElement('span');
          diffLine.className = 'recovery-diff-line';
          diffLine.textContent = diffParts.join(' ');
          body.appendChild(diffLine);
        }
      }
      var source = document.createElement('small');
      source.textContent = version.source;
      row.append(input, body, source);
      list.appendChild(row);
    });
    next.hidden = !msg.versions.length;
    next.onclick = function () {
      if (chosen < 0 || next.disabled || !dialog.open) return;
      next.disabled = true;
      requestRecovery(msg.slot, {ticket:msg.ticket, version:chosen});
    };
  }

  var pendingUndo = null;

  function runSlotAction(action, s, catalogLabel) {
    var isDeleted = window.BootstrapSaveManager.isDeleted;
    var name = isDeleted(s) && catalogLabel ? catalogLabel : slotDisplayName(s);
    if (action === 'recovery' && s.jsonHistory && !isDeleted(s)) requestRecovery(s.slot);
    if (action === 'start' && !isDeleted(s) && !s.corrupt && !_launchInFlight) {
      selectSlotAndReturn(s.slot, 'normal');
      launchSlot(s);
    }
    if (action === 'repair' && (s.corrupt || s.canAbandonBook) && !isDeleted(s)) openModal('repair-card',
      {slot:s.slot, catalog:!s.repairable, failure:s});
    if (action === 'diagnostic') {
      _pendingSlotDiagnostic = s.slot;
      saveNotice('正在导出诊断包…');
      if (!send({cmd:'diagnostic', slot:s.slot})) {
        _pendingSlotDiagnostic = null;
        saveNotice('无法发送诊断包请求。');
      }
    }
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
    if (action === 'rebuild' && !s.inconsistent && s.saveToken && !s.corrupt) {
      window.BootstrapConfirm('在“' + name + '”的槽位重新建角？', {
        archive:true, title:'在原位置新建角色', danger:true, okText:'开始建角',
        detail:s.tombstoned ? '会在已删除的槽位创建全新角色。取消建角会保留删除状态。' : '确认新角色后，启动器会先备份当前存档，再从头开始。'
      }).then(function (ok) {
        var current = window.BootstrapApp.getSlotMeta(s.slot);
        if (!ok) return;
        if (!current || current.corrupt || current.inconsistent || !!current.tombstoned !== !!s.tombstoned || current.saveToken !== s.saveToken) {
          saveNotice('存档版本已变化。请重新选择要替换的角色。');
          return;
        }
        openCharacterCreate('rebuild', s.slot);
      });
    }
    if (action === 'delete' && !_deletePending && s.saveToken && !isDeleted(s) && !s.corrupt) {
      window.BootstrapConfirm('删除“' + name + '”？', {
        archive:true, title:'删除存档', danger:true, okText:'删除存档',
        detail:'删除后此角色将无法继续游戏。旧档和备份会保留。如需另存，请先导出。'
      }).then(function (ok) {
        var current = window.BootstrapApp.getSlotMeta(s.slot);
        if (!ok || _deletePending) return;
        if (!current || current.corrupt || isDeleted(current) || current.saveToken !== s.saveToken) {
          saveNotice('存档版本已变化。请重新选择要删除的角色。');
          return;
        }
        _deletePending = s.slot;
        _deleteRequestId = ++_archiveSequence;
        saveManager.setDeletePending(s.slot);
        saveNotice('正在删除“' + name + '”…');
        var request = {cmd:'delete', slot:s.slot, requestId:_deleteRequestId, saveToken:s.saveToken};
        if (!send(request)) finishDelete(false, '请求未能发送');
      });
    }
  }

  function finishDelete(ok, error) {
    var key = _deletePending;
    _deletePending = '';
    _deleteRequestId = undefined;
    saveManager.setDeletePending('');
    if (ok) {
      var meta = window.BootstrapApp.getSlotMeta(key);
      if (meta) {
        lastSlotsFromLauncher = lastSlotsFromLauncher.map(function (s) {
          return s.slot === key ? Object.assign({}, s, {tombstoned:true, inconsistent:false, saveToken:null}) : s;
        });
      }
      saveManager.update(orderedSlots(lastSlotsFromLauncher));
      renderWelcomeSlot();
      saveNotice('存档已删除。旧档和备份已保留。');
      playUiCue('playSuccess');
    } else {
      saveNotice('删除失败。' + (error === 'save_review_required'
        ? '请刷新后确认角色版本，并先完成书中结算。' : error || '请刷新后检查存档状态。'));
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
    Embedding: '正在载入画面', WaitingGameReady: '正在连接游戏',
    Ready: '正在准备场景', Error: '启动失败', Resetting: '正在重置'
  };
  function friendlyErrorSummary(msg, detail) {
    var raw = String(msg || '').trim();
    if (!raw) return '可重试或查看日志。';
    if (raw === 'cf6_progress_conflict')
      return '这个角色还有一局未结束的《毒刺行动》，旧存档里的进度不一致。请保留原件，勿覆盖或删除。可导出诊断包，或在恢复面板中放弃故障临时局并保留角色。';
    if (raw === 'book_progress_conflict')
      return '这个角色关联的' + bookDisplayTitle(detail && detail.bookId) + '有两份进度不一致的旧存档。请保留原件，勿覆盖或删除。可导出诊断包，或在恢复面板中放弃故障临时局并保留角色。';
    if (raw === 'settings_metadata_unavailable')
      return '启动器无法读取设置状态元数据，已保护性阻止本次启动。原存档未改动，请导出诊断包排查。';
    if (raw === 'settings_recovery_required' || raw === 'settings_operation_unresolved' || raw === 'settings_receipt_schema_unsupported')
      return '无法确认上次设置保存结果，已阻止载入以防覆盖设置与存档。请保留原件并导出诊断包。';
    if (raw === 'save_recovery_required') {
      var code = detail && detail.detailCode ? '（' + detail.detailCode + '）' : '';
      var bookHint = detail && detail.bookId ? '关联的' + bookDisplayTitle(detail.bookId) + '临时局异常，' : '';
      return '暂时无法核实这个角色的存档' + code + '。' + bookHint + '请保留原件，勿手动覆盖或删除。可导出诊断包、从历史/里程碑恢复或先选择其他角色。';
    }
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
        span.title = msg === 'save_recovery_required' ? errorSummary : msg || errorSummary;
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
      // A failed player teardown drops its queued offline edit.
      if (pendingHistory) {
        pendingHistory = null;
        document.getElementById('save-recovery').close();
        saveNotice('播放器未正常关闭，无法确认存档版本。');
      }
      // 建角遮罩由 exact openRequestId 的 character_create_state/snapshot 收口；
      // 全局 Error 不得误关 cancel/reopen 后的新租约。
      if (!_characterCreatePrepToken) hideLaunchOverlay();
      // The one-line welcome banner may truncate the data-preservation warning.
      if (!_characterCreatePrepToken && (msg === 'save_recovery_required' || msg === 'cf6_progress_conflict' || msg === 'book_progress_conflict')
          && prevState !== 'Error' && window.BootstrapAlert)
        window.BootstrapAlert(errorSummary, {title:'存档需要核对'});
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
    logLine('tag-in', '← ' + (msg.cmd === 'list_resp' && Array.isArray(msg.slots)
      ? 'list_resp slots=' + msg.slots.length + ' partial=' + !!msg.partial : JSON.stringify(msg)));

    if (msg.cmd === 'state')            applyState(msg.state, msg.msg);
    else if (msg.cmd === 'history_list_resp' || msg.cmd === 'history_restore_resp') receiveRecovery(msg);
    else if (msg.cmd === 'inspect_slot_resp') receiveInspectSlot(msg);
    else if (msg.cmd === 'start_game_resp') receiveStartRefusal(msg);
    else if (msg.cmd === 'dev_backend_status_resp') acceptBackendStatus(msg);
    else if (msg.cmd === 'fullscreen_state' && typeof msg.enabled === 'boolean') {
      hostFullscreen = msg.enabled;
      displayFullscreen(hostFullscreen);
    }
    else if (msg.cmd === 'list_resp') {
      if (msg.ok === false || !Array.isArray(msg.slots)) {
        _listFailed = true;
        if (!_prefsReceived) renderWelcomeSlot();
        saveNotice('目录读取失败，可刷新重试。');
        return;
      }
      // Only replace an empty first view with a partial list. Refreshes
      // keep the existing selection and review tokens until the full reply.
      if (msg.partial && _prefsReceived) return;
      _listFailed = false;
      _listGeneration++;
      _inspectedInGen = {};
      updateSettingsJournalBanner(msg.settingsJournalError || null);
      if (msg.partial) saveNotice(partialNotice);
      else if ([partialNotice, '目录读取失败，可刷新重试。'].includes(document.getElementById('save-notice').textContent)) saveNotice('');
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
      saveManager.update(orderedSlots(lastSlotsFromLauncher), !!msg.partial);
      if (focusAfterRefresh && activeView() === viewSlots) saveManager.open(true, focusAfterRefresh);
      focusAfterRefresh = null;
      renderWelcomeSlot();
      // 首次 list_resp 拿到 prefs 后查一次字体扩展状态（幂等：requestFontPackStatus 内部去重）
      requestFontPackStatus();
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
    else if (msg.cmd === 'delete_resp') {
      if (_deletePending && (msg.ok === true || msg.ok === false)
          && msg.requestId === _deleteRequestId && msg.slot === _deletePending) {
        finishDelete(msg.ok === true, msg.error);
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
      logLine('tag-err', msg.code + ': ' + msg.msg);
      playUiCue('playError');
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
        saveNotice(msg.raw ? '已导出原始排障副本（仅供排查，不可直接导入）' : '已导出便携备份（可直接重新导入）');
        logLine('tag-in', '导出成功: ' + (msg.path || ''));
        playUiCue('playSuccess');
      } else if (msg.error !== 'cancelled') {
        var exportHint = msg.detailCode === 'linked_import' || msg.detailCode === 'has_active_bookrun'
          ? '存在未结束的临时局，无法导出便携副本；请使用「导出诊断包」或先结清临时局。'
          : msg.detailCode === 'book_identity_conflict'
          ? '关联临时局结算记录未核实，已阻止便携导出；请改用「导出诊断包」或「导出原始排障件」。'
          : '导出失败 · ' + (msg.detailCode || msg.error || '请重试');
        saveNotice(exportHint);
        logLine('tag-err', '导出失败: ' + (msg.detailCode || msg.error || ''));
        playUiCue('playError');
      }
    }
    else if (msg.cmd === 'diagnostic_resp') {
      if (_pendingSlotDiagnostic !== null && (!msg.slot || msg.slot === _pendingSlotDiagnostic)) {
        _pendingSlotDiagnostic = null;
        if (msg.ok) {
          saveNotice('已导出诊断包：' + (msg.zipName || 'diagnostic.zip') + '（已保存至 logs/ 目录）');
          playUiCue('playSuccess');
        } else {
          saveNotice('诊断包导出失败 · ' + (msg.error || '请重试'));
          playUiCue('playError');
        }
      }
    }
    else if (msg.cmd === 'import_resp') {
      if (msg.ok) {
        saveNotice('已导入存档' + ' · ' + (msg.slot || ''));
        logLine('tag-in', '导入成功: ' + (msg.slot || ''));
        playUiCue('playSuccess');
        send({ cmd: 'list' });
      } else if (msg.error !== 'cancelled') {
        var importText = msg.error === 'invalid_import'
          ? describeImportDetail(msg.detailCode)
          : msg.error === 'save_review_required'
          ? '导入未获确认（' + (msg.detailCode || '状态已变化') + '）。请刷新存档列表，重新选择文件和目标。'
          : '导入失败 · ' + (msg.detailCode || msg.error || '请重试');
        saveNotice(importText);
        logLine('tag-err', '导入失败: ' + (msg.detailCode || msg.error || ''));
        playUiCue('playError');
      }
    }
    else if (msg.cmd === 'import_target') handleImportTarget(msg);

    dispatchMessage(msg);
  });

  async function handleImportTarget(msg) {
    function submit(key, target) {
      if (!msg.importTicket || (target && (!target.saveToken || target.corrupt))) {
        window.BootstrapAlert('无法核实该存档。请导入到新槽位。', {archive:true});
        return;
      }
      var request = {cmd:'import_commit', slot:key, importTicket:msg.importTicket};
      if (target) request.saveToken = target.saveToken;
      send(request);
    }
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
      submit(slot);
      return;
    }
    if (!window.BootstrapSaveManager.isDeleted(meta)) {
      if (meta.corrupt || !meta.saveToken) {
        window.BootstrapAlert('无法核实目标存档，请导入到新槽位。', {archive:true}); return;
      }
      var ok = await window.BootstrapConfirm('存档已存在，覆盖？', {
        archive:true, title:'覆盖存档', danger:true, okText:'覆盖', detail:'槽位 ' + meta.slot
      });
      if (!ok) return;
      var current = window.BootstrapApp.getSlotMeta(meta.slot);
      if (current && !current.corrupt && !window.BootstrapSaveManager.isDeleted(current) && current.saveToken === meta.saveToken) {
        submit(meta.slot, meta);
        return;
      }
      if (!current || !window.BootstrapSaveManager.isDeleted(current)) {
        window.BootstrapAlert('当前存档已变化，请刷新后重新导入。', {archive:true}); return;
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
    // The native dialog owns Escape, including its non-cancellable restore phase.
    if (document.getElementById('save-recovery').open) return;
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
    openRecovery: function(slot) { if (slot) requestRecovery(slot); },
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
    setUiFontScale: function() {}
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
      onCancel: function(token, savedSlot, interruptedSlot) {
        finishCharacterCreatePreparation(token, false, true);
        if (savedSlot) reloadSlotList(savedSlot, '角色已保存。请确认后继续游戏。');
        else if (interruptedSlot) reloadSlotList(interruptedSlot, '启动中断，请核对存档进度后再决定是否创建。');
        else if (createOrigin === viewWelcome) showWelcome();
        else showSlots();
        if (!savedSlot && !interruptedSlot && createOpener && createOpener.isConnected && activeView().contains(createOpener)) {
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
    if (!_prefsReceived) {
      if (_listFailed) {
        _listFailed = !send({cmd:'list'});
        renderWelcomeSlot();
      }
      return;
    }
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
      if (s.jsonHistory) { requestRecovery(s.slot); return; }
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
      return '设置：音频、背景动态与启动选项';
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
      'btn-rebuild': '确认新角色后，将备份并替换当前角色',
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
