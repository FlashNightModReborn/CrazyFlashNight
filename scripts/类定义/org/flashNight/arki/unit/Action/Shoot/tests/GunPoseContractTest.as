import flash.geom.Matrix;
import org.flashNight.arki.bullet.BulletComponent.Movement.LinearBulletMovement;
import org.flashNight.arki.bullet.BulletComponent.Movement.FreeFallLinearMovement;
import org.flashNight.arki.bullet.BulletComponent.Lifecycle.NormalBulletLifecycle;
import org.flashNight.arki.bullet.BulletComponent.Lifecycle.PierceBulletLifecycle;
import org.flashNight.arki.unit.Action.Shoot.GunPoseMath;
import org.flashNight.arki.unit.Action.Shoot.GunRecoilState;
import org.flashNight.arki.unit.Action.Shoot.CowboyLongGunRig;
import org.flashNight.arki.unit.Action.Shoot.CowboyDualGunRig;

/** Tracked native contract probe. Empty MovieClips test native transforms and
 * same-path rebinding; authored Cowboy XFL and real gameplay are separate gates. */
class org.flashNight.arki.unit.Action.Shoot.tests.GunPoseContractTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var cleanups:Number;
    private static var unit:MovieClip;
    private static var cfg:Object;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else {failed++;trace("[TEST_FAIL] GunPoseContractTest: "+label);}
    }
    private static function near(actual:Number, expected:Number):Boolean {
        return (actual-actual)==0 && Math.abs(actual-expected)<0.00001;
    }
    private static function part(parent:MovieClip, name:String, a:Number, b:Number, cc:Number,
                                 d:Number, x:Number, y:Number):MovieClip {
        var mc:MovieClip=parent.createEmptyMovieClip(name,parent.getNextHighestDepth());
        mc.transform.matrix=new Matrix(a,b,cc,d,x,y);
        return mc;
    }
    private static function config():Object {
        var row:Array=[-5.4,0.63,-52.03,9.3,22.53,-131.81,22.35,10.13,-84.23,27.5,7.73,0.16,
            3.14,-0.34,-54.34,19.99,13.31,-103.25,33.84,5.11,-55.56];
        var poses:Array=[];
        for(var f:Number=0;f<58;f++) for(var i:Number=0;i<21;i++) poses.push(row[i]);
        return {rightMtX:20.05,rightMtY:-36.7,leftMtX:-13.55,leftMtY:-36,stride:21,
            frameCount:58,idleFrame:1,shootStart:6,shootEnd:11,reloadStart:12,reloadCommit:33,
            reloadEnd:37,runStart:38,runEnd:57,poses:poses};
    }
    private static function rig():MovieClip {
        var man:MovieClip=unit.createEmptyMovieClip("man",1);
        man.初始化长枪射击函数=function():Void {};
        man.换弹标签=false;
        part(man,"右上臂",-0.492,0,0,0.492,0,0);
        part(man,"右下臂",-0.4912,0,0,0.4912,0,0);
        part(man,"右手",-0.4912,0,0,0.4912,0,0);
        part(man,"左上臂",-0.4919,0,0,0.4919,0,0);
        part(man,"左下臂",-0.4912,0,0,0.4912,0,0);
        part(man,"左手",-0.4911,0,0,0.4911,0,0);
        var gun:MovieClip=part(man,"枪",-0.3279,0,0,0.3279,0,0);
        var holder:MovieClip=part(gun,"枪",1,0,0,1,0,0);
        var skin:MovieClip=part(holder,"装扮",-0.8,0,0,0.8,0,0);
        skin.__dressupPlacementIdentity={};
        part(skin,"枪口位置",1,0,0,1,120,12);
        unit.长枪_引用=skin;
        part(man,"身体",-0.4913,-0.0396,-0.0396,0.4913,6.1,-92);
        part(man,"头",-0.4907,0.0207,0.0207,0.4907,7.8,-117.7);
        part(man,"__cowboyBodyAuthor",-0.4913,-0.0396,-0.0396,0.4913,6.1,-92);
        part(man,"__cowboyHeadAuthor",-0.4907,0.0207,0.0207,0.4907,7.8,-117.7);
        CowboyLongGunRig.attach(man,cfg);
        return man;
    }
    private static function mathAndRecoil():Void {
        var out:Object={};
        for(var sign:Number=-1;sign<2;sign+=2) {
            check(GunPoseMath.solveTwoBone(out,0,0,sign*12,4,10,8,sign),"solve mirrored chain");
            check(near(Math.sqrt(out.elbowX*out.elbowX+out.elbowY*out.elbowY),10),"upper length");
            check(near(Math.sqrt((out.wristX-out.elbowX)*(out.wristX-out.elbowX)
                +(out.wristY-out.elbowY)*(out.wristY-out.elbowY)),8),"lower length");
        }
        check(GunPoseMath.solveTwoBone(out,0,0,0,0,10,8,1)&&!out.reachable,"zero-distance is finite fallback");
        check(!GunPoseMath.solveTwoBone(out,0,0,NaN,0,10,8,1),"NaN target rejected");
        check(!GunPoseMath.solveTwoBone(out,0,0,1,1,0,8,1),"zero bone rejected");
        check(!GunPoseMath.solveTwoBone(out,0,0,1,1,1e308,8,1),"overflowing finite bone rejected");
        check(GunPoseMath.aimAngle(out,0,0,100,0,10,0,-55,55),"offset aim");
        check(near(out.angle,-Math.asin(0.1)*180/Math.PI),"bore offset compensation");
        check(!GunPoseMath.aimAngle(out,0,0,0,0,0,0,-55,55),"zero point rejected");
        check(!GunPoseMath.aimAngle(out,0,0,100,1,0,1e308,-55,55),"overflowing finite angle rejected");
        var a:Object={sx:0,sy:0,wx:22,wy:3,upper:10,lower:8};
        var b:Object={sx:0,sy:4,wx:17,wy:3,upper:10,lower:8};
        check(GunPoseMath.fitSharedGrip(out,a,b),"shared grip projection");
        check(near((a.wx+out.dx)-(b.wx+out.dx),5),"one rigid gun grip spacing");
        b.sx=1000;
        check(!GunPoseMath.fitSharedGrip(out,a,b),"impossible shared pose rejects");
        var longBasis:Object={pivotX:0,pivotY:0,span:70,boreOffset:12,bindBoreAngle:0,lengthAlong:180};
        for (var quadrant:Number=-1;quadrant<=1;quadrant+=2) {
            check(GunPoseMath.planLongAim(out,longBasis,130,quadrant*240)
                && !out.limited && out.angle*quadrant>50 && out.turn*quadrant>0,"waist and shoulder assist");
            check(GunPoseMath.planLongAim(out,longBasis,0,quadrant*280) && !out.limited
                && out.angle*quadrant>80,"vertical reach");
            check(near(out.cos*(quadrant*280-out.dy)+out.sin*out.dx,12),"shifted bore closes");
        }
        check(GunPoseMath.planLongAim(out,longBasis,170,12) && out.tuck>0 && out.lean==0,"axial near tuck");
        var bind:Matrix=new Matrix(-0.5,0.2,0.1,0.7,12,-3);
        var result:Matrix=new Matrix();
        check(GunPoseMath.writeDelta(result,bind,10,-2,13,4,0.4),"matrix solve");
        check(near(result.a*result.d-result.b*result.c,bind.a*bind.d-bind.b*bind.c),"negative determinant preserved");
        var x:Number=result.tx;
        for(var i:Number=0;i<100;i++) GunPoseMath.writeDelta(result,bind,10,-2,13,4,0.4);
        check(near(x,result.tx)&&near(bind.tx,12),"no cumulative matrix drift");
        var profile:Object={kickBack:2.5,kickPitch:-3.74,maxBack:7.5,maxPitch:9,spring:0.5,damping:0.55};
        var primary:GunRecoilState=new GunRecoilState(profile);
        var secondary:GunRecoilState=new GunRecoilState(profile);
        check(!primary.commit(0,0),"failed receipt no recoil");
        check(primary.commit(0,12)&&near(primary.back,2.5),"pellets do not multiply impulse");
        check(primary.commit(0,1)&&near(primary.back,5)&&near(secondary.back,0),"free shot and independent slot");
        check(primary.advance(1,false),"one active step");
        x=primary.back;
        check(!primary.advance(1,false)&&near(primary.back,x),"same tick no second integration");
        check(!primary.advance(2,true)&&near(primary.back,x),"pause no integration");
        check(!primary.commit(0,1),"older receipt rejected");
    }
    private static function nativeOwner():Void {
        unit=_root.createEmptyMovieClip("__cfn107NativeOwner",_root.getNextHighestDepth());
        unit.状态="长枪站立";unit.攻击模式="长枪";
        unit.长枪={name:"isolated-pose-probe",value:{shot:0}};
        cfg=config();
        var first:MovieClip=rig();
        var oldRig:CowboyLongGunRig=first.__cowboyLongGunRig;
        var oldToken:Object=first.__gunPoseToken;
        var callback:Function=first.commitGunPoseShot;
        check(first.__gunPoseProbe.ready,"native placed muzzle ready");
        first.身体.transform.matrix=new Matrix(1,0,0,1,900,800);
        first.头.transform.matrix=new Matrix(1,0,0,1,700,600);
        _root.帧计时器.当前帧数++;
        oldRig.tick();
        check(near(first.身体.transform.matrix.tx,first.__cowboyBodyAuthor.transform.matrix.tx),
            "driven body matrix cannot replace untouched author baseline");
        check(near(first.头.transform.matrix.ty,first.__cowboyHeadAuthor.transform.matrix.ty),
            "driven head matrix cannot replace untouched author baseline");
        callback("长枪",unit.长枪,oldToken,1);
        check(first.__gunPoseProbe.commits==1,"real receipt port accepted");
        var advanced:Number=first.__gunPoseProbe.advances;
        oldRig.tick();oldRig.syncBodyState();oldRig.onShotPose("射击");
        check(first.__gunPoseProbe.advances==advanced,"initial tick and resample do not advance twice");
        _root.帧计时器.当前帧数++;
        oldRig.tick();oldRig.tick();
        check(first.__gunPoseProbe.advances==advanced+1,"one advance in active tick");
        _root.暂停=true;_root.帧计时器.当前帧数++;oldRig.tick();
        callback("长枪",unit.长枪,oldToken,1);
        check(first.__gunPoseProbe.commits==1,"pause rejects feedback");
        _root.暂停=false;
        first.__cowboyBodyAuthor.removeMovieClip();
        oldRig.syncBodyState();
        check(!first.__gunPoseProbe.ready&&!first.__gunAimBasis.valid,"lost author guide revokes driven pose");
        first.removeMovieClip();
        var second:MovieClip=rig();
        check(first===second,"native same-path reference rebound");
        callback("长枪",unit.长枪,oldToken,1);
        check(second.__gunPoseProbe.commits==0,"old ordinary token cannot kick replacement");
        oldRig.dispose();
        check(cleanups==0&&second.__gunPoseToken!==oldToken,"old unload cannot clean new tasks");
        second.__cowboyLongGunRig.dispose();
        check(cleanups==1,"current owner cleans its tasks once");
        unit.removeMovieClip();
        unit=null;
    }
    // Execute the production binding and solve methods against the authored
    // profile. Length-only checks accept both circle intersections (#512).
    private static function bindingSides():Void {
        var api:Object=org.flashNight.arki.unit.Action.Shoot.PersistentGunRig;
        var profiles:Object=org.flashNight.arki.unit.Action.Shoot.PlayerGunPoseProfile;
        var modes:Array=["长枪","手枪","手枪2","双枪"];
        var labels:Array=["near","far"];
        for (var mode:Number=0;mode<modes.length;mode++) {
            var profile:Object=profiles.get(modes[mode]);
            var receiver:Object={_mode:modes[mode],_bind:[],_write:[],_index:{},_arms:[],
                _basis:{plan:null,second:{plan:null}}};
            receiver.stagePart=api.prototype.stagePart;
            for (var i:Number=0;i<profile.names.length;i++) {
                var row:Array=profile.bind[i];
                receiver._index[profile.names[i]]=i;
                receiver._bind.push(new Matrix(row[0],row[1],row[2],row[3],row[4],row[5]));
                receiver._write.push(new Matrix());
            }
            for (var hand:Number=0;hand<2;hand++) {
                receiver._arms.push(api.prototype.makeArm.call(receiver,labels[hand]+"Upper",
                    labels[hand]+"Fore",labels[hand]+"Hand",1));
            }
            for (var input:Number=0;input<2;input++) {
                receiver._basis.plan=input==0 ? null : {};
                receiver._basis.second.plan=receiver._basis.plan;
                for (hand=0;hand<2;hand++) {
                    var arm:Object=receiver._arms[hand];
                    api.prototype.targetArm.call(receiver,hand,0,0,0,0,arm.sx,arm.sy);
                    check(api.prototype.solveArm.call(receiver,hand,0,0),"binding solve "+modes[mode]+"/"+hand+"/"+input);
                    var ids:Array=[arm.upperIndex,arm.foreIndex,arm.handIndex];
                    for (i=0;i<3;i++) {
                        var authored:Matrix=receiver._bind[ids[i]];
                        var solved:Matrix=receiver._write[ids[i]];
                        check(near(solved.tx,authored.tx)&&near(solved.ty,authored.ty),
                            "real shoulder/elbow/wrist "+modes[mode]+"/"+hand+"/"+i+"/"+input);
                    }
                    var shoulder:Matrix=receiver._write[arm.upperIndex];
                    var elbow:Matrix=receiver._write[arm.foreIndex];
                    var wrist:Matrix=receiver._write[arm.handIndex];
                    var side:Number=(wrist.tx-shoulder.tx)*(elbow.ty-shoulder.ty)
                        -(wrist.ty-shoulder.ty)*(elbow.tx-shoulder.tx);
                    check(side*arm.bend>0,"binding side independent of plan "+modes[mode]+"/"+hand);
                }
            }
        }
        // Reused output must not masquerade as a new solution after failure.
        var out:Object={};
        check(GunPoseMath.solveTwoBone(out,0,0,12,4,10,8,1)&&out.valid,"prime reusable solution");
        check(!GunPoseMath.solveTwoBone(out,0,0,12,4,0,8,1)&&!out.valid,"zero-length invalidates output");
        check(!GunPoseMath.solveTwoBone(out,0,0,Infinity,4,10,8,1)&&!out.valid,"nonfinite invalidates output");
    }
    private static function manualDepth():Void {
        var dot:MovieClip=_root.createEmptyMovieClip("__cfn107Depth",_root.getNextHighestDepth());
        try {
            #include "../macros/STATE_AIM_LANDED.as"
            #include "../macros/STATE_HIT_MAP.as"
            dot.stateFlags=0;
            dot._x=0; dot._y=200; dot.Z轴坐标=300;
            var aim:Object={frames:3.5,z:340,step:40/3.5,x:105,ground:true};
            var motion:LinearBulletMovement=LinearBulletMovement.create(30,40,0,300,aim);
            var i:Number;
            for (i=0;i<3;i++) {
                motion.updateMovement(dot);
                check(dot._y<dot.Z轴坐标 && near(dot.Z轴坐标,300+aim.step*(i+1)),"no premature impact "+i);
            }
            motion.updateMovement(dot);
            check(near(dot._x,105) && near(dot._y,340) && near(dot.Z轴坐标,340)
                && (dot.stateFlags & STATE_AIM_LANDED) != 0 && NormalBulletLifecycle.BASIC.shouldDestroy(dot)
                && (dot.stateFlags & STATE_HIT_MAP) != 0,"fractional final step is a map hit");

            // Flash 对缇的量化会把旧 z+0.05 读回 z。以同一个真实剪辑对照，不改全局 Y/Z 比较。
            var oldFailures:Number=0, failures:Number=0;
            aim={frames:1,z:0,x:488,ground:true,step:0};
            for(i=0;i<8400;i++) {
                aim.z=300+i/20;
                dot._y=aim.z+0.05;
                if (!(dot._y>aim.z)) oldFailures++;
                dot.stateFlags=8;
                motion.bindAimDepth(aim,true);
                motion.updateMovement(dot);
                if (dot.Z轴坐标!=aim.z || Math.abs(dot._y-aim.z)>0.051
                    || (dot.stateFlags & STATE_AIM_LANDED)==0 || !PierceBulletLifecycle.BASIC.shouldDestroy(dot)
                    || (dot.stateFlags & (STATE_HIT_MAP|8))!=(STATE_HIT_MAP|8)) failures++;
            }
            trace("[CFN569] twip grid=8400 oldFailures="+oldFailures+" newFailures="+failures);
            check(oldFailures>0 && failures==0,"twip grid includes 511.95,512,512.05,698.05");

            var plane:MovieClip=dot.createEmptyMovieClip("projection",1);
            plane._yscale=83.7; plane._y=12.25;
            var roundTrip:Object={x:488,y:698.05};
            plane.localToGlobal(roundTrip); plane.globalToLocal(roundTrip);
            aim.z=roundTrip.y; aim.frames=1.5;
            dot.stateFlags=0; dot._y=500;
            motion.bindAimDepth(aim,true);
            motion.updateMovement(dot);
            check((dot.stateFlags & STATE_AIM_LANDED)==0,"round trip still in flight");
            motion.updateMovement(dot);
            check(PierceBulletLifecycle.BASIC.shouldDestroy(dot) && near(dot.Z轴坐标,roundTrip.y),
                "round trip lands on second step");
            dot.stateFlags=0;
            dot._x=0; dot._y=200; dot.Z轴坐标=300;
            aim={frames:3,z:240,step:-20,x:-90,ground:false};
            motion=LinearBulletMovement.create(-30,0,0,300,aim);
            for (i=0;i<4;i++) motion.updateMovement(dot);
            check(near(dot._x,-120) && near(dot._y,200) && near(dot.Z轴坐标,240),"horizontal depth without steering");
            check(dot.stateFlags==0,"non-ground depth continues beyond target");
            aim.ground=true;
            dot._x=0; dot._y=200; dot.Z轴坐标=300;
            var grenade:FreeFallLinearMovement=FreeFallLinearMovement.create(30,0,0);
            grenade.bindAimDepth(aim);
            grenade.updateMovement(dot);
            check(near(dot._x,30) && near(dot._y,195) && near(dot.Z轴坐标,280),"grenade preserves ballistic lift");
            check(dot.stateFlags==0,"gravity uses the depth plane without a hard cursor landing");
            aim.ground=false;
            dot._y=200;
            motion=LinearBulletMovement.create(10,5,0.5,50);
            motion.updateMovement(dot);
            check(near(dot.Z轴坐标,152.5),"untouched legacy projection");
        } finally {
            dot.removeMovieClip();
        }
    }
    public static function runAllTests():Void {
        passed=failed=cleanups=0;
        var clock:Object=_root.帧计时器;
        var funcs:Object=_root.主角函数;
        var paused:Object=_root.暂停;
        _root.帧计时器={当前帧数:0};_root.暂停=false;
        _root.主角函数={};
        _root.主角函数.清理射击任务=function(owner:Object, keep:Boolean):Void {GunPoseContractTest.cleanups++;};
        try {
            mathAndRecoil();bindingSides();manualDepth();nativeOwner();
            check(CowboyDualGunRig.chooseLeadHand(6,6)==0,"equal ammo leads main hand");
            check(CowboyDualGunRig.chooseLeadHand(4,6)==1,"fuller sub hand leads");
            check(CowboyDualGunRig.chooseLeadHand(5,3)==0,"fuller main hand leads");
            check(CowboyDualGunRig.chooseLeadHand(0,1)==1,"empty main leads sub hand");
            check(CowboyDualGunRig.chooseLeadHand(1,0)==0,"empty sub leads main hand");
            check(CowboyDualGunRig.ALT_FIRE_FRAMES==5,"normal 5-frame alternating cadence");
            check(CowboyDualGunRig.CROUCH_ALT_FIRE_FRAMES==3,"crouch 3-frame alternating cadence");
            check(Math.ceil(CowboyDualGunRig.ALT_FIRE_INTERVAL_MS/(1000/30))==5,"normal interval rounds to 5 frames");
            check(Math.ceil(CowboyDualGunRig.CROUCH_ALT_FIRE_INTERVAL_MS/(1000/30))==3,"crouch interval rounds to 3 frames");
            check(CowboyDualGunRig.resolveAltFireFrames("双枪站立",2)==5,"stand uses 5-frame cadence");
            check(CowboyDualGunRig.resolveAltFireFrames("双枪行走",56)==5,"walk uses 5-frame cadence");
            check(CowboyDualGunRig.resolveAltFireFrames("双枪跑",84)==5,"run uses 5-frame cadence");
            check(CowboyDualGunRig.resolveAltFireFrames("双枪蹲",131)==5,"crouch enter uses 5-frame cadence");
            check(CowboyDualGunRig.resolveAltFireFrames("双枪蹲",138)==3,"stationary crouch uses 3-frame cadence");
            check(CowboyDualGunRig.resolveAltFireIntervalMs("双枪蹲",138)==100,"stationary crouch interval is 100ms");
            check(CowboyDualGunRig.resolveAltFireFrames("双枪蹲",139)==5,"crouch jump uses 5-frame cadence");
            check(CowboyDualGunRig.resolveAltFireFrames("双枪蹲",152)==5,"crouch rise uses 5-frame cadence");
        } catch(error:Error) {
            check(false,"native exception: "+error);
        } finally {
            if(unit != null) unit.removeMovieClip();
            unit=null;
            _root.帧计时器=clock;_root.主角函数=funcs;_root.暂停=paused;
        }
        trace("--- GunPoseContractTest: "+passed+"/"+(passed+failed)+" passed, "+failed+" failed ---");
    }
}
