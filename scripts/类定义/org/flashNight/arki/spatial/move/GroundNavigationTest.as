import org.flashNight.arki.spatial.move.GroundPathFollower;
import org.flashNight.arki.spatial.move.Mover;
import org.flashNight.neur.Navigation.SceneNavigation;
import org.flashNight.arki.collision.CollisionLayerRenderer;
import org.flashNight.gesh.depth.DepthManager;

/** 原生微测：真实 MovieClip/shape hitTest + canonical 行走/Mover。非实际关卡/帧调度验收。 */
class org.flashNight.arki.spatial.move.GroundNavigationTest {
    private static var passed:Number = 0;
    private static var failed:Number = 0;
    private static var world:MovieClip;
    private static var layer:MovieClip;
    private static var unit:MovieClip;
    private static var owner:Object;
    private static var service:SceneNavigation;
    private static var frame:Number;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++; else { failed++; trace("[FAIL] GroundNavigationTest " + label); }
    }
    private static function rect(x:Number,z:Number,w:Number,h:Number):Void {
        layer.beginFill(0x303030,100);
        layer.moveTo(x,z); layer.lineTo(x+w,z); layer.lineTo(x+w,z+h); layer.lineTo(x,z+h); layer.lineTo(x,z);
        layer.endFill();
    }
    private static function makeUnit(x:Number,z:Number):Void {
        if (unit != null) unit.removeMovieClip();
        unit = world.createEmptyMovieClip("probe",10);
        unit._x=x; unit._y=z; unit.Z轴坐标=z;
        unit.hp=100; unit.NPC=true; unit.操控编号=-1; unit.思考标签=true; unit.待机=false;
        unit.攻击模式="空手"; unit.状态="空手站立"; unit.方向="右";
        unit.行走X速度=4; unit.行走Y速度=2; unit.跑X速度=8; unit.跑Y速度=4;
        unit.被动技能={}; unit.man={}; unit.aabbCollider={updateFromUnitArea:function():Void{}};
        unit.方向改变=function(d:String):Void {this.方向=d;};
        unit.状态改变=function(s:String):Void {this.状态=s;};
        unit.移动=_root.主角函数.移动;
        owner={self:unit,target:null,__navigationGeneration:1,__navigationRequest:null};
        unit.unitAI={type:"Mecenary",data:owner};
        service=SceneNavigation.forWorld(world,layer,CollisionLayerRenderer.revision,0,0,300,210);
        frame=0; _root.server.gameFrame=0; _root.server.currentFrame=0;
    }
    private static function route(points:Array):Object {
        var last:Object=points[points.length-1];
        var request:Object={owner:owner,generation:1,service:service,scene:service,
            revision:CollisionLayerRenderer.revision,sx:unit._x,sz:unit.Z轴坐标,
            gx:last.x,gz:last.y,path:points,status:"ready",speedX:4,speedZ:2};
        owner.__navigationRequest=request;
        return request;
    }
    private static function step(follower:GroundPathFollower, interval:Number):Void {
        frame++; _root.server.gameFrame=frame; _root.server.currentFrame=frame;
        if (frame % interval == 0) follower.issue(unit,frame,interval+1);
        if(unit.移动 === _root.敌人函数.移动) unit.行走();
        else _root.主角函数.行走公共体(unit,false);
    }
    private static function testTurns(interval:Number, enemy:Boolean):Void {
        layer.clear(); rect(42,45,35,70); makeUnit(20,30);
        if(enemy) {
            delete unit.操控编号;
            unit.移动=_root.敌人函数.移动; unit.行走=_root.敌人函数.行走;unit.状态改变=_root.敌人函数.状态改变;
        }
        var follower:GroundPathFollower=new GroundPathFollower(owner);
        check(follower.start(unit,route([{x:100,y:30},{x:100,y:130},{x:140,y:130}]),0),"L start "+interval);
        follower.issue(unit,0,interval+1);
        for (var i:Number=0;i<200 && follower.status=="moving";i++) step(follower,interval);
        check(follower.status=="arrived" && unit._x==140 && unit.Z轴坐标==130,"L arrived "+interval);
        check(follower.isArrivalCurrent(unit),"arrival receipt "+interval);
        unit._x+=40;
        check(!follower.isArrivalCurrent(unit),"later displacement rejected "+interval);
        follower.stop(unit,"fixture-end");
    }
    private static function testBlocked():Void {
        layer.clear(); rect(1,70,30,60); makeUnit(0,100);
        var follower:GroundPathFollower=new GroundPathFollower(owner);
        check(follower.start(unit,route([{x:100,y:100}]),0),"blocked start"); follower.issue(unit,0);
        for(var i:Number=0;i<5;i++)step(follower,4);
        check(follower.status=="moving","five actual attempts do not fail");
        step(follower,4);
        check(follower.status=="blocked" && unit._x==0 && !unit.右行,"six actual attempts fail without teleport");
        follower.stop(unit,"fixture-end");
    }
    private static function testPauseAndOwner():Void {
        layer.clear();makeUnit(20,30);
        var follower:GroundPathFollower=new GroundPathFollower(owner);
        check(follower.start(unit,route([{x:200,y:30}]),0),"pause start");follower.issue(unit,0);
        step(follower,4); var oldX:Number=unit._x;
        _root.暂停=true;
        for(var j:Number=0;j<30;j++){_root.server.currentFrame++;_root.主角函数.行走公共体(unit,false);}
        check(unit._x==oldX && follower.status=="moving","pause no effective attempt");
        _root.暂停=false;step(follower,4);
        check(follower.status=="moving","resume rebuilds sample");
        unit.操控编号=0;unit.右行=true;follower.stop(unit,"manual");
        check(unit.右行 && unit.__groundNavigation==undefined,"manual equal-valued input preserved");
    }
    private static function testNativeIdentity():Void {
        layer.clear();makeUnit(20,30);
        var target:MovieClip=world.createEmptyMovieClip("door",100);
        target._x=100;target._y=30;target.__navigationDoorIdentity={};owner.target=target;
        var follower:GroundPathFollower=new GroundPathFollower(owner);
        check(follower.start(unit,route([{x:100,y:30}]),0),"native door start");follower.issue(unit,0);
        target.removeMovieClip();target=world.createEmptyMovieClip("door",100);target._x=100;target._y=30;target.__navigationDoorIdentity={};
        step(follower,4);
        check(follower.status!="moving" && follower.status!="arrived","same-name door rebinding rejected");
        follower.stop(unit,"fixture-end"); target.removeMovieClip();
        makeUnit(20,30);follower=new GroundPathFollower(owner);
        check(follower.start(unit,route([{x:100,y:30}]),0),"native unit start");follower.issue(unit,0);
        var oldUnit:MovieClip=unit;unit.removeMovieClip();unit=world.createEmptyMovieClip("probe",10);
        unit._x=20;unit._y=30;unit.Z轴坐标=30;unit.unitAI={type:"Mecenary",data:{}};
        follower.issue(oldUnit,1);
        check(follower.status!="moving" && unit.__groundNavigation==undefined,"same-name unit rebinding rejected");
    }
    private static function testSampling():Void {
        layer.clear();makeUnit(40,50);rect(41,45,3,10);
        check(!Mover.isReachableToPoint(unit,42,50,5,false),"short blocked endpoint rejected");
        layer.clear();rect(53,45,1,10);
        check(Mover.isReachableToPoint(unit,51,50,5,false),"sampling does not overshoot endpoint");
    }
    public static function runAllTests():Void {
        passed=failed=0;
        var saved:Object={gameworld:_root.gameworld,collisionLayer:_root.collisionLayer,server:_root.server,
            pause:_root.暂停,control:_root.控制目标,revision:CollisionLayerRenderer.revision,depth:DepthManager.instance};
        world=_root.createEmptyMovieClip("__nav516GroundWorld",_root.getNextHighestDepth());
        layer=_root.createEmptyMovieClip("__nav516GroundCollision",_root.getNextHighestDepth());
        _root.gameworld=world;_root.collisionLayer=layer;_root.server={gameFrame:0,currentFrame:0};
        _root.暂停=false;_root.控制目标="player";CollisionLayerRenderer.revision=516;
        DepthManager.instance=new DepthManager(world); // 未标定，微测不操作 WorldY 排序域。
        var started:Number=getTimer();
        try {
            testTurns(4,false);testTurns(8,false);testTurns(16,false);testTurns(4,true);testBlocked();testPauseAndOwner();testNativeIdentity();testSampling();
        } finally {
            DepthManager.instance.dispose();DepthManager.instance=saved.depth;
            world.removeMovieClip();layer.removeMovieClip();unit=null;owner=null;service=null;
            _root.gameworld=saved.gameworld;_root.collisionLayer=saved.collisionLayer;_root.server=saved.server;
            _root.暂停=saved.pause;_root.控制目标=saved.control;CollisionLayerRenderer.revision=saved.revision;
        }
        trace("NavigationNativeMicro elapsedMs="+(getTimer()-started)+" actualFrameTiming=NOT_MEASURED");
        trace("GroundNavigationTest Tests Passed: "+passed);
        trace("GroundNavigationTest Tests Failed: "+failed);
    }
}
