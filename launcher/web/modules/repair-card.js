// C2-β: 存档损坏修复卡片
// 离线修复先按槽位读取方案，再以同一份存档的版本凭据提交所选修改。

(function() {
  'use strict';

  var _container = null;
  var _unsubs = [];
  var _slot = null;
  var _saveToken = null;
  var _detectId, _applyId;
  var _plan = null;             // detect 拿到的完整 plan
  var _decisionState = [];      // 每条 decision 的用户选择 [{kind, value}, ...]

  function mount(containerEl, initData) {
    _container = containerEl;
    _slot = (initData && initData.slot) || '';
    _saveToken = null;
    if (initData && initData.catalog) {
      var key = _slot;
      _container.innerHTML = '<div class="modal-header term-heading-rule"><h2>修复存档</h2><button class="modal-close" id="rc-back" aria-label="返回存档库">×</button></div>'
        + '<div class="rc-body"><p>无法核实槽位 <strong>' + esc(key) + '</strong> 的存档，请保留原件。可以尝试导出原文，或将可信备份导入新槽位。</p>'
        + '<div class="rc-actions"><button class="term-btn" id="rc-export">导出原始副本</button>'
        + '<button class="term-btn" id="rc-import">从备份导入</button></div>'
        + '<p id="rc-file-state" role="status"></p></div>';
      document.getElementById('rc-back').onclick = function () { window.BootstrapApp.closeModal(); };
      document.getElementById('rc-export').onclick = function () {
        window.BootstrapApp.send({cmd:'export', slot:key, forceRaw:true, defaultName:key + '-原副本.json'});
      };
      _unsubs.push(window.BootstrapApp.onMessage('export_resp', function (msg) {
        if (msg.slot && msg.slot !== key) return;
        document.getElementById('rc-file-state').textContent = msg.ok ? '原始副本已导出。' : msg.error === 'cancelled' ? '已取消导出。' : '导出失败，请检查副本和保存位置。';
      }));
      document.getElementById('rc-import').onclick = function () {
        window.BootstrapApp.closeModal();
        document.getElementById('btn-import').click();
      };
      return;
    }
    var summary = (initData && initData.summary) || null;

    var summaryHtml = renderSummaryHeader(summary);
    _container.innerHTML =
      '<div class="modal-header term-heading-rule">' +
        '<h2>存档异常 · 修复向导</h2>' +
      '<button class="modal-close" id="rc-close" title="返回存档库">×</button>' +
      '</div>' +
      '<div class="rc-body">' +
        '<div class="rc-summary" id="rc-summary">' + summaryHtml + '</div>' +
        '<div class="rc-decisions" id="rc-decisions">' +
          '<p class="rc-loading">正在分析存档可修复项…</p>' +
        '</div>' +
      '</div>' +
      '<div class="rc-footer">' +
        '<button id="rc-apply" class="rc-btn-primary" disabled>保存修复</button>' +
        '<button id="rc-cancel" class="rc-btn">返回存档库</button>' +
      '</div>';

    document.getElementById('rc-close').onclick = function() { onCancel(); };
    document.getElementById('rc-apply').onclick = onApply;
    document.getElementById('rc-cancel').onclick = onCancel;

    _unsubs.push(window.BootstrapApp.onMessage('repair_detect_resp', onDetectResp));
    _unsubs.push(window.BootstrapApp.onMessage('repair_apply_manual_resp', onApplyResp));
    _detectId = window.BootstrapApp.nextArchiveRequestId();
    _applyId = undefined;
    if (!window.BootstrapApp.send({ cmd:'repair_detect', slot:_slot, requestId:_detectId }))
      onDetectResp({ slot:_slot, requestId:_detectId, ok:false });
  }

  function unmount() {
    for (var i = 0; i < _unsubs.length; i++) _unsubs[i]();
    _unsubs = [];
    _container = null;
    _plan = null;
    _decisionState = [];
  }

  function canClose() {
    return _applyId === undefined;
  }

  // ─────────────── 渲染 ───────────────

  function renderSummaryHeader(summary) {
    if (!summary) return '<p>检测到存档「' + esc(_slot) + '」存在数据异常。</p>';
    var total = summary.totalFffd || 0;
    var byLayer = summary.byLayer || {};
    return '<p>检测到存档「' + esc(_slot) + '」存在 <b>' + total + '</b> 处异常字符或字段损坏，可按以下分组逐项修复。</p>' +
      '<ul class="rc-bylayer">' +
        '<li>基础信息（角色名 / 时间戳 · L0）：<b>' + (byLayer.L0 || 0) + '</b> 项 · 需人工确认</li>' +
        '<li>装备与模组（L1）：<b>' + (byLayer.L1 || 0) + '</b> 项 · 自动匹配名称</li>' +
        '<li>任务、技能与统计（L2）：<b>' + (byLayer.L2 || 0) + '</b> 项 · 自动对齐或清理</li>' +
        '<li>图鉴与杂项设置（L3）：<b>' + (byLayer.L3 || 0) + '</b> 项 · 可安全忽略</li>' +
      '</ul>';
  }

  function onDetectResp(msg) {
    if (!msg || msg.slot !== _slot || !_detectId || msg.requestId !== _detectId) return;
    _detectId = undefined;
    if (!msg.ok) {
      var d = document.getElementById('rc-decisions');
      d.innerHTML = '<p class="rc-error">扫描失败：' + esc(repairErrorMessage(msg, '无法扫描该存档，请返回重试。')) + '</p>';
      return;
    }
    _plan = msg.plan || null;
    _saveToken = msg.saveToken;
    _decisionState = [];
    renderDecisions();
    document.getElementById('rc-apply').disabled = !_saveToken || !_plan;
  }

  function renderDecisions() {
    var host = document.getElementById('rc-decisions');
    if (!_plan || !_plan.decisions || _plan.decisions.length === 0) {
      host.innerHTML = '<p class="rc-good">未发现需要修复的项。可直接应用进入游戏。</p>';
      return;
    }

    // 按 layer 分组. 同 layer 内按 spot+path 排序保持稳定.
    var groups = { 'L0': [], 'L1': [], 'L2': [], 'L3': [] };
    var idxMap = []; // decisionState 与 _plan.decisions 同序
    for (var i = 0; i < _plan.decisions.length; i++) {
      var d = _plan.decisions[i];
      groups[d.layer || 'L3'].push({ idx: i, d: d });
      _decisionState.push(initialChoiceFor(d));
      idxMap.push(i);
    }

    var html = '';
    var layerLabel = {
      'L0': '基础信息 · 需手动确认（角色名 / 时间戳 · L0）',
      'L1': '装备与模组 · 自动匹配（L1）',
      'L2': '任务、技能与统计（L2）',
      'L3': '图鉴与杂项设置（L3）'
    };
    var order = ['L0', 'L1', 'L2', 'L3'];
    for (var li = 0; li < order.length; li++) {
      var layer = order[li];
      var arr = groups[layer];
      if (arr.length === 0) continue;
      html += '<section class="rc-group rc-group-' + layer.toLowerCase() + '">';
      html += '<h3>' + esc(layerLabel[layer]) + ' · ' + arr.length + ' 项</h3>';
      html += '<ol class="rc-decision-list">';
      for (var j = 0; j < arr.length; j++) {
        html += renderDecisionRow(arr[j].idx, arr[j].d);
      }
      html += '</ol>';
      html += '</section>';
    }
    host.innerHTML = html;

    // 绑事件 — 每行 select / radio / input 都按 idx 数据属性回写 _decisionState.
    var rows = host.querySelectorAll('.rc-row');
    for (var k = 0; k < rows.length; k++) bindRow(rows[k]);
  }

  function renderDecisionRow(idx, d) {
    var pathLabel = (d.path || []).join(' / ');
    var brokenLabel = esc(String(d.broken == null ? '' : d.broken));
    var spotLabel = (d.spot === 'key') ? '键' : '值';
    var actionTag = autoActionLabel(d.action);
    var rowCls = 'rc-row';
    if (d.action === 'ManualRequired' || d.action === 'PreservePlaceholder') rowCls += ' rc-row-manual';
    var html = '<li class="' + rowCls + '" data-idx="' + idx + '">';
    html += '<div class="rc-row-head">';
    html +=   '<span class="rc-spot">[' + spotLabel + ']</span> ';
    html +=   '<code class="rc-path">' + esc(pathLabel) + '</code>';
    html +=   '<span class="rc-broken" title="原始坏值"> · 坏值: <code>' + brokenLabel + '</code></span>';
    html +=   '<span class="rc-action-tag">' + actionTag + '</span>';
    html += '</div>';

    if (d.action === 'ManualRequired' || d.action === 'PreservePlaceholder') {
      html += renderManualOptions(idx, d);
    } else {
      html += renderAutoConfirm(idx, d);
    }
    html += '</li>';
    return html;
  }

  function autoActionLabel(action) {
    switch (action) {
      case 'FixValue':            return '<span class="rc-tag rc-tag-fix">✓ 自动修值</span>';
      case 'RenameKey':           return '<span class="rc-tag rc-tag-fix">✓ 自动改键</span>';
      case 'DropValue':           return '<span class="rc-tag rc-tag-drop">⊗ 自动丢弃</span>';
      case 'ClearValue':          return '<span class="rc-tag rc-tag-drop">⊗ 自动清空</span>';
      case 'DropKey':             return '<span class="rc-tag rc-tag-drop">⊗ 自动删键</span>';
      case 'PreservePlaceholder': return '<span class="rc-tag rc-tag-manual">? 待人工</span>';
      case 'ManualRequired':      return '<span class="rc-tag rc-tag-manual">! 必须人工</span>';
      default:                    return '<span class="rc-tag">' + esc(action) + '</span>';
    }
  }

  function renderAutoConfirm(idx, d) {
    var v = (d.autoNewValue == null) ? '' : String(d.autoNewValue);
    var src = d.autoSource ? ' <em>(' + esc(d.autoSource) + ')</em>' : '';
    var html = '<div class="rc-row-body rc-auto">';
    if (d.action === 'FixValue' || d.action === 'RenameKey') {
      html += '采纳: <code>' + esc(v) + '</code>' + src;
    } else if (d.action === 'ClearValue') {
      html += '清空异常值以保持数据结构完整';
    } else if (d.action === 'DropValue' || d.action === 'DropKey') {
      html += '移除该损坏条目';
    }
    html += ' <label class="rc-checkbox-label"><input type="checkbox" class="rc-skip" checked> 应用此项</label>';
    html += '</div>';
    return html;
  }

  function renderManualOptions(idx, d) {
    var html = '<div class="rc-row-body rc-manual">';
    var name = 'rc-choice-' + idx;
    var cands = d.candidates || [];
    if (cands.length > 0) {
      html += '<label class="rc-radio-line"><input type="radio" name="' + name + '" value="cand" data-idx="' + idx + '" checked> 采纳候选: ';
      html += '<select class="rc-cand-select" data-idx="' + idx + '">';
      for (var i = 0; i < cands.length; i++) {
        var c = cands[i];
        html += '<option value="' + i + '">' + esc(c.value) + ' [' + esc(c.source || '') + ', ' + (c.confidence != null ? c.confidence.toFixed(2) : '?') + ']</option>';
      }
      html += '</select></label>';
    }
    var startSelected = cands.length > 0 ? '' : ' checked';
    html += '<label class="rc-radio-line"><input type="radio" name="' + name + '" value="manual" data-idx="' + idx + '"' + startSelected + '> 手动输入: ';
    html += '<input type="text" class="rc-manual-input" data-idx="' + idx + '" placeholder="自定义值"></label>';
    if (d.spot === 'value' || d.action === 'PreservePlaceholder') {
      html += '<label class="rc-radio-line"><input type="radio" name="' + name + '" value="drop" data-idx="' + idx + '"> 丢弃 (设为空 / 删除)</label>';
    } else {
      html += '<label class="rc-radio-line"><input type="radio" name="' + name + '" value="drop_key" data-idx="' + idx + '"> 丢弃整个键 (装备槽位会一并丢失)</label>';
    }
    html += '</div>';
    return html;
  }

  function initialChoiceFor(d) {
    // 默认选择: 自动项保留, 手动项默认走候选 [0] (若有), 否则空白手动等用户输入.
    if (d.action === 'ManualRequired' || d.action === 'PreservePlaceholder') {
      if ((d.candidates || []).length > 0) {
        return { kind: 'cand', candIdx: 0 };
      }
      return { kind: 'manual', value: '' };
    }
    return { kind: 'auto', skip: false };
  }

  function bindRow(row) {
    var idx = parseInt(row.getAttribute('data-idx'), 10);

    // auto: skip checkbox
    var skip = row.querySelector('.rc-skip');
    if (skip) {
      skip.onchange = function() {
        _decisionState[idx] = { kind: 'auto', skip: !skip.checked };
      };
    }

    // manual rows: radio + select + input
    var radios = row.querySelectorAll('input[type="radio"]');
    var sel = row.querySelector('.rc-cand-select');
    var inp = row.querySelector('.rc-manual-input');
    var sync = function() {
      var chosen = null;
      for (var i = 0; i < radios.length; i++) if (radios[i].checked) { chosen = radios[i].value; break; }
      if (chosen === 'cand' && sel) {
        _decisionState[idx] = { kind: 'cand', candIdx: parseInt(sel.value, 10) || 0 };
      } else if (chosen === 'manual' && inp) {
        _decisionState[idx] = { kind: 'manual', value: inp.value };
      } else if (chosen === 'drop') {
        _decisionState[idx] = { kind: 'drop' };
      } else if (chosen === 'drop_key') {
        _decisionState[idx] = { kind: 'drop_key' };
      }
    };
    for (var i = 0; i < radios.length; i++) radios[i].onchange = sync;
    if (sel) sel.onchange = sync;
    if (inp) inp.oninput = sync;
  }

  // ─────────────── 保存修复 ───────────────

  function onApply() {
    if (!_plan || !_saveToken || _applyId) return;
    var patches = buildPatches();
    if (patches === null) return;  // build 内部已 alert
    setBusy(true);
    _applyId = window.BootstrapApp.nextArchiveRequestId();
    if (!window.BootstrapApp.send({cmd:'repair_apply_manual', slot:_slot, patches:patches,
        saveToken:_saveToken, requestId:_applyId})) {
      _applyId = undefined;
      setBusy(false);
      alert('修复请求未能发送，请重试。');
    }
  }

  function onApplyResp(msg) {
    if (!msg || msg.slot !== _slot || !_applyId || msg.requestId !== _applyId) return;
    _applyId = undefined;
    if (!msg.ok) {
      setBusy(false);
      window.BootstrapApp.playUiCue('playError');
      alert('修复应用失败：' + repairErrorMessage(msg, '请检查修复项后重试。'));
      return;
    }
    window.BootstrapApp.playUiCue('playSuccess');
    window.BootstrapApp.closeModal();
    window.BootstrapApp.refreshList();
  }

  function onCancel() {
    window.BootstrapApp.closeModal();
  }

  // ─────────────── patches build ───────────────

  function buildPatches() {
    var patches = [];
    var decisions = _plan.decisions;
    for (var i = 0; i < decisions.length; i++) {
      var d = decisions[i];
      var st = _decisionState[i];
      var p = decisionToPatch(d, st);
      if (p === null) {
        alert('第 ' + (i + 1) + ' 项 (' + (d.path || []).join('.') + ') 配置不完整, 请检查后重试。');
        return null;
      }
      if (p === false) continue;  // 跳过 (用户取消勾选)
      patches.push(p);
    }
    return patches;
  }

  // 返回 patch 对象 / false (跳过) / null (配置错误)
  function decisionToPatch(d, st) {
    if (!st) return false;
    var basePath = d.path || [];
    var spot = d.spot || 'value';

    // 自动项: 按 d.action 直接转换. skip=true 跳过.
    if (st.kind === 'auto') {
      if (st.skip) return false;
      switch (d.action) {
        case 'FixValue':
          return { path: basePath, spot: spot, action: 'FixValue', newValue: d.autoNewValue || '' };
        case 'RenameKey':
          return { path: basePath, spot: spot, action: 'RenameKey', newKey: d.autoNewValue || '' };
        case 'ClearValue':
          return { path: basePath, spot: spot, action: 'ClearValue' };
        case 'DropValue':
          return { path: basePath, spot: spot, action: 'DropValue' };
        case 'DropKey':
          return { path: basePath, spot: spot, action: 'DropKey' };
        default:
          return false;  // PreservePlaceholder / ManualRequired 不会到这条 (initialChoiceFor 已分流)
      }
    }

    // 候选采纳: spot=value → FixValue; spot=key → RenameKey
    if (st.kind === 'cand') {
      var cands = d.candidates || [];
      if (cands.length === 0 || st.candIdx == null || cands[st.candIdx] == null) return null;
      var v = cands[st.candIdx].value;
      if (spot === 'key') {
        return { path: basePath, spot: 'key', action: 'RenameKey', newKey: v };
      }
      return { path: basePath, spot: 'value', action: 'FixValue', newValue: v };
    }

    // 手动输入
    if (st.kind === 'manual') {
      var mv = (st.value == null) ? '' : String(st.value);
      if (mv.length === 0) {
        // 空输入相当于 drop
        if (spot === 'key') return { path: basePath, spot: 'key', action: 'DropKey' };
        return { path: basePath, spot: 'value', action: 'ClearValue' };
      }
      if (spot === 'key') {
        return { path: basePath, spot: 'key', action: 'RenameKey', newKey: mv };
      }
      return { path: basePath, spot: 'value', action: 'FixValue', newValue: mv };
    }

    // 丢弃
    if (st.kind === 'drop') {
      if (spot === 'key') return { path: basePath, spot: 'key', action: 'DropKey' };
      // 数组路径用 DropValue (parent 是 array), 否则 ClearValue 更安全
      var lastSeg = basePath[basePath.length - 1];
      if (lastSeg != null && /^\d+$/.test(lastSeg)) {
        return { path: basePath, spot: 'value', action: 'DropValue' };
      }
      return { path: basePath, spot: 'value', action: 'ClearValue' };
    }
    if (st.kind === 'drop_key') {
      return { path: basePath, spot: 'key', action: 'DropKey' };
    }
    return null;
  }

  // ─────────────── helpers ───────────────

  function repairErrorMessage(msg, fallback) {
    var detail = msg && typeof msg.msg === 'string' ? msg.msg.trim() : '';
    if (detail && /[\u3400-\u9fff]/.test(detail)) return detail;
    var code = msg && msg.error ? String(msg.error) : '';
    if (typeof PlayerCopy !== 'undefined' && PlayerCopy && code) {
      return PlayerCopy.text(code, { domain: 'save', verb: '修复存档', fallback: fallback });
    }
    return fallback;
  }

  function setBusy(busy) {
    var apply = document.getElementById('rc-apply');
    var cancel = document.getElementById('rc-cancel');
    if (apply) apply.disabled = busy;
    if (cancel) cancel.disabled = busy;
  }

  function esc(s) {
    if (s == null) return '';
    return String(s).replace(/[&<>"']/g, function(c) {
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }

  window.BootstrapApp.registerModule('repair-card', {
    mount: mount,
    unmount: unmount,
    canClose: canClose
  });
})();
