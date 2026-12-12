// 行走按 10 帧 52 像素配步。沿用等级插值和增减速，跑步保留模板原速。
// 在 StaticInitializer 缓存奔跑倍率之前设置，只在初始化时执行。
根据等级初始数值 = function(level:Number):Void {
    _root.敌人函数.根据等级初始数值.call(this, level);
    var pace:Number = 5.2 / 7;
    this.行走X速度 *= pace;
    this.基本速度 = this.行走X速度;
    if (this.wingsOriginalRunMultiplier == undefined) {
        this.wingsOriginalRunMultiplier = this.奔跑速度倍率;
    }
    this.奔跑速度倍率 = this.wingsOriginalRunMultiplier / pace;
};
