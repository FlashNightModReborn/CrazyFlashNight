_root.主角函数.装载生命周期函数 = function(生命周期信息, 装备类型) 
{
    //_root.服务器.发布服务器消息(_root.格式化对象为字符串(生命周期信息));
    if(!生命周期信息) return;
    if(!this.生命周期函数列表) this.生命周期函数列表 = [];

    var 是否为主角 = this._name === _root.控制目标
    var 装备名称 = this[装备类型].name;
    var 装备种类 = this[装备类型 + "数据"].use;
    var 枪械生命周期:Boolean = (装备种类 == "长枪" || 装备种类 == "手枪")
        && org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentFireIntent.isGunSlot(装备类型);
    var 战技种类 = _root.主角函数.获取装备主动战技种类(装备类型, 装备种类);
    var 威力基数;
    var 当前枪械属性 = this[装备类型 + "属性"];

    switch(装备种类){
        case "刀": 
            威力基数 = this.刀属性.power;
            break;

        case "长枪": 
            威力基数 = 当前枪械属性.power != undefined ? 当前枪械属性.power
                : (this.长枪属性.power != undefined ? this.长枪属性.power : this.空手攻击力);
            break;

        case "手枪":
            威力基数 = 当前枪械属性 && 当前枪械属性.power != undefined ? 当前枪械属性.power : this.空手攻击力;
            break;

        case "手部装备":
        default:
            威力基数 = this.空手攻击力;
            break;
    }

    for(var each in 生命周期信息)
    {
        if(each.indexOf("attr") != -1)
        {
            var attributes = 生命周期信息[each];
            var init = attributes.init;      //初始化函数
            var cycle = attributes.cycle;    //周期函数
            var skill = attributes.skill;    //兼容主动战技
            var bullet = attributes.bullet;  //自动配置子弹 
            var data = attributes.data;      //自动配置备用武器数据
            var setGate = attributes.setGate;
            var isGated:Boolean = setGate != undefined;
            var setId:String = "";
            var effectId:String = "";
            var componentId:String = "";
            var initRoutineName:String = init ? String(init.initRoutines || "") : "";
            var cycleRoutineName:String = cycle ? String(cycle.cycleRoutines || "") : "";

            if(isGated)
            {
                setId = String(this[装备类型 + "数据"].setId || "");
                effectId = String(setGate.effectId || "");
                componentId = String(setGate.componentId || "");
                if(!org.flashNight.arki.unit.UnitComponent.Initializer.SetEffectController.isGateActive(
                    this, setId, effectId, 装备类型, componentId)) continue;
            }

            var 标签名 = isGated
                ? "set:" + setId + ":" + effectId + ":" + 装备类型 + ":" + componentId
                : 装备名称 + "_" + 装备类型 +  "_" + cycleRoutineName + each; // init-only 生命周期也生成确定标签

            var 反射对象 = {属性投影身体:this.__playerStatBody,标签名:标签名,
                           初始化函数:initRoutineName,
                           初始化参数:init ? init.initParam : undefined,
                           生命周期函数:cycleRoutineName,
                           生命周期参数:cycle ? cycle.cycleParam : undefined,
                           装备类型:装备类型, 
                           装备名称:装备名称,
                           inputItem:this[装备类型],
                           inputPressFloor:_root.GameInput.pressSerial,
                           来源插件:attributes.__modName,
                           装备种类:装备种类, 
                           是否为主角:是否为主角,
                           生命周期函数列表:this.生命周期函数列表,
                           版本号:this.version,
                           自机:this}

            if(isGated && !org.flashNight.arki.unit.UnitComponent.Initializer.SetEffectController.bindRef(
                this, 反射对象, setId, effectId, 装备类型, componentId)) continue;

            if(skill)
            {
                if(战技种类 && !this.主动战技[战技种类] && !(装备种类 == "长枪" && this[装备类型 + "数据"].subweapon))
                {
                    var 旧战技:Object = this.主动战技[战技种类];
                    this.装载主动战技(skill,战技种类,装备名称);
                    if(isGated)
                    {
                        org.flashNight.arki.unit.UnitComponent.Initializer.SetEffectController.registerSkillRestore(
                            反射对象, this, 战技种类, 旧战技);
                    }

                    if(是否为主角)
                    {
                        _root.玩家信息界面.玩家必要信息界面.战技栏.战技栏图标刷新();
                    }
                }
            }
            
            if(bullet)
            {       
                反射对象.子弹配置 = {};
                //_root.服务器.发布服务器消息("装载子弹配置 " + _root.常用工具函数.对象转JSON(bullet, true));

                for(var b in bullet)
                {
                    反射对象.子弹配置[b] = _root.子弹属性初始化(null, null, this);
                    var 子弹属性 = 反射对象.子弹配置[b];
                    var 子弹参数对象 = bullet[b];
                    var 子弹威力 = 子弹参数对象.power;
                    if(子弹威力 == undefined || String(子弹威力) == "") 子弹威力 = 威力基数;
                    var 子弹威力文本:String = String(子弹威力);
                    var 威力百分比 = Number(子弹威力文本.split("%")[0]);

                    子弹属性.声音 = 子弹参数对象.sound != undefined ? 子弹参数对象.sound : "";
                    子弹属性.霰弹值 = 子弹参数对象.split != undefined ? 子弹参数对象.split : 1;
                    子弹属性.子弹散射度 = 子弹参数对象.diffusion != undefined ? 子弹参数对象.diffusion : 5;
                    子弹属性.子弹种类 = 子弹参数对象.bullet != undefined ? 子弹参数对象.bullet : "诛神雷电";
                    子弹属性.发射效果 = 子弹参数对象.muzzle != undefined ? 子弹参数对象.muzzle : "";
                    子弹属性.子弹速度 = 子弹参数对象.velocity != undefined ? 子弹参数对象.velocity : 6;
                    子弹属性.击中后子弹的效果 = 子弹参数对象.bullethit != undefined ? 子弹参数对象.bullethit : "";
                    子弹属性.Z轴攻击范围 = 子弹参数对象.range != undefined ? 子弹参数对象.range : 300;
                    子弹属性.击倒率 = 子弹参数对象.impact != undefined ? 子弹参数对象.impact : 1;
                    子弹属性.水平击退速度 = 子弹参数对象.knockback != undefined ? 子弹参数对象.knockback : 10;
                    子弹属性.子弹威力 = (子弹威力文本.indexOf("%") === 子弹威力文本.length - 1 && 威力百分比 > 0)
                        ? (威力百分比 / 100 * 威力基数) : Number(子弹威力);
                    // 伤害类型和魔法属性
                    if (子弹参数对象.damagetype != undefined) 子弹属性.伤害类型 = 子弹参数对象.damagetype;
                    // magictype: 支持显式设置为null/undefined（空字符串或"null"/"undefined"视为无属性）
                    if (子弹参数对象.magictype != undefined) {
                        var mt:String = 子弹参数对象.magictype;
                        子弹属性.魔法伤害属性 = (mt == "" || mt == "null" || mt == "undefined") ? undefined : mt;
                    }
                }

                //_root.服务器.发布服务器消息("装载配置完成 " + _root.常用工具函数.对象转JSON(反射对象.子弹配置, true));
            }


            if(data)
            {       
                反射对象.data = data;
            }

            if (枪械生命周期 && !isGated) {
                org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.begin(反射对象);
            }

            var initResult;
            var initFunc:Function;
            if(init)
            {
                initFunc = _root.装备生命周期函数[init.initRoutines];
                if(initFunc)
                {
                    initResult = initFunc(反射对象, init.initParam || {});// 额外传入标签名，用于模拟反射
                }
            }

            var cycleFunc:Function = cycle ? _root.装备生命周期函数[cycle.cycleRoutines] : null;
            if(isGated)
            {
                if(!initFunc)
                {
                    org.flashNight.arki.unit.UnitComponent.Initializer.SetEffectController.failRef(
                        反射对象, "missing component init: " + componentId);
                    continue;
                }
                org.flashNight.arki.unit.UnitComponent.Initializer.SetEffectController.registerComponent(
                    反射对象, String(initResult), cycleFunc);
                continue;
            }
            
            if (反射对象.gunBinding != null) {
                if (cycleFunc != null) org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.startCycle(反射对象, cycleFunc);
                continue;
            }

            if(cycle)
            {
                if(cycleFunc)
                {
                    var 任务ID = _root.帧计时器.taskManager.addLifecycleTask(
                        this,
                        标签名,
                        cycleFunc,
                        0,
                        [反射对象, 反射对象.生命周期参数 || {}]
                    );
                    反射对象.生命周期任务ID = 任务ID;
                    反射对象.标签名 = 标签名;  // [FIX v1.6] 保存标签名供移除时使用

                    // [FIX v1.6] 使用 removeLifecycleTask API 替代直接 removeTask
                    // 优点：1. 同时清理 taskLabel，避免幽灵 ID
                    //       2. 不依赖 taskID，通过 obj + labelName 定位
                    //       3. 与 addLifecycleTask 的 unload 回调不冲突（双重删除安全）
                    var 自机引用 = this;
                    var 卸载对象 = {动作:function(额外参数){
                                         _root.帧计时器.移除生命周期任务(额外参数.自机, 额外参数.标签名);
                                         //_root.服务器.发布服务器消息("卸载 " + cycle.cycleRoutines);
                                   },
                                   额外参数:{自机:自机引用, 标签名:标签名}};

                    this.生命周期函数列表.push(卸载对象);
                }

            }
        }
    }
};



_root.装备生命周期函数 = {};

_root.装备生命周期函数.移除周期函数 = function(反射对象)
{
    if (反射对象.gunBinding != null) {
        org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.stopCycle(反射对象.gunBinding);
        return;
    }
    _root.帧计时器.移除生命周期任务(反射对象.自机, 反射对象.标签名);
};

_root.装备生命周期函数.移除周期函数.toString = function(){return "_root.装备生命周期函数.移除周期函数";}

_root.装备生命周期函数.移除非主角周期函数 = function(反射对象)
{
    if(反射对象.是否为主角) return false;//主角不移除
    _root.装备生命周期函数.移除周期函数(反射对象);
    return true;//移除成功
};

_root.装备生命周期函数.移除非主角周期函数.toString = function(){return "_root.装备生命周期函数.移除非主角周期函数";}

_root.装备生命周期函数.移除异常周期函数 = function(反射对象)
{
    // 枪械周期经 GunLifecycleBinding.runCycle 检查归属后执行。
    if (反射对象.gunBinding != null) return;

    /*
    if((反射对象.是否为主角 ? _root[反射对象.装备类型] : 反射对象.自机[反射对象.装备类型]) !== 反射对象.装备名称)
    {
        _root.装备生命周期函数.移除周期函数(反射对象);
    }
    */

    //_root.发布消息(反射对象.是否为主角, 反射对象.版本号, 反射对象.自机.version);

    if(反射对象.是否为主角) {
        if(反射对象.版本号 !== 反射对象.自机.version) {
             _root.发布消息("版本号不一致，卸载 " + 反射对象.生命周期任务ID + " " + 反射对象.标签名 + " " + 反射对象.自机.任务标识[反射对象.标签名]);
             _root.发布消息("原版本号: " + 反射对象.版本号 + " 现版本号: " + 反射对象.自机.version);
            _root.装备生命周期函数.移除周期函数(反射对象);
        }
    }
    else
    {
        if(反射对象.自机[反射对象.装备类型].name !== 反射对象.装备名称) {
            _root.装备生命周期函数.移除周期函数(反射对象);
        }
    }
}; //判断是否存在异常的周期函数，如未在重初始化时移除

_root.装备生命周期函数.移除异常周期函数.toString = function(){return "_root.装备生命周期函数.移除异常周期函数";}

_root.装备生命周期函数.解析刀口 = function(反射对象, 参数对象)
{   
    if(参数对象.position)
    {
        if(isNaN(Number(参数对象.position)))
        {
            switch(参数对象.position)
            {
                case "自机":
                default:
                    反射对象.获得刀口 = function(反射对象)
                    {
                        return 反射对象.自机.man;
                    }
            }
        }
        else
        {
            反射对象.刀口位置 = "刀口位置" + 参数对象.position;
            反射对象.获得刀口 = function(反射对象)
            {
                return 反射对象.自机.刀_引用[反射对象.刀口位置];
            }
        }
    }
    else
    {
        反射对象.获得刀口 = function(反射对象)
        {
            return 反射对象.自机.man;
        }
    }
}//用于处理刀口位置参数，position为数字时使用刀口，非数字时使用自机，后续可扩展其他参数

_root.装备生命周期函数.解析刀口.toString = function(){return "_root.装备生命周期函数.解析刀口";}

_root.装备生命周期函数.获得身高修正比 = function(反射对象)
{
    var 身高修正比 = 反射对象.自机.身高 / 175;
    反射对象.身高修正比 = 身高修正比;
    return 身高修正比;
}

_root.装备生命周期函数.获得身高修正比.toString = function(){return "_root.装备生命周期函数.获得身高修正比";}

// 全局参数已迁移至 item.value 持久化，不再需要

_root.主角函数.完成生命周期函数装载 = function()
{
    org.flashNight.arki.unit.UnitComponent.Initializer.SetEffectController.finalize(this);
}; //用于套装检测

_root.主角函数.完成生命周期函数装载.toString = function(){return "_root.主角函数.完成生命周期函数装载";}

