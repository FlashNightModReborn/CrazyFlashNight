import org.flashNight.arki.unit.UnitComponent.Routing.*;
import org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager;

/** Native RSL test. Real exported hero and production router, isolated world and no game boot. */
class org.flashNight.arki.unit.UnitComponent.Routing.Things0LibraryTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var driver:MovieClip;
    private static var units:Array;
    private static var tick:Number;
    private static var mode:String;
    private static var shieldLoads:Number;
    private static var failures:String;

    private static function expect(ok:Boolean, label:String):Void {
        if (ok) {
            passed++;
        } else {
            failed++;
            failures += label + " | ";
            trace("[FAIL] Things0: " + label);
        }
    }

    private static function noop():Void {}

    private static function finish():Void {
        delete driver.onEnterFrame;
        trace("Things0LibraryTest Mode: " + mode);
        trace("Things0LibraryTest Tests Passed: " + passed);
        trace("Things0LibraryTest Tests Failed: " + failed);
        _root.things0Complete(passed,failed,failures);
    }

    private static function setup():Void {
        var world:MovieClip = _root.createEmptyMovieClip("__t0world", 9901);
        _root.gameworld = world;
        _root.控制目标 = "hero";
        _root.装备引用配置 = {配置装扮:DressupReferenceManager.attach};
        _root.主角函数 = {};
        _root.技能函数 = {};
        _root.帧计时器 = {当前帧数:0};
        _root.主动战技函数 = {长枪:{特勤盾冲:{载入:function(c:MovieClip):Void {
            if (c._parent === _root.gameworld.hero || c._parent === _root.gameworld.ally) {
                Things0LibraryTest.shieldLoads++;
                c._parent.__shieldFrames++;
            }
            c.stop();
        }}}};
        _root.初始化玩家模板 = function():Void {
            this.gotoAndStop("容器");
            this.__t0Started = true;
            this.状态改变 = function(label:String):Void {
                StateTransition.apply(this, label);
            };
            this.读取当前飞行状态 = Things0LibraryTest.noop;
            this.存储当前飞行状态 = Things0LibraryTest.noop;
            this.根据模式重新读取武器加成 = Things0LibraryTest.noop;
            this.UpdateBigSmallState = Things0LibraryTest.noop;
        };
        for (var i:Number=0;i<2;i++) {
            var u:MovieClip = world.attachMovie("主角-男", i==0 ? "hero" : "ally", 300+i,
                {兵种:"主角-男", 性别:i==0 ? "男" : "女", 状态:"容器", 攻击模式:"空手", hp:500,
                 Z轴坐标:0, 被动技能:{}, __shieldFrames:0, _x:300+400*i, _y:0});
            expect(u._totalframes == 506 && u._parent === world, "native hero "+i);
            units.push(u);
        }
    }

    private static function shield(u:MovieClip):Void {
        var m:MovieClip = _root.战技路由.战技标签跳转_旧(u, "特勤盾冲", "container");
        expect(m._totalframes == 152 && m.__isDynamicMan === true && m._parent === u &&
               m._name == "man" && m.getDepth() == 0 && u.getInstanceAtDepth(0) === m,
               "shield, production route and depth " + u._name);
    }

    private static function isReady(u:MovieClip):Boolean {
        return u.__t0Started === true && u._currentframe == 2 && typeof u.container == "movieclip";
    }

    private static function checkAction(u:MovieClip, kind:String, action:String, frames:Number):Void {
        var r:Object = ContainerAttachAction.attach(u, kind, action,
            RoutingLifecycle.buildPublicContainerInit(u.container));
        var m:MovieClip = r.man;
        expect(r.status == "ok" && m._parent === u && u.man === m && m._name == "man"
            && m.getDepth()==0 && m.__isDynamicMan === true && m._totalframes == frames,
            r.linkage + " got " + r.status + " frames " + m._totalframes + " expected " + frames);
        if (m != null) m.stop();
    }

    // Probe every owner through the same two-hop host, also with the old
    // aggregator substituted. Isolate probes from the real player scenarios.
    private static function checkOwners():Void {
        var rows:Array = [
            ["weapon","1连招",74],["pistolSkill","后射",13],
            ["skill","追猎射击",92],["battleSkill","一文字落雷",43],
            ["battleSkill","猩红天秤",46],["direct","图标-猩红天秤",2],
            ["direct","特效-猩红天秤余波",9]
        ];
        for (var i:Number=0;i<rows.length;i++) {
            var row:Array = rows[i];
            var u:MovieClip = _root.gameworld.attachMovie("主角-男","probe"+i,400+i,
                {兵种:"主角-男",性别:"男",攻击模式:"空手",hp:500,状态:"容器"});
            u.gotoAndStop("容器");
            var m:MovieClip;
            var ok:Boolean;
            if (row[0]=="direct") {
                m = u.attachMovie(row[1],"man",0);
                ok = typeof m == "movieclip";
            } else {
                var result:Object = ContainerAttachAction.attach(u,row[0],row[1],{});
                m = result.man;
                ok = result.status == "ok";
            }
            var found:Boolean = ok && m._parent === u && m.getDepth()==0 && m._totalframes==row[2];
            expect(u._totalframes==506 && (mode=="negative" ? !ok && m==undefined : found),
                "owner " + row[1] + " frames " + m._totalframes);
            if (ok) m.stop();
            u.removeMovieClip();
        }
    }

    private static function refreshBody(u:MovieClip, config:String, worn:Boolean, stage:String):Void {
        var current:MovieClip=u.man;
        current.__t0Owner=u._name;
        u.身体=config;
        DressupReferenceManager.refreshAll(u,"身体");
        var skin:MovieClip=u.身体_引用;
        expect(u.man===current && u.man.__t0Owner==u._name && u.getInstanceAtDepth(0)===current &&
            current.getDepth()==0,stage+" keeps one action "+u._name);
        expect(typeof skin=="movieclip" && skin._width>0 && skin._visible &&
            skin._parent._parent._parent===current,stage+" current visible torso "+u._name);
        if (worn) {
            expect(skin._name=="装扮" && skin._parent.基本款._visible==false,stage+" worn "+u._name);
        } else {
            expect(skin._name==(u.性别=="男" ? "基本款" : "装扮"),stage+" fallback "+u._name);
        }
    }

    private static function step():Void {
        tick++;
        var i:Number;
        var u:MovieClip;
        if (tick == 1) {
            setup();
        } else if (tick == 4) {
            for (i=0;i<units.length;i++) {
                u=units[i];
                expect(isReady(u), "F2 " + u._name);
                if (mode == "negative") {
                    var r:Object = ContainerAttachAction.attach(u, ContainerSpec.KIND_PISTOL_SKILL, "后射",
                        RoutingLifecycle.buildPublicContainerInit(u.container));
                    expect(r.status == ContainerAttachAction.STATUS_MISSING_ABORT && r.man == undefined,
                           "removed pistol action must not be in base");
                } else {
                    shield(u);
                }
            }
            if (mode=="full" || mode=="negative" || mode=="base") checkOwners();
            if (mode=="negative") {finish();return;}
        } else if (tick==7) {
            expect(shieldLoads==2,"both first frames ran "+shieldLoads);
            for (i=0;i<units.length;i++) {
                u=units[i];
                expect(u.__shieldFrames == 1, "first frame identity "+u._name);
                expect(u.man.冲撞区域._width>0 && u.man.冲撞区域._height>0,"collision is not empty "+u._name);
                expect(u.身体_引用._width>0, "dressup holder resolves through new and base libraries "+u._name);
                u.状态改变("空手站立");
                expect(u._currentframe==3 && u.man.getDepth()<0, "retired first action "+u._name);
            }
        } else if (tick==10) {
            for (i=0;i<units.length;i++) shield(units[i]);
        } else if (tick==13) {
            expect(shieldLoads==4,"re-entry first frames "+shieldLoads);
            var crosshair:MovieClip = _root.gameworld.attachMovie("自瞄准星","__probeReticle",601);
            expect(typeof crosshair=="movieclip","reticle from third RSL");
            crosshair.removeMovieClip();
            for (i=0;i<units.length;i++) {
                u=units[i];
                expect(u.__shieldFrames == 2, "repeat identity "+u._name);
                u.状态改变("技能");
                checkAction(u,ContainerSpec.KIND_PISTOL_SKILL,i==0?"后射":"后射2",13);
            }
        } else if (tick==15) {
            for (i=0;i<units.length;i++) {
                u=units[i];
                expect(u.man._width>0 && u.man._height>0 && u.man._parent===u,"pistol shape "+u._name);
                expect(u.身体_引用._width>0,"pistol body "+u._name);
                refreshBody(u,u.性别+"变装-Codex-统合61式胸甲身体",true,"equip");
            }
        } else if (tick==16 || tick==17 || tick==18) {
            for (i=0;i<units.length;i++) {
                u=units[i];
                expect(u.man.__t0Owner==u._name && u.身体_引用._width>0,"prior refresh remains bound "+u._name);
                if (tick==16) refreshBody(u,undefined,false,"remove");
                if (tick==17) refreshBody(u,"__missing_test_torso__",false,"missing");
                if (tick==18) refreshBody(u,u.性别+"变装-Codex-统合61式胸甲身体",true,"rewear");
            }
        } else if (tick==19) {
            for (i=0;i<units.length;i++) {
                u=units[i];
                expect(u.man.__t0Owner==u._name && u.身体_引用._width>0,"rewear survives unload "+u._name);
                u.状态改变("空手站立");
                // 空手攻击 is a logical state. Only the router supplies the container label.
                u.空手动作类型=i==0 ? "巨拳" : "单臂巨拳";
                _root.空手攻击路由.主角普攻连招开始(u);
                expect(isReady(u) && u.状态=="空手攻击" && u.空手攻击名==u.空手动作类型+"1连招",
                    "production barehand entry "+u._name+" frame "+u._currentframe);
                expect(u.man.__isDynamicMan===true && u.man.getDepth()==0 && u.man._totalframes==96 &&
                    u.man._parent===u && u.getInstanceAtDepth(0)===u.man,
                    "giant fist identity "+u._name+" depth "+u.man.getDepth()+" frames "+u.man._totalframes);
                u.man.stop();
            }
        } else if (tick==22) {
            for (i=0;i<units.length;i++) {
                u=units[i];
                expect(u.man._width>0 && u.man._height>0 && u.身体_引用._width>0,"giant fist body "+u._name);
                u.状态改变("空手站立");
                expect(u._currentframe==3 && u.man.getDepth()<0 && u.man._name=="man",
                    "stand on return "+u._name+" frame "+u._currentframe+" depth "+u.man.getDepth());
            }
        } else if (tick==25) {
            for (i=0;i<units.length;i++) {
                u=units[i];
                expect(u._currentframe==3 && u.man.getDepth()<0 && u.man._visible && u.man._width>0 &&
                    u.身体_引用._width>0 && u.man._parent===u,
                    "standing body after unload "+u._name+" frame "+u._currentframe+" depth "+u.man.getDepth());
                expect(typeof u.getInstanceAtDepth(0)!="movieclip",
                    "released depth zero after action "+u._name+" got "+u.getInstanceAtDepth(0)._name);
            }
            finish();
        }
    }

    public static function runAllTests():Void {
        passed=failed=tick=shieldLoads=0;
        failures="";
        units=[];
        mode=_root.__things0Mode;
        driver=_root.createEmptyMovieClip("__things0Driver",9902);
        driver.onEnterFrame=function():Void {
            try { Things0LibraryTest.step(); }
            catch (err) { Things0LibraryTest.expect(false,"native test exception "+err);Things0LibraryTest.finish(); }
        };
    }
}
