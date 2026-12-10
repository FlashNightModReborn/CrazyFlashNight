/**
 * MagazineFrameSync - 弹匣视觉帧同步 + 激光模组显隐
 *
 * 抽离 P90 / AR57 同模板：
 *   - init: 从装备数据读 capacity → 计算 bulletRate (capacity/50)
 *   - apply: 每帧读 shot → 算 bulletFrame 跳到弹匣对应帧 + 按本槽持用状态
 *           控制激光模组显隐
 *
 * 字段 contract（调用方 init 时种好）：
 *   ref.自机                MovieClip 持有者
 *   ref.装备类型            String    装备槽位名
 *   ref.gunString           String    枪 MC 容器名（"<装备类型>_引用"）
 *   ref.bulletRate          Number    由 init 写入
 *
 * 设计选择（与 plan §K11 略简化）：
 *     "激光模组" 是项目跨装备的 canonical 字段名（grep 26+ 文件均用此名）
 *   - 未来若有装备激光字段名不同，再外参化
 */
class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.MagazineFrameSync {

    public static function init(ref:Object):Void {
        var target:MovieClip = ref.自机;
        var equipmentData:Object = target[ref.装备类型 + "属性"];
        var capacity:Number = equipmentData.capacity > 0 ? equipmentData.capacity : 50;
        ref.bulletRate = capacity / 50;
    }

    public static function remaining(ref:Object):Number {
        var target:MovieClip = ref.自机;
        var slot:String = ref.装备类型;
        var capacity:Number = target[slot + "弹匣容量"];
        if (!(capacity > 0)) capacity = target[slot + "属性"].capacity;
        return capacity - target[slot].value.shot;
    }

    public static function apply(ref:Object):Void {
        var target:MovieClip = ref.自机;
        var gun:MovieClip = target[ref.gunString];
        if (!gun) return;

        var bulletFrame:Number = Math.floor(target[ref.装备类型].value.shot / ref.bulletRate) + 1;
        if (gun.弹匣 != null) gun.弹匣.gotoAndStop(bulletFrame);

        if (gun.激光模组 != null) {
            gun.激光模组._visible = org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentFireIntent.isHeld(
                target, ref.装备类型);
        }
    }
}
