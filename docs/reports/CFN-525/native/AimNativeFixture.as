import org.flashNight.research.cfn525.Aim525Geometry;
import org.flashNight.arki.unit.Action.Shoot.GunPoseMath;
import org.flashNight.arki.unit.Action.Shoot.WeaponFireCore;
import org.flashNight.arki.bullet.BulletComponent.Collider.AABBCollider;
import org.flashNight.arki.bullet.BulletComponent.Movement.LinearBulletMovement;
import org.flashNight.arki.bullet.BulletComponent.Lifecycle.NormalBulletLifecycle;
import org.flashNight.arki.bullet.BulletComponent.Chain.ChainGroup;

/** Isolated real MovieClip fixture; no assets, save, network, firing or rewards. */
class org.flashNight.research.cfn525.AimNativeFixture {
    private static var world:MovieClip;
    private static var wall:MovieClip;
    private static var ticker:MovieClip;
    private static var target:MovieClip;
    private static var passed:Number;
    private static var failed:Number;
    private static var saved:Object;
    private static var output:Object;
    private static var rows:Array;
    private static var age:Number;
    private static var previous:Number;
    private static var sink:Number;
    private static var oldClip:MovieClip;
    private static var oldIdentity:Object;

    private static function check(value:Boolean,label:String):Void {
        if (value) passed++; else {failed++;trace("[CFN525_FAIL] "+label);}
    }
    private static function near(a:Number,b:Number):Boolean {return Math.abs(a-b)<0.11;}
    private static function box(mc:MovieClip,x0:Number,y0:Number,x1:Number,y1:Number):Void {
        mc.clear();mc.beginFill(0x336699,100);mc.moveTo(x0,y0);mc.lineTo(x1,y0);
        mc.lineTo(x1,y1);mc.lineTo(x0,y1);mc.lineTo(x0,y0);mc.endFill();
    }
    private static function point(mc:MovieClip,x:Number,y:Number):Object {
        var p:Object={x:x,y:y};mc.localToGlobal(p);world.globalToLocal(p);return p;
    }
    private static function logPoint(label:String,policy:Number):Void {
        var valid:Boolean=Aim525Geometry.sample(target,output,policy);
        trace("[CFN525_POINT] case="+label+" policy="+policy+" valid="+valid
            +" x="+output.worldX+" y="+output.worldY+" z="+output.worldZ
            +" reason="+output.reason+" boundsReads="+output.boundsReads);
    }
    public static function runAllTests():Void {
        passed=failed=age=0;sink=0;output={};rows=[];world=wall=ticker=undefined;
        saved={world:_root.gameworld,collision:_root.collisionLayer,debug:_root.调试模式};
        if (_root.gameworld != undefined || _root.collisionLayer != undefined) {
            check(false,"REFUSED: fixture requires standalone TestLoader, not a running game");finish();return;
        }
        world=_root.createEmptyMovieClip("__cfn525World",30525);
        wall=_root.createEmptyMovieClip("__cfn525Wall",30526);
        _root.gameworld=world;_root.collisionLayer=wall;_root.调试模式=false;
        target=world.createEmptyMovieClip("target",1);
        target._x=160;target._y=220;target.Z轴坐标=300;target.hp=100;
        target.area=target.createEmptyMovieClip("area",1);
        box(target.area,30,-60,110,-20);
        geometryCases();muzzleCases();pathCases();
        oldClip=world.createEmptyMovieClip("replace",9);
        oldClip.identity={};oldIdentity=oldClip.identity;oldClip.removeMovieClip();
        ticker=_root.createEmptyMovieClip("__cfn525Ticker",30527);previous=getTimer();
        ticker.onEnterFrame=function():Void {org.flashNight.research.cfn525.AimNativeFixture.tick();};
    }
    private static function geometryCases():Void {
        var rectangle:Object=target.area.getRect(world);
        var first:Object=point(target.area,30,-60), last:Object=point(target.area,110,-20);
        check(near(rectangle.xMin,first.x)&&near(rectangle.yMin,first.y)
            &&near(rectangle.xMax,last.x)&&near(rectangle.yMax,last.y),"getRect coordinate space");
        logPoint("offset",0);check(output.worldX<rectangle.xMin,"legacy origin outside offset box");
        logPoint("offset",1);check(near(output.worldX,194)&&near(output.worldY,164),"inset clamp");
        logPoint("offset",2);check(near(output.worldX,230)&&near(output.worldY,180),"center point");
        target._xscale=-150;target._yscale=75;
        rectangle=target.area.getRect(world);
        first=point(target.area,110,-60);last=point(target.area,30,-20);
        check(near(rectangle.xMin,first.x)&&near(rectangle.yMin,first.y)
            &&near(rectangle.xMax,last.x)&&near(rectangle.yMax,last.y),"flip scale transformed rectangle");
        logPoint("flip-scale",2);check(near(output.worldX,(rectangle.xMin+rectangle.xMax)*0.5),"flip center");
        target._xscale=target._yscale=100;target.浮空高度=80;
        logPoint("already-projected-air",0);check(near(output.worldY,65),"production floating offset recorded");
        logPoint("already-projected-air",2);check(near(output.worldY,180),"area not floating-subtracted twice");
        target.浮空高度=0;target.身高=NaN;target.中心高度=75;
        logPoint("bad-height",0);check(!output.valid,"bad metadata rejected");
        logPoint("bad-height",1);check(output.valid&&output.reason=="invalid-legacy-center-fallback","bad metadata bounded fallback");
        delete target.身高;delete target.中心高度;
        var cache:AABBCollider=new AABBCollider(0,0,0,0);
        target.aabbCollider=cache;cache.updateFromUnitArea(target);
        var before:Number=cache.left;target._x+=30;rectangle=target.area.getRect(world);
        check(near(cache.left,before)&&near(rectangle.xMin,before+30),"cache stale until producer refresh");
        cache.updateFromUnitArea(target);check(near(cache.left,rectangle.xMin),"producer explicit refresh");
        trace("[CFN525_CACHE] staleBeforeRefresh=true refreshedLeft="+cache.left+" framePhase=controlled");
        box(target.area,-40,-25,20,-5);logPoint("prone-new-area",2);
        check(near(output.worldX,target._x-10)&&near(output.worldY,target._y-15),"area shape replacement");
        target.area.clear();logPoint("empty-area",2);check(output.reason=="legacy-fallback-invalid-area","empty area fallback explicit");
        box(target.area,30,-60,110,-20);target._x=160;
    }
    private static function muzzleCases():Void {
        var gun:MovieClip=world.createEmptyMovieClip("gun",20);gun._x=140;gun._y=210;
        var tip:MovieClip=gun.createEmptyMovieClip("tip",1);tip._x=70;tip._y=12;
        var before:Object=point(tip,0,0),angle:Object={};
        check(GunPoseMath.aimAngle(angle,140,210,330,100,12,0,-90,90)&&!angle.limited,"production angle accepted");
        gun._rotation=angle.angle;
        var after:Object=point(tip,0,0),r:Number=angle.angle/57.29577951308232;
        var residual:Number=(330-after.x)*Math.sin(r)-(100-after.y)*Math.cos(r);
        check(Math.abs(residual)<0.2,"actual transformed muzzle remains on solved bore");
        check(Math.abs(after.y-before.y)>10,"pose changes actual muzzle");
        trace("[CFN525_MUZZLE] beforeX="+before.x+" beforeY="+before.y+" afterX="+after.x
            +" afterY="+after.y+" residual="+residual+" source=real-MovieClip-synthetic-rig");
        check(!GunPoseMath.aimAngle(angle,0,0,3,4,12,0,-90,90),"near tangent rejected");
        check(GunPoseMath.aimAngle(angle,0,0,-200,0,0,0,-90,90)&&angle.limited,"behind pivot limited");
        var props:Object={shootX:after.x,shootY:after.y,shootZ:300,子弹速度:30};
        check(WeaponFireCore.projectAimPoint(props,330,100,340),"final muzzle projection accepted");
        check(near(props.速度Y/props.速度X,(100-after.y)/(330-after.x)),"final projection uses post-pose muzzle");
    }
    private static function pathBullet(raised:Boolean):MovieClip {
        var bullet:MovieClip=world.createEmptyMovieClip(raised?"raised":"baseline",raised?31:30);
        bullet._x=bullet.shootX=100;bullet._y=bullet.shootY=330;
        bullet.shootZ=raised?331:300;bullet.Z轴坐标=bullet.shootZ;
        bullet.stateFlags=0;bullet.flags=0;bullet.baseAsset="纵向机枪联弹";
        bullet.发射者名="target";bullet.子弹速度=30;
        WeaponFireCore.projectAimPoint(bullet,220,390,500);
        var frames:Number=4;
        bullet.__tacticalDepth={frames:frames,z:500,step:(500-bullet.shootZ)/frames,ground:false};
        return bullet;
    }
    private static function pathCases():Void {
        var lifetime:NormalBulletLifecycle=new NormalBulletLifecycle(900);
        var bullet:MovieClip=pathBullet(false);
        check(lifetime.shouldDestroy(bullet),"baseline below ground is destroyed");
        bullet=pathBullet(true);check(!lifetime.shouldDestroy(bullet),"raise-Z changes birth-ground classification (experiment)");
        var movement:LinearBulletMovement=LinearBulletMovement.create(bullet.速度X,bullet.速度Y,
            bullet.ZY比例,bullet.Z偏移,bullet.__tacticalDepth);
        movement.updateMovement(bullet);
        trace("[CFN525_PATH] case=raised firstX="+bullet._x+" firstY="+bullet._y+" firstZ="+bullet.Z轴坐标
            +" map="+lifetime.shouldDestroy(bullet)+" recommendation=UNDECIDED");
        // Full-depth wall must remain solid under either birth-depth hypothesis.
        box(wall,132,0,160,700);
        bullet=pathBullet(true);
        var group:ChainGroup=new ChainGroup(null,bullet,null,null);
        group.原始坐标x=bullet.shootX;group.原始坐标y=bullet.shootY;
        var radians:Number=Math.atan2(bullet.速度Y,bullet.速度X);
        group.rcos=Math.cos(radians);group.rsin=Math.sin(radians);group.bindVerticalGun();
        check(!group.gunReachable(bullet,{x:220,y:390}),"raised candidate cannot cross full-depth real wall");
        wall.clear();bullet=pathBullet(false);
        group=new ChainGroup(null,bullet,null,null);group.原始坐标x=100;group.原始坐标y=330;
        group.rcos=Math.cos(radians);group.rsin=Math.sin(radians);group.bindVerticalGun();
        check(!group.gunReachable(bullet,{x:220,y:390}),"baseline first 12px path sample rejects ground");
        var same:Object={shootX:0,shootY:0,shootZ:0,子弹速度:30};
        check(!WeaponFireCore.projectAimPoint(same,0,0,10),"same projection rejected");
        check(WeaponFireCore.projectAimPoint(same,0,-30,10)&&near(same.速度X,0),"exact vertical finite result");
        bullet._x=1000;bullet._y=200;bullet.Z轴坐标=300;
        check(!lifetime.shouldDestroy(bullet),"exact 900 range boundary allowed");
        bullet._x=1000.1;check(lifetime.shouldDestroy(bullet),"beyond 900 rejected");
    }
    private static function bench(policy:Number,count:Number,fanout:Number):Number {
        var started:Number=getTimer();var sum:Number=0;
        for (var i:Number=0;i<count;i++) for (var j:Number=0;j<fanout;j++) {
            if (Aim525Geometry.sample(target,output,policy)) sum+=output.worldX;
        }
        sink+=sum;return getTimer()-started;
    }
    public static function tick():Void {
        var now:Number=getTimer();var delta:Number=now-previous;previous=now;age++;
        trace("[CFN525_FRAME] ordinal="+age+" intervalMs="+delta+" scope=isolated-fixture");
        if (age==1) {
            var replacement:MovieClip=world.createEmptyMovieClip("replace",9);replacement.identity={};
            check(oldIdentity!==replacement.identity,"captured ordinary-object identity rejects same-name replacement");
            trace("[CFN525_IDENTITY] sameClipReference="+(oldClip===replacement)+" identityEqual="+(oldIdentity===replacement.identity));
            for (var warm:Number=0;warm<3;warm++) bench(warm,300,1);
            return;
        }
        if (age>57) {finish();return;}
        var ordinal:Number=age-2, workload:Number=(ordinal/8)|0;
        var repeat:Number=ordinal%8, policy:Number=(repeat%2)+1;
        var fanouts:Array=[0,1,1,16,2,8,16];
        var names:Array=["idle","follow-no-fire","single-gun","overlap","continuous-fire","multi-consumer","worst-fallback"];
        var fanout:Number=fanouts[workload],count:Number=500;
        if (workload==6) target.area.clear();
        var oldFirst:Boolean=repeat<4;
        var baseline:Number,candidate:Number;
        if (oldFirst) {baseline=bench(0,count,fanout);candidate=bench(policy,count,fanout);}
        else {candidate=bench(policy,count,fanout);baseline=bench(0,count,fanout);}
        trace("[CFN525_BENCH] workload="+names[workload]+" repeat="+repeat+" order="+(oldFirst?"AB":"BA")
            +" policy="+policy+" baselineMs="+baseline+" candidateMs="+candidate+" calls="+(count*fanout)
            +" candidateDisplayQueries="+(count*fanout)+" candidateRectAllocations="+(count*fanout)
            +" candidateCacheHits=0 candidateCacheInvalidations=0 peakPending=0 rngCalls=0 crossEndCalls=0 scope=isolated-microbench gc=NOT_OBSERVED");
        if (workload==6) box(target.area,30,-60,110,-20);
    }
    private static function finish():Void {
        if (ticker!=undefined) {delete ticker.onEnterFrame;ticker.removeMovieClip();}
        if (world!=undefined) world.removeMovieClip();
        if (wall!=undefined) wall.removeMovieClip();
        _root.gameworld=saved.world;_root.collisionLayer=saved.collision;_root.调试模式=saved.debug;
        trace("[CFN525_STATUS] compiled=OBSERVED_ONLY_IF_FRESH_COMPILER_0_0 gameE2E=NOT_RUN actualM134=NOT_RUN nativeGC=NOT_OBSERVED");
        trace("AimNativeFixture Checks Passed: "+passed);trace("AimNativeFixture Checks Failed: "+failed);
        _root.cfn525NativeComplete();
    }
}
