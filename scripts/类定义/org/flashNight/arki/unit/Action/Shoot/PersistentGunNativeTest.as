import org.flashNight.arki.unit.Action.Shoot.*;
import org.flashNight.arki.unit.UnitComponent.Routing.*;
import org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager;
import org.flashNight.neur.Event.EventDispatcher;

/**
 * Native placement test, using Cf6ActorAppearanceNativeHost's real shared imports.
 * Actor/skin/frame/matrix objects are native. Initialization and reload commits
 * below are sentinels: this does NOT claim full ammo/cadence/gameplay acceptance.
 * No real save slot, inventory mutation, firing, network input or SWF write.
 */
class org.flashNight.arki.unit.Action.Shoot.PersistentGunNativeTest {
    private static var saved:Object;
    private static var world:MovieClip;
    private static var driver:MovieClip;
    private static var hero:MovieClip;
    private static var cases:Array;
    private static var current:Object;
    private static var index:Number;
    private static var age:Number;
    private static var stage:String;
    private static var passed:Number;
    private static var failed:Number;
    private static var done:Boolean;
    private static var callback:Function;
    private static var token:Object;
    private static var body:MovieClip;
    private static var reference:MovieClip;
    private static var oldUnload:Function;
    private static var commits:Number;
    private static var finishes:Number;

    private static function noop():Void {}
    private static function check(ok:Boolean,label:String):Void {
        if (ok) passed++;else {failed++;trace("[FAIL] CFN107 persistent: "+label);}
    }
    private static function finite(value:Number):Boolean {return (value-value)==0;}
    public static function bindSentinels(man:MovieClip):Void {
        man.开始射击=noop;man.主手开始射击=noop;man.副手开始射击=noop;man.开始换弹=noop;
        man.射击许可标签=true;man.换弹标签=false;
        man.换弹匣=function():Void {org.flashNight.arki.unit.Action.Shoot.PersistentGunNativeTest.commitSentinel();};
        man.主手换弹匣=man.副手换弹匣=man.换弹匣;
        man.结束换弹=function():Void {
            org.flashNight.arki.unit.Action.Shoot.PersistentGunNativeTest.finishSentinel();
            this.换弹标签=false;this.gotoAndStop("空闲");
        };
    }
    public static function commitSentinel():Void {commits++;current.commitFrames.push(body._currentframe);}
    public static function finishSentinel():Void {finishes++;}
    public static function initActor(unit:MovieClip):Void {
        // 主角-男 的首帧脚本覆盖容器帧。迟到的首帧不能重建已绑定的装备和登记表。
        if (unit.__cfn107FixtureInitialized === true) return;
        unit.__cfn107FixtureInitialized = true;
        unit.stop();unit.兵种="主角-男";unit.性别=current.sex;unit.攻击模式=current.mode;
        unit.状态=current.mode+"站立";unit.__stateGotoLabel=unit.状态;
        unit.__persistentGunPilot=true;unit.hp=unit.hp满血值=100;unit.身高=175;
        unit.方向=current.facing;unit._xscale=current.facing=="左" ? -100 : 100;unit._yscale=100;
        unit.操控编号=-1;unit.是否为敌人=false;unit.hasDressup=true;unit.格斗架势=true;
        unit.syncRefs={};unit.dressupRegistry={};unit.dispatcher=new EventDispatcher();
        unit.头部装备数据={};unit.手部装备数据={data:{}};unit.生命周期函数列表=[];unit.空手动作类型="正常";
        unit.手枪={name:"Desert Eagle",value:{level:1,shot:0}};
        unit.手枪2={name:"Desert Eagle",value:{level:1,shot:0}};
        unit.长枪={name:"M4A1",value:{level:1,shot:0}};
        unit.手枪_装扮=unit.手枪2_装扮="枪-手枪-Desert Eagle";unit.长枪_装扮="枪-长枪-M4A1";
        unit.动作A=unit.动作B=unit.动作C=false;unit.行走冷却帧=0;unit.行走=noop;unit.按键控制攻击模式=noop;
        unit.存储当前飞行状态=noop;unit.读取当前飞行状态=noop;
        unit.状态改变=function(value:String):Void {StateTransition.apply(this,value);};
    }
    public static function runAllTests():Void {
        passed=failed=0;index=-1;done=false;callback=_root.cfn107PersistentComplete;
        hero=undefined;world=undefined;driver=undefined;
        saved={world:_root.gameworld,control:_root.控制目标,functions:_root.主角函数,
            dressup:_root.装备引用配置,initPlayer:_root.初始化玩家模板,initHero:_root.初始化主角模板,
            pause:_root.暂停,clock:_root.帧计时器,shadow:_root.是否阴影,sound:_root.播放音效};
        check(_root.__cadenceRsl!=undefined && _root.__appearanceEquipmentRsl!=undefined,"real things0 + equipment shared-import placements");
        if (failed>0) {finish();return;}
        _root.暂停=false;_root.是否阴影=false;_root.播放音效=noop;_root.帧计时器={当前帧数:0};
        _root.装备引用配置={
            配置装扮:function(mc:MovieClip,skin:String,name:String,ref:String):MovieClip {
                return org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager.attach(mc,skin,name,ref);
            },
            刷新所有装扮:function(unit:MovieClip,key:String):Void {
                org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager.refreshAll(unit,key);
            }
        };
        _root.主角函数={持枪行走状态机:noop,双枪行走状态机:noop,
            初始化换弹负担:noop,换弹门禁:noop,换弹帧率控制:noop,
            双枪初始化换弹负担:noop,双枪换弹门禁:noop,双枪换弹帧率控制:noop};
        var initialize:Function=function():Void {org.flashNight.arki.unit.Action.Shoot.PersistentGunNativeTest.bindSentinels(this);};
        _root.主角函数.初始化长枪射击函数=initialize;_root.主角函数.初始化手枪射击函数=initialize;
        _root.主角函数.初始化手枪2射击函数=initialize;_root.主角函数.初始化双枪射击函数=initialize;
        _root.初始化玩家模板=function():Void {org.flashNight.arki.unit.Action.Shoot.PersistentGunNativeTest.initActor(this);};
        _root.初始化主角模板=_root.初始化玩家模板;
        world=_root.createEmptyMovieClip("__cfn107PersistentWorld",30107);
        world.__combatAdmitted=true;world.__stageReturnWorldIdentity={};_root.gameworld=world;
        driver=_root.createEmptyMovieClip("__cfn107PersistentDriver",30108);
        driver.onEnterFrame=function():Void {org.flashNight.arki.unit.Action.Shoot.PersistentGunNativeTest.tick();};
        cases=[];var modes:Array=["长枪","手枪","手枪2","双枪"];
        var faces:Array=["右","左"];var sexes:Array=["男","女"];
        for (var i:Number=0;i<modes.length;i++) for (var j:Number=0;j<faces.length;j++) for (var k:Number=0;k<sexes.length;k++) {
            cases.push({mode:modes[i],facing:faces[j],sex:sexes[k]});
        }
        nextCase();
    }
    private static function nextCase():Void {
        if (hero!=undefined) {
            if (hero.man.__persistentGunMode!=undefined) PersistentGunMan.retire(hero,hero.man);
            hero.removeMovieClip();
        }
        if (++index>=cases.length) {finish();return;}
        current=cases[index];age=commits=finishes=0;stage="attach";
        current.commitFrames=[];current.authorSamples=0;current.guideMismatches=0;current.motion=0;
        var name:String="cfn107NativeActor"+index;_root.控制目标=name;
        hero=world.attachMovie("主角-男",name,10+index,{_x:300,_y:330,Z轴坐标:330});
        check(hero!=undefined,"native hero linkage "+index);
        if (hero==undefined) {finish();return;}
        // 与现役换弹测试一致，等待原生角色完成 attach 和首帧，再申请状态。
        initActor(hero);
    }
    private static function describeActor():String {
        var m:MovieClip=hero.man;var p:Object=m.__gunPoseProbe;
        var skin:MovieClip=m.枪.枪.装扮;
        var slot:String=current.mode=="双枪"?"手枪":current.mode;
        return "case="+index+" mode="+current.mode+" label="+hero.__stateGotoLabel
            +" heroFrame="+hero._currentframe+" man="+m+" frame="+m._currentframe
            +" pilot="+hero.__persistentGunPilot+" attaches="+hero.__persistentGunAttachCount
            +" matches="+PersistentGunMan.matches(hero)+" tokenReady="+hero.__persistentGunToken.ready
            +" advances="+p.advances+" rejected="+p.rejected+" fallbacks="+p.fallbacks
            +" skin="+skin+" placement="+(skin.__dressupPlacementIdentity!=null)
            +" owned="+(skin===hero[slot+"_引用"])+" tip="+skin.枪口位置;
    }
    // Flash 以 1/20 像素存放位移。让独立空片段执行原生量化，保留严格的局部和世界误差门槛。
    private static function followsGuide(part:MovieClip,guide:MovieClip,dx:Number,dy:Number):Boolean {
        if (part==null || guide==null || reference==null || guide._parent!==body || part._parent!==body) return false;
        var expected:flash.geom.Matrix=guide.transform.matrix;
        expected.translate(dx,dy);
        reference.transform.matrix=expected;
        if (!(Math.abs(part._x-reference._x)<=0.01 && Math.abs(part._y-reference._y)<=0.01)) return false;
        var actualWorld:Object={x:0,y:0};var guideWorld:Object={x:0,y:0};
        part.localToGlobal(actualWorld);reference.localToGlobal(guideWorld);
        return Math.abs(actualWorld.x-guideWorld.x)<=0.02 && Math.abs(actualWorld.y-guideWorld.y)<=0.02;
    }
    public static function tick():Void {
        if (done) return;
        _root.帧计时器.当前帧数++;age++;
        if (stage=="attach") {
            hero.状态改变(current.mode+"站立");stage="warm";age=0;return;
        }
        if (stage=="warm") {
            if (hero.man.__gunPoseProbe.ready!==true) {
                if (age>45) {check(false,"bounded initial readiness "+describeActor());nextCase();}
                return;
            }
            body=hero.man;token=body.__gunPoseToken;oldUnload=body.onUnload;
            var attaches:Number=hero.__persistentGunAttachCount;
            current.attachCount=attaches;
            for (var i:Number=0;i<6;i++) {
                hero.状态改变(current.mode+"站立");hero.状态改变(current.mode+"行走");
            }
            check(hero.man===body && hero.man.__gunPoseToken===token,"native instance retained "+index);
            check(hero.__persistentGunAttachCount===attaches,"zero attach for repeated stand/walk "+index);
            check(hero.__stateGotoLabel=="容器" && body._parent===hero,"single man owner "+index);
            body.prepareStandardShotPose("上射击");if(current.mode=="双枪") body.prepareStandardShotPose("下射击2");
            var p:Object={x:0,y:0};body.枪.枪.装扮.枪口位置.localToGlobal(p);
            check(finite(p.x)&&finite(p.y)&&body.__gunPoseProbe.ready,"live final muzzle "+index);
            DressupReferenceManager.setPersistentRoleVisible(hero,"heldPrimary",false);
            DressupReferenceManager.refreshAll(hero,current.mode=="双枪"?"手枪_装扮":current.mode+"_装扮");
            check(body.枪.枪._visible===false,"closed refresh remains hidden "+index);
            body.prepareStandardShotPose("射击");check(!body.__gunPoseProbe.ready,"closed active gun not ready "+index);
            DressupReferenceManager.setPersistentRoleVisible(hero,"heldPrimary",true);
            stage="reload";age=0;return;
        }
        if(stage=="reload") {
            if(age<3) return;
            body.prepareStandardShotPose("射击");check(body.__gunPoseProbe.ready,"ready after native skin refresh "+index);
            reference=body.createEmptyMovieClip("__cfn107Reference",body.getNextHighestDepth());
            current.nearX=body.nearHand._x;current.nearY=body.nearHand._y;
            current.farX=body.farHand._x;current.farY=body.farHand._y;
            body.换弹标签=true;body.startReloadPose(current.mode=="双枪"?"主手换弹匣":"换弹匣");
            stage="authorFrames";age=0;return;
        }
        if(stage=="authorFrames") {
            if(body.换弹标签) {
                body.__persistentGunRig.syncPose();
                var profile:Object=PlayerGunPoseProfile.get(current.mode);
                var dx:Number=profile.walkOffset[0];var dy:Number=profile.walkOffset[1];
                var near:MovieClip=body.nearHand;var far:MovieClip=body.farHand;
                current.authorSamples++;
                if (current.authorSamples==1) {
                    check(!followsGuide(near,body.__author_nearHand,dx+0.1,dy),"two-twip displacement rejected "+index);
                }
                if (!followsGuide(near,body.__author_nearHand,dx,dy)
                        || !followsGuide(far,body.__author_farHand,dx,dy)) current.guideMismatches++;
                current.motion=Math.max(current.motion,Math.abs(near._x-current.nearX)+Math.abs(near._y-current.nearY)
                    +Math.abs(far._x-current.farX)+Math.abs(far._y-current.farY));
            }
            if(finishes==0 && age<90) return;
            // 切回空闲的帧脚本可能早于新枪架的 load。只观察当前实例，不补挂、不切姿态。
            var firstSkin:MovieClip=body.枪.枪.装扮;
            if (firstSkin==null || firstSkin.枪口位置==null) {
                trace("[CFN107-LOAD] "+describeActor());
                body.prepareStandardShotPose("射击");
                check(!body.__gunPoseProbe.ready,"missing post-reload muzzle rejects shot "+index);
            }
            check(finishes==1,"author reload finish callback "+index);
            check(commits==(current.mode=="双枪"?2:1),"author reload commit frame count only "+index);
            check(current.authorSamples>0&&current.motion>0.1,"native author upper moves after program pose "+index);
            check(current.guideMismatches==0,"native mirrored hand follows untouched author guide "+index);
            var expected:String=current.mode=="双枪"?"76,100":(current.mode=="长枪"?"74":"72");
            check(current.commitFrames.join(",")==expected,"native author commit keyframes "+index);
            stage="postReload";age=0;return;
        }
        if(stage=="postReload") {
            if (body.__gunPoseProbe.ready!==true && age<45) return;
            var slot:String=current.mode=="双枪"?"手枪":current.mode;
            var skin:MovieClip=body.枪.枪.装扮;
            check(hero.man===body && hero.__persistentGunToken===token && token.ready && !token.retired
                && hero.__persistentGunAttachCount==current.attachCount,"same instance through reload "+index);
            check(body.__gunPoseProbe.ready===true && skin!=null && skin===hero[slot+"_引用"]
                && skin.__dressupPlacementIdentity!=null && skin.枪口位置._parent===skin,"ready owned muzzle after reload "+index);
            if (current.mode=="双枪") {
                var secondary:MovieClip=body.枪2.枪.装扮;
                check(secondary!=null && secondary===hero.手枪2_引用 && secondary.__dressupPlacementIdentity!=null
                    && secondary.枪口位置._parent===secondary,"ready secondary muzzle after reload "+index);
            }
            trace("[CFN107-CASE] "+describeActor()+" resumedAt="+age+" samples="+current.authorSamples
                +" mismatch="+current.guideMismatches+" commits="+current.commitFrames.join(","));
            hero.状态改变(current.mode+"跑");check(token.retired,"accepted run retires identity "+index);
            hero.状态改变(current.mode+"站立");stage="return";age=0;return;
        }
        if(stage=="return") {
            if(hero.man.__gunPoseProbe.ready!==true && age<45) return;
            var currentToken:Object=hero.man.__gunPoseToken;
            check(currentToken!==token&&hero.man.__gunPoseProbe.ready,"native return ready "+describeActor());
            if(oldUnload!=undefined) oldUnload();
            check(hero.__persistentGunToken===currentToken&&hero.man.__gunPoseToken===currentToken,"late unload cannot own successor "+index);
            nextCase();
        }
    }
    private static function finish():Void {
        if(done) return;done=true;
        if(hero!=undefined) {
            if(hero.man.__persistentGunMode!=undefined) PersistentGunMan.retire(hero,hero.man);
            hero.removeMovieClip();
        }
        if(driver!=undefined) driver.removeMovieClip();if(world!=undefined) world.removeMovieClip();
        _root.gameworld=saved.world;_root.控制目标=saved.control;_root.主角函数=saved.functions;
        _root.装备引用配置=saved.dressup;_root.初始化玩家模板=saved.initPlayer;_root.初始化主角模板=saved.initHero;
        _root.暂停=saved.pause;_root.帧计时器=saved.clock;_root.是否阴影=saved.shadow;_root.播放音效=saved.sound;
        trace("[CFN107-NATIVE] persistent passed="+passed+" failed="+failed+" pending=real-fire/reload-governance/visual/FP20-perf");
        var complete:Function=callback;callback=null;if(complete!=undefined) complete();
    }
}
