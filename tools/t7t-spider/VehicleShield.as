// 单位独占一层临时盾。耗尽后由载具时钟管理重启，空窗不保留立场标签。
vehicleInit=function(boss:Boolean):Void {
    this.vBoss=boss;
    this.vLockUntil=0;this.vLockReady=0;this.vStasisCount=0;
    this.vCycle=0;this.vClock=0;this.vBreaks=0;this.vLost=0;this.vRest=0;
    this.vQuiet=0;this.vBroken=false;this.vOffline=false;
    this.vTargets=_global.org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
};
vehicleArm=function():Void {
    var hull:MovieClip=this;
    var cycle:Number=++this.vCycle;
    var shieldId:Number=_root.护盾函数.添加临时护盾(this,this.vCapacity,this.vStrength,-1,"载具护盾",{
        onHit:function(layer:Object,amount:Number):Void {
            if(hull.vCycle!=cycle || hull.hp<=0)return;
            hull.vLost+=amount;
        },
        onBreak:function(layer:Object):Void {
            if(hull.vCycle!=cycle || hull.hp<=0 || hull.vOffline)return;
            hull.vBroken=true;hull.vOffline=true;hull.vBreaks++;
            hull.vehicleCue("dz_break.wav",6);
            hull.vRest=hull.vBoss?285:180;hull.vQuiet=0;
        }
    });
    if(!(shieldId>=0))return;
    this.vId=shieldId;this.vOffline=false;
    if(cycle>1)this.vehicleCue("dz_optic.wav",8);
};
// 全局阵营缓存只在缺目标时查询。不在试演/斗兽里假设有主角。
vehicleTarget=function():MovieClip {
    var world:MovieClip=this._parent, t:MovieClip=world[this.攻击目标];
    if(t.hp>0 && t._parent===world && t.是否为敌人!=this.是否为敌人)return t;
    t=this.vTargets.findNearestEnemy(this,2);
    if(t.hp>0 && t._parent===world && t.是否为敌人!=this.是否为敌人){
        this.攻击目标=t._name;
        return t;
    }
    return undefined;
};
vehiclePower=function(seen:Boolean):Void {
    if(this.vClock==0){
        if(!(this.hp满血值>0) || this.shield==undefined)return;
        this.vCapacity=Math.floor(this.hp满血值*(this.vBoss?0.28:0.245));
        this.vStrength=Math.max(1,Math.floor(this.空手攻击力*(this.vBoss?0.42:0.48)));
        this.vehicleArm();
        if(this.vId==undefined)return;
    }
    this.vClock++;
    // 破盾后的普通持续输出也能阻滞回充。驶出画面不会重新获得整面护盾。
    if(this.vOffline){
        if(this.hp<this.vLastHp)this.vQuiet=0;
        else this.vQuiet++;
        if(this.vRest>0 && (seen || this.vBoss))this.vRest--;
        if(this.vRest<=0 && this.vQuiet>=36 && seen)this.vehicleArm();
    }
    this.vLastHp=this.hp;
    // 护盾容量只交给头顶血槽的原生盾槽条显示，仍检查外部驱散。
    if(!this.vOffline && this.shield.getShieldById(this.vId)==null){
        this.vOffline=true;this.vRest=this.vBoss?285:180;this.vQuiet=0;
    }
};

// 只有明确安装载具驱动的单位接受移动锁。破盾已有翻车/散热，禁止再接控制。
vehicleStasis=function():Void {
    if(this.hp<=0 || this.vClock<this.vLockReady || !this.vOffline || this.vBroken ||
       this.shield.getCapacity()>0 || this.motoMode=="slide" || this.motoMode=="down" ||
       this.motoMode=="rise" || this.t7Mode=="散热破绽" || this.motoTrick=="enter")return;
    this.vLockUntil=this.vClock+24;this.vLockReady=this.vClock+150;this.vStasisCount++;
};
