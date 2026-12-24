/** Presentation-only controls for an isolated, Host-authorized original movie. */
(function(root) {
    'use strict';
    var CHANNEL = 'bookshelf-original.v1', ORIGIN = 'https://cf7-originals.local';
    var errors = {
        not_owned:'当前 Steam 账号未拥有闪客快打合集。购买后可以在这里游玩。',
        not_installed:'请先在 Steam 安装闪客快打合集，再重新载入。',
        steam_unavailable:'暂时无法确认 Steam 许可。请登录 Steam，并从 Steam 启动游戏后重试。',
        sdk_unavailable:'当前启动环境无法读取 Steam 许可。请使用完整的游戏启动环境后重试。',
        development_content_missing:'未找到本机闪客快打合集，请安装合集后重新载入。开发环境无需启动 Steam。',
        account_changed:'Steam 账号已变化，请重新载入原版。',
        context_unavailable:'当前角色正在切换或处理旅程，请返回章节后重新读取书架。',
        content_missing:'合集游戏文件不完整，请在 Steam 验证文件后重试。',
        content_changed:'合集文件版本尚不受支持，请验证文件或等待兼容更新。',
        busy:'上一份原版仍在载入，请稍后重新载入。',
        backend_unqualified:'该章节尚未完成 swf2es 认证，请选择 Ruffle 后重新载入。两个后端的存档独立保存。',
        storage_unavailable:'浏览器存储不可用，已停止该原版。请检查存储权限或剩余空间后重试。',
        backend_unavailable:'swf2es 候选资源不完整，请选择 Ruffle 后重新载入。',
        aot_module_missing:'swf2es 预编译模块缺失，已停止载入。请选择 Ruffle 后重新载入。',
        cleanup_failed:'上一份原版未能完整退场，请检查已有进度后重试。',
        cleanup_timeout:'上一份原版未确认退场，已清理窗口；最近进度是否保存尚未确认。',
        client_timeout:'暂未收到载入结果，可以重新载入或返回章节。'
    };
    function validPlayer(result, definition) {
        if (!result || result.success !== true || result.origin !== ORIGIN
                || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(result.session)) return false;
        try {
            var uri = new URL(result.playerUrl), namespace = definition.chapter === 1 ? 'local' : '[0-9a-f]{64}';
            return uri.origin === ORIGIN && !uri.username && !uri.password && !uri.search
                && new RegExp('^/player/' + namespace + '/cf' + definition.chapter + '-' + definition.language + '/player\\.html$').test(uri.pathname)
                && uri.hash === '#' + result.session;
        } catch (error) { return false; }
    }
    function Original(host, toolbar, options) {
        this.host = host; this.toolbar = toolbar; this.options = options;
        this.frame = null; this.session = ''; this.timer = null; this.epoch = 0; this.key = '';
        this.backend = 'ruffle'; this.retired = []; this.destroying = false; this.pendingPrepare = null;
        this.receive = this.onMessage.bind(this);
        window.addEventListener('message', this.receive);
    }
    Original.prototype.show = function(definition) {
        if (this.destroying) return;
        var key = definition.chapter + ':' + definition.language + ':' + this.backend;
        if (this.key === key) return;
        this.hide(); this.lastTeardownError = null; this.key = key; this.definition = definition;
        var self = this, epoch = this.epoch;
        this.toolbar.innerHTML = '<button class="bs-orig-back" data-original="back">‹ 返回历险</button>'
            + '<span class="bookshelf-original-label">原版 · 无奖励</span>'
            + '<span class="bookshelf-original-keys"></span>'
            + '<select data-original="backend" aria-label="原版播放后端"><option value="ruffle">Ruffle</option>'
            + '<option value="swf2es">swf2es · CF1 试验</option></select>'
            + '<button data-original="pause" disabled>暂停</button><button data-original="restart" disabled>重新载入</button>';
        this.get('back').onclick = this.options.back;
        this.toolbar.querySelector('.bookshelf-original-keys').textContent = definition.chapter === 1
            ? '方向键移动 · E 重击 · R 轻击' : definition.chapter >= 5 ? '操作见游戏内说明 · 支持右键菜单' : '操作见游戏内说明';
        this.get('pause').onclick = function() {
            if (self.frame && self.ready) self.frame.contentWindow.postMessage({channel:CHANNEL, session:self.session,
                action:self.paused ? 'play' : 'pause'}, ORIGIN);
        };
        this.get('restart').onclick = function() { var selected = self.definition; self.hide(); self.show(selected); };
        this.get('backend').value = this.backend;
        this.get('backend').onchange = function() {
            var next = self.get('backend').value;
            if (next !== 'ruffle' && next !== 'swf2es') return;
            self.backend = next; var selected = self.definition; self.hide(); self.show(selected);
        };
        var message = document.createElement('p');
        message.className = 'bookshelf-original-status'; message.setAttribute('role', 'status');
        message.textContent = definition.chapter === 1 ? '正在翻开原版…' : '正在确认合集许可并翻开原版…';
        this.message = message; this.host.appendChild(message);
        function prepare() { self.options.prepare(definition, function(result) {
            if (self.epoch !== epoch || !self.key) {
                if (result && result.session) self.options.release(result.session);
                return;
            }
            self.get('restart').disabled = false;
            if (!validPlayer(result, definition)) {
                if (result && result.session) self.options.release(result.session);
                self.message.textContent = errors[result && result.error] || '原版未能载入，可以重新载入或返回章节。';
                return;
            }
            self.session = result.session;
            var frame = document.createElement('iframe'); frame.name = 'bookshelf-original';
            frame.title = '闪客快打 ' + definition.chapter + ' 原版';
            // The separate origin owns SharedObject storage. No popups, downloads,
            // top navigation, forms or native Host objects are granted to this frame.
            frame.setAttribute('sandbox', 'allow-scripts allow-same-origin'); frame.setAttribute('allow', 'autoplay');
            frame.src = result.playerUrl + (self.backend === 'swf2es' ? '/swf2es' : '');
            self.frame = frame; self.host.appendChild(frame);
            if (self.backend === 'swf2es') message.textContent = 'swf2es 试验后端 · 存档与 Ruffle 独立，尚未完成实机认证';
            self.timer = setTimeout(function() {
                self.timer = null;
                if (!self.ready) { self.message.hidden = false; self.message.textContent = '原版载入较慢，可重新载入或返回章节。'; }
            }, 20000);
        }); }
        // A new same-document writer must not invalidate the old instance before its synchronous close save.
        if (this.retired.length) this.pendingPrepare = prepare; else prepare();
    };
    Original.prototype.get = function(name) { return this.toolbar.querySelector('[data-original="' + name + '"]'); };
    Original.prototype.onMessage = function(event) {
        var data = event.data;
        if (event.origin === ORIGIN && data && data.channel === CHANNEL && data.state === 'disposed') {
            var retired = this.retired.find(function(item) { return item.frame.contentWindow === event.source && item.session === data.session; });
            if (retired) {
                if (data.error) this.lastTeardownError = data.error;
                this.finishRetired(retired);
                if (data.error && this.message) { this.message.hidden = false;
                    this.message.textContent = errors[data.error] || '上一份原版退场清理失败，请重新载入。'; }
            }
            return;
        }
        if (!this.frame || event.source !== this.frame.contentWindow || event.origin !== ORIGIN
                || !data || data.channel !== CHANNEL || data.session !== this.session) return;
        if (data.state === 'back') { this.options.back(); return; }
        if (data.state === 'playing' || data.state === 'paused') {
            clearTimeout(this.timer); this.timer = null; this.ready = true; this.paused = data.state === 'paused';
            this.get('pause').disabled = false; this.get('pause').textContent = this.paused ? '继续' : '暂停';
            this.message.hidden = !this.paused && !this.lastTeardownError;
            this.message.textContent = this.lastTeardownError ? (errors[this.lastTeardownError] || '上一份原版退场失败，请检查已有进度。') : '原版已暂停';
            if (!this.paused) this.frame.focus();
        } else if (data.state === 'error') {
            clearTimeout(this.timer); this.timer = null; this.ready = false;
            this.get('pause').disabled = true; this.message.hidden = false;
            this.message.textContent = errors[data.error] || '原版未能载入，可以重新载入或返回章节。';
        }
    };
    Original.prototype.finishRetired = function(item) {
        var index = this.retired.indexOf(item); if (index < 0) return;
        clearTimeout(item.timer); item.frame.remove(); this.retired.splice(index, 1);
        try { this.options.release(item.session); } catch (error) { this.lastTeardownError = 'cleanup_failed'; }
        if (!this.retired.length && this.pendingPrepare && !this.destroying) {
            var prepare = this.pendingPrepare; this.pendingPrepare = null; prepare();
        }
        if (this.destroying && !this.retired.length) window.removeEventListener('message', this.receive);
    };
    Original.prototype.hide = function() {
        this.epoch++; clearTimeout(this.timer); this.timer = null; this.pendingPrepare = null;
        var session = this.session; this.session = ''; this.ready = false; this.paused = false; this.key = '';
        if (this.frame && session) {
            var self = this, item = {frame:this.frame, session:session, timer:null}; this.retired.push(item);
            item.frame.hidden = true;
            item.frame.contentWindow.postMessage({channel:CHANNEL, session:session, action:'dispose'}, ORIGIN);
            // Bounded removal is a cleanup fallback, never a save-success acknowledgment.
            item.timer = setTimeout(function() {
                self.lastTeardownError = 'cleanup_timeout'; self.finishRetired(item);
                if (self.message) { self.message.hidden = false; self.message.textContent = errors.cleanup_timeout; }
            }, 1000);
        } else if (session) this.options.release(session);
        this.frame = null;
        if (this.message) this.message.remove(); this.message = null; this.toolbar.textContent = '';
    };
    Original.prototype.destroy = function() {
        this.destroying = true; this.hide();
        if (!this.retired.length) window.removeEventListener('message', this.receive);
    };
    root.BookshelfOriginal = Original;
})(window);
