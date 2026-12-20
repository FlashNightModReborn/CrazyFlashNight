/**
 * 持枪路由和手动瞄准共用同一个在场玩家判定。男女装扮共用主角模板。
 * 同模板佣兵、剧情替身与离场的旧实例不接收玩家的枪态和鼠标输入。
 * 装配失败仅停用本实例，重建后的角色独立判断。
 */
class org.flashNight.arki.unit.Action.Shoot.GunRigPolicy {
    public static function controls(unit:Object):Boolean {
        if (unit == null || (unit.兵种 != "主角-男" && unit.兵种 != "主角-牛仔")) return false;
        return unit.__gunRigUnavailable !== true && unit._name == _root.控制目标
            && _root.gameworld[_root.控制目标] === unit;
    }
}
