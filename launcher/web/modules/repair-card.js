// C2-β: 存档损坏修复卡片
// 离线修复先按槽位读取方案，再以同一份存档的版本凭据提交所选修改。

(function() {
  'use strict';

  var _container = null;
  var _unsubs = [];
  var _slot = null;
  var _saveToken = null;
  var _detectId, _applyId, _inspectId, _abandonId;
  var _catalogMeta = null;
  var _plan = null;             // detect 拿到的完整 plan
  var _decisionState = [];      // 每条 decision 的用户选择 [{kind, value}, ...]

  function bookTitle(bookId) {
    if (bookId === 'cf6-sting') return '《毒刺行动》';
    if (bookId === 'wasteland-recruit') return '《废城肉鸽》';
    if (bookId === 'repair-campus') return '《修理大学》';
    if (bookId === 'lee-trial') return 'Lee 试炼';
    if (bookId === 'cowboy-test') return '牛仔试炼';
    return '临时局';
  }

  function describeCatalogFailure(meta) {
    var code = (meta && (meta.detailCode || meta.errorCode || meta.error)) || '';
    var cat = (meta && meta.errorCategory) || '';
    var book = bookTitle(meta && meta.bookId);
    if (code === 'cf6_progress_conflict') {
      return '该角色关联的《毒刺行动》存在两份进度不一致的旧存档，已阻止直接载入以保护原件。';
    }
    if (code === 'book_progress_conflict') {
      return '该角色关联的' + book + '存在两份进度不一致的旧存档，已阻止直接载入以保护原件。';
    }
    if (cat === 'book_checkpoint' || code.indexOf('cf6_checkpoint_') === 0 || code === 'checkpoint_conflict') {
      return '该角色关联的' + book + '检查点校验未通过，无法直接继续本局。';
    }
    if (cat === 'book_corrupt' || (meta && meta.canAbandonBook)) {
      return '该角色关联的' + book + '临时子档缺失、损坏或身份不一致；主角色数据完好，可选择先备份原件并放弃该故障临时局。';
    }
    if (cat === 'legacy_conflict' || code === 'legacy_progress_conflict' || code === 'handoff_conflict') {
      return '检测到多份旧版存档进度不一致，启动器未自动覆盖。请先导出诊断包保留现场。';
    }
    if (cat === 'settings_journal' || code.indexOf('legacy_journal_') === 0 || code.indexOf('settings_') === 0) {
      return '设置写入日志状态未核实，当前仅允许只读排查。请先导出诊断包并勿手动删除目录文件。';
    }
    if (code === 'has_fffd' || (meta && meta.repairable)) {
      return '存档包含损坏字符（U+FFFD），建议导出诊断包后进入人工确认修复向导。';
    }
    return '无法核实该槽位的存档状态，已保护原件不被覆写。请先导出完整诊断包，或选择可用历史/里程碑版本恢复。';
  }

  function renderCatalogBody(key, meta) {
    var code = (meta && (meta.detailCode || meta.errorCode || meta.error)) || '';
    var codeBits = [];
    if (code) codeBits.push('错误码: ' + code);
    if (meta && meta.bookId) codeBits.push('关联副本: ' + bookTitle(meta.bookId));
    if (meta && meta.runSlot) codeBits.push('子槽: ' + meta.runSlot);
    var reasonHtml = '<div class="rc-reason-box"><p>' + esc(describeCatalogFailure(meta)) + '</p>'
      + (codeBits.length ? '<div class="rc-reason-code">' + esc(codeBits.join(' · ')) + '</div>' : '')
      + '</div>';
    var actionsHtml = '<div class="rc-actions">'
      + '<button type="button" class="term-btn front-primary" id="rc-diag">导出完整诊断包（ZIP）</button>'
      + (meta && meta.canAbandonBook
          ? '<button type="button" class="term-btn rc-btn-danger" id="rc-abandon">放弃故障临时局并保留角色</button>' : '')
      + (meta && meta.jsonHistory
          ? '<button type="button" class="term-btn" id="rc-history">从历史 / 里程碑恢复</button>' : '')
      + '<button type="button" class="term-btn" id="rc-export">导出原始排障副本（不可直接导入）</button>'
      + '<button type="button" class="term-btn" id="rc-import">从便携备份导入</button>'
      + '</div>';
    return '<div class="modal-header term-heading-rule"><h2>存档排查与恢复 · ' + esc(key)
      + '</h2><button class="modal-close" id="rc-back" aria-label="返回存档库">×</button></div>'
      + '<div class="rc-body">' + reasonHtml + actionsHtml
      + '<p id="rc-file-state" role="status"></p></div>';
  }

  function bindCatalogEvents(key) {
    var backBtn = document.getElementById('rc-back');
    if (backBtn) backBtn.onclick = function () { if (canClose()) window.BootstrapApp.closeModal(); };
    var statusEl = document.getElementById('rc-file-state');
    var diagBtn = document.getElementById('rc-diag');
    if (diagBtn) {
      diagBtn.onclick = function () {
        if (statusEl) statusEl.textContent = '正在打包诊断包…';
        diagBtn.disabled = true;
        if (!window.BootstrapApp.send({ cmd: 'diagnostic', slot: key })) {
          diagBtn.disabled = false;
          if (statusEl) statusEl.textContent = '未能发送诊断包请求。';
        }
      };
    }
    var exportBtn = document.getElementById('rc-export');
    if (exportBtn) {
      exportBtn.onclick = function () {
        if (statusEl) statusEl.textContent = '正在准备原始排障副本…';
        window.BootstrapApp.send({ cmd: 'export', slot: key, forceRaw: true, defaultName: key + '-原始排障件.json' });
      };
    }
    var historyBtn = document.getElementById('rc-history');
    if (historyBtn) {
      historyBtn.onclick = function () {
        window.BootstrapApp.closeModal();
        if (window.BootstrapApp.openRecovery) window.BootstrapApp.openRecovery(key);
      };
    }
    var importBtn = document.getElementById('rc-import');
    if (importBtn) {
      importBtn.onclick = function () {
        window.BootstrapApp.closeModal();
        document.getElementById('btn-import').click();
      };
    }
    var abandonBtn = document.getElementById('rc-abandon');
    if (abandonBtn) {
      abandonBtn.onclick = function () {
        if (_abandonId || !_catalogMeta || !_catalogMeta.canAbandonBook) return;
        var bookName = bookTitle(_catalogMeta.bookId);
        var runSlot = _catalogMeta.runSlot || '';
        window.BootstrapConfirm(
          '放弃故障的' + bookName + '临时局并保留主角色？',
          {
            archive: true,
            title: '放弃故障临时局',
            danger: true,
            okText: '确认备份并放弃',
            detail: '启动器会先将原主档与故障子档（' + (runSlot || '关联临时局') + '）完整备份到 saves/slots-v1/.quarantine/，'
              + '随后将该局记为异常放弃（outcome=abandoned, sp=0，无奖励、不结算毕业，默认不退还入场费），'
              + '仅清理故障路线并保留主角色与其它正常进度。'
          }
        ).then(function (ok) {
          if (!ok || _abandonId) return;
          _abandonId = window.BootstrapApp.nextArchiveRequestId();
          var btn = document.getElementById('rc-abandon');
          if (btn) btn.disabled = true;
          var st = document.getElementById('rc-file-state');
          if (st) st.textContent = '正在备份原件并清理故障临时局…';
          if (!window.BootstrapApp.send({
            cmd: 'recovery_abandon_bookrun',
            slot: key,
            runSlot: runSlot,
            requestId: _abandonId
          })) {
            _abandonId = undefined;
            if (btn) btn.disabled = false;
            if (st) st.textContent = '请求未能发送，请重试。';
          }
        });
      };
    }
  }

  function mount(containerEl, initData) {
    _container = containerEl;
    _slot = (initData && initData.slot) || '';
    _saveToken = null;
    _detectId = undefined;
    _applyId = undefined;
    _inspectId = undefined;
    _abandonId = undefined;
    if (initData && initData.catalog) {
      var key = _slot;
      var slotMeta = window.BootstrapApp.getSlotMeta ? window.BootstrapApp.getSlotMeta(key) : null;
      _catalogMeta = Object.assign({}, slotMeta || {}, (initData && initData.failure) || {});
      _container.innerHTML = renderCatalogBody(key, _catalogMeta);
      bindCatalogEvents(key);

      _unsubs.push(window.BootstrapApp.onMessage('export_resp', function (msg) {
        if (msg.slot && msg.slot !== key) return;
        var st = document.getElementById('rc-file-state');
        if (!st) return;
        st.textContent = msg.ok
          ? '原始排障副本已导出（仅供排查，不可直接导入）。'
          : msg.error === 'cancelled' ? '已取消导出。'
          : '导出失败：' + (msg.detailCode || msg.error || '请检查副本和保存位置。');
      }));
      _unsubs.push(window.BootstrapApp.onMessage('diagnostic_resp', function (msg) {
        if (msg.slot && msg.slot !== key) return;
        var diagBtn = document.getElementById('rc-diag');
        if (diagBtn) diagBtn.disabled = false;
        var st = document.getElementById('rc-file-state');
        if (!st) return;
        st.textContent = msg.ok
          ? '诊断包已导出：' + (msg.zipName || 'diagnostic.zip') + '（已保存至 logs/ 目录，请整包发送给开发组）。'
          : '诊断包导出失败：' + (msg.error || '未知错误');
      }));
      _unsubs.push(window.BootstrapApp.onMessage('inspect_slot_resp', function (msg) {
        if (!msg || msg.slot !== key || !_inspectId || msg.requestId !== _inspectId) return;
        _inspectId = undefined;
        if (!msg.ok) return;
        _catalogMeta = Object.assign({}, _catalogMeta, msg);
        if (_container) {
          _container.innerHTML = renderCatalogBody(key, _catalogMeta);
          bindCatalogEvents(key);
        }
      }));
      _unsubs.push(window.BootstrapApp.onMessage('recovery_abandon_bookrun_resp', function (msg) {
        if (!msg || msg.slot !== key || !_abandonId || msg.requestId !== _abandonId) return;
        _abandonId = undefined;
        if (msg.ok) {
          window.BootstrapApp.playUiCue('playSuccess');
          window.BootstrapApp.closeModal();
          window.BootstrapApp.refreshList();
          if (window.BootstrapAlert) {
            var outcomeNote = msg.disposition === 'settled_cursor_retired'
              ? '故障残留结算指针已清理（原通关记录与已获资产已完整保留）'
              : msg.refunded
              ? '未发布入场费已按凭据退回，临时局入口已解除'
              : '故障临时局已标记放弃（sp=0，无奖励/无退款）';
            var foreignNote = msg.foreignChildUntouched ? '；检测到该子槽归属其他角色，未改动对应子槽文件' : '';
            window.BootstrapAlert(
              '已将原件备份至 ' + (msg.quarantinePath || 'saves/slots-v1/.quarantine/')
                + '，' + outcomeNote + foreignNote + '。主角色现已可正常进入。',
              { archive: true, title: msg.disposition === 'settled_cursor_retired' ? '残留指针已安全清理' : '临时局已安全清理' }
            );
          }
          return;
        }
        window.BootstrapApp.playUiCue('playError');
        var btn = document.getElementById('rc-abandon');
        if (btn) btn.disabled = false;
        var st = document.getElementById('rc-file-state');
        if (st) st.textContent = '清理未获确认：' + (msg.detailCode || msg.error || '请导出诊断包后联系开发组。');
      }));

      if (!_catalogMeta.canAbandonBook && !_catalogMeta.detailCode) {
        _inspectId = window.BootstrapApp.nextArchiveRequestId();
        window.BootstrapApp.send({ cmd: 'inspect_slot', slot: key, requestId: _inspectId });
      }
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
        '<p id="rc-diag-state" role="status"></p>' +
      '</div>' +
      '<div class="rc-footer">' +
        '<button id="rc-apply" class="rc-btn-primary" disabled>保存修复</button>' +
        '<button id="rc-diag-btn" class="rc-btn" type="button">导出诊断包</button>' +
        '<button id="rc-cancel" class="rc-btn">返回存档库</button>' +
      '</div>';

    document.getElementById('rc-close').onclick = function() { onCancel(); };
    document.getElementById('rc-apply').onclick = onApply;
    document.getElementById('rc-cancel').onclick = onCancel;
    var fffdDiagBtn = document.getElementById('rc-diag-btn');
    if (fffdDiagBtn) {
      fffdDiagBtn.onclick = function () {
        var st = document.getElementById('rc-diag-state');
        if (st) st.textContent = '正在打包诊断包…';
        fffdDiagBtn.disabled = true;
        if (!window.BootstrapApp.send({ cmd: 'diagnostic', slot: _slot })) {
          fffdDiagBtn.disabled = false;
          if (st) st.textContent = '未能发送诊断包请求。';
        }
      };
    }

    _unsubs.push(window.BootstrapApp.onMessage('repair_detect_resp', onDetectResp));
    _unsubs.push(window.BootstrapApp.onMessage('repair_apply_manual_resp', onApplyResp));
    _unsubs.push(window.BootstrapApp.onMessage('diagnostic_resp', function (msg) {
      if (msg.slot && msg.slot !== _slot) return;
      var btn = document.getElementById('rc-diag-btn');
      if (btn) btn.disabled = false;
      var st = document.getElementById('rc-diag-state');
      if (!st) return;
      st.textContent = msg.ok
        ? '诊断包已导出：' + (msg.zipName || 'diagnostic.zip') + '（位于 logs/ 目录）。'
        : '诊断包导出失败：' + (msg.error || '未知错误');
    }));
    _detectId = window.BootstrapApp.nextArchiveRequestId();
    _applyId = undefined;
    if (!window.BootstrapApp.send({ cmd:'repair_detect', slot:_slot, requestId:_detectId }))
      onDetectResp({ slot:_slot, requestId:_detectId, ok:false });
  }

  function unmount() {
    for (var i = 0; i < _unsubs.length; i++) _unsubs[i]();
    _unsubs = [];
    _container = null;
    _catalogMeta = null;
    _plan = null;
    _decisionState = [];
  }

  function canClose() {
    return _applyId === undefined && _abandonId === undefined;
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
      var extra = msg.detailCode ? '（错误码：' + msg.detailCode + '）' : '';
      d.innerHTML = '<p class="rc-error">扫描失败：' + esc(repairErrorMessage(msg, '无法扫描该存档，请返回重试。') + extra) + '</p>'
        + ((msg.canAbandonBook || msg.jsonHistory)
          ? '<p><button type="button" class="term-btn" id="rc-switch-catalog">切换到排查与恢复视图</button></p>' : '');
      var sw = document.getElementById('rc-switch-catalog');
      if (sw) {
        sw.onclick = function () {
          window.BootstrapApp.openModal('repair-card', { slot: _slot, catalog: true, failure: msg });
        };
      }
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
