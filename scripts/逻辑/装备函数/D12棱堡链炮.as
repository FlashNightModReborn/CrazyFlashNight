/* ---------------------------------------------------------
 * D-12 棱堡链炮 · 装备生命周期与双模主动战技桥接
 * 原序（Elementa）设计局 × 星际联盟 Astra 设计局
 * 暖机/护盾战技/九管炮台战技状态机归 D12BastionController
 * --------------------------------------------------------- */
D12BastionController.registerSkills();

_root.装备生命周期函数.D12棱堡初始化 = function(ref:Object, param:Object):Void {
    D12BastionController.init(ref, param);
};

_root.装备生命周期函数.D12棱堡周期 = function(ref:Object, param:Object):Void {
    if (!EquipmentTick.open(ref)) return;
    D12BastionController.tick(ref);
};
