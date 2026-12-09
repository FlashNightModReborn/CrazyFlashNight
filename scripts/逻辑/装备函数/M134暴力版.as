_root.装备生命周期函数.M134暴力版初始化 = function(反射对象, 参数对象)
{
	if (!反射对象.是否为主角)
	{
		var 自机 = 反射对象.自机;
		反射对象.允许自动抡枪 = !(自机.装备能力 && 自机.装备能力.自动抡枪 === false);
		反射对象.间隔 = 参数对象.interval ? 参数对象.interval : 5000;
    	反射对象.标签 = 参数对象.label ? 参数对象.label :"自动抡枪";
		反射对象.X轴 = 参数对象.x_range ? 参数对象.x_range : 180;
		反射对象.Z轴 = 参数对象.z_range ? 参数对象.z_range : 50;
		反射对象.自动抡枪 = function()
		{
			if (反射对象.装备类型 == "长枪" && 自机.攻击模式 === "长枪" && !自机.倒地 && 自机.状态 != "击倒" && 自机.状态 != "技能")
			{
				var 敌方目标 = _root.gameworld[自机.攻击目标];
				var 距离X:Number = Math.abs(自机._x - 敌方目标._x);
				var 距离Z:Number = Math.abs(自机.Z轴坐标 - 敌方目标.Z轴坐标);

				if (距离X < 反射对象.X轴 && 距离Z < 反射对象.Z轴)
				{
					_root.技能路由.技能标签跳转_旧(自机, "抡枪");
				}
			}
		};
	}

};

_root.装备生命周期函数.M134暴力版周期 = function(反射对象, 参数对象)
{
	EquipmentTick.cleanup(反射对象);
	
	if (!反射对象.是否为主角 && 反射对象.允许自动抡枪)
	{
		_root.更新并执行时间间隔动作(反射对象,反射对象.标签,反射对象.自动抡枪,反射对象.间隔,true,反射对象);
	}

	var target:MovieClip = 反射对象.自机;
	var gun:MovieClip = target[反射对象.装备类型 + "_引用"];
	var laser:MovieClip = gun ? gun.激光模组 : null;

	if (laser) laser._visible = EquipmentFireIntent.isHeld(target, 反射对象.装备类型);
};
