import org.flashNight.arki.scene.SceneCollisionManager;
import org.flashNight.arki.collision.CollisionLayerRenderer;
import org.flashNight.naki.DataStructures.Dictionary;
import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.arki.unit.UnitComponent.Targetcache.FactionManager;

/** 原生 MovieClip 同路径重建、生产碰撞层和位移入口；此夹具不进入 loader。 */
class org.flashNight.arki.spatial.move.GroundTargetMotionTest {
    private static var api:Object;
    private static var hero:MovieClip, enemy:MovieClip, action:MovieClip, wall:MovieClip;
    private static var passed:Number, failed:Number;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else { failed++; trace("[FAIL] GroundTargetMotion " + label); }
    }

    private static function place(mc:MovieClip, x:Number, z:Number):Void {
        mc._x = x;
        mc._y = mc.Z轴坐标 = z;
    }

    private static function setFixtureFactions():Void {
        hero.是否为敌人 = false;
        enemy.是否为敌人 = true;
        check(FactionManager.areUnitsEnemies(hero, enemy) === true, "fixture player/enemy hostility");
    }

    private static function reset():Void {
        wall.clear();
        place(hero, 250, 200);
        place(enemy, 400, 240);
        setFixtureFactions();
        hero.攻击目标 = enemy._name;
        hero.飞行浮空 = hero.浮空 = false;
        hero.方向 = "右";
        hero._xscale = 100;
        hero.aabbCollider.updateFromUnitArea(hero);
        hero.刷新 = hero.转向 = hero.排序 = 0;
        hero.移动记录 = [];
        hero.hp = enemy.hp = 100;
        delete hero.起始Y;
        delete hero.上次排序;
        action.速度上限 = 35;
        action.速度下限 = 15;
        action.追踪持续帧 = 8;
        api.captureTarget(action);
    }

    private static function draw(x:Number, z:Number, width:Number, height:Number):Void {
        wall.beginFill(0);
        wall.moveTo(x,z); wall.lineTo(x+width,z); wall.lineTo(x+width,z+height);
        wall.lineTo(x,z+height); wall.lineTo(x,z); wall.endFill();
    }

    private static function boundaries():Void {
        reset();
        for (var x:Number=0; x<=1000; x+=1000) {
            for (var z:Number=0; z<=700; z+=700) {
                place(hero,x,z);
                var sx:Number = x == 0 ? -1 : 1;
                var sz:Number = z == 0 ? -1 : 1;
                check(!api.checkedFourWay(action,0,sz*301,0,sx*301,action.motionAction)
                      && hero._x==x && hero.Z轴坐标==z && hero.刷新==0, "corner "+x+","+z);
            }
        }
        reset(); place(enemy,hero._x+130,hero.Z轴坐标);
        org.flashNight.neur.Server.CombatMotionTelemetry.enableForTest(true);
        var zero:Boolean = api.followAxes(action,130,undefined,undefined,undefined,action.motionAction);
        var sample:Object = org.flashNight.neur.Server.CombatMotionTelemetry.inspectForTest().events[0];
        org.flashNight.neur.Server.CombatMotionTelemetry.resetForTest();
        check(zero && sample.result == "NO_OP" && sample.startX == sample.endX && sample.startZ == sample.endZ
              && hero.刷新 == 0, "accepted zero movement emits NO_OP and skips AABB refresh");
        reset();place(hero,110,100);place(enemy,120,100);
        check(!api.followAxes(action,130) && hero._x==110, "offset outside map");
        reset();draw(295,210,12,60);
        check(api.checkedFourWay(action,0,40,0,50,action.motionAction)==false
              && hero._x==250 && hero._y==200 && hero.转向==0 && hero.刷新==0, "Z then blocked X");
        reset();draw(395,220,12,5);
        check(!api.followAxes(action,0) && hero._x==250 && hero._y==200 && hero.刷新==0, "X then blocked Z");
        for (var phase:Number=0; phase<2; phase+=0.25) {
            reset();draw(280+phase,190,2.5,20);
            check(!api.followAxes(action,0), "thin wall phase "+phase);
        }
        reset();place(hero,100,200);place(enemy,900,200);
        check(!api.followAxes(action,0) && hero._x==100, "over sample budget");
        place(enemy,868,200);
        check(api.followAxes(action,0) && hero._x==868, "768px exact budget");
        reset();hero.area.removeMovieClip();
        check(!api.followAxes(action,0) && hero._x==250 && hero.刷新==0,"missing area");
        hero.createEmptyMovieClip("area",5);
        reset();draw(245,197,10,10);
        check(!api.followAxes(action,10) && hero._x==250 && hero.刷新==0 && action.motionReject=="invalid-origin", "invalid source");
    }

    private static function heights():Void {
        reset();hero.方向="左";place(enemy,245,199.5);
        hero.浮空=true; hero._y=-10; hero.起始Y=230;
        check(api.followAxes(action,20) && hero._x==265 && hero._y==-10.5
             && hero.Z轴坐标==199.5 && hero.起始Y==229.5 && hero.上次排序==-10.5, "negative distance and airborne -.5");
        reset();hero.浮空=true;hero._y=0;hero.起始Y=195;enemy.Z轴坐标=200.5;
        check(api.followAxes(action,0) && hero._y==0.5 && hero.起始Y==195.5
              && hero.Z轴坐标==200.5 && hero.刷新==1, "airborne +.5 refresh once");
        reset();hero.浮空=true;
        check(!api.followAxes(action,10) && hero._x==250 && hero.排序==0 && hero.刷新==0,
              "missing airborne origin refuses whole move");
        enemy.Z轴坐标=200;
        check(api.followAxes(action,10) && hero.起始Y===undefined, "pure X needs no airborne origin");
        reset();hero.飞行浮空=true;check(!api.followAxes(action,0) && hero.刷新==0, "flight");
        hero.飞行浮空=false;hero.方向="";check(!api.followAxes(action,0), "invalid facing");
        reset();check(!api.followAxes(action,NaN) && !api.followAxes(action,10,0,Infinity)
              && !api.checkedFourWay(action,0,NaN,0,10,action.motionAction), "non-finite requests");
        check(api.followAxes(action,100,0,75,30) && hero._x==300 && hero.Z轴坐标==230, "Ichimonji caps");
    }

    private static function rushes():Void {
        var ws:Array=[5.6,5.8,8.3], mins:Array=[3,2,3], times:Array=[8,5,8];
        var first:Array=[433.2,438.4,425.1], inputs:Array=[0,.05,-.05,.5,-.5,140,-140,300,-300];
        for(var n:Number=0;n<3;n++){
            for(var i:Number=0;i<inputs.length;i++){
                for(var j:Number=-2;j<=2;j++){
                    reset();var dx:Number=inputs[i],dz:Number=j==0?0:(Math.abs(j)==1?8*j:15*j);
                    place(hero,500,450);place(enemy,500-dx,450-dz);
                    action.速度上限=7*ws[n];action.速度下限=mins[n]*ws[n];action.追踪持续帧=times[n];
                    api.lockRush(action);
                    var ok:Boolean=api.advanceRush(action,n==2?-1:1,1,true,action.motionAction);
                    check(ok && isFinite(hero.Z轴坐标) && Math.abs(450-hero.Z轴坐标)<=Math.abs(dz)+0.001
                        && Math.abs(action.速度Z)<=Math.abs(action.速度X)+0.001, "rush "+n+"/"+i+"/"+j);
                    if(dx==.5 && dz==30)check(Math.abs(hero.Z轴坐标-first[n])<.001, "historical first Z "+n);
                }
            }
        }
        reset();api.lockRush(action);var z:Number=hero.Z轴坐标;
        check(api.advanceRush(action,-1,-1,false,action.motionAction) && hero._x<250 && hero.Z轴坐标<z && hero.方向=="右", "both axes retreat");
        reset();api.lockRush(action);check(api.advanceRush(action) && hero._x>250, "original one argument rush");
        reset();api.lockRush(action);check(api.advanceRush(action,1,1,true), "explicit synchronous rush");
        reset();check(api.checkedFourWay(action,0,4,0,10), "synchronous four way");
        reset();action.速度下限=36;api.lockRush(action);
        check(isNaN(action.追踪编号) && action.左速度==0 && !api.advanceRush(action), "invalid cap clears lock");
        reset();place(enemy,250,240);api.lockChase(action,.8,1.1);
        check(action.速度X==0 && Math.abs(action.速度Z+4.4)<.0001, "continuous same-column limit");
        action.速度上限=0;api.lockChase(action,1,1);
        check(action.速度X==0 && action.速度Z==0, "zero cap at zero dx");
        for(var k:Number=1;k<=600;k++){
            var gap:Number=(k%2?1:-1)*(k/3),cap:Number=k%23+1,frames:Number=k%25+1;
            var rx:Number=(7+k%5)/10,rz:Number=(7+k%4)/10;
            var oldX:Number=Math.max(-cap,Math.min(cap,gap/frames))*rx;
            var ratio:Number=api.chaseScale(gap,cap,frames);
            check(Math.abs(gap*ratio*rx-oldX)<.000001 && Math.abs(30*ratio*rx*rz-oldX*30/gap*rz)<.000001,"slope "+k);
        }
    }

    private static function identities(world:MovieClip):Void {
        reset();var old:MovieClip=action, token:Number=action.motionAction;
        var late:Function=function():Boolean { return api.checkedFourWay(old,0,4,0,10,token); };
        action.removeMovieClip();action=hero.createEmptyMovieClip("man",3);
        api.captureTarget(action);
        check(old === action && token !== action.motionAction && !late() && hero.刷新==0
              && hero._x==250 && hero._y==200 && hero.转向==0 && hero.排序==0, "rebound old callback after fresh lock");
        check(api.checkedFourWay(action,0,4,0,10,action.motionAction) && hero._x==260, "fresh callback works");
        reset();hero.索敌目标列表=[{敌人:enemy}];api.captureCandidates(action);
        check(api.isCandidateCurrent(action,0),"original candidate");
        var originalList:Array = action.motionCandidates;
        hero.索敌目标列表 = hero.索敌目标列表.concat();
        check(api.isCandidateCurrent(action, 0, action.motionAction) && action.motionCandidates === originalList,
              "new parent list preserves the action-owned candidate snapshot");
        enemy.removeMovieClip();enemy=world.createEmptyMovieClip("target",2);
        place(enemy,400,240);enemy.hp=100;var prior=enemy.__dictUID;
        setFixtureFactions();
        check(!api.isCandidateCurrent(action,0) && !api.followAxes(action,10) && prior===enemy.__dictUID,
              "rebound target and candidate not signed by consumer");
        api.captureTarget(action);api.captureCandidates(action);
        enemy.hp=0;check(!api.followAxes(action,10),"dead target");
        hero.攻击目标="无";api.captureTarget(action);enemy.hp=100;hero.攻击目标=enemy._name;
        check(!api.followAxes(action,10) && isNaN(action.追踪编号),"failed recapture clears credentials");
        reset();
        var newWorld:MovieClip = _root.createEmptyMovieClip("__gmtOther", _root.getNextHighestDepth());
        try {
            _root.gameworld = newWorld;
            check(!api.followAxes(action,10) && hero.刷新==0,"scene replaced");
        } finally {
            _root.gameworld = world;
            newWorld.removeMovieClip();
        }
    }

    private static function configureHero():Void {
        hero.createEmptyMovieClip("area", 5);
        hero.aabbCollider = {
            updateFromUnitArea: function(u:MovieClip):Void {
                u.刷新++;
                this.left = u._x - 4;
                this.right = u._x + 4;
                this.top = u._y - 6;
                this.bottom = u._y;
            }
        };
        hero.方向改变 = function(direction:String):Void { this.方向 = direction; this.转向++; };
        hero.移动 = function(direction:String, distance:Number):Void {
            this.移动记录.push({direction: direction, distance: distance});
            if (direction == "左") this._x -= distance;
            else if (direction == "右") this._x += distance;
            else {
                var dz:Number = direction == "上" ? -distance : distance;
                this.Z轴坐标 += dz;
                this._y += dz;
            }
        };
    }

    private static function mountFixture(world:MovieClip):Void {
        _root.gameworld = world;
        wall = world.createEmptyMovieClip("wall", 4);
        _root.collisionLayer = wall;
        hero = world.createEmptyMovieClip("hero", 1);
        enemy = world.createEmptyMovieClip("target", 2);
        action = hero.createEmptyMovieClip("man", 3);
        configureHero();
    }

    private static function createEnemy(name:String, depth:Number, x:Number, z:Number):MovieClip {
        var clip:MovieClip = _root.gameworld.createEmptyMovieClip(name, depth);
        place(clip, x, z);
        clip.hp = 100;
        clip.是否为敌人 = true;
        return clip;
    }

    private static function watchWall():Void {
        wall.originalHitTest = wall.hitTest;
        wall.hitChecks = 0;
        wall.hitTest = function(x:Number, z:Number, precise:Boolean):Boolean {
            this.hitChecks++;
            return this.originalHitTest.call(this, x, z, precise);
        };
    }

    private static function restoreWall():Void {
        wall.hitTest = wall.originalHitTest;
        delete wall.originalHitTest;
        delete wall.hitChecks;
    }

    private static function targetCleared():Boolean {
        return typeof action.追踪编号 == "number" && isNaN(action.追踪编号)
            && action.motionTargetName === undefined && action.敌方目标 === undefined;
    }

    private static function snapshot():Array {
        var box:Object = hero.aabbCollider;
        var ids:Array = action.motionCandidateIDs;
        var state:Array = [
            _root.gameworld.__dictUID, hero.__dictUID, action.__dictUID,
            action.motionWorld, action.motionActor, action.motionAction, action.追踪编号,
            action.motionTargetName, action.敌方目标, action.追踪目标, action.是否追踪,
            action.敌人顺序, action.motionReject, action.motionCandidates, ids, hero.索敌目标列表,
            hero.攻击目标, hero._x, hero._y, hero.Z轴坐标, hero.起始Y, hero.方向, hero._xscale,
            hero.getDepth(), box.left, box.right, box.top, box.bottom,
            hero.刷新, hero.转向, hero.排序, hero.上次排序, hero.移动记录.length
        ];
        return ids != null ? state.concat(ids) : state;
    }

    private static function unchanged(before:Array):Boolean {
        var after:Array = snapshot();
        if (before == null || before.length != after.length) return false;
        for (var i:Number = 0; i < before.length; i++) {
            if (typeof before[i] == "number" && isNaN(before[i])) {
                if (typeof after[i] != "number" || !isNaN(after[i])) return false;
            } else if (before[i] !== after[i]) return false;
        }
        return true;
    }

    private static function localAndLegacyTargets():Void {
        reset();
        var other:MovieClip = createEnemy("globalTarget", 20, 350, 210);
        watchWall();
        var owner:Number = api.beginContext(action);
        check(targetCleared() && api.isActionCurrent(action, owner) && wall.hitChecks == 0, "context starts without a target");
        check(api.captureTarget(action, enemy, owner) === enemy && wall.hitChecks == 2,
              "explicit capture locks A with one origin and one target check");
        restoreWall();
        hero.攻击目标 = other._name;
        check(FactionManager.areUnitsEnemies(hero, other) && api.followAxes(action, 10, undefined, undefined, undefined, owner)
              && hero._x == 390 && hero.Z轴坐标 == 240 && hero.攻击目标 === other._name
              && action.追踪编号 === enemy.__dictUID, "axes keep local A while global B lives");
        place(hero, 250, 200);
        api.followSlash(action, 10, owner);
        var moves:Array = hero.移动记录;
        check(hero._x == 390 && hero.Z轴坐标 == 240 && hero.攻击目标 === other._name
              && moves.length == 2 && moves[0].direction === "右" && moves[0].distance === 140
              && moves[1].direction === "下" && moves[1].distance === 40, "slash keeps A and commits X then Z through Mover");
        var mover:Function = hero.移动;
        hero.移动 = function(direction:String, distance:Number):Void {
            this.移动记录.push({direction: direction, distance: distance});
        };
        place(hero, 250, 200);
        hero.移动记录 = [];
        api.followSlash(action, 10, owner);
        check(hero._x == 250 && hero.Z轴坐标 == 200 && hero.移动记录.length == 1
              && hero.移动记录[0].direction === "右", "slash skips Z when Mover did not reach X");
        hero.移动 = mover;

        place(hero, 250, 200);
        hero.方向 = "左";
        check(api.followAxes(action, 130, undefined, undefined, undefined, owner)
              && hero._x == 530 && hero.方向 === "左", "undefined caps preserve back-facing negative displacement");
        var before:Array = snapshot();
        check(!api.followAxes(action, 130, NaN, undefined, undefined, owner) && unchanged(before), "NaN minimum rejects");
        check(!api.followAxes(action, 130, undefined, Infinity, undefined, owner) && unchanged(before), "infinite X cap rejects");
        check(!api.followAxes(action, 130, undefined, undefined, NaN, owner) && unchanged(before), "NaN Z cap rejects");

        reset();
        check(api.captureTarget(action) === enemy && action.motionTargetName === hero.攻击目标, "legacy capture takes global target");
        check(api.checkedFourWay(action, 0, 4, 0, 10) && hero._x == 260, "enemy four-way follows matching global name");
        api.lockRush(action);
        owner = action.motionAction;
        check(api.advanceRush(action, 1, 1, true, owner) && hero._x > 260, "enemy rush follows matching global name");
        hero.攻击目标 = other._name;
        before = snapshot();
        check(!api.checkedFourWay(action, 0, 4, 0, 10, owner) && unchanged(before), "enemy four-way rejects changed global name");
        check(!api.advanceRush(action, 1, 1, true, owner) && unchanged(before), "enemy rush rejects changed global name");
        other.removeMovieClip();
    }

    private static function captureAndFreeContext():Void {
        reset();
        var other:MovieClip = createEnemy("globalTarget", 20, 350, 210);
        var owner:Number = action.motionAction;
        hero.攻击目标 = other._name;
        action.是否追踪 = true;
        action.motionReject = "sentinel";
        watchWall();
        var before:Array = snapshot();
        check(api.captureTarget(action, enemy) === undefined && unchanged(before) && wall.hitChecks == 0,
              "two-argument capture has no side effects");
        check(api.captureTarget(action, undefined, owner) === undefined && targetCleared()
              && api.isActionCurrent(action, owner) && action.是否追踪 === true && hero.攻击目标 === other._name
              && wall.hitChecks == 1, "explicit missing target preserves context and tracking intent");
        action.是否追踪 = false;
        check(api.canMoveAction(action, owner) && wall.hitChecks == 2 && targetCleared(), "no-target Shift context permits free movement");

        draw(245, 197, 10, 10);
        action.motionReject = "sentinel";
        wall.hitChecks = 0;
        owner = api.beginContext(action);
        before = snapshot();
        check(api.isActionCurrent(action, owner) && unchanged(before) && wall.hitChecks == 0,
              "context signing and liveness do not query blocked origin");
        check(!api.canMoveAction(action, owner) && action.motionReject === "invalid-origin" && wall.hitChecks == 1,
              "free gate checks origin and records rejection");
        wall.clear();
        check(api.canMoveAction(action, owner) && action.motionReject === undefined && wall.hitChecks == 2,
              "valid origin clears the old rejection");
        hero.hp = Infinity;
        check(isNaN(api.beginContext(action)) && targetCleared() && isNaN(action.motionWorld)
              && isNaN(action.motionActor) && isNaN(action.motionAction) && wall.hitChecks == 2,
              "non-finite actor HP clears credentials without collision work");
        restoreWall();
        other.removeMovieClip();
    }

    private static function replaceOwner(kind:String):Void {
        var world:MovieClip = _root.gameworld;
        if (kind == "world") {
            var name:String = world._name;
            var depth:Number = world.getDepth();
            world.removeMovieClip();
            mountFixture(_root.createEmptyMovieClip(name, depth));
        } else {
            if (kind == "actor") {
                var actorDepth:Number = hero.getDepth();
                hero.removeMovieClip();
                hero = world.createEmptyMovieClip("hero", actorDepth);
                configureHero();
            } else {
                action.removeMovieClip();
            }
            action = hero.createEmptyMovieClip("man", 3);
        }
        reset();
        action.追踪目标 = "replacement";
        action.是否追踪 = false;
        action.敌人顺序 = 7;
        action.motionReject = "replacement";
    }

    private static function rejectStaleOwner(oldAction:MovieClip, owner:Number, kind:String):Void {
        var other:MovieClip = createEnemy("freshCandidate", 20, 350, 210);
        var list:Array = [{敌人: enemy}, {敌人: other}];
        hero.索敌目标列表 = list;
        var freshOwner:Number = action.motionAction;
        api.captureCandidates(action, freshOwner);
        var before:Array = snapshot();
        check(!api.isActionCurrent(oldAction, owner) && !api.isActionCurrent(action, owner)
              && api.isCandidateCurrent(action, 1, freshOwner), kind + " fresh lock rejects old numeric owner");
        check(!api.followAxes(oldAction, 10, undefined, undefined, undefined, owner) && unchanged(before), kind + " stale axes");
        api.followSlash(oldAction, 10, owner);
        check(unchanged(before), kind + " stale slash");
        check(!api.canMoveAction(oldAction, owner) && unchanged(before), kind + " stale free gate");
        check(api.captureTarget(oldAction, other, owner) === undefined && unchanged(before), kind + " stale capture");

        hero.索敌目标列表 = [{敌人: other}];
        before = snapshot();
        api.captureCandidates(oldAction, owner);
        check(unchanged(before), kind + " stale candidate capture");
        hero.索敌目标列表 = list;
        check(!api.isCandidateCurrent(oldAction, 1, owner), kind + " stale candidate check");
        enemy.hp = 0;
        action.敌人顺序 = 0;
        before = snapshot();
        api.advanceFollowCandidate(oldAction, owner);
        check(unchanged(before) && wall.hitChecks == 0, kind + " stale recovery on an ended lock");
        enemy.hp = 100;
        check(api.canMoveAction(action, freshOwner) && api.followAxes(action, 10, undefined, undefined, undefined, freshOwner)
              && hero._x == 390 && hero.Z轴坐标 == 240, kind + " fresh owner can move");
        other.removeMovieClip();
    }

    private static function staleOwnerCallback(oldAction:MovieClip, owner:Number, kind:String):Function {
        return function():Void { rejectStaleOwner(oldAction, owner, kind); };
    }

    private static function staleOwners():Void {
        var kinds:Array = ["action", "actor", "world"];
        for (var i:Number = 0; i < kinds.length; i++) {
            reset();
            var kind:String = kinds[i];
            var late:Function = staleOwnerCallback(action, action.motionAction, kind);
            replaceOwner(kind);
            hero.浮空 = true;
            hero._y = 170;
            hero.起始Y = 215;
            watchWall();
            late();
            restoreWall();
        }
    }

    private static function selectionPhases():Void {
        reset();
        var probe:Object = {selected: enemy};
        hero.selectionProbe = probe;
        hero.按距离索敌 = function(range:Number, force:Boolean, property:String, order:String) {
            var state:Object = this.selectionProbe;
            state.args = [arguments.length, range, force, property, order];
            this.man.是否追踪 = false;
            return state.selected;
        };
        hero.索敌目标列表 = [{敌人: enemy}];
        action.是否追踪 = true;
        action.敌人顺序 = 7;
        draw(395, 235, 10, 10);
        check(api.selectFollowPhase(action, 180, true, "距离", "升序", true, false)
              && api.isActionCurrent(action, action.motionAction) && action.追踪目标 === enemy
              && action.是否追踪 === true && targetCleared(), "failed capture preserves pre-selector tracking intent");
        var args:Array = probe.args;
        check(args[0] === 4 && args[1] === 180 && args[2] === true && args[3] === "距离" && args[4] === "升序"
              && action.敌人顺序 === 7, "single-phase selection forwards four arguments and keeps the cursor");
        wall.clear();
        probe.selected = false;
        check(api.selectFollowPhase(action, 180, false, "距离", "升序", false, false) && action.追踪目标 === false
              && action.是否追踪 === false && targetCleared() && api.canMoveAction(action, action.motionAction),
              "empty selector allows free movement");
        probe.selected = enemy;
        check(api.selectFollowPhase(action, 180, false, "距离", "升序", false, false)
              && action.敌方目标 === enemy && action.是否追踪 === false && api.canMoveAction(action, action.motionAction),
              "Shift intent permits free movement even with a valid selection");
    }

    private static function invalidSelectionInputs():Void {
        var ranges:Array = [NaN, -1, Infinity, 180];
        watchWall();
        for (var i:Number = 0; i < ranges.length; i++) {
            reset();
            var owner:Number = action.motionAction;
            hero.索敌目标列表 = [{敌人: enemy}];
            api.captureCandidates(action, owner);
            var ids:Array = action.motionCandidateIDs;
            hero.selectionCalls = 0;
            hero.按距离索敌 = function():Boolean { this.selectionCalls++; return false; };
            action.追踪目标 = enemy;
            action.是否追踪 = true;
            action.敌人顺序 = 7;
            if (i == 3) hero.Z轴坐标 = NaN;
            wall.hitChecks = 0;
            check(api.selectFollowPhase(action, ranges[i], false, "距离", "顺序", i == 0, true)
                  && hero.selectionCalls === 0 && wall.hitChecks === 0 && api.isActionCurrent(action, owner)
                  && targetCleared() && action.追踪目标 === undefined && action.是否追踪 === true
                  && action.motionCandidates === undefined && action.motionCandidateIDs === ids && ids.length === 0
                  && action.敌人顺序 === 0, "invalid range or origin keeps tracking without calling selector " + i);
        }
        hero.Z轴坐标 = 200;
        restoreWall();
        delete hero.按距离索敌;
        delete hero.selectionCalls;
    }

    private static function explicitSelectorArgs(probe:Object, range:Number, force:Boolean,
            property:String, order:String, retained:MovieClip):Boolean {
        var args:Array = probe.args;
        return args != null && args[0] === 7 && args[1] === range && args[2] === force
            && args[3] === property && args[4] === order && args[5] === true && args[6] === retained;
    }

    private static function optInSelectionPhases():Void {
        reset();
        var other:MovieClip = createEnemy("globalTarget", 20, 470, 210);
        other.hp = 300;
        var fallback:MovieClip = createEnemy("fallbackTarget", 21, 430, 220);
        var first:Array = [{敌人: enemy}, {敌人: fallback}, {敌人: other}];
        var next:Array = first.concat();
        var probe:Object = {nearest: enemy, strongest: other, list: first};
        hero.selectionProbe = probe;
        // 专用 TestLoader 未载入生产索敌函数。此处验证阶段入口的实参与捕获。
        hero.按距离索敌 = function(range:Number, force:Boolean, property:String, order:String,
                explicitRetain:Boolean, retained:MovieClip, phase:Object):MovieClip {
            var state:Object = this.selectionProbe;
            state.args = [arguments.length, range, force, property, order, explicitRetain, retained];
            this.索敌目标列表 = state.list;
            if (state.replaceRetained && retained != null) {
                phase.seal(phase, this.索敌目标列表, retained);
                var name:String = retained._name;
                var depth:Number = retained.getDepth();
                retained.removeMovieClip();
                state.replacement = createEnemy(name, depth, 400, 240);
                this.索敌目标列表 = [{敌人: state.replacement}];
                this.man.是否追踪 = false;
                return retained;
            }
            if (!force && retained != null) {
                var dx:Number = retained._x - this._x;
                var dz:Number = retained.Z轴坐标 - this.Z轴坐标;
                if (dx * dx + dz * dz <= range * range) {
                    phase.seal(phase, this.索敌目标列表, retained);
                    return retained;
                }
            }
            var selected:MovieClip = property === "血量" && order === "倒序" ? state.strongest : state.nearest;
            phase.seal(phase, this.索敌目标列表, selected);
            this.攻击目标 = selected._name;
            return selected;
        };

        action.是否追踪 = true;
        check(api.selectFollowPhase(action, 550, false, "距离", "顺序", true, true)
              && explicitSelectorArgs(probe, 550, true, "距离", "顺序", undefined)
              && action.敌方目标 === enemy && action.motionCandidates === first && action.敌人顺序 === 0,
              "initial opt-in forces a fresh selection and captures its candidates");
        var owner:Number = action.motionAction;
        var ids:Array = action.motionCandidateIDs;
        var localUID:Number = action.追踪编号;
        hero.攻击目标 = other._name;
        probe.list = next;
        action.敌人顺序 = 2;
        check(api.selectFollowPhase(action, 550, false, "距离", "顺序", false, true)
              && explicitSelectorArgs(probe, 550, false, "距离", "顺序", enemy)
              && action.追踪目标 === enemy && action.敌方目标 === enemy && action.追踪编号 === localUID
              && action.是否追踪 === true && hero.攻击目标 === other._name && api.isActionCurrent(action, owner)
              && action.motionCandidates === next && action.motionCandidateIDs === ids && action.敌人顺序 === 0,
              "phase two retains live local A while global B stays selected");

        check(api.selectFollowPhase(action, 550, true, "血量", "倒序", false, true)
              && explicitSelectorArgs(probe, 550, true, "血量", "倒序", undefined)
              && other.hp > enemy.hp && action.敌方目标 === other && action.是否追踪 === true,
              "E forces a highest-HP selection even with a live local lock");

        api.captureTarget(action, enemy, owner);
        enemy.hp = 0;
        probe.nearest = fallback;
        check(hero.攻击目标 === other._name && api.selectFollowPhase(action, 550, false, "距离", "顺序", false, true)
              && explicitSelectorArgs(probe, 550, true, "距离", "顺序", undefined)
              && action.敌方目标 === fallback && action.是否追踪 === true,
              "dead local A forces a fresh selection while global B is alive");

        enemy.hp = 100;
        place(enemy, hero._x + 551, hero.Z轴坐标);
        api.captureTarget(action, enemy, owner);
        check(api.selectFollowPhase(action, 550, false, "距离", "顺序", false, true)
              && explicitSelectorArgs(probe, 550, false, "距离", "顺序", enemy)
              && action.敌方目标 === fallback && action.追踪编号 === fallback.__dictUID,
              "phase range rejects distant local A and signs fresh C");

        action.是否追踪 = false;
        check(api.selectFollowPhase(action, 550, true, "血量", "倒序", false, true)
              && explicitSelectorArgs(probe, 550, true, "血量", "倒序", undefined)
              && action.敌方目标 === other && action.是否追踪 === false && api.canMoveAction(action, owner),
              "E selection still runs while the sampled Shift intent allows free movement");
        action.是否追踪 = true;
        check(api.selectFollowPhase(action, 550, false, "距离", "顺序", false, true)
              && explicitSelectorArgs(probe, 550, false, "距离", "顺序", other)
              && action.敌方目标 === other && action.是否追踪 === true,
              "next phase with Shift and E released restores default tracking");

        place(enemy, 400, 240);
        api.captureTarget(action, enemy, owner);
        action.敌人顺序 = 2;
        probe.replaceRetained = true;
        var accepted:Boolean = api.selectFollowPhase(action, 550, false, "距离", "顺序", false, true);
        check(accepted && probe.replacement != null && enemy === probe.replacement
              && explicitSelectorArgs(probe, 550, false, "距离", "顺序", probe.replacement)
              && probe.replacement.__dictUID === undefined && targetCleared()
              && action.追踪目标 === undefined && action.是否追踪 === true && api.isActionCurrent(action, owner)
              && hero.索敌目标列表[0].敌人 === probe.replacement && action.motionCandidates === undefined
              && action.motionCandidateIDs === ids && ids.length === 0 && action.敌人顺序 === 0
              && !api.isCandidateCurrent(action, 0, owner),
              "retained UID mismatch clears the snapshot without signing the replacement");
        enemy = probe.replacement;
        delete hero.selectionProbe;
        delete hero.按距离索敌;
        other.removeMovieClip();
        fallback.removeMovieClip();
    }

    private static function selectionCandidateSnapshot():Void {
        reset();
        var foreign:MovieClip = createEnemy("foreignSelection", 20, 350, 210);
        var backup:MovieClip = createEnemy("samePhaseBackup", 21, 410, 210);
        hero.phaseList = [{敌人: enemy}, {敌人: backup}];
        hero.dispatcher = {
            replacementList: [{敌人: enemy}, {敌人: foreign}, {敌人: backup}],
            publish: function(eventName:String, unit:MovieClip, target:MovieClip):Void {
                if (this.replacementList != null) unit.索敌目标列表 = this.replacementList;
            }
        };
        hero.按距离索敌 = function():MovieClip {
            this.索敌目标列表 = this.phaseList;
            var selected:MovieClip = this._parent.target;
            arguments[6].seal(arguments[6], this.phaseList, selected);
            this.dispatcher.publish("aggroSet", this, selected);
            return selected;
        };

        action.是否追踪 = true;
        check(api.selectFollowPhase(action, 550, true, "距离", "顺序", true, true)
              && action.敌方目标 === enemy && action.是否追踪 === true && action.敌人顺序 === 0
              && hero.索敌目标列表 === hero.dispatcher.replacementList && action.motionCandidates === hero.phaseList
              && foreign.__dictUID === undefined, "aggroSet list replacement cannot become the action's candidates");
        enemy.hp = 0;
        api.advanceFollowCandidate(action, action.motionAction);
        check(action.敌方目标 === backup && action.敌人顺序 == 1 && foreign.__dictUID === undefined,
              "death uses the outer phase backup even when the nested list shares its first enemy");
        enemy.hp = 100;
        delete hero.dispatcher.replacementList;
        hero.phaseList = [{敌人: foreign}, {敌人: enemy}];
        check(api.selectFollowPhase(action, 550, true, "距离", "随机", false, true)
              && action.敌方目标 === enemy && action.motionCandidates === hero.phaseList
              && api.isCandidateCurrent(action, 1, action.motionAction),
              "random selection can capture the list when the selected target is after the first slot");
        delete hero.phaseList;
        delete hero.dispatcher;
        delete hero.按距离索敌;
        foreign.removeMovieClip();
        backup.removeMovieClip();
    }

    private static function reentrantSelection():Void {
        var kinds:Array = ["action", "actor", "world"];
        for (var i:Number = 0; i < kinds.length; i++) {
            reset();
            var kind:String = kinds[i];
            var probe:Object = {kind: kind, selected: enemy, calls: 0};
            hero.selectionProbe = probe;
            hero.按距离索敌 = function():MovieClip {
                var state:Object = this.selectionProbe;
                state.calls++;
                replaceOwner(state.kind);
                state.fresh = snapshot();
                return state.selected;
            };
            action.是否追踪 = true;
            var owner:Number = action.motionAction;
            var accepted:Boolean = api.selectFollowPhase(action, 180, false, "距离", "升序", i == 0, true);
            check(!accepted && probe.calls === 1 && owner !== action.motionAction && action.敌方目标 === enemy
                  && api.isActionCurrent(action, action.motionAction), kind + " replaced in selector rejects phase");
            check(unchanged(probe.fresh), kind + " replaced in selector receives no post-event writes");
        }
    }

    private static function candidateCapture():Void {
        reset();
        var ally:MovieClip = createEnemy("ally", 20, 350, 210);
        ally.是否为敌人 = false;
        var badHP:MovieClip = createEnemy("badHP", 21, 360, 220);
        badHP.hp = Infinity;
        hero.索敌目标列表 = [{敌人: enemy}, {敌人: ally}, {敌人: hero}, {敌人: badHP}, {}];
        var owner:Number = action.motionAction;
        api.captureCandidates(action, owner);
        var ids:Array = action.motionCandidateIDs;
        check(api.isCandidateCurrent(action, 0, owner) && ids.length === 5 && isNaN(ids[1])
              && isNaN(ids[2]) && isNaN(ids[3]) && isNaN(ids[4]) && ally.__dictUID === undefined
              && badHP.__dictUID === undefined, "only live hostile candidates are signed");
        check(!api.isCandidateCurrent(action, NaN, owner) && !api.isCandidateCurrent(action, Infinity, owner)
              && !api.isCandidateCurrent(action, -1, owner) && !api.isCandidateCurrent(action, 0.5, owner)
              && !api.isCandidateCurrent(action, 5, owner), "candidate index requires a finite in-range integer");
        hero.索敌目标列表 = undefined;
        api.captureCandidates(action, owner);
        check(action.motionCandidates === undefined && action.motionCandidateIDs === ids && ids.length === 0
              && !api.isCandidateCurrent(action, 0, owner), "missing list empties and reuses signed IDs");
        ally.removeMovieClip();
        badHP.removeMovieClip();
    }

    private static function recoveryEntry(candidate:MovieClip, probe:Object):Object {
        var entry:Object = {candidate: candidate, probe: probe};
        entry.addProperty("敌人", function():MovieClip {
            var state:Object = this.probe;
            state.reads++;
            var cursor:Number = action.敌人顺序;
            if (state.cursors[state.cursors.length - 1] !== cursor) state.cursors.push(cursor);
            return this.candidate;
        }, null);
        return entry;
    }

    private static function setupRecovery(other:MovieClip, candidate:MovieClip, backup:MovieClip):Object {
        reset();
        other.hp = candidate.hp = 100;
        var probe:Object = {reads: 0, calls: 0, cursors: []};
        var list:Array = [recoveryEntry(enemy, probe), recoveryEntry(candidate, probe)];
        if (backup != null) list.push(recoveryEntry(backup, probe));
        hero.索敌目标列表 = list;
        hero.dispatcher = {
            probe: probe,
            publish: function(eventName:String, unit:MovieClip, target:MovieClip):Void {
                var state:Object = this.probe;
                state.calls++;
                state.eventName = eventName;
                state.actor = unit;
                state.target = target;
                state.cursor = unit.man.敌人顺序;
                state.priorGlobal = unit.攻击目标;
                if (eventName === "aggroSet") unit.攻击目标 = target._name;
                if (state.listener != null) state.listener(unit, target);
            }
        };
        action.追踪目标 = enemy;
        action.是否追踪 = true;
        action.敌人顺序 = 0;
        api.captureCandidates(action, action.motionAction);
        hero.攻击目标 = other._name;
        probe.reads = 0;
        probe.cursors.length = 0;
        wall.hitChecks = 0;
        return probe;
    }

    private static function recoverTo(probe:Object, candidate:MovieClip, cursor:Number, label:String):Void {
        var priorGlobal:String = hero.攻击目标;
        var owner:Number = action.motionAction;
        api.advanceFollowCandidate(action, owner);
        check(probe.calls === 1 && probe.eventName === "aggroSet" && probe.actor === hero
              && probe.target === candidate && probe.priorGlobal === priorGlobal && probe.cursor === cursor
              && hero.攻击目标 === candidate._name && action.敌方目标 === candidate && action.追踪目标 === candidate
              && action.追踪编号 === candidate.__dictUID && action.敌人顺序 === cursor && action.是否追踪 === true
              && api.isActionCurrent(action, owner), label);
    }

    private static function sameNameTarget(other:MovieClip, candidate:MovieClip):Void {
        var probe:Object = setupRecovery(other, candidate, undefined);
        var owner:Number = action.motionAction;
        var signedID:Number = action.追踪编号;
        var name:String = enemy._name;
        var depth:Number = enemy.getDepth();
        enemy.removeMovieClip();
        enemy = createEnemy(name, depth, 400, 240);
        setFixtureFactions();
        var before:Array = snapshot();
        check(!api.followAxes(action, 10, undefined, undefined, undefined, owner) && unchanged(before)
              && enemy.__dictUID === undefined, "old axes lock rejects unsigned same-name target");
        api.followSlash(action, 10, owner);
        check(unchanged(before) && enemy.__dictUID === undefined, "old slash lock rejects unsigned same-name target");
        check(!api.isCandidateCurrent(action, 0, owner) && enemy.__dictUID === undefined,
              "same-name target cannot inherit candidate identity");
        var reads:Number = probe.reads;
        var hits:Number = wall.hitChecks;
        api.advanceFollowCandidate(action, owner);
        check(unchanged(before) && probe.calls === 0 && probe.reads === reads && wall.hitChecks === hits
              && enemy.__dictUID === undefined, "UID mismatch does not recover or re-sign");
        hero.按距离索敌 = function():MovieClip { return this._parent.target; };
        check(api.selectFollowPhase(action, 180, false, "距离", "升序", false, false)
              && action.敌方目标 === enemy && action.追踪编号 !== signedID && action.追踪编号 === enemy.__dictUID
              && api.followAxes(action, 10, undefined, undefined, undefined, owner) && hero._x == 390
              && hero.攻击目标 === other._name, "new explicit phase can sign the replacement");
    }

    private static function candidateRecovery():Void {
        var other:MovieClip = createEnemy("globalTarget", 20, 350, 210);
        var candidate:MovieClip = createEnemy("nextTarget", 21, 410, 220);
        var backup:MovieClip = createEnemy("backupTarget", 22, 430, 250);
        watchWall();
        var probe:Object = setupRecovery(other, candidate, undefined);
        enemy.hp = 0;
        recoverTo(probe, candidate, 1, "dead local A recovers through aggroSet while global B lives");

        probe = setupRecovery(other, candidate, undefined);
        other.hp = 0;
        var before:Array = snapshot();
        api.advanceFollowCandidate(action, action.motionAction);
        check(unchanged(before) && probe.calls === 0 && probe.reads === 0 && wall.hitChecks === 0,
              "live local A fast path ignores dead global B without scanning or hitTest");
        var walls:Array = [395, 295];
        var blocks:Array = ["target point", "travel path"];
        var hits:Number;
        for (var i:Number = 0; i < walls.length; i++) {
            wall.clear();
            draw(walls[i], i == 0 ? 235 : 195, 10, 10);
            var owner:Number = action.motionAction;
            check(!api.followAxes(action, 10, undefined, undefined, undefined, owner) && unchanged(before),
                  blocks[i] + " blocks axes");
            api.followSlash(action, 10, owner);
            check(unchanged(before), blocks[i] + " blocks slash before Mover");
            hits = wall.hitChecks;
            api.advanceFollowCandidate(action, owner);
            check(unchanged(before) && probe.calls === 0 && probe.reads === 0 && wall.hitChecks === hits,
                  blocks[i] + " does not authorize recovery");
        }

        probe = setupRecovery(other, candidate, undefined);
        enemy.removeMovieClip();
        recoverTo(probe, candidate, 1, "removed local A permits recovery");
        enemy = createEnemy("target", 2, 400, 240);
        setFixtureFactions();
        probe = setupRecovery(other, candidate, undefined);
        enemy.是否为敌人 = false;
        check(!FactionManager.areUnitsEnemies(hero, enemy) && !api.isCandidateCurrent(action, 0, action.motionAction),
              "same-UID ally is no longer an eligible candidate");
        recoverTo(probe, candidate, 1, "same-UID ally permits recovery through aggroSet");

        sameNameTarget(other, candidate);
        probe = setupRecovery(other, candidate, undefined);
        var world:MovieClip = _root.gameworld;
        var misplaced:MovieClip = other.createEmptyMovieClip("misplacedTarget", 1);
        misplaced.__dictUID = action.追踪编号;
        misplaced.hp = 100;
        misplaced.是否为敌人 = true;
        world.misplacedTarget = misplaced;
        action.motionTargetName = "misplacedTarget";
        action.敌方目标 = action.追踪目标 = misplaced;
        before = snapshot();
        api.advanceFollowCandidate(action, action.motionAction);
        check(world.misplacedTarget === misplaced && misplaced._parent !== world
              && misplaced.__dictUID === action.追踪编号 && unchanged(before)
              && probe.calls === 0 && probe.reads === 0 && wall.hitChecks === 0,
              "same-UID target outside the world is a structural rejection");
        delete world.misplacedTarget;
        misplaced.removeMovieClip();

        probe = setupRecovery(other, candidate, undefined);
        var invalidHP:Array = [NaN, undefined];
        for (i = 0; i < invalidHP.length; i++) {
            enemy.hp = invalidHP[i];
            before = snapshot();
            api.advanceFollowCandidate(action, action.motionAction);
            check(unchanged(before) && probe.calls === 0 && probe.reads === 0 && wall.hitChecks === 0,
                  "invalid local HP does not recover " + i);
        }

        probe = setupRecovery(other, candidate, undefined);
        enemy.hp = 0;
        draw(245, 197, 10, 10);
        api.advanceFollowCandidate(action, action.motionAction);
        check(action.motionReject === "invalid-origin" && action.追踪编号 === enemy.__dictUID
              && action.敌人顺序 === 0 && action.是否追踪 === true && hero._x == 250 && hero.Z轴坐标 == 200
              && probe.calls === 0 && probe.reads === 0 && wall.hitChecks === 1, "dead A cannot recover from invalid origin");

        probe = setupRecovery(other, candidate, undefined);
        enemy.hp = 0;
        action.敌人顺序 = NaN;
        api.advanceFollowCandidate(action, action.motionAction);
        check(targetCleared() && action.是否追踪 === true && probe.calls === 0 && probe.reads === 0,
              "invalid recovery cursor clears the ended lock without scanning");

        probe = setupRecovery(other, candidate, undefined);
        enemy.hp = candidate.hp = 0;
        api.advanceFollowCandidate(action, action.motionAction);
        check(action.敌人顺序 === action.motionCandidates.length && targetCleared() && action.是否追踪 === true
              && probe.reads > 0 && probe.calls === 0, "exhaustion clears only target lock and preserves tracking intent");
        before = snapshot();
        var reads:Number = probe.reads;
        hits = wall.hitChecks;
        api.advanceFollowCandidate(action, action.motionAction);
        check(unchanged(before) && probe.reads === reads && probe.calls === 0 && wall.hitChecks === hits,
              "exhausted lock avoids future scans and origin hitTest");
        restoreWall();
        delete hero.dispatcher;
        other.removeMovieClip();
        candidate.removeMovieClip();
        backup.removeMovieClip();
    }

    private static function actionOwnedRecovery():Void {
        var other:MovieClip = createEnemy("globalTarget", 20, 350, 210);
        var candidate:MovieClip = createEnemy("nextTarget", 21, 410, 220);
        var backup:MovieClip = createEnemy("backupTarget", 22, 430, 250);
        watchWall();
        var probe:Object = setupRecovery(other, candidate, backup);
        var owner:Number = action.motionAction;
        var first:Array = action.motionCandidates;
        var ids:Array = action.motionCandidateIDs;
        hero.索敌目标列表 = [{敌人: other}];
        check(action.motionCandidates === first && api.isCandidateCurrent(action, 0, owner),
              "another selector replacing the parent list leaves action candidates current");
        probe.reads = 0;
        probe.cursors.length = 0;
        enemy.hp = candidate.hp = 0;
        recoverTo(probe, backup, 2, "dead A skips dead B and recovers to live C in the action-owned list");
        var firstScans:Number = probe.cursors.length;
        check(firstScans === 2 && probe.cursors[0] === 1 && probe.cursors[1] === 2,
              "the cursor advances before checking each slot");
        var reads:Number = probe.reads;
        backup.hp = 0;
        api.advanceFollowCandidate(action, owner);
        check(action.敌人顺序 === first.length && targetCleared() && action.是否追踪 === true
              && probe.reads === reads && probe.calls === 1, "exhausting the remaining suffix records length");
        candidate.hp = 100;
        var before:Array = snapshot();
        var hits:Number = wall.hitChecks;
        api.advanceFollowCandidate(action, owner);
        check(unchanged(before) && probe.reads === reads && probe.calls === 1 && wall.hitChecks === hits,
              "reviving skipped B after exhaustion leaves the recovery state unchanged");

        enemy.hp = backup.hp = 100;
        var next:Array = [recoveryEntry(enemy, probe), recoveryEntry(candidate, probe), recoveryEntry(backup, probe)];
        probe.nextList = next;
        hero.按距离索敌 = function():MovieClip {
            this.索敌目标列表 = this.dispatcher.probe.nextList;
            arguments[6].seal(arguments[6], this.索敌目标列表, this._parent.target);
            return this._parent.target;
        };
        check(api.selectFollowPhase(action, 550, false, "距离", "顺序", false, true)
              && api.isActionCurrent(action, owner) && action.敌方目标 === enemy && action.敌人顺序 === 0
              && action.motionCandidates === next && action.motionCandidateIDs === ids
              && api.isCandidateCurrent(action, 1, owner),
              "next phase signs a fresh action list and reuses the numeric UID array");
        var name:String = candidate._name;
        var depth:Number = candidate.getDepth();
        candidate.removeMovieClip();
        candidate = createEnemy(name, depth, 410, 220);
        check(!api.isCandidateCurrent(action, 1, owner) && candidate.__dictUID === undefined,
              "same-name candidate replacement invalidates its recorded UID");
        probe.reads = probe.calls = 0;
        probe.cursors.length = 0;
        enemy.hp = 0;
        recoverTo(probe, backup, 2, "recovery skips the same-name replacement and reaches the next valid slot");
        var nextScans:Number = probe.cursors.length;
        check(candidate.__dictUID === undefined && nextScans === 2 && probe.cursors[0] === 1 && probe.cursors[1] === 2
              && firstScans <= first.length && nextScans <= next.length && firstScans + nextScans <= first.length + next.length,
              "two-phase scans stay within the two candidate lists and never sign the replacement");
        restoreWall();
        delete hero.按距离索敌;
        delete hero.dispatcher;
        other.removeMovieClip();
        candidate.removeMovieClip();
        backup.removeMovieClip();
    }

    private static function reentrantRecovery():Void {
        var other:MovieClip = createEnemy("globalTarget", 20, 350, 210);
        var candidate:MovieClip = createEnemy("nextTarget", 21, 410, 220);
        var backup:MovieClip = createEnemy("backupTarget", 22, 430, 250);
        watchWall();
        var probe:Object = setupRecovery(other, candidate, backup);
        enemy.hp = 0;
        var owner:Number = action.motionAction;
        probe.owner = owner;
        probe.listener = function(unit:MovieClip):Void {
            if (this.calls !== 1) return;
            this.lockWasCleared = targetCleared();
            var before:Array = snapshot();
            var hits:Number = wall.hitChecks;
            api.advanceFollowCandidate(unit.man, this.owner);
            this.reentryWasInert = unchanged(before) && wall.hitChecks === hits;
        };
        recoverTo(probe, candidate, 1, "synchronous re-entry publishes once and keeps the outer candidate");
        check(probe.lockWasCleared === true && probe.reentryWasInert === true,
              "re-entry sees a cleared lock and performs no recovery work");

        probe = setupRecovery(other, candidate, backup);
        enemy.hp = 0;
        probe.owner = action.motionAction;
        probe.newTarget = backup;
        probe.listener = function(unit:MovieClip):Void {
            unit.man.追踪目标 = api.captureTarget(unit.man, this.newTarget, this.owner);
            this.fresh = snapshot();
        };
        api.advanceFollowCandidate(action, probe.owner);
        check(probe.calls === 1 && probe.target === candidate && action.敌人顺序 === 1
              && action.敌方目标 === backup && action.追踪编号 === backup.__dictUID && unchanged(probe.fresh),
              "the outer recovery preserves a newer lock written at the same cursor");

        probe = setupRecovery(other, candidate, backup);
        enemy.hp = 0;
        probe.listener = function(unit:MovieClip):Void {
            unit.man.敌人顺序 = 2;
            this.fresh = snapshot();
        };
        api.advanceFollowCandidate(action, action.motionAction);
        check(probe.calls === 1 && probe.target === candidate && action.敌人顺序 === 2
              && targetCleared() && unchanged(probe.fresh), "the outer recovery preserves a changed cursor");

        probe = setupRecovery(other, candidate, backup);
        enemy.hp = 0;
        owner = action.motionAction;
        probe.listener = function():Void {
            replaceOwner("action");
            this.fresh = snapshot();
            this.hits = wall.hitChecks;
        };
        api.advanceFollowCandidate(action, owner);
        check(probe.calls === 1 && probe.eventName === "aggroSet" && probe.target === candidate
              && owner !== action.motionAction && api.isActionCurrent(action, action.motionAction)
              && action.敌方目标 === enemy && unchanged(probe.fresh) && probe.hits === wall.hitChecks,
              "aggroSet can replace action without stale capture or a second publish");

        probe = setupRecovery(other, candidate, backup);
        enemy.hp = 0;
        owner = action.motionAction;
        probe.listener = function(unit:MovieClip, target:MovieClip):Void {
            var name:String = target._name;
            var depth:Number = target.getDepth();
            target.removeMovieClip();
            unit.是否为敌人 = false;
            this.replacement = createEnemy(name, depth, 410, 220);
            this.priorUID = this.replacement.__dictUID;
        };
        api.advanceFollowCandidate(action, owner);
        check(FactionManager.areUnitsEnemies(hero, probe.replacement) === true, "recreated candidate remains hostile");
        check(probe.calls === 1 && probe.eventName === "aggroSet" && probe.cursor === 1
              && probe.priorUID === undefined && probe.replacement.__dictUID === undefined
              && action.敌人顺序 === 1 && api.isCandidateCurrent(action, 2, owner)
              && targetCleared() && action.追踪目标 === enemy && action.是否追踪 === true
              && api.isActionCurrent(action, owner), "same-name candidate replaced inside aggroSet cannot inherit its signed UID");
        restoreWall();
        delete hero.dispatcher;
        other.removeMovieClip();
        probe.replacement.removeMovieClip();
        backup.removeMovieClip();
    }

    private static function factionRelations():Void {
        reset();
        var third:MovieClip = createEnemy("thirdFaction", 20, 350, 210);
        third.是否为敌人 = undefined;
        var player:String = FactionManager.FACTION_PLAYER;
        var neutral:String = FactionManager.FACTION_HOSTILE_NEUTRAL;
        var prior:String = FactionManager.getRelationship(player, neutral);
        var owner:Number = action.motionAction;
        try {
            check(FactionManager.getFactionFromUnit(third) === neutral && FactionManager.areUnitsEnemies(hero, third)
                  && api.captureTarget(action, third, owner) === third, "official HOSTILE_NEUTRAL relation allows lock");
            hero.索敌目标列表 = [{敌人: third}, {敌人: enemy}];
            api.captureCandidates(action, owner);
            check(api.isCandidateCurrent(action, 0, owner) && api.isCandidateCurrent(action, 1, owner),
                  "both hostile factions are eligible candidates");
            check(FactionManager.setRelationship(player, neutral, FactionManager.RELATION_NEUTRAL)
                  && !FactionManager.areUnitsEnemies(hero, third), "relationship change makes the same-UID target non-hostile");
            var before:Array = snapshot();
            check(!api.followAxes(action, 10, undefined, undefined, undefined, owner) && unchanged(before),
                  "axes recheck official hostility");
            api.followSlash(action, 10, owner);
            check(unchanged(before) && !api.isCandidateCurrent(action, 0, owner), "slash and candidate recheck hostility");
            api.captureCandidates(action, owner);
            check(isNaN(action.motionCandidateIDs[0]) && api.isCandidateCurrent(action, 1, owner),
                  "capture does not sign a non-hostile candidate");
            hero.攻击目标 = third._name;
            check(api.captureTarget(action, third, owner) === undefined && targetCleared() && api.isActionCurrent(action, owner),
                  "explicit capture refuses non-hostile target and keeps owner");
            check(api.captureTarget(action) === third && action.追踪编号 === third.__dictUID,
                  "legacy capture uses the global name after a faction change");
            check(api.checkedFourWay(action, 0, 4, 0, 10, action.motionAction) && hero._x == 260,
                  "legacy four-way still moves toward the globally named target");
            api.lockRush(action);
            check(api.advanceRush(action, 1, 1, true, action.motionAction) && hero._x > 260,
                  "legacy rush still follows that target after the faction change");
            place(hero, 250, 200);
            api.counterBlink(action, 15);
            check(hero._x == 365 && hero.Z轴坐标 == 210 && hero.攻击目标 === third._name,
                  "legacy counter blink still uses the global target");
        } finally {
            var restored:Boolean = FactionManager.setRelationship(player, neutral, prior);
            var current:String = FactionManager.getRelationship(player, neutral);
            check(restored && current === prior, "third-faction relationship restored");
            trace("GroundTargetMotionTest PLAYER->HOSTILE_NEUTRAL restored=" + (restored && current === prior) + " relation=" + current);
            third.removeMovieClip();
        }
    }

    public static function runAllTests():Void {
        passed=failed=0;
        api=org.flashNight.arki.spatial.move.GroundTargetMotion;
        var oldWorld=_root.gameworld,oldWall=_root.collisionLayer;
        var xmin=_root.Xmin,xmax=_root.Xmax,zmin=_root.Ymin,zmax=_root.Ymax;
        var depth:Object=org.flashNight.gesh.depth.DepthManager, oldDepth=depth.instance;
        var world:MovieClip;
        var manager:SceneCollisionManager;
        try {
            world = _root.createEmptyMovieClip("__gmtWorld", _root.getNextHighestDepth());
            // Include the production UID provider in the independent TestLoader.
            Dictionary.getStaticUID(world);
            _root.Xmin=0;_root.Xmax=1000;_root.Ymin=0;_root.Ymax=700;
            mountFixture(world);
            depth.instance={updateDepth:function(u:MovieClip,y:Number):Void {u.排序++;u.上次排序=y;}};
            var playerToEnemy:String = FactionManager.getRelationship(FactionManager.FACTION_PLAYER, FactionManager.FACTION_ENEMY);
            check(playerToEnemy === FactionManager.RELATION_ENEMY, "production faction matrix initializes");
            boundaries();heights();rushes();identities(world);
            trace("GroundTargetMotionTest fixture factions hero=" + hero.是否为敌人 + " enemy=" + enemy.是否为敌人
                  + " PLAYER->ENEMY=" + playerToEnemy);
            localAndLegacyTargets();
            captureAndFreeContext();
            staleOwners();
            selectionPhases();
            invalidSelectionInputs();
            optInSelectionPhases();
            selectionCandidateSnapshot();
            reentrantSelection();
            candidateCapture();
            candidateRecovery();
            actionOwnedRecovery();
            reentrantRecovery();
            factionRelations();
            world = _root.gameworld;
            reset();world.createEmptyMovieClip("地图",6);
            manager = SceneCollisionManager.getInstance();
            manager.init();
            var door:MovieClip=world.createEmptyMovieClip("door",5);
            manager.addMovieClipCollision(door,{xMin:275,xMax:279,yMin:190,yMax:210},true);
            check(!api.followAxes(action,0),"dynamic add published");
            manager.addMovieClipCollision(door,{xMin:650,xMax:655,yMin:190,yMax:210},true);
            check(api.followAxes(action,0),"dynamic change published");
            place(hero,250,200);
            manager.addMovieClipCollision(door,{xMin:275,xMax:279,yMin:190,yMax:210},false);
            check(api.followAxes(action,0),"deferred dirty geometry still old");
            place(hero,250,200);manager.redraw();
            manager.removeMovieClipCollision(door,false);
            check(!api.followAxes(action,0),"deferred removal still blocks");
            manager.redraw();check(api.followAxes(action,0),"published removal permits");
            place(hero,250,200);var rev:Number=CollisionLayerRenderer.revision;
            CollisionLayerRenderer.drawObstacle(wall,{xMin:275,xMax:279,yMin:190,yMax:210},false);
            check(rev===CollisionLayerRenderer.revision && !api.followAxes(action,0),"same revision, new drawn geometry");
        } finally {
            try {
                if (manager != null) manager.dispose();
            } finally {
                _root.gameworld = oldWorld;
                _root.collisionLayer = oldWall;
                _root.Xmin = xmin;
                _root.Xmax = xmax;
                _root.Ymin = zmin;
                _root.Ymax = zmax;
                depth.instance = oldDepth;
                if (world != null) world.removeMovieClip();
            }
        }
        trace("GroundTargetMotionTest cleanup_complete");
        trace("GroundTargetMotionTest Tests Passed: "+passed);
        trace("GroundTargetMotionTest Tests Failed: "+failed);
    }
}
