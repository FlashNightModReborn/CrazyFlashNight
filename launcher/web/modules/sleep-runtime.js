/* 睡眠面板的草稿数学与严格响应边界；不拥有游戏时钟，也不复刻游戏光照公式。 */
(function(root, factory) {
    'use strict';
    var api = factory(typeof module !== 'undefined' && module.exports ? require('./panel-runtime.js') : root.PanelRuntime);
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.SleepRuntime = api;
})(typeof window !== 'undefined' ? window : null, function(PanelRuntime) {
    'use strict';
    function minute(value) { return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 1440; }
    function wrap(value) { return ((value % 1440) + 1440) % 1440; }
    function format(value) { return String(Math.floor(wrap(value) / 60)).padStart(2, '0') + ':' + String(wrap(value) % 60).padStart(2, '0'); }
    function snap(value, step) { return wrap(Math.round(value / step) * step); }
    function circularDistance(a, b) { var d = wrap(a - b); return Math.min(d, 1440 - d); }
    function smooth(a, b, value) { var t = Math.max(0, Math.min(1, (value - a) / (b - a))); return t * t * (3 - 2 * t); }
    // 单一 24 小时盘：一圈 = 一天，正午在顶、子夜在底，顺时针前进（清晨在左、黄昏在右）。
    function dialAngle(value) { return wrap(value - 720) * .25; }
    function minutesAtAngle(degrees, step) { return snap(720 + degrees * 4, step || 30); }
    function angleDelta(previous, next) { return ((next - previous + 540) % 360) - 180; }
    // 按下点落在当前目标附近（±15 分钟）视为抓取指针：零位移轻点不改值；其他位置直接跳转。
    function dialPick(current, degrees, fine) {
        var raw = wrap(Math.round(720 + degrees * 4));
        if (circularDistance(raw, current) <= 15) return {grab:true, minutes:current};
        return {grab:false, minutes:minutesAtAngle(degrees, fine ? 5 : 30)};
    }
    // 精调步进落在网格上：23:17 上调到 23:30，下调到 23:00。
    function stepMinutes(value, direction, step) {
        var base = direction > 0 ? Math.floor(value / step) * step + step : Math.ceil(value / step) * step - step;
        return wrap(base);
    }
    // 仅用于盘内美术，不预测天气、光照等级或奖励倍率。
    function visualPhase(value) {
        var time = wrap(value), day = smooth(270, 390, time) * (1 - smooth(1020, 1170, time));
        return phaseAtDay(day);
    }
    function phaseAtDay(day) {
        return {day:day, twilight:4 * day * (1 - day), sun:smooth(.52, .82, day), moon:1 - smooth(.18, .48, day)};
    }
    function followMood(current, target, elapsed, duration) {
        var delta = target - current, dt = Math.max(0, Math.min(50, elapsed));
        if (Math.abs(delta) < .0001) return target;
        var distance = Math.min(Math.abs(delta) * (1 - Math.exp(-8 * dt / duration)), 2 * dt / duration);
        return current + Math.sign(delta) * distance;
    }
    function mix(a, b, weight) { return a.map(function(v, i) { return Math.round(v + (b[i] - v) * weight); }); }
    function luminance(rgb) {
        return rgb.map(function(v) { v /= 255; return v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); })
            .reduce(function(total, v, i) { return total + v * [.2126,.7152,.0722][i]; }, 0);
    }
    function contrast(a, b) { var x=luminance(a), y=luminance(b); return (Math.max(x,y)+.05)/(Math.min(x,y)+.05); }
    // 天穹关键帧（分钟 → 色板键）；相邻关键帧平滑插值。
    var SKY_KEYS = [[0,'night'],[270,'night'],[330,'dawn'],[420,'morning'],[510,'day'],[990,'day'],[1080,'dusk'],[1150,'evening'],[1210,'night'],[1440,'night']];
    function skyAt(value, palette) {
        var time = wrap(value), i = 0;
        while (i < SKY_KEYS.length - 2 && SKY_KEYS[i + 1][0] <= time) i++;
        var a = SKY_KEYS[i], b = SKY_KEYS[i + 1], t = smooth(a[0], b[0], time);
        function color(part) { return mix(palette['sky-' + a[1] + '-' + part], palette['sky-' + b[1] + '-' + part], t); }
        // 太阳 05:30 升、18:30 落，月亮接续；两条轨道首尾相接，任何时刻至多一个可见。
        var sunT = (time - 330) / 780, moonT = wrap(time - 1110) / 660;
        function body(progress) {
            var visible = progress > 0 && progress < 1;
            return {x:visible ? progress * 2 - 1 : 0, y:visible ? Math.sin(Math.PI * progress) : 0,
                alpha:visible ? smooth(0, .05, progress) * (1 - smooth(.95, 1, progress)) : 0};
        }
        var night = 1 - visualPhase(time).day;
        return {top:color('top'), bottom:color('bottom'), night:night, sun:body(sunT), moon:body(moonT), lamp:smooth(.45, .8, night)};
    }
    // 宽容解析：6 / 630 / 6:3 / 18：30 / +8h / +90m / +1:30；无法解析返回 null。
    function parseTimeText(text, now) {
        var value = String(text == null ? '' : text).trim().replace(/[：．。]/g, ':').replace(/＋/g, '+').replace(/\./g, ':');
        if (!value) return null;
        var relative = /^\+(\d{1,3})(?:[:hH时](\d{1,2}))?\s*(h|H|小时|m|分钟)?$/.exec(value);
        if (relative) {
            var amount = Number(relative[1]), rest = Number(relative[2] || 0), unit = relative[3] || '';
            if (rest > 59) return null;
            if (unit === 'm' || unit === '分钟') return wrap(now + amount);
            if (rest || /[:hH时]/.test(value) || unit === 'h' || unit === '小时') return wrap(now + amount * 60 + rest);
            return wrap(now + amount * 60);
        }
        var clock = /^(\d{1,2}):(\d{1,2})$/.exec(value);
        if (clock) {
            if (Number(clock[1]) > 23 || Number(clock[2]) > 59) return null;
            return Number(clock[1]) * 60 + Number(clock[2]);
        }
        if (/^\d{1,2}$/.test(value)) return Number(value) > 23 ? null : Number(value) * 60;
        if (/^\d{3,4}$/.test(value)) {
            var hour = Number(value.slice(0, -2)), minutePart = Number(value.slice(-2));
            return hour > 23 || minutePart > 59 ? null : hour * 60 + minutePart;
        }
        return null;
    }
    // 逐位键入缓冲：只接受可能组成合法输入的字符，满 4 位纯数字时可直接落定。
    function typeBuffer(buffer, key) {
        if (key === 'Backspace') return buffer.slice(0, -1);
        if (buffer.length >= 6 || !/^[0-9:+hHmM]$/.test(key)) return buffer;
        if (key === '+' && buffer) return buffer;
        return buffer + key;
    }
    function bufferComplete(buffer) { return /^\d{4}$/.test(buffer); }
    var LAST_MIN_DISTANCE = 60;
    // 默认草稿：上次设定距此刻 ≥1 小时（双向）才沿用；否则取距此刻 ≥1 小时的下一个清晨或黄昏。
    function defaultDraft(now, last) {
        if (minute(last) && circularDistance(last, now) >= LAST_MIN_DISTANCE) return last;
        return [360, 1140].filter(function(m) { return sleepDuration(now, m) >= LAST_MIN_DISTANCE; })
            .sort(function(a, b) { return sleepDuration(now, a) - sleepDuration(now, b); })[0];
    }
    function sleepDuration(now, target) { return wrap(target - now); }
    function crossesMidnight(now, target) { return target !== now && now + sleepDuration(now, target) >= 1440; }
    function formatDuration(value) {
        var hours = Math.floor(value / 60), rest = value % 60;
        if (hours && rest) return hours + ' 小时 ' + rest + ' 分';
        return hours ? hours + ' 小时' : rest + ' 分钟';
    }
    // 时段卡：清晨/白昼/黄昏/入夜 + 右侧固定第 5 槽位“上次”（无记录时为 empty 占位）。
    var PERIOD_CARDS = [{id:'dawn', label:'清晨', minutes:360}, {id:'day', label:'白昼', minutes:720},
        {id:'dusk', label:'黄昏', minutes:1140}, {id:'night', label:'入夜', minutes:1260}];
    function periodCards(now, last) {
        var cards = PERIOD_CARDS.map(function(card) {
            return {id:card.id, label:card.label, minutes:card.minutes, time:format(card.minutes), secondary:false, empty:false, duplicate:false, isNow:card.minutes === now};
        });
        var hasLast = minute(last);
        cards.push({
            id:'last', label:'上次', minutes:hasLast ? last : null, time:hasLast ? format(last) : '--:--',
            secondary:true, empty:!hasLast,
            duplicate:hasLast && cards.some(function(card) { return card.minutes === last; }),
            isNow:hasLast && last === now
        });
        return cards;
    }
    // 昼夜模式只读投影：流动 / 定格 / 恒昼；优先读 AS2 显式玩家偏好 mode，缺失时由两开关推导。
    function modeOf(state) {
        if (!state) return 'flowing';
        if (state.mode === 'flowing' || state.mode === 'frozen' || state.mode === 'always_day') return state.mode;
        if (!state.cycleEnabled) return 'always_day';
        return state.cyclePaused ? 'frozen' : 'flowing';
    }
    var MODE_LABELS = {flowing:'流动', frozen:'定格', always_day:'恒昼'};
    var BED_LABELS = {normal:'宿舍床铺', deluxe:'精制床铺', university:'大学宿舍'};
    // 无下发曲线时的粗粒度时段表；措辞模糊，可容忍边界误差。
    function coarsePeriod(value) {
        var t = wrap(value);
        if (t >= 1260 || t < 60) return 'deep';
        if (t < 150) return 'late';
        if (t < 330) return 'predawn';
        if (t < 420) return 'dawn';
        if (t < 1050) return 'day';
        if (t < 1170) return 'dusk';
        return 'evening';
    }
    var PERIOD_COPY = {
        day:{headline:'歇到白昼', wake:'天光正好', risk:'视野开阔，敌人无处藏身。适合稳扎稳打。'},
        dusk:{headline:'等到黄昏', wake:'暮色四合', risk:'天色将暗，再过不久，街头会换一副面孔。'},
        evening:{headline:'入夜再出发', wake:'夜幕降临', risk:'暗处的敌人更难看清，但他们身上的油水也更足。'},
        deep:{headline:'睡到深夜', wake:'夜色正浓', risk:'伸手不见五指。最危险的时候，也是收获最多的时候。'},
        late:{headline:'睡到后半夜', wake:'残夜将尽', risk:'天快亮了，夜里的好运也要散了。'},
        predawn:{headline:'睡到黎明前', wake:'天将破晓', risk:'长夜将尽，天边就要泛白了。'},
        dawn:{headline:'睡到天亮', wake:'晨光初现', risk:'晨光初现，街头正在醒来。'}
    };
    var NIGHT_VISION_COPY = '夜视仪让你看清一切，黑夜的馈赠也随之褪去。';
    function curveIndex(value) { return Math.round(wrap(value) / 30) % 48; }
    function formatMultiplier(value) { return '×' + (Math.round(value * 100) / 100).toFixed(2).replace(/\.?0+$/, ''); }
    // 夜色解读：优先读取 AS2 下发的光照、加成与夜视曲线（按最近半小时取样），缺省时退回粗粒度时段表。
    function nightReading(state, target) {
        var light = state && state.lightCurve, bonus = state && state.bonusCurve, vision = state && state.nightVisionCurve;
        var threshold = state && typeof state.bonusThreshold === 'number' ? state.bonusThreshold : null;
        var reading;
        if (!light || !bonus) {
            var coarse = coarsePeriod(target);
            reading = {source:'table', period:coarse, bonus:null, nightVision:false, active:/^(evening|deep|late)$/.test(coarse)};
            reading.detail = '夜色越深，金币与经验加成越高，最高约 ×2；夜视仪生效时没有这份加成。以游戏内实际光照为准。';
        } else {
            var i = curveIndex(target), next = (i + 1) % 48, prev = (i + 47) % 48;
            var maxBonus = Math.max.apply(null, bonus), maxLight = Math.max.apply(null, light), minLight = Math.min.apply(null, light);
            var dark = threshold !== null ? light[i] <= threshold : bonus[i] > 1;
            var trend = light[next] - light[prev], period;
            // 加成生效：满额为深夜，上升为入夜，回落为后半夜。
            if (bonus[i] > 1) period = bonus[i] >= maxBonus - 1e-6 ? 'deep' : bonus[next] > bonus[prev] ? 'evening' : bonus[next] < bonus[prev] ? 'late' : 'deep';
            // 夜视仪取消加成时仍按光照走势判断夜段。
            else if (dark) period = trend < 0 ? 'evening' : trend > 0 ? 'late' : 'deep';
            else if (light[i] >= (maxLight + (threshold !== null ? threshold : minLight)) / 2) period = 'day';
            else period = trend < 0 ? 'dusk' : coarsePeriod(target) === 'dawn' ? 'dawn' : 'predawn';
            var nightVision = !!(vision && vision[i] && dark);
            reading = {source:'curves', period:period, bonus:bonus[i], nightVision:nightVision, active:bonus[i] > 1};
            reading.detail = nightVision ? '夜视仪会在这时生效，夜间金币与经验加成随之取消。'
                : bonus[i] > 1 ? '这时金币与经验 ' + formatMultiplier(bonus[i]) + '（最高 ' + formatMultiplier(maxBonus) + '），随实际光照变化。'
                : '这时没有夜间加成；夜色越深加成越高，最高 ' + formatMultiplier(maxBonus) + '。';
        }
        var copy = PERIOD_COPY[reading.period];
        reading.headline = copy.headline; reading.wake = copy.wake;
        reading.risk = reading.nightVision ? NIGHT_VISION_COPY : copy.risk;
        return reading;
    }
    function finiteArray(value, length, test) { return Array.isArray(value) && value.length === length && value.every(test); }
    // 可选扩展字段：存在则校验类型，畸形时剥离该字段而不拒绝整份状态。
    var OPTIONAL_FIELDS = {
        lightCurve:function(v) { return finiteArray(v, 48, function(x) { return typeof x === 'number' && Number.isFinite(x); }); },
        bonusCurve:function(v) { return finiteArray(v, 48, function(x) { return typeof x === 'number' && Number.isFinite(x) && x >= 0; }); },
        nightVisionCurve:function(v) { return finiteArray(v, 48, function(x) { return typeof x === 'boolean'; }); },
        bonusThreshold:function(v) { return typeof v === 'number' && Number.isFinite(v); },
        bed:function(v) { return v === 'normal' || v === 'deluxe' || v === 'university'; },
        keepsake:function(v) { return typeof v === 'boolean'; },
        mode:function(v) { return v === 'flowing' || v === 'frozen' || v === 'always_day'; },
        modeChanged:function(v) { return typeof v === 'boolean'; },
        modeSaved:function(v) { return typeof v === 'boolean'; },
        supportsModeSwitch:function(v) { return typeof v === 'boolean'; }
    };
    function normalizeState(value) {
        if (!value || value.v !== 1 || !/^sleep\.[A-Za-z0-9._~-]{1,122}$/.test(value.token || '')
                || !/^(snapshot|commit|query)$/.test(value.operation || '')
                || !minute(value.currentMinutes) || !minute(value.targetMinutes)
                || ['success','changed','cycleEnabled','cyclePaused','canSleep'].some(function(key) { return typeof value[key] !== 'boolean'; })
                || typeof value.reason !== 'string') return null;
        var valid = value.phase === 'editing' && value.operation !== 'commit' && value.success && !value.changed
            && value.canSleep === value.cycleEnabled && value.reason === (value.canSleep ? '' : 'cycle_disabled');
        valid = valid || value.phase === 'applied' && value.success && value.changed && !value.canSleep
            && value.currentMinutes === value.targetMinutes && value.reason === '';
        valid = valid || value.phase === 'expired' && !value.success && !value.changed && !value.canSleep && value.reason === 'context_changed';
        if (!valid) return null;
        var state = JSON.parse(JSON.stringify(value));
        Object.keys(OPTIONAL_FIELDS).forEach(function(key) {
            if (Object.prototype.hasOwnProperty.call(state, key) && !OPTIONAL_FIELDS[key](state[key])) delete state[key];
        });
        return state;
    }
    function RequestMux(options) {
        var instance = options.panelInstanceId;
        this._mux = new PanelRuntime.PanelRequestMux({
            send:options.send, timeoutMs:options.timeoutMs || 12000, callPrefix:'sleep',
            router:options.router || PanelRuntime.sharedResponseRouter,
            createMessage:function(context) {
                return {type:'panel', panel:'sleep', domain:'sleep', cmd:context.entry.cmd,
                    panelInstanceId:instance, callId:context.entry.callId, payload:context.payload};
            },
            validateResponse:function(data, entry) {
                return data && data.type === 'panel_resp' && data.panel === 'sleep' && data.domain === 'sleep'
                    && data.cmd === entry.cmd && data.callId === entry.callId && data.panelInstanceId === instance;
            },
            createSynthetic:function(context) {
                return {success:false, error:context.error, clientSynthetic:true,
                    requiresReconcile:context.entry.write === true && context.error === 'client_timeout'};
            }
        });
        this._mux.openSession({});
    }
    RequestMux.prototype.request = function(cmd, payload, callback) {
        return this._mux.request(cmd, payload, {kind:cmd, singleFlight:true, write:cmd === 'commit', sendError:'not_sent'}, function(response) {
            if (response && response.phase && (response.token !== payload.token || response.operation !== cmd
                    || cmd === 'commit' && response.phase === 'applied' && (response.targetMinutes !== payload.targetMinutes
                        || payload.mode !== undefined && response.mode !== payload.mode))) {
                callback({success:false, error:'malformed_response', requiresReconcile:cmd === 'commit'});
            } else callback(response);
        });
    };
    RequestMux.prototype.destroy = function() { this._mux.destroy(); };
    return {minute:minute, wrap:wrap, format:format, snap:snap, circularDistance:circularDistance,
        dialAngle:dialAngle, minutesAtAngle:minutesAtAngle, angleDelta:angleDelta, dialPick:dialPick, stepMinutes:stepMinutes,
        visualPhase:visualPhase, phaseAtDay:phaseAtDay, followMood:followMood, mix:mix, contrast:contrast, skyAt:skyAt,
        parseTimeText:parseTimeText, typeBuffer:typeBuffer, bufferComplete:bufferComplete,
        defaultDraft:defaultDraft, sleepDuration:sleepDuration, crossesMidnight:crossesMidnight, formatDuration:formatDuration,
        periodCards:periodCards, modeOf:modeOf, MODE_LABELS:MODE_LABELS, BED_LABELS:BED_LABELS,
        coarsePeriod:coarsePeriod, nightReading:nightReading, curveIndex:curveIndex, formatMultiplier:formatMultiplier,
        normalizeState:normalizeState, RequestMux:RequestMux};
});
