/* User-facing guidance for the tuning view and its two host panels. */
(function(root, factory) {
    'use strict';
    var api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.EquipmentTuningConfirmation = api;
})(typeof window !== 'undefined' ? window : globalThis, function() {
    'use strict';

    var MOD_HELP = '安装、替换、单件卸下和卸下全部直接生效。拆换基座可能连带卸下其他配件，卸下的配件会返还材料栏。';
    var REVIEW = '部分配件可能无法装回，请核对返还清单后再确认。';

    function helpSpec() {
        return {
            kind:'equipment-tuning-help',
            title:'装备调制帮助',
            message:'在左侧选择装备，在右侧调制。打开或关闭帮助不会改变当前状态。',
            detail:MOD_HELP + '\n'
                + '• 点击已装配件选择替换，点 × 或右键卸下。也可以把候选拖入插件槽。\n'
                + '• 旧版或休眠配件可能无法装回。出现提示时，请在下方确认。\n'
                + '• 强化、交换和进阶需先核对预览再提交。',
            actions:[{id:'close', label:'知道了', primary:true, audioCue:'confirm'}]
        };
    }

    return {MOD_HELP:MOD_HELP, REVIEW:REVIEW, helpSpec:helpSpec};
});
