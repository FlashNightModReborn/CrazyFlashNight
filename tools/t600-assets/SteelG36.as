// Frame script for the full steel T600's single G36 attack. Bind coordinates are in man space.
// Its artwork faces left in this space, regardless of the unit's world facing.
stop();

steelPoint = function(from:MovieClip, to:MovieClip, x:Number, y:Number):Object {
    var p:Object = {x:x, y:y};
    from.localToGlobal(p);
    to.globalToLocal(p);
    return p;
};

steelArm = function(upper:MovieClip, lower:MovieClip, palm:MovieClip,
                    sx:Number, sy:Number, ex:Number, ey:Number, wx:Number, wy:Number):MovieClip {
    // ElderBeamSupport fits the two bind-space layers to the moving wrist.
    upper.arm = {_x:sx, _y:sy};
    upper.elbow = {_x:ex, _y:ey};
    upper.palm = {_x:wx, _y:wy};
    palm.core = palm.upper = upper;
    palm.hand = lower;
    return palm;
};

steelPose = function():Void {
    var r:Object = this.steelRig;
    var radians:Number = (r.bindPitch - r.pitch) * Math.PI / 180;
    var c:Number = Math.cos(radians);
    var s:Number = Math.sin(radians);
    var bore:Number = r.pitch * Math.PI / 180;
    var dx:Number = r.pivotX * (1-c) + r.pivotY * s + r.kick * Math.cos(bore);
    var dy:Number = r.pivotY * (1-c) - r.pivotX * s - r.kick * Math.sin(bore);
    var delta:flash.geom.Matrix = new flash.geom.Matrix(c,s,-s,c,dx,dy);
    var gun:flash.geom.Matrix = r.bindGun.clone();
    gun.concat(delta);
    this.枪.transform.matrix = gun;
    this.elderBeamSupport(r.trigger, delta, 1);
    this.elderBeamSupport(r.support, delta, 1);
    this.t600Look(this,r.pitch);
    this.triggerPalm.transform.matrix = delta;
    this.supportPalm.transform.matrix = delta;
};

steelAdvance = function():Void {
    var r:Object = this.steelRig;
    var unit:MovieClip = this._parent;
    var tick:Number = _root.帧计时器.当前帧数;
    if (_root.暂停 || r.at == tick) return;
    r.at = tick;
    var target:MovieClip = _root.gameworld[unit.攻击目标];
    var goal:Number = 0;
    if (target.hp > 0 && target.area != undefined && Math.abs(target.Z轴坐标-unit.Z轴坐标) < unit.y轴攻击范围) {
        var bounds:Object = target.area.getBounds(this);
        var forward:Number = r.pivotX - (bounds.xMin + bounds.xMax) * 0.5;
        var down:Number = (bounds.yMin + bounds.yMax) * 0.5 - r.pivotY;
        var range:Number = Math.sqrt(forward*forward + down*down);
        if (forward > 0 && range > Math.abs(r.boreOffset)) {
            // The bore is offset from the pivot between the wrists. Keep that offset as the gun turns.
            goal = (Math.atan2(down,forward) - Math.asin(r.boreOffset/range)) * 180 / Math.PI;
        }
    }
    this.t600StepPitch(r, goal, r.age);
    var spent:Number = unit.长枪.value.shot;
    r.kick = spent > r.spent ? 1.45 : r.kick * 0.55;
    r.spent = spent;
    this.steelPose();
};

steelFinishAim = function():Void {
    var r:Object = this.steelRig;
    if (r.muzzle._parent != undefined) {
        r.muzzle._x = r.originalX;
        r.muzzle._y = r.originalY;
    }
    delete this.prepareStandardShotPose;
    delete this.onEnterFrame;
    if (this.子弹属性 != undefined) {
        delete this.子弹属性.fixedRotation;
        delete this.子弹属性.固定枪口方向;
        this.子弹属性.角度偏移 = 0;
    }
    delete this.steelRig;
};

steelReady = function():Void {
    if (_root.暂停) return;
    var unit:MovieClip = this._parent;
    var gun:MovieClip = this.枪.枪.装扮;
    var tip:MovieClip = gun.枪口位置;
    var attached:Boolean = tip != undefined && unit.长枪_引用 === gun;
    if (!unit.长枪.name || (++this.steelWait > 15 && !attached)) {
        this.枪.transform.matrix = this.steelBind;
        this.steelBypass = true;
        delete this.onEnterFrame;
        this.gotoAndPlay(2);
        return;
    }
    if (!attached) return;
    this.枪.transform.matrix = this.steelBind;
    var r:Object = this.steelRig = {};
    r.weapon = unit.长枪.name;
    r.muzzle = tip;
    r.originalX = tip._x;
    r.originalY = tip._y;
    this.t600SetMuzzle(tip, this.t600MuzzleExits[r.weapon]);
    r.trigger = this.steelArm(this.triggerUpper,this.triggerLower,this.triggerPalm,91.5,34.5,95.9,64.3,74.4,73.2);
    r.support = this.steelArm(this.supportUpper,this.supportLower,this.supportPalm,59.8,36.4,67.1,65.8,46.1,73.0);
    r.pivotX = 60.25;
    r.pivotY = 73.1;
    var mouth:Object = this.steelPoint(tip,this,0,0);
    var front:Object = this.steelPoint(gun,this,tip._x+256,tip._y);
    var bore:Number = Math.atan2(front.y-mouth.y, mouth.x-front.x);
    r.bindPitch = bore * 180 / Math.PI;
    r.boreOffset = Math.cos(bore)*(mouth.y-r.pivotY) - Math.sin(bore)*(r.pivotX-mouth.x);
    r.bindGun = this.枪.transform.matrix;
    r.age = r.pitch = r.speed = r.kick = 0;
    r.spent = unit.长枪.value.shot;
    r.at = _root.帧计时器.当前帧数;
    this.steelPose();
    this.prepareStandardShotPose = function(label:String):Void {
        this.steelAdvance();
        var dressed:MovieClip = this.枪.枪.装扮;
        var muzzle:MovieClip = dressed.枪口位置;
        if (muzzle == undefined || dressed !== this._parent.长枪_引用) return;
        var world:MovieClip = _root.gameworld;
        var p:Object = this.steelPoint(muzzle,world,0,0);
        var q:Object = this.steelPoint(dressed,world,muzzle._x+256,muzzle._y);
        var angle:Number = Math.atan2(q.y-p.y,q.x-p.x)*180/Math.PI;
        var props:Object = this.子弹属性;
        props.fixedRotation = angle;
        props.角度偏移 = this.elderBeamWrap(angle - (this._parent._xscale < 0 ? 180 : 0));
        props.固定枪口方向 = true;
    };
    this.射击许可标签 = this;
    unit.长枪射击 = _global.org.flashNight.arki.unit.Action.Shoot.WeaponFireCore.LONG_GUN_SHOOT;
    _global.org.flashNight.arki.unit.Action.Shoot.ShootInitCore.initLongGun(this,unit);
    unit.上行 = unit.下行 = false;
    unit.动作A = true;
    this.onEnterFrame = function():Void {
        if (_root.暂停) return;
        var unit:MovieClip = this._parent;
        var r:Object = this.steelRig;
        var target:MovieClip = _root.gameworld[unit.攻击目标];
        r.age++;
        if (unit.长枪.name != r.weapon || !(target.hp > 0) || r.age >= 90
                || (target._x-unit._x)*(unit.方向 == "左" ? -1 : 1) <= 0
                || Math.abs(target.Z轴坐标-unit.Z轴坐标) >= unit.y轴攻击范围) {
            unit.动作A = false;
            this.steelFinishAim();
            unit.动画完毕();
            return;
        }
        if (unit.长枪.value.shot >= unit.长枪弹匣容量) {
            unit.动作A = false;
            this.开始换弹();
            if (this._currentframe == 38) this.枪.transform.matrix = this.reloadGuide.transform.matrix;
            return;
        }
        this.steelAdvance();
    };
    this.开始射击();
};

steelBind = this.reloadGuide.transform.matrix;
steelWait = 0;
this.onEnterFrame = this.steelReady;
