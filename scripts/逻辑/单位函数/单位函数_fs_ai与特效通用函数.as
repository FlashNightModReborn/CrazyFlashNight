
_root.获得随机坐标偏离 = function(target:Object, offset:Number)
{
	var xOffset:Number = (_root.basic_random() - 0.5) * 2 * offset;
	var yOffset:Number = (_root.basic_random() - 0.5) * 2 * offset;
	return {x:target._x + xOffset, y:target._y + yOffset};
};


_root.寻找攻击目标基础函数 = function(target:Object) 
{
   	if (target.攻击目标 == "无" or _root.gameworld[target.攻击目标].hp <= 0) 
	{
        var enemy:Object = TargetCacheManager.findNearestEnemy(target, 30);
        if (enemy) {
            target.dispatcher.publish("aggroSet", target, enemy);
        } else {
            target.dispatcher.publish("aggroClear", target);
        }
    }
};

// 范围索敌（多目标齐射用）：按 X 轴范围 + 纵深门槛，取相对观察者的敌对单位，最多 上限 个。
// 返回 _name 数组（内部已复制），调用方可安全持有；XFL 时间轴脚本只能访问 _root 方法，
// 不能直接引用 TargetCacheManager 类，所以这里做一层桥接。
_root.范围内敌人列表 = function(观察者:Object, 范围X:Number, 范围Z:Number, 上限:Number)
{
	var 结果:Array = [];
	if (观察者 == undefined) { return 结果; }
	if (typeof TargetCacheManager == "undefined") { return 结果; }
	if (!(范围X > 0)) { 范围X = 450; }
	if (!(范围Z > 0)) { 范围Z = 300; }
	if (!(上限 > 0)) { 上限 = 5; }

	// findEnemiesInRange 返回的是复用数组，必须在本调用栈内消费完毕
	var 候选:Array = TargetCacheManager.findEnemiesInRange(观察者, 5, 范围X, 范围X);
	if (候选 == undefined) { return 结果; }

	var 参照Z:Number = (观察者.Z轴坐标 == undefined) ? 观察者._y : 观察者.Z轴坐标;
	var 数量:Number = 候选.length;
	for (var i:Number = 0; i < 数量; i++)
	{
		var 单位:Object = 候选[i];
		if (单位 == undefined or 单位 == 观察者) { continue; }
		// 死亡或已移除：!(hp > 0) 同时覆盖 undefined / NaN / <= 0
		if (!(单位.hp > 0)) { continue; }
		var 单位Z:Number = (单位.Z轴坐标 == undefined) ? 单位._y : 单位.Z轴坐标;
		if (Math.abs(参照Z - 单位Z) > 范围Z) { continue; }
		结果.push(单位._name);
		if (结果.length >= 上限) { break; }
	}
	return 结果;
};
