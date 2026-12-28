// 1. 核心框架组件 (按包层级排序)
// 属性定义优先
// 碰撞组件
// 初始化组件
// 生命周期管理
// 移动逻辑
// 弹壳组件
// 类型定义
// 工具类
// 队列处理器
// 2. 子弹工厂（具体类单独导入）

// 3. 其他组件（按功能分类）
// 碰撞系统
// 伤害计算
// 特效组件
// 状态系统

// 4. 单位组件
// 目标缓存

// 5. 辅助模块（按字母顺序）
// 代理模式实现
// 对象管理
// 排序算法
// 事件系统
// 工具方法

 
DamageManagerFactory.init();
BulletInitializer.initializeAttributes();

//重写子弹生成逻辑

//加入新参数水平击退速度和垂直击退速度。未填写的话默认分别为10和5（和子弹区域shoot一致），最大击退速度可以调节下方常数（目前为33）。
//额外添加了命中率,固伤,百分比伤害，血量上限击溃，防御粉碎，命中率未输入则寻找发射者的命中，固伤与百分比未输入默认为0


_root.子弹区域shoot = function(声音, 霰弹值, 子弹散射度, 发射效果, 子弹种类, 子弹威力, 子弹速度, Z轴攻击范围, 击中地图效果, 发射者, shootX, shootY, shootZ, 预留参数, 击倒率, 击中后子弹的效果, 水平击退速度, 垂直击退速度, 命中率, 固伤, 百分比伤害, 血量上限击溃, 防御粉碎, 区域定位area, 吸血, 毒, 最小霰弹值, 不硬直, 伤害类型, 魔法伤害属性, 速度X, 速度Y, ZY比例, 斩杀, 暴击, 水平击退反向, 角度偏移)
{
	var 子弹属性 = {
		声音:声音,
		霰弹值:霰弹值,
		子弹散射度:子弹散射度,
		发射效果:发射效果,
		子弹种类:子弹种类,
		子弹威力:子弹威力,
		子弹速度:子弹速度,
		Z轴攻击范围:Z轴攻击范围,
		击中地图效果:击中地图效果,
		发射者:发射者,
		shootX:shootX,
		shootY:shootY,
		shootZ:shootZ,
		击倒率:击倒率,
		击中后子弹的效果:击中后子弹的效果,
		水平击退速度:水平击退速度,
		垂直击退速度:垂直击退速度,
		命中率:命中率,
		固伤:固伤,
		百分比伤害:百分比伤害,
		血量上限击溃:血量上限击溃,
		防御粉碎:防御粉碎,
		区域定位area:区域定位area,
		吸血:吸血,
		毒:毒,
		最小霰弹值:最小霰弹值,
		不硬直:不硬直,
		伤害类型:伤害类型,
		魔法伤害属性:魔法伤害属性,
		速度X:速度X,
		速度Y:速度Y,
		ZY比例:ZY比例,
		斩杀:斩杀,
		暴击:暴击,
		水平击退反向:水平击退反向,
		角度偏移:角度偏移
	};


	_root.子弹区域shoot传递(子弹属性);
}

var _hiddenWeaponRelayMap:Object = {};
_hiddenWeaponRelayMap["十字螺旋手里剑中转"] = "十字螺旋手里剑";
_hiddenWeaponRelayMap["鎏金雀翎中转"] = "鎏金雀翎";
_hiddenWeaponRelayMap["寒铁镖中转"] = "寒铁镖";
_hiddenWeaponRelayMap["翼炎钉针中转"] = "翼炎钉针";

_root.子弹区域shoot传递 = function(Obj, shotReceipt:Object){
    //暂停判定
    if (_root.暂停 || isNaN(Obj.子弹威力)) return;

    var _hwKind:String = _hiddenWeaponRelayMap[Obj.子弹种类];
    if (_hwKind != undefined) {
        Obj = org.flashNight.arki.bullet.BulletComponent.Lifecycle.HiddenWeaponEmitter.buildBulletProps(Obj, _hwKind);
        if (Obj == null || isNaN(Obj.子弹威力)) return;
    }

    var gameWorld:MovieClip = _root.gameworld;
    var shooter:MovieClip = gameWorld[Obj.发射者];
    if (typeof org.flashNight.arki.unit.Action.Skill.BladeCombo.beforeShoot == "function") {
        Obj = org.flashNight.arki.unit.Action.Skill.BladeCombo.beforeShoot(Obj, shooter);
        if (Obj == null) return;
    }
    if (shooter.__dogForm == "zombie")
        org.flashNight.arki.unit.UnitAI.Custom.DogBehavior.decorateBullet(shooter,Obj);
    if(shooter.__cf6ExternalRecord != null)
        org.flashNight.arki.scene.Cf6SoldierSignals.decorate(shooter,Obj);

    // 计算射击角度
    var shootingAngle:Number = ShootingAngleCalculator.calculate(Obj, shooter);

    // 1-6. 子弹数据初始化（6 步，setDefaults / initializeBulletProperties /
    //      setTypeFlags / setFlagDependentDefaults / inheritShooterAttributes /
    //      calculateKnockback）已抽取为 BulletFactory.prepareBulletData，与
    //      "可结算子弹"（injectHit 旁路 / 未来 C# 注入）共享同一序列，杜绝复制漂移。
    //      注意：纳米毒性（有 shooter.淬毒 -= 副作用）不在其中，仍由
    //      createBulletInstance 按"每发实际子弹一次"执行，避免双扣。
    BulletFactory.prepareBulletData(Obj, shooter);

    // 创建子弹
    var bulletInstance = BulletFactory.createBullet(Obj, shooter, shootingAngle, shotReceipt);
    // _root.服务器.发布服务器消息(ObjectUtil.stringify(bulletInstance));

    // 创建发射效果和音效
    var shootX:Number = Obj.shootX;
    var shootY:Number = Obj.shootY;
    var xscale:Number = shooter._xscale;
    var flashAngle:Number = isFinite(Obj.__tacticalMuzzle) ? Obj.__tacticalMuzzle : Obj.角度偏移;
    var artTip:Object = Obj.发射效果 !== "" && shooter.man.__gunPoseToken != null
        ? ShellSystem.flashPoint(shooter,Obj,shotReceipt) : null;
    if (_root._agentHarnessActive && shooter.man.__gunPoseToken != null)
        ShellSystem.observeBore(shooter,Obj,shotReceipt,bulletInstance,artTip,shootingAngle);
    var flashX:Number = artTip == null ? shootX : artTip.x;
    var flashY:Number = artTip == null ? shootY : artTip.y;
    if (Obj.发射效果 !== "" && !org.flashNight.arki.render.CombatFxBridge.tryMuzzle(Obj.发射效果, flashX, flashY, xscale, flashAngle)) {
        var effect:MovieClip = EffectSystem.Effect(Obj.发射效果, flashX, flashY, xscale);
        if(effect) effect._rotation = flashAngle;
    }
    ShellSystem.launchShell(bulletInstance, shootX, shootY, xscale, false, shooter, Obj, shotReceipt);
    // 连发采样的间隙显式传空串，不向音频桥登记空 ID。
    if (Obj.声音 !== "") _root.soundEffectManager.playSound(Obj.声音);

    return bulletInstance;
};


BulletQueueProcessor.initialize(); // 初始化队列，并且注册全局事件

EventBus.getInstance().subscribe("frameEnd", function():Void {
    BulletQueueProcessor.processQueue();
}, this);

EventBus.getInstance().subscribe("SceneChanged", function():Void {
	BulletQueueProcessor.reset();
}, this);

_root.子弹区域shoot表演 = _root.子弹区域shoot;


// 初始化函数

_root.子弹属性初始化 = function(子弹元件:MovieClip,子弹种类:String,发射者:MovieClip){
	var myPoint = {x:子弹元件._x,y:子弹元件._y};
	子弹元件._parent.localToGlobal(myPoint);
	var 转换中间y = myPoint.y;
	_root.gameworld.globalToLocal(myPoint);
	shootX = myPoint.x;
	shootY = myPoint.y;
	if(!发射者){
		发射者 = 子弹元件._parent._parent;
	}
	var 子弹属性 = {
		声音:"",
		霰弹值:1,
		子弹散射度:1,
		发射效果:"",
		子弹种类:子弹种类 == undefined ? "普通子弹" : 子弹种类,
		子弹威力:10,
		子弹速度:10,
		Z轴攻击范围:10,
		击中地图效果:"火花",
		发射者:发射者._name,
		shootX:shootX,
		shootY:shootY,
		转换中间y:转换中间y,
		shootZ:发射者.Z轴坐标,
		击倒率:10,
		击中后子弹的效果:"",
		水平击退速度:NaN,
		垂直击退速度:NaN,
		命中率:NaN,
		固伤:NaN,
		百分比伤害:NaN,
		血量上限击溃:NaN,
		防御粉碎:NaN,
		吸血:NaN,
		毒:NaN,
		最小霰弹值:1,
		不硬直:false,
		区域定位area:undefined,
		伤害类型:undefined,
		魔法伤害属性:undefined,
		速度X:undefined,
		速度Y:undefined,
		ZY比例:undefined,
		斩杀:undefined,
		暴击:undefined,
		水平击退反向:false,
		角度偏移:0
	}
    // Only a hitbox directly authored under the sampled action can carry its provenance.
    if (子弹元件._parent.motionEvidence != undefined && 发射者.man === 子弹元件._parent)
        子弹属性.motionEvidence = 子弹元件._parent.motionEvidence;
	if(子弹元件.__cf6DamageMember != null)
		org.flashNight.arki.scene.Cf6DamageGroups.inherit(子弹元件,子弹属性);
	return 子弹属性;
}

if (_root.子弹系统 == undefined) {
    _root.子弹系统 = {};
}
_root.子弹系统.发射暗器 = function(relayClip:MovieClip, weaponKind:String) {
    return org.flashNight.arki.bullet.BulletComponent.Lifecycle.HiddenWeaponEmitter.emit(relayClip, weaponKind);
};

/*使用示例：

	子弹属性 = _root.子弹属性初始化(this);
	
	//以下部分只需要更改需要更改的属性,其余部分可注释掉
	子弹属性.声音 = "";
	子弹属性.霰弹值 = 1;
	子弹属性.子弹散射度 = 1;
	子弹属性.子弹种类 = "普通子弹";
	子弹属性.子弹威力 = 10;
	子弹属性.子弹速度 = 10;
	子弹属性.Z轴攻击范围 = 10.
	子弹属性.击倒率 = 10;
	子弹属性.水平击退速度 = NaN;
	子弹属性.垂直击退速度 = NaN;
	
	//非常用
	子弹属性.发射效果 = "";
	子弹属性.击中地图效果 = "火花".
	子弹属性.击中后子弹的效果 = "".
	子弹属性.命中率 = NaN.
	子弹属性.固伤 = NaN;
	子弹属性.百分比伤害 = NaN;
	子弹属性.血量上限击溃 = NaN;
	子弹属性.防御粉碎 = NaN;
	子弹属性.区域定位area = undefinded;
	
	//已初始化内容，通常不需要重复赋值，可注释掉
	子弹属性.发射者 = 子弹属性.发射者.
	子弹属性.shootX = 子弹属性.shootX;
	子弹属性.shootY = 子弹属性.shootY;
	子弹属性.shootZ = 子弹属性.shootZ;
	
	_root.子弹区域shoot传递(子弹属性);


*/
