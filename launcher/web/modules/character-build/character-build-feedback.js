/* Character Build action notices and their lifetime across candidate refresh. */
(function(root, factory) {
    'use strict';
    var api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.CharacterBuildFeedback = api;
})(typeof window !== 'undefined' ? window : globalThis, function() {
    'use strict';

    function install(prototype) {
        prototype._renderNotice = function(kind, message, feedback) {
            this._notice.textContent = message;
            this._notice.setAttribute('data-notice-kind', kind);
            if (typeof PlayerCopy !== 'undefined' && PlayerCopy) {
                this._noticeRef = PlayerCopy.syncStatusRef(this._notice, this._noticeRef, kind, message, feedback);
            }
        };

        prototype._clearSlotConfirmation = function() {
            if (this._confirmTimer === null) return;
            clearTimeout(this._confirmTimer);
            this._confirmTimer = null;
        };

        prototype.showSlotConfirmation = function(intent) {
            if (this._destroyed || this._stickyNotice) return;
            var label = '';
            switch (intent.cmd) {
                case 'equipEquipment': label = intent.itemName ? '已装备 ' + intent.itemName : '已更换装备'; break;
                case 'unequipEquipment': label = '已卸下装备'; break;
                case 'equipDrug': label = intent.itemName ? '已装入 ' + intent.itemName : '已装入药剂'; break;
                case 'unequipDrug': label = '已卸下药剂'; break;
                case 'configureEmergencyInjection': label = intent.enabled ? '已绑定应急药剂' : '已取消应急药剂'; break;
            }
            if (!label) return;
            this._clearSlotConfirmation();
            this._renderNotice('success', label);
            var self = this;
            this._confirmTimer = setTimeout(function() {
                self._confirmTimer = null;
                self._showBrowsingNotice(self._browsingNotice);
            }, 1800);
        };

        prototype._showStatusNotice = function(kind, message) {
            this._clearSlotConfirmation();
            var sticky = this._stickyNotice;
            var sameNotice = sticky && sticky.kind === kind && sticky.message === message;
            if (kind !== 'success' && !sameNotice) this._stickyNotice = null;
            this._renderNotice(kind || 'error', message, sameNotice ? sticky.feedback : undefined);
        };
        prototype._showBrowsingNotice = function(message) {
            this._browsingNotice = message;
            var sticky = this._stickyNotice;
            if (sticky) this._renderNotice(sticky.kind, sticky.message, sticky.feedback);
            else if (this._confirmTimer === null) this._renderNotice('browsing', message);
        };
    }

    return {install:install};
});
