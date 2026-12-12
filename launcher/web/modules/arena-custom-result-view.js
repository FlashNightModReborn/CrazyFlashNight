(function(root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.ArenaCustomResultView = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
    'use strict';

    function fallbackEscapeHtml(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatDurationMs(value) {
        var ms = Number(value);
        if (isNaN(ms) || ms < 0) return '--';
        if (ms < 1000) return Math.round(ms) + ' ms';
        return (Math.round(ms / 100) / 10).toFixed(1) + ' s';
    }

    function resultOutcome(result, state) {
        state = state ? String(state) : '';
        if (state === 'failed') return { label: '委托失败', className: 'arena-custom-result-title-failed' };
        if (state === 'aborted' || state === 'abort_requested') return { label: '委托中止', className: 'arena-custom-result-title-neutral' };
        if (!result) return { label: '结果未知', className: 'arena-custom-result-title-neutral' };

        var winner = String(result.winner || 'none');
        if (winner === 'blue') return { label: '蓝方胜', className: 'arena-custom-result-title-blue' };
        if (winner === 'red') return { label: '红方胜', className: 'arena-custom-result-title-red' };
        if (winner === 'draw') return { label: '平局', className: 'arena-custom-result-title-neutral' };
        if (winner === 'timeout') return { label: '超时', className: 'arena-custom-result-title-neutral' };
        return { label: '无胜者', className: 'arena-custom-result-title-neutral' };
    }

    function resultStatusLabel(status) {
        if (status === 'finished') return '对决结束';
        if (status === 'timeout') return '到达时限';
        if (status === 'aborted') return '中途终止';
        if (status === 'error') return '执行异常';
        return status || '';
    }

    function resultMeta(result) {
        var parts = [];
        if (result && result.status) parts.push(resultStatusLabel(String(result.status)));
        if (result && result.durationMs != null) parts.push('用时 ' + formatDurationMs(result.durationMs));
        return parts.join(' · ');
    }

    function summarizeSideRoster(side, parsed, summarizeCustomRoster) {
        if (!parsed) return '--';
        return summarizeCustomRoster(side === 'blue' ? parsed.blueRoster : parsed.redRoster);
    }

    function formationLabel(id) {
        var labels = {
            column: '纵队',
            line: '横列',
            wedge: '楔形',
            shield: '前盾后排',
            grid: '网格散点'
        };
        return labels[id] || id || '--';
    }

    function battleParamText(result, parsed) {
        var distance = result && result.spawnDistance != null
            ? result.spawnDistance
            : (parsed && parsed.spawnDistance != null ? parsed.spawnDistance : null);
        var timeout = parsed && parsed.timeoutFrames != null ? Math.round(parsed.timeoutFrames / 30) : null;
        var blueFormation = result && result.blueFormation ? result.blueFormation : (parsed && parsed.blueFormation);
        var redFormation = result && result.redFormation ? result.redFormation : (parsed && parsed.redFormation);
        var spacing = result && result.formationSpacing != null
            ? result.formationSpacing
            : (parsed && parsed.formationSpacing != null ? parsed.formationSpacing : null);
        var parts = [];
        if (distance != null) parts.push('距离 ' + distance);
        if (timeout != null) parts.push('时长 ' + timeout + '秒');
        if (blueFormation || redFormation) parts.push('蓝 ' + formationLabel(blueFormation) + ' / 红 ' + formationLabel(redFormation));
        if (spacing != null) parts.push('间距 ' + spacing);
        return parts.length ? parts.join(' · ') : '--';
    }

    function buildSideHtml(side, title, summary, parsed, escapeHtml, summarizeCustomRoster, winner, buildRosterChipsHtml) {
        var rosterList = parsed ? (side === 'blue' ? parsed.blueRoster : parsed.redRoster) : [];
        var roster = summarizeSideRoster(side, parsed, summarizeCustomRoster);
        var rosterHtml = (typeof buildRosterChipsHtml === 'function' && Array.isArray(rosterList) && rosterList.length)
            ? buildRosterChipsHtml(rosterList, 6)
            : escapeHtml(roster);
        var isWinner = (winner === 'blue' || winner === 'red') && winner === side;
        var isLoser = (winner === 'blue' || winner === 'red') && winner !== side;
        var stateCls = isWinner ? ' arena-custom-result-side-winner' : (isLoser ? ' arena-custom-result-side-loser' : '');
        var badgeHtml = isWinner ? '<span class="arena-custom-result-win-badge">胜出</span>' : '';
        var maxHp = summary && summary.maxHp != null ? Number(summary.maxHp) : 0;
        var remainHp = summary && summary.remainHp != null ? Number(summary.remainHp) : 0;
        var aliveCount = summary && summary.aliveCount != null ? Number(summary.aliveCount) : 0;
        var startCount = summary && summary.startCount != null ? Number(summary.startCount) : 0;
        if (isNaN(maxHp) || maxHp < 0) maxHp = 0;
        if (isNaN(remainHp) || remainHp < 0) remainHp = 0;
        if (isNaN(aliveCount) || aliveCount < 0) aliveCount = 0;
        if (isNaN(startCount) || startCount < 0) startCount = 0;
        var pct = maxHp > 0 ? Math.max(0, Math.min(100, Math.round(remainHp * 100 / maxHp))) : 0;

        return '<div class="arena-custom-result-side arena-custom-result-side-' + side + stateCls + '">' +
            '<div class="arena-custom-result-side-head">' +
                '<div class="arena-custom-result-side-title">' + escapeHtml(title) + '</div>' +
                badgeHtml +
            '</div>' +
            '<div class="arena-custom-result-side-roster">' + rosterHtml + '</div>' +
            '<div class="arena-custom-result-side-stats">' +
                '<span>存活 ' + aliveCount + '/' + startCount + '</span>' +
                '<span>HP ' + pct + '% · ' + Math.round(remainHp) + '/' + Math.round(maxHp) + '</span>' +
            '</div>' +
            '<div class="arena-custom-result-hpbar"><i style="width:' + pct + '%"></i></div>' +
        '</div>';
    }

    function render(container, context) {
        if (!container) return;
        context = context || {};
        var escapeHtml = typeof context.escapeHtml === 'function' ? context.escapeHtml : fallbackEscapeHtml;
        var summarizeCustomRoster = typeof context.summarizeCustomRoster === 'function'
            ? context.summarizeCustomRoster
            : function() { return '--'; };
        var buildRosterChipsHtml = typeof context.buildRosterChipsHtml === 'function' ? context.buildRosterChipsHtml : null;
        var run = context.run || {};
        var customResult = context.customResult || null;
        var customMatch = context.customMatch || null;
        var result = run.lastResult || (customResult && customResult.lastResult) || null;
        var runState = run.state || (customResult && customResult.state) || '';
        var outcome = resultOutcome(result, runState);
        var winner = (runState !== 'failed' && runState !== 'aborted' && runState !== 'abort_requested' && result && result.winner)
            ? String(result.winner) : '';
        var meta = resultMeta(result);
        var matchCode = (customMatch && customMatch.code) || (customResult && customResult.matchCode) || '';
        var path = run.resultPath || (customResult && customResult.resultPath) || '';
        var batchId = run.batchId || (customResult && customResult.batchId) || '';
        var error = run.lastError || (customResult && customResult.lastError) || run.error || '';
        var parsed = customMatch && customMatch.parsed;

        var techRows = [];
        if (batchId) techRows.push('<div><span>记录编号</span><b>' + escapeHtml(batchId) + '</b></div>');
        if (result && result.frames != null) techRows.push('<div><span>战斗帧数</span><b>' + escapeHtml(String(result.frames) + ' 帧') + '</b></div>');
        if (path) techRows.push('<div><span>日志路径</span><b>' + escapeHtml(path) + '</b></div>');
        var techHtml = techRows.length
            ? '<details class="arena-custom-result-tech"><summary>复现与记录详情</summary><div class="arena-custom-result-tech-body">' + techRows.join('') + '</div></details>'
            : '';

        container.innerHTML =
            '<div class="arena-custom-result-panel">' +
                '<div class="arena-custom-result-header">' +
                    '<div>' +
                        '<div class="arena-custom-result-kicker">定制死亡竞赛 · 结算</div>' +
                        '<h2 class="arena-custom-result-title ' + outcome.className + '">' + escapeHtml(outcome.label) + '</h2>' +
                        '<div class="arena-custom-result-meta">' + escapeHtml(meta || '无战斗摘要') + '</div>' +
                    '</div>' +
                '</div>' +
                '<div class="arena-custom-result-sides">' +
                    buildSideHtml('blue', '蓝方', result ? result.blue : null, parsed, escapeHtml, summarizeCustomRoster, winner, buildRosterChipsHtml) +
                    buildSideHtml('red', '红方', result ? result.red : null, parsed, escapeHtml, summarizeCustomRoster, winner, buildRosterChipsHtml) +
                '</div>' +
                '<div class="arena-custom-result-codeblock">' +
                    '<div class="arena-custom-result-label">赛程代码</div>' +
                    '<div class="arena-custom-result-code">' + escapeHtml(matchCode || '--') + '</div>' +
                '</div>' +
                '<div class="arena-custom-result-detail">' +
                    '<span>战场参数</span>' +
                    '<b>' + escapeHtml(battleParamText(result, parsed)) + '</b>' +
                '</div>' +
                techHtml +
                (error ? '<div class="arena-custom-result-error">' + escapeHtml(error) + '</div>' : '') +
                '<div class="arena-custom-result-actions">' +
                    '<button class="arena-custom-btn" type="button" data-custom-result-action="copy" data-audio-cue="activate">复制代码</button>' +
                    '<button class="arena-custom-btn" type="button" data-custom-result-action="back" data-audio-cue="back">返回基地</button>' +
                    '<button class="arena-card-btn-enter arena-custom-result-reopen" type="button" data-custom-result-action="reopen" data-audio-cue="activate">再赛一场</button>' +
                '</div>' +
            '</div>';
    }

    return {
        render: render
    };
});
