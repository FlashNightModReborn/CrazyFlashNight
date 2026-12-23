// -------------------------------------------------------
// 公社爆燃钻矛 · 初始化（新增：兵器五段发射配置）
// -------------------------------------------------------
_root.装备生命周期函数.公社爆燃钻矛初始化 = function(ref:Object, param:Object) {
    ref.visualStart    = -1;
    ref.active         = false;
    ref.fireCount      = (param.fireCount      != undefined) ? param.fireCount      : 3;
    ref.fireInterval   = (param.fireInterval   != undefined) ? param.fireInterval   : 3;
    ref.fireDelay      = (param.fireDelay      != undefined) ? param.fireDelay      : 10;
    ref.lastFireFrame  = -1;
    ref.fireIndex      = 0;

    // 炮口/抖动参数（可选）
    ref.offsetX        = (param.offsetX        != undefined) ? param.offsetX        : 40;
    ref.offsetY        = (param.offsetY        != undefined) ? param.offsetY        : -30;
    ref.stepX          = (param.stepX          != undefined) ? param.stepX          : 0;
    ref.stepY          = (param.stepY          != undefined) ? param.stepY          : 0;
    ref.flucX          = (param.flucX          != undefined) ? param.flucX          : 0;
    ref.flucY          = (param.flucY          != undefined) ? param.flucY          : 0;

    ref.bullet         = ref.子弹配置.bullet_1;

    // —— 兵器五段发射配置 ——
    ref.normalAttackActive      = false;   // 是否进入兵器五段发射流程
    ref.normalAttackFired       = false;   // 是否已发射（确保只发1发）
    ref.normalAttackFireDelay   = (param.normalAttackFireDelay != undefined) ? param.normalAttackFireDelay : 5;  // 五段发射前摇(帧)，可自定义
    ref.normalAttackStartFrame  = -1;      // 进入兵器五段的帧数

    // —— 魔法热伤增益窗口配置 ——
    var target:MovieClip = ref.自机;
    var weaponData:Object = target.刀数据.data;

    // 缓存装备原始伤害类型（含插件属性）
    ref.基础伤害类型   = weaponData.damagetype || null;
    ref.基础魔法属性   = weaponData.magictype || null;

    var basicBuffFrames = (param.basicBuffFrames != undefined) ? param.basicBuffFrames : 120;
    var upgradeLevel:Number = target.刀.value.level;

    ref.magicBuffFrames   = basicBuffFrames * (1 + Math.min(1.5, (upgradeLevel - 1) * 0.125));
    ref.magicBuffActive   = false;
    ref.magicBuffEndFrame = -1;

    // 只有成功消耗燃料后才发布热伤指示。换装时解绑上一把的监听与显示引用。
    ref.heatItem = target.刀;
    ref.heatVersion = target.version;
    ref.heatDisposed = false;
    if (ref.生命周期函数列表 != undefined) {
        ref.生命周期函数列表.push({动作:function(old:Object) {
            old.heatDisposed = true;
            var actor:MovieClip = old.自机;
            if (actor.__communeHeatOwner === old) delete actor.__communeHeatOwner;
            if (actor.dispatcher != undefined) actor.dispatcher.unsubscribe("WeaponSkill", old.heatOnSkill, actor);
        }, 额外参数:ref});
    }

    // 订阅战技触发事件
    ref.heatOnSkill = function(mode:String) {
        if (mode != "兵器" || ref.heatDisposed || target.刀 !== ref.heatItem || target.version !== ref.heatVersion) return;
        var hasFuel:Boolean = ItemUtil.singleSubmit("火焰喷射器燃料罐", 1,
            {source:"weapon_cost", reason:"weapon_skill"});

        //_root.发布消息("公社爆燃钻矛触发，燃料罐状态：" + (hasFuel ? "有" : "无"));
        if(!hasFuel) return;

        ref.active        = true;
        ref.fireIndex     = 0;
        ref.lastFireFrame = _root.帧计时器.当前帧数 + ref.fireDelay;

        // 开启/刷新 魔法·热 增益窗口
        var now = _root.帧计时器.当前帧数;
        ref.visualStart = now;
        ref.visualLate = 0;
        ref.magicBuffActive   = true;
        ref.magicBuffEndFrame = now + ref.magicBuffFrames;
        target.__communeHeatOwner = ref;
        target.兵器伤害类型 = "魔法";
        target.兵器魔法伤害属性 = "热";
    };
    target.dispatcher.subscribe("WeaponSkill", ref.heatOnSkill, target);
};

// 两条时间轴均以 1 为冷态，2..121 为一级热窗，122..136 为普通五段。
// 机构 137..151 是热态五段；旋组 137..166 补齐较长热窗的低速转面。
// 不用 MovieClip.play() 累计时间，姿态重挂、卡帧和换向都从原有战斗时钟恢复。
_root.装备生命周期函数.公社爆燃钻矛显示 = function(ref:Object, now:Number, shot:Number) {
    var unit:MovieClip = ref.自机;
    var body:MovieClip = unit.刀_引用.机构;
    var rotor:MovieClip = unit.刀_引用.旋组;
    var phase:Number = 1;
    var turn:Number = 1;
    var elapsed:Number;
    var hot:Boolean = ref.magicBuffActive;

    // 提前脱离战技只收起喷口。余热与旋转不依赖战技容器是否仍在播放。
    if (ref.visualStart >= 0 && (unit.状态 != "战技" || now - ref.visualStart >= 32 + ref.visualLate)) {
        ref.visualStart = -1;
    }
    if (shot < 0) ref.visualFifth = now;
    if (hot) {
        var total:Number = ref.magicBuffFrames;
        var age:Number = Math.max(0, Math.floor(now + total - ref.magicBuffEndFrame));
        var heatPose:Number = age < 42 ? Math.max(32, age) : Math.max(42, Math.floor(age * 120 / total));
        phase = 2 + Math.min(119, heatPose);

        // 强化每级加 15 帧。在 64..93 的整周区间插入 30 帧整周，
        // 零头 15 帧并入最后一周，按 8 度步长走 45 帧，不回跳也不硬停。
        var extra:Number = Math.max(0, total - 120);
        var turns:Number = Math.floor(extra / 30) * 30;
        var i:Number = age - 64;
        if (i < 0) {
            turn = 2 + age;
        } else if (i >= 30 + extra) {
            turn = 2 + Math.min(119, age - extra);
        } else if (i < turns || extra == turns) {
            turn = 66 + i % 30;
        } else {
            i -= turns;
            var pair:Number = Math.floor(i / 3);
            turn = (i % 3 == 2) ? 66 + pair * 2 + 1 : 137 + pair * 2 + (i % 3);
        }
    }
    if (hot && ref.visualStart >= 0) {
        // 按实际发射回调跨过 F14、17、20，不能让素材先打出下一喷。
        elapsed = now - ref.visualStart - ref.visualLate;
        if (shot > 0) {
            var due:Number = 13 + (shot - 1) * 3;
            ref.visualLate += elapsed - due;
            elapsed = due;
        } else if (ref.active) {
            elapsed = Math.min(elapsed, 12 + ref.fireIndex * 3);
        }
        phase = 2 + elapsed;
        turn = phase;
    } else if (ref.normalAttackActive) {
        elapsed = now - ref.normalAttackStartFrame;
        if (ref.normalAttackFired) elapsed = 5 + now - ref.visualFifth;
        else elapsed = Math.min(elapsed, 4);
        if (hot) {
            // 五段不重置旋组，不延长热窗。
            if (elapsed >= 4 && elapsed <= 8) phase = 137 + elapsed;
        } else if (elapsed < 15) {
            phase = 122 + elapsed;
            turn = phase;
        }
    }
    if (body != undefined && body._totalframes == 151 && body._currentframe != phase) body.gotoAndStop(phase);
    if (rotor != undefined && rotor._totalframes == 166 && rotor._currentframe != turn) rotor.gotoAndStop(turn);
};

// -------------------------------------------------------
// 公社爆燃钻矛 · 周期（新增：兵器五段单发逻辑）
// -------------------------------------------------------
_root.装备生命周期函数.公社爆燃钻矛周期 = function(ref:Object, param:Object) {
    EquipmentTick.cleanup(ref);

    var target:MovieClip = ref.自机;
    var now:Number = _root.帧计时器.当前帧数;
    var state:String = target.getSmallState();
    var visualShot:Number = 0;

    // —— 维护魔法热伤增益窗口 ——
    if (ref.magicBuffActive && now > ref.magicBuffEndFrame) {
        // 恢复缓存的原始伤害类型（保留插件附加的属性）
        target.兵器伤害类型 = ref.基础伤害类型;
        target.兵器魔法伤害属性 = ref.基础魔法属性;
        if(_root.兵器使用检测(target)) {
            target.伤害类型 = target.兵器伤害类型;
            target.魔法伤害属性 = target.兵器魔法伤害属性;
        }
        ref.magicBuffActive = false;
        if (target.__communeHeatOwner === ref) delete target.__communeHeatOwner;
    }

    var metal:MovieClip = target.刀_引用.金属件;
    metal._visible = ref.magicBuffActive;
    metal._alpha = ref.magicBuffActive ? Math.max(0, Math.min(100, Math.floor((ref.magicBuffEndFrame - now) / ref.magicBuffFrames * 100))) : 0;

    // —— 兵器五段单发逻辑 ——
    if (state == "兵器五段中") {
        // 进入兵器五段状态时初始化
        if (!ref.normalAttackActive) {
            ref.normalAttackActive     = true;
            ref.normalAttackFired      = false;
            ref.normalAttackStartFrame = now;
        }
        
        // 达到发射时机且未发射过
        if (!ref.normalAttackFired && (now - ref.normalAttackStartFrame >= ref.normalAttackFireDelay)) {
            // 复用战技的子弹发射逻辑
            var bp:Object = {};
            var k:String;
            for (k in ref.bullet) bp[k] = ref.bullet[k];

            var dir:Number = (target.方向 == "左") ? -1 : 1;
            var sx:Number = target._x + dir * ref.offsetX;
            var sy:Number = target._y + ref.offsetY;

            if (ref.flucX) sx += _root.随机偏移(ref.flucX);
            if (ref.flucY) sy += _root.随机偏移(ref.flucY);

            bp.shootX = sx;
            bp.shootY = sy;
            bp.shootZ = sy;

            _root.子弹区域shoot传递(bp);

            visualShot = -1;
            ref.normalAttackFired = true;  // 标记已发射，确保只发1发
        }
    } else {
        // 离开兵器五段状态时复位
        if (ref.normalAttackActive) {
            ref.normalAttackActive = false;
            ref.normalAttackFired  = false;
        }
    }

    // —— 战技连发逻辑 ——
    if (!ref.active) {
        _root.装备生命周期函数.公社爆燃钻矛显示(ref, now, visualShot);
        return;
    }

    if (target.状态 != "战技") {
        ref.active    = false;
        ref.fireIndex = 0;
        _root.装备生命周期函数.公社爆燃钻矛显示(ref, now, visualShot);
        return;
    }

    if (now - ref.lastFireFrame >= ref.fireInterval) {
        var bp:Object = {};
        var k:String;
        for (k in ref.bullet) bp[k] = ref.bullet[k];

        var dir:Number = (target.方向 == "左") ? -1 : 1;

        var sx:Number = target._x + dir * (ref.offsetX + ref.stepX * ref.fireIndex);
        var sy:Number = target._y + (ref.offsetY + ref.stepY * ref.fireIndex);

        if (ref.flucX) sx += _root.随机偏移(ref.flucX);
        if (ref.flucY) sy += _root.随机偏移(ref.flucY);

        bp.shootX = sx;
        bp.shootY = sy;
        bp.shootZ = sy;

        _root.子弹区域shoot传递(bp);

        ref.lastFireFrame = now;
        ref.fireIndex++;
        visualShot = ref.fireIndex;

        if (ref.fireIndex >= ref.fireCount) {
            ref.active    = false;
            ref.fireIndex = 0;
        }
    }
    _root.装备生命周期函数.公社爆燃钻矛显示(ref, now, visualShot);
};
