// Fixed-canvas browser for the Host slot catalog. The last Host list owns the identities.
(function () {
  'use strict';

  function isDeleted(slot) {
    return !!(slot.tombstoned || slot.inconsistent);
  }

  function needsAttention(slot) {
    return !!slot.inconsistent || !!(slot.tombstoned && slot.saveToken && !slot.corrupt);
  }

  function localTime(stamp) {
    if (!stamp) return '';
    var date = new Date(stamp);
    if (!isFinite(date.getTime())) return '';
    return date.toLocaleDateString('sv-SE') + ' ' + date.toLocaleTimeString('zh-CN', {hour:'2-digit', minute:'2-digit', hour12:false});
  }

  function relativeTime(stamp) {
    var delta = Date.now() - Date.parse(stamp);
    if (!isFinite(delta) || delta < 0) return '最近记录';
    var minutes = Math.floor(delta / 60000);
    if (!minutes) return '刚刚';
    if (minutes < 60) return minutes + ' 分钟前';
    var hours = Math.floor(minutes / 60);
    return hours < 24 ? hours + ' 小时前' : Math.floor(hours / 24) + ' 天前';
  }

  function progressLabel(slot, name) {
    var text = slot.mainProgress || '';
    var prefix = name + ' ';
    return text.indexOf(prefix) === 0 && /^Lv\.\s*\d+$/i.test(text.slice(prefix.length)) ? text.slice(prefix.length) : text;
  }

  function paintSignature(badge, key) {
    var sig = key && window.PM19Decor && window.PM19Decor.signature(key);
    var cacheKey = sig ? key + '/' + sig.seed + '/' + sig.line : '';
    if (badge.dataset.signature === cacheKey) return sig || null;
    badge.dataset.signature = cacheKey;
    badge.replaceChildren();
    var lineLabel = sig ? sig.lineName + ' · 轨道 #' + (sig.seed + 1) : '';
    if (badge.id === 'welcome-slot-sig') badge.dataset.lineLabel = sig ? sig.lineName + ' · Σ ' + sig.magicSum : '';
    else if (sig) badge.title = '存档指纹 · ' + lineLabel;
    if (!sig) return null;
    var lo = Math.min.apply(null, sig.values), hi = Math.max.apply(null, sig.values);
    var bars = document.createDocumentFragment();
    sig.values.forEach(function(_, i) {
      var index = ((sig.offset || 0) + (sig.reversed ? -i : i) + sig.values.length) % sig.values.length;
      var value = sig.values[index];
      var bar = document.createElement('i');
      var fraction = hi === lo ? 0.5 : (value - lo) / (hi - lo);
      bar.style.height = (12 + 88 * fraction).toFixed(1) + '%';
      bars.appendChild(bar);
    });
    badge.appendChild(bars);
    return sig;
  }

  function create(actions) {
    var stage = document.getElementById('save-shell');
    var list = document.getElementById('cards');
    var liveTab = document.getElementById('save-live');
    var deletedTab = document.getElementById('save-deleted');
    var detail = document.getElementById('save-detail');
    var empty = document.getElementById('save-empty');
    var headings = document.getElementById('save-columns');
    var gear = window.BootstrapSaveEquipment;
    var gearDetail = document.getElementById('save-equipment');
    var gearDetailKey;
    gear.connect(stage);
    var sigObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var row = entry.target;
        sigObserver.unobserve(row);
        if (list.contains(row)) paintSignature(row.querySelector('.slot-sig'), row.dataset.slot);
      });
    }, {root:list, rootMargin:'42px 0px'});

    var detailSigRow = document.getElementById('save-detail-sig-row');
    var detailSig = document.getElementById('save-detail-sig');
    var detailSigLine = document.getElementById('save-detail-sig-line');

    function updateDetailSignature(slot) {
      if (!detailSigRow || !detailSig) return;
      var show = !!(slot && !isDeleted(slot) && !slot.corrupt && window.PM19Decor && window.PM19Decor.ready);
      detailSigRow.hidden = !show;
      if (!show) {
        detailSig.dataset.signature = '';
        detailSig.replaceChildren();
        if (detailSigLine) detailSigLine.textContent = '';
        return;
      }
      var sig = paintSignature(detailSig, slot.slot);
      if (detailSigLine) detailSigLine.textContent = sig ? (sig.lineName + ' · #' + (sig.seed + 1)) : '';
    }

    function updateSignatures() {
      sigObserver.disconnect();
      var visible = !deleted && !!window.PM19Decor?.ready && rows.some(s => !s.corrupt);
      stage.classList.toggle('save-has-signatures', visible);
      if (visible) list.querySelectorAll('.save-row[data-state="live"]').forEach(row => {
        if (row.querySelector('.slot-sig:empty')) sigObserver.observe(row);
      });
      updateDetailSignature(selected());
    }
    window.addEventListener('pm19-decor-ready', updateSignatures);
    var createTools = document.getElementById('save-create-tools');
    var headerTools = createTools.parentElement;
    var buttons = document.getElementById('save-actions');
    var slots = [];
    var reading = true;
    var rows = [];
    var deleted = false;
    var selectedKey = '';
    var search = document.getElementById('save-search');
    var sort = document.getElementById('save-sort');
    var largeBusts = document.getElementById('save-large-busts');
    largeBusts.onclick = function () {
      var large = stage.classList.toggle('save-large-busts');
      largeBusts.setAttribute('aria-pressed', String(large));
      var active = list.querySelector('[aria-pressed="true"]');
      if (active) active.scrollIntoView({block:'nearest'});
    };
    var more = document.getElementById('save-more');
    var portrait = document.getElementById('save-detail-portrait');
    var technical = document.getElementById('save-technical');
    document.addEventListener('click', function (event) {
      if (more.open && (!more.contains(event.target) || event.target.closest('button'))) {
        more.open = false;
        if (more.contains(document.activeElement)) more.querySelector('summary').focus();
      }
    });
    search.oninput = render;
    sort.onchange = render;
    var pendingDelete = '';
    var pendingRename = '';

    function selected() {
      return rows.find(function (row) { return row.slot === selectedKey; });
    }

    function catalogName(slot) {
      var name = actions.primaryName(slot);
      if (isDeleted(slot) && name === slot.slot && /^cf7_[0-9a-f]{16,}$/i.test(name))
        return slot.inconsistent ? '已删除槽位的残留副本' : '已删除的角色';
      return name;
    }

    function bookLabel(bookId) {
      if (bookId === 'cf6-sting') return '《毒刺行动》';
      if (bookId === 'wasteland-recruit') return '《废城肉鸽》';
      if (bookId === 'repair-campus') return '《修理大学》';
      if (bookId === 'lee-trial') return 'Lee 试炼';
      if (bookId === 'cowboy-test') return '牛仔试炼';
      return '临时局';
    }

    function statusText(slot) {
      if (slot.inconsistent) return '残留副本，仅供排障导出';
      if (slot.tombstoned) return slot.saveToken ? '已删除，可在此槽位重新建角' : '已删除';
      if (slot.settingsJournalBlocked) return '设置日志异常（只读）';
      if (slot.corrupt || slot.canAbandonBook) {
        var code = slot.errorCode || slot.detailCode || '';
        if (code === 'cf6_progress_conflict') return '《毒刺行动》旧档冲突';
        if (code === 'book_progress_conflict') return bookLabel(slot.bookId) + '旧档冲突';
        if (slot.errorCategory === 'book_corrupt' || slot.errorCategory === 'book_checkpoint' || slot.canAbandonBook)
          return bookLabel(slot.bookId) + '临时局异常';
        if (slot.repairable || code === 'has_fffd') return '含乱码字符，可引导修复';
        if (slot.errorCategory === 'legacy_conflict') return '旧版多份存档冲突';
        if (slot.errorCategory === 'settings_journal') return '设置日志需核对';
        return '需要检查修复';
      }
      return '可选择';
    }

    function setText(id, value) { document.getElementById(id).textContent = value; }

    function drawGear(slot) {
      var usable = slot && !isDeleted(slot) && !slot.corrupt;
      var pieces = usable ? gear.pieces(slot.appearance) : [];
      var key = JSON.stringify([slot?.slot, pieces]);
      if (key !== gearDetailKey) {
        gearDetailKey = key;
        gear.release(gearDetail);
        gearDetail.replaceChildren(...pieces.map(piece => gear.tile(piece, true)));
      }
      gearDetail.hidden = !pieces.length;
      var hair = usable && slot.appearance?.hair;
      var meta = document.getElementById('save-character-meta');
      meta.textContent = !pieces.length && typeof hair === 'string' && !/^\d+$/.test(hair)
        ? hair.replace(/^发型-[男女]式-/, '') : '';
      meta.hidden = !meta.textContent;
    }

    function drawDetail() {
      var slot = selected();
      drawGear(slot);
      detail.hidden = !slot;
      empty.hidden = !!slot;
      headings.hidden = !slot;
      stage.classList.toggle('archive-empty', !slot);
      setText('save-empty-label', reading ? '正在读取存档…' :
        search.value.trim() ? '没有匹配的存档' : deleted ? '没有待处理的存档' : '暂无存档');
      var toolsParent = !slot && !deleted ? empty : headerTools;
      if (createTools.parentElement !== toolsParent) {
        var focused = createTools.contains(document.activeElement) && document.activeElement;
        if (toolsParent === empty) empty.appendChild(createTools);
        else headerTools.insertBefore(createTools, more);
        if (focused) focused.focus({preventScroll:true});
      }
      if (!slot) {
        window.BootstrapAppearance.releasePortrait(portrait);
        updateDetailSignature(null);
        technical.open = false;
        detail.dataset.renderedSlot = '';
        return;
      }
      var switchedSlot = !!detail.dataset.renderedSlot && detail.dataset.renderedSlot !== slot.slot;
      detail.dataset.renderedSlot = slot.slot;
      if (switchedSlot && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
        detail.classList.remove('is-switching');
        void detail.offsetWidth;
        detail.classList.add('is-switching');
      }
      updateDetailSignature(slot);
      var protectedSlot = isDeleted(slot);
      var blockedSlot = !!(slot.corrupt || slot.canAbandonBook || slot.settingsJournalBlocked);
      var busy = slot.slot === pendingDelete;
      setText('save-title', catalogName(slot));
      detail.dataset.state = protectedSlot ? 'deleted' : blockedSlot ? 'corrupt' : 'live';
      var character = catalogName(slot);
      var alias = actions.displayName(slot);
      var usable = !protectedSlot && !blockedSlot;
      var stamp = slot.lastPlayed || slot.lastModified;
      window.BootstrapAppearance.bindPortrait(portrait, slot, character);
      setText('save-alias', alias !== character && alias !== slot.slot ? alias : '');
      var progress = [progressLabel(slot, character), slot.difficulty,
        Number.isInteger(slot.storyProgress) ? '主线 ' + slot.storyProgress : ''].filter(Boolean);
      setText('save-progress-detail', usable ? progress.join(' · ')
        : (slot.settingsJournalBlocked && progress.length ? statusText(slot) + ' · ' + progress.join(' · ') : statusText(slot)));
      var history = localTime(stamp);
      setText('save-history', history ? (slot.lastPlayed ? '最近游玩  ' : '最近保存  ') + history : '');
      detail.setAttribute('aria-label', character + '的存档操作');
      setText('save-key', slot.slot);
      setText('save-size', actions.formatBytes(slot.size) || '—');
      document.getElementById('save-title').title = character;
      var writable = !protectedSlot && !!slot.saveToken && !blockedSlot;
      var available = {
        start: !protectedSlot && !blockedSlot,
        recovery: !protectedSlot && slot.jsonHistory === true,
        repair: !protectedSlot && (!!slot.corrupt || !!slot.canAbandonBook),
        undo: writable && !!slot.editUndoToken,
        edit: writable,
        export: !protectedSlot || slot.inconsistent,
        diagnostic: !!(slot.corrupt || slot.inconsistent || slot.canAbandonBook || slot.settingsJournalBlocked || slot.errorCode),
        rename: !protectedSlot,
        delete: writable,
        rebuild: !!slot.saveToken && !slot.inconsistent && !blockedSlot
      };
      Array.from(buttons.children).forEach(function (button) {
        var action = button.dataset.action;
        button.hidden = !available[action];
        if (action === 'recovery') {
          button.classList.toggle('front-primary', !!slot.corrupt && !slot.canAbandonBook);
          button.textContent = slot.corrupt ? '从可用版本恢复' : '版本与恢复';
        }
        if (action === 'repair') {
          button.textContent = slot.repairable ? '检查修复' : '排查与恢复';
        }
        if (action === 'export') {
          button.textContent = (slot.corrupt || slot.inconsistent) ? '导出原始排障件' : '导出便携副本';
        }
        button.disabled = busy || (action === 'delete' && !!pendingDelete) || (action === 'rename' && !!pendingRename);
        if (action === 'rename') button.textContent = slot.slot === pendingRename ? '重命名中…' : '重命名';
      });
    }

    function choose(index, focus) {
      var next = rows[index] ? rows[index].slot : '';
      var changed = next !== selectedKey;
      if (changed) technical.open = false;
      selectedKey = next;
      var options = list.querySelectorAll('.save-row');
      options.forEach(function (button, i) {
        button.setAttribute('aria-pressed', String(i === index));
        button.tabIndex = i === index ? 0 : -1;
      });
      drawDetail();
      if (rows[index] && typeof actions.onSelect === 'function') {
        actions.onSelect(rows[index], changed);
      }
      var active = options[index];
      if (focus && active) {
        active.focus({preventScroll:true});
        active.scrollIntoView({block:'nearest'});
      }
    }

    function rowButton(slot) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'save-row';
      button.setAttribute('aria-controls', 'save-detail');
      button.dataset.slot = slot.slot;
      var state = isDeleted(slot) ? 'deleted' : (slot.corrupt || slot.canAbandonBook) ? 'corrupt' : 'live';
      button.dataset.state = state;
      var character = catalogName(slot);
      var display = actions.displayName(slot);
      var name = document.createElement('strong');
      name.textContent = character;
      name.title = character;
      var badge = document.createElement('span');
      badge.className = 'save-avatar';
      badge.setAttribute('aria-hidden', 'true');
      window.BootstrapAppearance.bindPortrait(badge, slot, character);
      var alias = document.createElement('span');
      alias.className = 'save-alias';
      alias.textContent = display === character || display === slot.slot ? '' : display;
      alias.title = alias.textContent;
      var equipment = document.createElement('span');
      equipment.className = 'save-gear-column save-row-gear';
      if (state === 'live') equipment.append(...gear.pieces(slot.appearance, true).map(piece => gear.tile(piece, false)));
      var signature = document.createElement('span');
      signature.className = 'save-sig-column';
      signature.setAttribute('aria-hidden', 'true');
      if (state === 'live') {
        var bars = document.createElement('span');
        bars.className = 'slot-sig';
        signature.appendChild(bars);
      }
      var identity = document.createElement('span');
      identity.className = 'save-identity';
      identity.append(name, alias);
      var progress = document.createElement('span');
      progress.className = 'save-progress';
      var value = progressLabel(slot, character);
      progress.textContent = state === 'live' ? value : statusText(slot);
      if (state === 'live' && Number.isInteger(slot.storyProgress)) progress.textContent += (value ? ' · ' : '') + '主线 ' + slot.storyProgress;
      progress.title = state === 'live' ? [slot.mainProgress, slot.difficulty, slot.appearance && slot.appearance.hair].filter(Boolean).join(' · ') : statusText(slot);
      var stamp = document.createElement('time');
      stamp.textContent = localTime(slot.lastPlayed || slot.lastModified) ? relativeTime(slot.lastPlayed || slot.lastModified) : '—';
      stamp.title = localTime(slot.lastPlayed || slot.lastModified);
      if (slot.lastPlayed || slot.lastModified) stamp.dateTime = slot.lastPlayed || slot.lastModified;
      button.append(badge, identity, equipment, progress, signature, stamp);
      return button;
    }

    function render() {
      var focusList = list.contains(document.activeElement) && document.activeElement.classList.contains('save-row');
      var focusedAction = buttons.contains(document.activeElement) && document.activeElement;
      var focusedPendingTab = document.activeElement === deletedTab;
      var priorScroll = list.scrollTop;
      var attention = slots.filter(needsAttention);
      var live = slots.filter(function (s) { return !isDeleted(s); });
      if (!attention.length) deleted = false;
      deletedTab.hidden = !attention.length;
      rows = deleted ? attention : live;
      setText('save-live-count', live.length);
      setText('save-deleted-count', attention.length);
      var query = search.value.trim().toLocaleLowerCase();
      rows = rows.filter(function (s) {
        return !query || [actions.primaryName(s), actions.displayName(s), s.slot].join(' ').toLocaleLowerCase().indexOf(query) >= 0;
      });
      if (sort.value === 'recent') rows.sort(function (a, b) {
        return (Date.parse(b.lastPlayed || b.lastModified) || 0) - (Date.parse(a.lastPlayed || a.lastModified) || 0);
      });
      if (sort.value === 'name') rows.sort(function (a, b) { return actions.primaryName(a).localeCompare(actions.primaryName(b), 'zh-CN'); });
      liveTab.setAttribute('aria-pressed', String(!deleted));
      deletedTab.setAttribute('aria-pressed', String(deleted));
      list.setAttribute('aria-label', deleted ? '待处理存档' : '我的存档');
      var index = rows.findIndex(function (s) { return s.slot === selectedKey; });
      if (index < 0) index = rows.length ? 0 : -1;
      var fragment = document.createDocumentFragment();
      rows.forEach(function (slot) { fragment.appendChild(rowButton(slot)); });
      list.querySelectorAll('.save-avatar').forEach(window.BootstrapAppearance.releasePortrait);
      gear.release(list);
      list.replaceChildren(fragment);
      stage.classList.toggle('save-has-equipment', !!list.querySelector('.save-equip'));
      updateSignatures();
      list.scrollTop = priorScroll;
      choose(index, focusList);
      if (!document.getElementById('view-slots').hidden) gear.prepare(stage);
      if (((focusList || focusedAction) && index < 0) || (focusedAction && (focusedAction.hidden || focusedAction.disabled))) {
        (deleted ? deletedTab : liveTab).focus();
      } else if (focusedPendingTab && deletedTab.hidden) {
        liveTab.focus({preventScroll:true});
      } else if (focusedAction) {
        focusedAction.focus({preventScroll:true});
      }
    }

    function changeGroup(next) {
      if (deleted === next) return;
      deleted = next;
      selectedKey = '';
      list.scrollTop = 0;
      render();
    }
    liveTab.onclick = function () { changeGroup(false); };
    deletedTab.onclick = function () { changeGroup(true); };

    list.onclick = function (event) {
      var button = event.target.closest('.save-row');
      if (button) choose(rows.findIndex(function (slot) { return slot.slot === button.dataset.slot; }), false);
    };
    list.ondblclick = function (event) {
      var button = event.target.closest('.save-row');
      if (!button || event.target.closest('.save-equip')) return;
      var i = rows.findIndex(function (slot) { return slot.slot === button.dataset.slot; });
      if (i < 0) return;
      choose(i, false);
      if (!isDeleted(rows[i]) && !rows[i].corrupt) buttons.querySelector('.btn-start').click();
    };
    list.onkeydown = function (event) {
      if (!event.target.closest('.save-row')) return;
      var i = rows.findIndex(function (row) { return row.slot === selectedKey; });
      if (i < 0) return;
      if (event.key === 'ArrowDown') i = Math.min(rows.length - 1, i + 1);
      else if (event.key === 'ArrowUp') i = Math.max(0, i - 1);
      else if (event.key === 'Home') i = 0;
      else if (event.key === 'End') i = rows.length - 1;
      else if (event.key === 'Enter' && !isDeleted(rows[i]) && !rows[i].corrupt) {
        event.preventDefault();
        buttons.querySelector('.btn-start').click();
        return;
      } else return;
      event.preventDefault();
      choose(i, true);
    };

    buttons.onclick = function (event) {
      var button = event.target.closest('button[data-action]');
      var slot = selected();
      if (slot && button && !button.hidden && !button.disabled) actions.run(button.dataset.action, slot, catalogName(slot));
    };

    return {
      update: function (ordered, partial) {
        slots = ordered;
        reading = !!partial;
        // open() renders from the current array. Don't build thousands of
        // hidden equipment and portrait nodes while the welcome page is live.
        if (slots.length <= 32 || !document.getElementById('view-slots').hidden) render();
      },
      open: function (fromWelcome, preferredKey) {
        more.open = false;
        if (fromWelcome) { deleted = false; search.value = ''; selectedKey = preferredKey || ''; technical.open = false; }
        render();
        var target = list.querySelector('.save-row[aria-pressed="true"]') || document.getElementById('btn-new');
        target.focus({preventScroll:true});
        if (list.contains(target)) target.scrollIntoView({block:'nearest'});
      },
      setDeletePending: function (key) { pendingDelete = key || ''; drawDetail(); },
      setRenamePending: function (key) { pendingRename = key || ''; drawDetail(); },
      patchSlot: function (slotKey, patch) {
        if (!slotKey || !patch) return false;
        var changed = false;
        slots = slots.map(function (s) {
          if (s.slot !== slotKey) return s;
          changed = true;
          return Object.assign({}, s, patch);
        });
        if (!changed) return false;
        if (!document.getElementById('view-slots').hidden) {
          render();
        }
        return true;
      }
    };
  }

  window.BootstrapSaveManager = { create: create, isDeleted: isDeleted, needsAttention:needsAttention, localTime:localTime, relativeTime:relativeTime, progressLabel:progressLabel, paintSignature:paintSignature };
})();
