/** 子能力目录：成长仍归父技能，目录只声明稳定身份与既有等级前置。 */
class org.flashNight.arki.skill.SkillFeatureRegistry {
    private static var definitions:Array;
    private static var byId:Object;
    private static function initialize():Void {
        if (definitions != undefined) return;
        definitions = [
            {id:"impact_chain.half_reload",skillKey:"冲击连携",minLevel:1,label:"半换弹",description:"双枪异枪组合允许单手空弹提前装填；保留另一手未用完的弹药。"},
            {id:"impact_chain.pistol_power",skillKey:"冲击连携",minLevel:1,label:"主手短枪火力",description:"保留主手短枪随父技能等级增长的火力加成。"},
            {id:"impact_chain.offhand_impact",skillKey:"冲击连携",minLevel:1,label:"混搭冲击",description:"强化副手短枪和霰弹长枪的冲击。"},
            {id:"impact_chain.subweapon_impact",skillKey:"冲击连携",minLevel:1,label:"副武器冲击",description:"强化长枪副武器的冲击。"},
            {id:"impact_chain.subweapon_power",skillKey:"冲击连携",minLevel:1,label:"副武器火力转化",description:"随父技能等级，将角色枪械加成（不含枪械自身威力）折算为副武器固定威力。"},
            {id:"impact_chain.ghost_loading",skillKey:"冲击连携",minLevel:1,label:"幽灵装填",description:"支持该机制的枪械可付费补装幽灵弹；关闭后剩余付费幽灵弹退回原弹种余额。"},
            {id:"impact_chain.shotgun_impact",skillKey:"冲击连携",minLevel:1,label:"霰弹额外冲击",description:"保留霰弹枪额外的冲击加成。"},
            {id:"impact_chain.shotgun_subweapon_power",skillKey:"冲击连携",minLevel:1,label:"霰弹副武器火力",description:"强化霰弹枪所搭载副武器的伤害。"},
            {id:"sword.wave",skillKey:"剑气释放",minLevel:1,label:"剑气释放",description:"单刀等兵器的下前攻击可派生剑气。"},
            {id:"sword.double_wave",skillKey:"剑气释放",minLevel:1,label:"双剑气",description:"双刀的下前攻击可派生双剑气。"},
            {id:"sword.sand",skillKey:"剑气释放",minLevel:1,label:"飞沙走石",description:"长柄等兵器的下前攻击可派生飞沙走石。"},
            {id:"sword.shadow",skillKey:"剑气释放",minLevel:1,label:"疾影剑气",description:"疾影兵器的下前攻击可派生疾影剑气。"},
            // 空手搓招开关：每个可搓招技能一个子能力，关掉后该指令不再搓招释放。
            {id:"fistcombo.cunquan",skillKey:"空手搓招开关",minLevel:1,label:"寸拳 →K",description:"空手攻击后摇期间 →+K 搓招释放寸拳。"},
            {id:"fistcombo.zhendi",skillKey:"空手搓招开关",minLevel:1,label:"震地 Shift+↓K",description:"空手攻击后摇期间 Shift+↓+K 搓招释放震地。"},
            {id:"fistcombo.qidongbo",skillKey:"空手搓招开关",minLevel:1,label:"气动波 Shift+↓→K",description:"空手攻击后摇期间 Shift+↓→+K 搓招释放气动波（俗称气功波）。"},
            {id:"fistcombo.cairen",skillKey:"空手搓招开关",minLevel:1,label:"踩人 ↓K",description:"空手攻击后摇期间 ↓+K 搓招释放踩人。"},
            {id:"fistcombo.rizichongquan",skillKey:"空手搓招开关",minLevel:1,label:"日字冲拳 Shift+→K",description:"空手攻击后摇期间 Shift+→+K 搓招释放日字冲拳。"},
            {id:"fistcombo.zuhequan",skillKey:"空手搓招开关",minLevel:1,label:"组合拳 ↑→K",description:"空手攻击后摇期间 ↑→+K 搓招释放组合拳。"},
            {id:"fistcombo.shouwangbengquan",skillKey:"空手搓招开关",minLevel:1,label:"兽王崩拳 ←K",description:"空手攻击后摇期间 ←+K 搓招释放兽王崩拳。"},
            {id:"fistcombo.huquan",skillKey:"空手搓招开关",minLevel:1,label:"虎拳 ↑K",description:"空手攻击后摇期间 ↑+K 搓招释放虎拳。"},
            {id:"fistcombo.xuanfengtui",skillKey:"空手搓招开关",minLevel:1,label:"旋风腿 ↓→K",description:"空手攻击后摇期间 ↓→+K 搓招释放旋风腿。"},
            // 冷兵器搓招开关：每个可搓招技能一个子能力。
            {id:"bladecombo.xunzhan",skillKey:"冷兵器搓招开关",minLevel:1,label:"迅斩 ↑K",description:"冷兵器攻击后摇期间 ↑+K 搓招释放迅斩。"},
            {id:"bladecombo.shunbuzhan",skillKey:"冷兵器搓招开关",minLevel:1,label:"瞬步斩 →K",description:"冷兵器攻击后摇期间 →+K 搓招释放瞬步斩。"},
            {id:"bladecombo.xiongzhan",skillKey:"冷兵器搓招开关",minLevel:1,label:"凶斩 ↓K",description:"冷兵器攻击后摇期间 ↓+K 搓招释放凶斩。"},
            {id:"bladecombo.huwuxuanfeng",skillKey:"冷兵器搓招开关",minLevel:1,label:"火舞旋风 ↓→K",description:"冷兵器攻击后摇期间 ↓→+K 搓招释放火舞旋风。"},
            {id:"bladecombo.badaoshu",skillKey:"冷兵器搓招开关",minLevel:1,label:"拔刀术 Shift+→K",description:"冷兵器攻击后摇期间 Shift+→+K 搓招释放拔刀术。"}
        ];
        byId = {};
        for (var i:Number=0;i<definitions.length;i++) byId[definitions[i].id]=definitions[i];
    }
    public static function all():Array { initialize(); return definitions; }
    public static function get(id:String):Object { initialize(); return byId[id]; }
}
