// 公社打桩矛。木杆是短行程输入端，钻头和厚箍是一件独立转子。
// 只有越过送枪帧时棘爪才带动转子。回腕、停招与换姿态时仍按装备时钟滑行。
_root.装备生命周期函数.公社打桩矛初始化 = function(ref:Object, param:Object) {
    ref.pileTurn = 0;
    ref.pileSpeed = 0;
    ref.pileGrip = 0;
    ref.pileMotion = 0;
    ref.pilePose = 0;
    ref.pileReleased = false;
    ref.pileItem = ref.自机.刀;
    ref.pileVersion = ref.自机.version;

    // 展开为一次查表。兵器攻击标签覆盖整段连招，不能直接用来累计转速。
    var windows:Array = [[12,11],[39,12.4],[69,14.5],
                         [89,11],[136,12],[151,8],[159,13],[178,14.5]];
    var pull:Array = [-1,-3,-5,-2,5,15,24,27,25,20,14,9,4,1,0,0];
    var push:Array = [0.28,0.70,1,0.97];
    var grip:Array = [];
    var drive:Array = [];
    // 突刺独立映射至 201..232，避免与普攻帧号重叠。
    windows.push([216,17]);
    for (var i:Number = 0; i < windows.length; i++) {
        var start:Number = windows[i][0];
        var strength:Number = windows[i][1];
        for (var j:Number = 0; j < pull.length; j++) {
            var slot:Number = start + j - 3;
            if (start < 80 && slot > 79) break;
            grip[slot] = (grip[slot] || 0) + Math.round(pull[j] * strength / 11);
        }
        for (var k:Number = 0; k < push.length; k++) drive[start+k] = strength * push[k];
    }
    ref.pileGripMap = grip;
    ref.pileDriveMap = drive;
    ref.pilePlacement = PlacementVisual.hookVisualUpdate(ref.自机, "刀_引用", ref,
        _root.装备生命周期函数.公社打桩矛视觉更新, ref);
    if (ref.生命周期函数列表 != undefined) {
        ref.生命周期函数列表.push({动作:function(old:Object) {
            old.pileReleased = true;
            if (old.自机.dispatcher != undefined) old.自机.dispatcher.unsubscribe("刀_引用", old.pilePlacement, old);
        }, 额外参数:ref});
    }
    _root.装备生命周期函数.公社打桩矛视觉更新(ref);
};

// 只同步显示。身体姿态切换时，重挂本身不产生额外动力。
_root.装备生命周期函数.公社打桩矛视觉更新 = function(ref:Object) {
    var unit:MovieClip = ref.自机;
    if (ref.pileReleased || unit.刀 !== ref.pileItem || unit.version !== ref.pileVersion) return;
    var blade:MovieClip = unit.刀_引用;
    var tip:MovieClip = blade.钻头;
    var rod:MovieClip = blade.机构;
    if (tip._totalframes != 180 || rod._totalframes != 33) return;
    var tipFrame:Number = 1 + Math.round(ref.pileTurn / 2) % 180;
    var bend:Number = Math.max(-3, Math.min(29, Math.round(ref.pileGrip / 2)));
    var rodFrame:Number = bend == 0 ? 1 : (bend < 0 ? 5+bend : 4+bend);
    if (tip._currentframe != tipFrame) tip.gotoAndStop(tipFrame);
    if (rod._currentframe != rodFrame) rod.gotoAndStop(rodFrame);
};

_root.装备生命周期函数.公社打桩矛周期 = function(ref:Object, param:Object) {
    if (!EquipmentTick.open(ref)) return;
    var unit:MovieClip = ref.自机;
    if (ref.pileReleased || unit.刀 !== ref.pileItem || unit.version !== ref.pileVersion) return;
    var actor:MovieClip = unit.man;
    var f:Number = actor._currentframe;
    var motion:Number = 0;
    if (unit.状态 == "战技" && unit.技能名 == "突刺") {
        if (f >= 614 && f <= 645) f -= 613;
        if (f >= 1 && f <= 32) {
            motion = 3;
            f += 200;
        }
    } else if (unit.状态 == "兵器攻击" && actor._totalframes == 190 && _root.兵器攻击检测(unit)) {
        motion = f <= 79 ? 1 : 2;
    }

    var oldSpeed:Number = ref.pileSpeed;
    if (motion == 0 && ref.pileMotion == 0 && oldSpeed == 0 && ref.pileGrip == 0) return;
    var speed:Number = Math.max(0, oldSpeed * 0.99 - 0.33);
    if (motion != 0) {
        ref.pileGrip = ref.pileGripMap[f] || 0;
        // 同个姿态帧停留时不重复加力。快进只补同段最近跨过的短窗口。
        var first:Number = f;
        if (motion == ref.pileMotion && f >= ref.pilePose && f - ref.pilePose <= 4) first = ref.pilePose + 1;
        for (var i:Number = first; i <= f; i++) {
            var inputSpeed:Number = ref.pileDriveMap[i];
            if (inputSpeed > speed) speed += (inputSpeed - speed) * 0.74;
        }
    } else {
        // 收招只让手腕回正，转子按原方向自然减速。
        var hand:Number = ref.pileGrip;
        ref.pileGrip = hand > 0 ? Math.max(0, hand - 6) : Math.min(0, hand + 6);
    }
    ref.pileMotion = motion;
    ref.pilePose = motion == 0 ? 0 : f;
    ref.pileTurn = (ref.pileTurn + (oldSpeed + speed) * 0.5) % 360;
    ref.pileSpeed = speed;
    _root.装备生命周期函数.公社打桩矛视觉更新(ref);
};

// 共用突刺的两个原生近战定位元件在加载时发射。只改本发属性，保留威力和刀口。
_root.装备生命周期函数.公社打桩矛突刺破击 = function(unit:MovieClip, shot:Object):Void {
    var action:MovieClip = unit.man;
    var cast:Object = action.__pileThrust;
    if (cast == null || unit.状态 !== "战技" || unit.技能名 !== "突刺"
            || unit.刀 !== cast.item || unit.version !== cast.version || unit.刀.name !== "公社打桩矛"
            || shot.子弹种类 !== "近战子弹" || shot.__连携生成 === true) return;
    var area:MovieClip = shot.区域定位area;
    if (area == null || area._parent._parent !== action || area._parent.area !== area) return;
    // 旧式战技时间轴的突刺首帧为 614，容器式首帧为 1。
    var f:Number = action._currentframe;
    if (f != 18 && f != 22 && f != 631 && f != 635) return;
    shot.伤害类型 = "破击";
    shot.魔法伤害属性 = "巨体";
};
