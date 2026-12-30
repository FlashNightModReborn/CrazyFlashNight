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

    }
    public static function commitSentinel():Void {commits++;current.commitFrames.push(body.__gunPoseProbe.reloadPosition);}
    public static function finishSentinel():Void {finishes++;}
    public static function initActor(unit:MovieClip):Void {
        // 主角-男 的首帧脚本覆盖容器帧。迟到的首帧不能重建已绑定的装备和登记表。
        if (unit.__cfn107FixtureInitialized === true) return;
        unit.__cfn107FixtureInitialized = true;
        unit.stop();unit.兵种=current.cowboy ? "主角-牛仔" : "主角-男";unit.性别=current.sex;unit.攻击模式=current.mode;
        unit.状态=current.mode+"站立";unit.__stateGotoLabel=current.cowboyUnifiedDual ? "__init__" : unit.状态;
        unit.hp=unit.hp满血值=100;unit.身高=175;
        unit.方向=current.facing;unit._xscale=current.facing=="左" ? -100 : 100;unit._yscale=100;
        unit.操控编号=-1;unit.是否为敌人=false;unit.hasDressup=true;unit.格斗架势=true;
        unit.syncRefs={};unit.dressupRegistry={};unit.dispatcher=new EventDispatcher();
        unit.头部装备数据={};unit.手部装备数据={data:{}};unit.生命周期函数列表=[];unit.空手动作类型="正常";
        unit.手枪属性={};unit.手枪2属性={};unit.长枪属性={};
        unit.手枪弹匣容量=unit.手枪2弹匣容量=8;unit.长枪弹匣容量=30;
        unit.手枪={name:"Desert Eagle",value:{level:1,shot:0}};
        unit.手枪2={name:"Desert Eagle",value:{level:1,shot:0}};
        unit.长枪={name:"M4A1",value:{level:1,shot:0}};
        unit.手枪_装扮=unit.手枪2_装扮="枪-手枪-Desert Eagle";unit.长枪_装扮="枪-长枪-M4A1";
        if (current.cowboy) {
            unit.手枪.name=unit.手枪2.name="牛仔的左轮";
            unit.手枪_装扮=unit.手枪2_装扮="枪-手枪-牛仔的左轮";
        }
        unit.动作A=unit.动作B=unit.动作C=false;unit.行走冷却帧=0;unit.行走=noop;unit.按键控制攻击模式=noop;
        unit.存储当前飞行状态=noop;unit.读取当前飞行状态=noop;
        unit.状态改变=function(value:String):Void {StateTransition.apply(this,value);};
    }
    public static function runAllTests():Void {
        passed=failed=0;index=-1;done=false;callback=_root.cfn107PersistentComplete;
        hero=undefined;world=undefined;driver=undefined;
        saved={bridge:_root._agentHarnessBridge,world:_root.gameworld,control:_root.控制目标,functions:_root.主角函数,
            dressup:_root.装备引用配置,initPlayer:_root.初始化玩家模板,initHero:_root.初始化主角模板,
            pause:_root.暂停,clock:_root.帧计时器,shadow:_root.是否阴影,sound:_root.播放音效};
        check(_root.__cadenceRsl!=undefined && _root.__appearanceEquipmentRsl!=undefined,"real things0 + equipment shared-import placements");
        check(_root.__cowboyRsl2!=undefined && _root.__cowboyRsl3!=undefined,"real cowboy and revolver RSLs");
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
        _root.主角函数.挂载牛仔手枪=PersistentGunMan.initializeCowboy;
        _root.主角函数.挂载双枪动作模板=CowboyDualGunRig.attach;
        delete _root._agentHarnessBridge;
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
        for (i=1;i<modes.length;i++) for (j=0;j<faces.length;j++) {
            cases.push({mode:modes[i],facing:faces[j],sex:"男",cowboy:true,cowboyUnifiedDual:modes[i]=="双枪"});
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
        hero=world.attachMovie(current.cowboy ? "主角-牛仔" : "主角-男",name,10+index,{_x:300,_y:330,Z轴坐标:330});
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
            +" fault="+hero.__cowboyPistolFault+" unavailable="+hero.__gunRigUnavailable+" attaches="+hero.__persistentGunAttachCount
            +" matches="+PersistentGunMan.matches(hero)+" tokenReady="+hero.__persistentGunToken.ready
            +" advances="+p.advances+" rejected="+p.rejected+" fallbacks="+p.fallbacks
            +" skin="+skin+" placement="+(skin.__dressupPlacementIdentity!=null)
            +" owned="+(skin===hero[slot+"_引用"])+" tip="+skin.枪口位置;
    }
    // Flash 以 1/20 像素存放位移。让独立空片段执行原生量化，保留严格的局部和世界误差门槛。
    private static function followsTrack(part:MovieClip,expected:flash.geom.Matrix):Boolean {
        if (part==null || expected==null || reference==null || part._parent!==body) return false;
        reference.transform.matrix=expected;
        if (!(Math.abs(part._x-reference._x)<=0.01 && Math.abs(part._y-reference._y)<=0.01)) return false;
        var actualWorld:Object={x:0,y:0};var guideWorld:Object={x:0,y:0};
        part.localToGlobal(actualWorld);reference.localToGlobal(guideWorld);
        return Math.abs(actualWorld.x-guideWorld.x)<=0.02 && Math.abs(actualWorld.y-guideWorld.y)<=0.02;
    }
    // Flash uses larger depths for nearer siblings. Compare within one parent only.
    private static function checkFiringDepth():Void {
        if (current.cowboy) {
            if (current.cowboyUnifiedDual) {
                check(body.nearHand.getDepth()>body.身体.getDepth() && body.枪.getDepth()>body.身体.getDepth()
                    && body.身体.getDepth()>body.farHand.getDepth() && body.身体.getDepth()>body.枪2.getDepth(),
                    "cowboy dual template depth order "+index);
                return;
            }
            check(body.getDepth()>hero.__pistolLower.getDepth(),"cowboy upper in front of lower "+index);
            return;
        }
        var front:Number=Math.max(body.holsterPrimary.getDepth(),body.nearShin.getDepth());
        front=Math.max(front,Math.max(body.nearFoot.getDepth(),body.nearThigh.getDepth()));
        front=Math.max(front,body.pelvis.getDepth());
        check(body.nearHand.getDepth()>front && body.nearFore.getDepth()>front
            && body.nearUpper.getDepth()>front && body.枪.getDepth()>front,"held weapon clears leg "+index);
        if (current.mode=="双枪") {
            // CFN107 waist reload: fingers and pistol clear the belt.
            // Both arm links stay behind the torso so the elbow cannot cross the chest.
            var fingers:Number=body.farHand.getDepth();
            var pistol:Number=body.枪2.getDepth();
            var forearm:Number=body.farFore.getDepth();
            check(body.head.getDepth()>fingers && fingers>pistol && pistol>front
                && body.nearHand.getDepth()>fingers && body.nearFore.getDepth()>fingers
                && body.nearUpper.getDepth()>fingers && body.枪.getDepth()>fingers,
                "off hand fingers above pistol and belt, below head and near arm "+index);
            check(body.pelvis.getDepth()>body.body.getDepth() && body.body.getDepth()>forearm
                && forearm>body.farUpper.getDepth(),
                "off hand forearm behind torso and ahead of shoulder "+index);
        }
    }
    // Advance only the private test clock. The actor, limbs and guns are the
    // same live native placements before, during and after the authored rest.
    private static function checkStandingRest():Void {
        var probe:Object=body.__gunPoseProbe;
        var rig:Object=current.cowboyUnifiedDual ? body.__cowboyDualGunRig : body.__persistentGunRig;
        var rigUpdate:Function=function():Void {
            if (current.cowboyUnifiedDual) rig.applyPose();
            else rig.syncPose();
        };
        var gun:MovieClip=body.枪;
        var skin:Object=gun.枪.装扮;
        body.prepareStandardShotPose("射击");
        var x:Number=gun._x;var y:Number=gun._y;
        var lead:Number=current.mode=="长枪" ? 44 : 43;
        _root.帧计时器.当前帧数+=lead;
        rigUpdate();
        var start:Number=gun._rotation;
        var last:Number=start;
        var moving:Boolean=true;
        for (var step:Number=1;step<13;step++) {
            _root.帧计时器.当前帧数++;
            rigUpdate();
            if (!probe.ready || probe.restPhase!=1 || !(gun._rotation>last) || gun._rotation-last>14) moving=false;
            last=gun._rotation;
            rigUpdate();
            if (last!=gun._rotation) moving=false;
        }
        check(moving && last-start>25,"native monotone sweep, stable resample "+index);
        body.prepareStandardShotPose("射击");
        check(probe.restPhase==0 && gun===body.枪 && Math.abs(gun._x-x)<0.11 && Math.abs(gun._y-y)<0.11,
            "interrupt inside sweep "+index);
        _root.帧计时器.当前帧数+=lead;
        rigUpdate();
        _root.帧计时器.当前帧数+=13;
        rigUpdate();
        var low:Number=gun._y;
        check(probe.ready && probe.restPhase==2 && low>y+1 && gun===body.枪 && skin===gun.枪.装扮,
            "native relaxed grip "+index);
        if (!current.cowboy && current.mode=="手枪2") {
            check(Math.abs(gun._x-body.farHand._x)<28 && gun._x>body.nearHand._x+70,"offhand rest "+index);
        }
        _root.帧计时器.当前帧数+=16;
        rigUpdate();
        var half:Number=gun._y;
        _root.帧计时器.当前帧数+=16;
        rigUpdate();
        check(probe.ready && probe.restPhase==2 && low-half>0.2 && half-gun._y>0.2,"native continuous breath "+index);
        _root.帧计时器.当前帧数+=32;
        rigUpdate();
        check(Math.abs(gun._y-low)<0.06,"native breath loop "+index);
        body.prepareStandardShotPose("射击");
        check(probe.ready && probe.restPhase==0 && Math.abs(gun._x-x)<0.11 && Math.abs(gun._y-y)<0.11
            && skin===gun.枪.装扮 && probe.commits==0,"first preparation restores grip "+index);
    }
    // Real placements include both parent mirrors and the cowboy's dangling
    // off hand. Compare positions and signed joint side, not just bone length.
    private static function checkBindingJoints():Void {
        body.prepareStandardShotPose("射击");
        if (current.mode=="双枪") body.prepareStandardShotPose("射击2");
        var rig:Object=current.cowboyUnifiedDual ? body.__cowboyDualGunRig : body.__persistentGunRig;
        check(body.__gunPoseProbe.ready,"binding pose ready "+index);
        for (var hand:Number=0;hand<2;hand++) {
            var arm:Object=rig._arms[hand];
            // 新牛仔双枪的肩位随只读身体导轨移动；整条手臂应只有相同平移。
            var dx:Number=0;var dy:Number=0;
            if (current.cowboyUnifiedDual) {
                var guide:flash.geom.Matrix=body.__cowboyBodyAuthor.transform.matrix;
                var socketX:Number=hand==0 ? 20.05 : -13.55;
                var socketY:Number=hand==0 ? -36.7 : -36;
                dx=guide.a*socketX+guide.c*socketY+guide.tx-(hand==0 ? rig._bindRx : rig._bindLx);
                dy=guide.b*socketX+guide.d*socketY+guide.ty-(hand==0 ? rig._bindRy : rig._bindLy);
            }
            var ids:Array=[arm.upperIndex,arm.foreIndex,arm.handIndex];
            for (var j:Number=0;j<3;j++) {
                var authored:flash.geom.Matrix=rig._bind[ids[j]];
                var shown:flash.geom.Matrix=rig._parts[ids[j]].transform.matrix;
                check(Math.abs(shown.tx-authored.tx-dx)<0.06 && Math.abs(shown.ty-authored.ty-dy)<0.06,
                    "native binding joint "+index+"/"+hand+"/"+j);
            }
            var s:flash.geom.Matrix=rig._parts[arm.upperIndex].transform.matrix;
            var e:flash.geom.Matrix=rig._parts[arm.foreIndex].transform.matrix;
            var w:flash.geom.Matrix=rig._parts[arm.handIndex].transform.matrix;
            var side:Number=(w.tx-s.tx)*(e.ty-s.ty)-(w.ty-s.ty)*(e.tx-s.tx);
            check(side*arm.bend>0,"native elbow side after parent mirror "+index+"/"+hand);
        }
    }
    // Fault only the isolated fixture's transition output. A failed second
    // arm must retain the entire displayed pose and reject the old fire grant.
    private static function checkTransitionRecovery():Void {
        var rig:Object=current.cowboyUnifiedDual ? body.__cowboyDualGunRig : body.__persistentGunRig;
        var rigUpdate:Function=function():Void {
            if (current.cowboyUnifiedDual) rig.applyPose();
            else rig.syncPose();
        };
        var transition:Object=rig._transition;
        body.prepareStandardShotPose("射击");
        _root.帧计时器.当前帧数+=(current.mode=="长枪" ? 44 : 43);
        rigUpdate();_root.帧计时器.当前帧数++;rigUpdate();
        check(body.__gunPoseProbe.restPhase==1 && transition._blending
            && transition._near.sol.valid && transition._far.sol.valid,"prime valid native transition "+index);
        var previous:Array=[];
        for (var i:Number=0;i<rig._parts.length;i++) previous.push(rig._parts[i].transform.matrix);
        var original:Function=transition.armPath;
        var identity:Object=body.__gunPoseToken;
        transition.__cfn512ArmPath=original;
        transition.armPath=function(arm:Object,progress:Number):Void {
            this.__cfn512ArmPath(arm,progress);
            if (arm===this._far) arm.upper=0;
        };
        try {
            rigUpdate();
            check(!body.__gunPoseProbe.ready && !body.__gunAimBasis.valid,"transition failure revokes fire "+index);
            for (i=0;i<rig._parts.length;i++) {
                var after:flash.geom.Matrix=rig._parts[i].transform.matrix;
                var before:flash.geom.Matrix=previous[i];
                check(after.a==before.a && after.b==before.b && after.c==before.c && after.d==before.d
                    && after.tx==before.tx && after.ty==before.ty,"no partial native commit "+index+"/"+i);
            }
        } finally {
            transition.armPath=original;
            delete transition.__cfn512ArmPath;
        }
        rigUpdate();
        check(body.__gunPoseProbe.ready && body.__gunPoseToken===identity,"same instance recovers next valid solve "+index);
        body.prepareStandardShotPose("射击");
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
            checkFiringDepth();
            checkBindingJoints();
            checkStandingRest();
            checkTransitionRecovery();
            var attaches:Number=hero.__persistentGunAttachCount;
            current.attachCount=attaches;
            for (var i:Number=0;i<6;i++) {
                hero.状态改变(current.mode+"站立");hero.状态改变(current.mode+"行走");
            }
            check(hero.man===body && hero.man.__gunPoseToken===token,"native instance retained "+index);
            check(hero.__persistentGunAttachCount===attaches,"zero attach for repeated stand/walk "+index);
            var expectedLabel:String=current.cowboyUnifiedDual ? current.mode+"行走"
                : (current.cowboy ? "持枪"+current.mode : "容器");
            check(hero.__stateGotoLabel==expectedLabel && body._parent===hero,"single man owner "+index);
            if (current.cowboy && !current.cowboyUnifiedDual) check(hero.__pistolLower._currentframe==2,"cowboy walk lower "+index);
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
            // The sentinel has no fire transaction or held-open latch.
            // Exercise both an actual empty M4A1 stroke and a retained round.
            current.emptyRifle=current.mode=="长枪" && index%2==1;
            if (current.emptyRifle) hero.长枪.value.shot=hero.长枪弹匣容量;
            body.换弹标签=true;body.startReloadPose(current.mode=="双枪"?"主手换弹匣":"换弹匣");
            if (index%2==1) body.reloadBurden=150;
            body.__nativeFinish=body.结束换弹;
            body.结束换弹=function():Void {
                org.flashNight.arki.unit.Action.Shoot.PersistentGunNativeTest.finishSentinel();
                this.__nativeFinish();
            };
            current.rows=[];
            var count:Number=GunReloadData.tracks(current.mode,current.cowboy).length;
            for (var row:Number=0;row<count;row++) current.rows.push(new flash.geom.Matrix());
            current.near=0;current.far=6;
            if (!current.cowboy) {
                var names:Array=PlayerGunPoseProfile.get(current.mode).names;
                for (row=0;row<names.length;row++) {
                    if (names[row]=="nearHand") current.near=row;
                    if (names[row]=="farHand") current.far=row;
                }
            }
            stage="authorFrames";age=0;return;
        }
        if(stage=="authorFrames") {
            if(body.换弹标签) {
                body.__cowboyDualGunRig ? body.__cowboyDualGunRig.applyPose() : body.__persistentGunRig.syncPose();
                var profile:Object=PlayerGunPoseProfile.get(current.mode);
                var dx:Number=current.cowboy ? 0 : profile.walkOffset[0];var dy:Number=current.cowboy ? 0 : profile.walkOffset[1];
                var near:MovieClip=body.nearHand;var far:MovieClip=body.farHand;
                current.authorSamples++;
                if (Math.abs(body.__reloadDriver.position-body.__reloadDriver.frameIndex)>0.1)
                    current.fractional=true;
                if ((!current.cowboyUnifiedDual && body._currentframe!=2) || body.__author_nearHand!=undefined || body.__gunPoseProbe.ready)
                    current.guideMismatches++;
                if (body.__reloadDriver.elapsed>=8) {
                    if (!body.__reloadDriver.sample(current.rows,dx,dy)) current.guideMismatches++;
                    else if (!current.cowboyUnifiedDual
                            && (!followsTrack(near,current.rows[current.near])
                                || !followsTrack(far,current.rows[current.far]))) current.guideMismatches++;
                    if (!current.negative) {
                        current.negative=true;
                        current.rows[current.near].tx+=0.1;
                        check(!followsTrack(near,current.rows[current.near]),"two-twip displacement rejected "+index);
                    }
                }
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
            checkFiringDepth();
            check(finishes==1,"author reload finish callback "+index);
            check(commits==(current.mode=="双枪"?2:1),"author reload commit frame count only "+index);
            check(current.authorSamples>0&&current.motion>0.1,"native author upper moves after program pose "+index);
            check(current.negative && current.guideMismatches==0,"native mirrored hands follow data, no timeline movement "+index);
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
            check(index%2==0 || current.fractional,"native fractional playback "+index);
            if (!current.cowboy) {
                var bank:MovieClip=body.__reloadSounds;
                // Independent XFL keys. Retained rifles and both pistol
                // slots stay on the insert cue. The dual tail belongs to hand 2.
                var lastKey:Number=current.mode=="长枪" ? (current.emptyRifle ? 4 : 3) : 5;
                var lastBeat:Number=current.emptyRifle ? 64 : (current.mode=="双枪" ? 96 : 56);
                trace("[CFN107-AUDIO] case="+index+" mode="+current.mode+" key="+bank._currentframe+" cue="+body.__gunPoseProbe.reloadCue);
                check(bank!=null && bank._currentframe==lastKey,"independent last sound key "+index);
                check(body.__gunPoseProbe.reloadCue==lastBeat,"independent last sound event "+index);
            }
            var spent:Number=commits;
            var gunSlot:String=current.mode=="双枪"?"手枪2":slot;
            hero[gunSlot].value.shot=1;
            ReloadManager.beginReloadInput(body,hero);
            ReloadManager.bumpReloadGeneration(body);
            body.换弹标签=true;
            body.startReloadPose(current.mode=="双枪"?"副手换弹匣":"换弹匣");
            body.__nativeFinish();
            check(body.换弹标签 && body.__reloadDriver.active(),"stale completion cannot close new load "+index);
            check(ReloadManager.tryCancelForFire(body,hero,gunSlot),"fresh loaded interrupt "+index);
            body.prepareStandardShotPose(current.mode=="双枪"?"射击2":"射击");
            check(body.__gunPoseProbe.ready && !body.换弹标签 && (current.cowboyUnifiedDual || body._currentframe==2) &&
                  !body.__reloadDriver.active() && commits==spent && hero[gunSlot].value.shot==1,
                  "same-tick interrupt returns live native grip with no reload spend "+index);
            trace("[CFN107-CASE] "+describeActor()+" resumedAt="+age+" samples="+current.authorSamples
                +" mismatch="+current.guideMismatches+" commits="+current.commitFrames.join(","));
            if (current.cowboy) {
                hero.状态改变(current.mode+"蹲");
                if (current.cowboyUnifiedDual) {
                    check(hero.man===body && token.ready,"cowboy dual crouch retains rig "+index);
                    hero.状态改变(current.mode+"跑");
                    check(hero.man===body && !token.retired && body.__allowRunShoot===true,"cowboy dual run retains rig and run-shoot "+index);
                } else {
                    check(hero.__pistolLower._currentframe==3 && hero.man===body && token.ready,"cowboy crouch lower "+index);
                    hero.状态改变(current.mode+"跑");
                    check(hero.__pistolLower._currentframe==4 && hero.man===body && !token.retired,"cowboy run retains his own upper "+index);
                }
                hero.状态改变("空手站立");
            } else hero.状态改变(current.mode+"跑");
            check(token.retired,"leaving the native upper retires identity "+index);
            hero.状态改变(current.mode+"站立");stage="return";age=0;return;
        }
        if(stage=="return") {
            if(hero.man.__gunPoseProbe.ready!==true && age<45) return;
            var currentToken:Object=hero.man.__gunPoseToken;
            check(currentToken!==token&&hero.man.__gunPoseProbe.ready,"native return ready "+describeActor());
            if(oldUnload!=undefined) oldUnload();
            check(hero.__persistentGunToken===currentToken&&hero.man.__gunPoseToken===currentToken,"late unload cannot own successor "+index);
            if (!current.cowboy) {
                hero.状态改变("空手跳");
                stage="jump";age=0;return;
            }
            nextCase();
        }
        if(stage=="jump") {
            if(age<3) return;
            check(hero.状态=="空手跳" && hero.man.__gunPoseToken==null,"authored airborne body "+index);
            hero.状态改变(current.mode+"站立");stage="landing";age=0;return;
        }
        if(stage=="landing") {
            if(hero.man.__gunPoseProbe.ready!==true && age<45) return;
            check(hero.__gunRigUnavailable!==true && PersistentGunMan.matches(hero)
                && hero.man.__gunPoseProbe.ready && hero.man.__persistentGunMode==current.mode,
                "ready after unarmed jump "+describeActor()+" fault="+hero.__gunRigFault);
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
        _root._agentHarnessBridge=saved.bridge;
        _root.gameworld=saved.world;_root.控制目标=saved.control;_root.主角函数=saved.functions;
        _root.装备引用配置=saved.dressup;_root.初始化玩家模板=saved.initPlayer;_root.初始化主角模板=saved.initHero;
        _root.暂停=saved.pause;_root.帧计时器=saved.clock;_root.是否阴影=saved.shadow;_root.播放音效=saved.sound;
        trace("[CFN107-NATIVE] persistent passed="+passed+" failed="+failed+" pending=real-fire/reload-governance/visual/FP20-perf");
        var complete:Function=callback;callback=null;if(complete!=undefined) complete();
    }
}
