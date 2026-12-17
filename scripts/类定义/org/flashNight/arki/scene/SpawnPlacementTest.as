import org.flashNight.arki.scene.SpawnPlacementResolver;
import org.flashNight.arki.scene.WaveSpawner;
import org.flashNight.arki.camera.HorizontalScroller;

/**
 * 真实 MovieClip 与 hitTest 的专注测试；不读写存档，不加载战斗美术。
 * 相机帧驱动/AVM1 原生别名边界另由现役 CameraLifecycleTest 验收。
 */
class org.flashNight.arki.scene.SpawnPlacementTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var world:MovieClip;
    private static var layer:MovieClip;
    private static var sky:MovieClip;
    private static var hero:MovieClip;
    private static var saved:Object;
    private static var savedCamera:Object;
    private static var savedSpawner:Object;
    private static var rootKeys:Array;
    private static var out:Object;

    private static function check(ok:Boolean,label:String):Void {
        if (ok) passed++;
        else { failed++; trace("SpawnPlacementTest FAIL: " + label); }
    }
    private static function same(actual:Number,expected:Number,label:String):Void {
        check((actual-actual) === 0 && Math.abs(actual-expected)<0.001,label);
    }
    private static function block(x0:Number,y0:Number,x1:Number,y1:Number):Void {
        layer.beginFill(0xff0000,100); layer.moveTo(x0,y0);
        layer.lineTo(x1,y0);layer.lineTo(x1,y1);layer.lineTo(x0,y1);layer.lineTo(x0,y0);layer.endFill();
    }
    private static function cameraStep():Void {
        _root.帧计时器.当前帧数++;
        HorizontalScroller.update();
    }
    private static function setup():Void {
        rootKeys=["gameworld","collisionLayer","天空盒","帧计时器","控制目标","Xmin","Xmax","Ymin","Ymax",
            "basicZoomScale","cameraZoomToggle","启用后景","加载游戏世界人物"];
        saved={};
        for(var i:Number=0;i<rootKeys.length;i++) {
            var key:String=rootKeys[i];saved[key]={had:_root.hasOwnProperty(key),value:_root[key]};
        }
        var cameraApi:Object=org.flashNight.arki.camera.HorizontalScroller;
        savedCamera=cameraApi.instance; cameraApi.instance=undefined;
        var spawnerApi:Object=org.flashNight.arki.scene.WaveSpawner;
        savedSpawner=spawnerApi.instance;spawnerApi.instance=undefined;
        world=_root.createEmptyMovieClip("__spawnPlacementWorld",_root.getNextHighestDepth());
        layer=_root.createEmptyMovieClip("__spawnPlacementCollision",_root.getNextHighestDepth());
        sky=_root.createEmptyMovieClip("__spawnPlacementSky",_root.getNextHighestDepth());
        _root.gameworld=world; _root.collisionLayer=layer; _root.天空盒=sky;
        _root.控制目标="hero";_root.帧计时器={当前帧数:0,offsetTolerance:0};
        _root.cameraZoomToggle=false;_root.启用后景=false;_root.basicZoomScale=1;
        _root.Xmin=0;_root.Xmax=3000;_root.Ymin=400;_root.Ymax=500;
        world.__stageReturnWorldIdentity={};world.背景长=3000;world.背景高=800;
        world.createEmptyMovieClip("地图",1);
        hero=world.createEmptyMovieClip("hero",2);hero._x=1500;hero._y=450;hero.Z轴坐标=450;
        sky.地平线高度=0;out={};
        _root.加载游戏世界人物=function(id:String,name:String,depth:Number,init:Object):MovieClip {
            var target:MovieClip=_root.gameworld.createEmptyMovieClip(name,depth);
            for(var key:String in init) target[key]=init[key];
            return target;
        };
    }
    private static function cleanup():Void {
        HorizontalScroller.releaseScene(world,world.__stageReturnWorldIdentity,
            HorizontalScroller.sceneScope(world,world.__stageReturnWorldIdentity));
        world.removeMovieClip();layer.removeMovieClip();sky.removeMovieClip();
        for(var i:Number=0;i<rootKeys.length;i++) {
            var key:String=rootKeys[i];var row:Object=saved[key];
            if(row.had) _root[key]=row.value;else delete _root[key];
        }
        var cameraApi:Object=org.flashNight.arki.camera.HorizontalScroller;cameraApi.instance=savedCamera;
        var spawnerApi:Object=org.flashNight.arki.scene.WaveSpawner;spawnerApi.instance=savedSpawner;
    }
    private static function cameraTests():Void {
        check(HorizontalScroller.getWorldViewport(out) === out,"读取使用调用方对象");
        check(out.available === false,"尚未绑定不提供视口");
        HorizontalScroller.onSceneChanged(world,undefined,world.__stageReturnWorldIdentity);
        check(HorizontalScroller.getWorldViewport(out).available === false,"尚未呈现首帧不冒认视口");
        cameraStep();HorizontalScroller.getWorldViewport(out);
        check(out.available === true && out.followingPlayer === true,"真实绑定玩家与首帧视口");
        same(out.right-out.left,Stage.width,"视口宽度来自真实 Stage.width");
        same(out.bottom-out.top,Stage.height-64,"视口高度排除既有HUD条");
        same(out.left,-world._x,"视口复用实际整数写回位置");
        var before:Number=out.left;hero._xscale=-100;
        HorizontalScroller.followPlayer(true);cameraStep();HorizontalScroller.getWorldViewport(out);
        check(out.left < before,"左朝向构图改变实时视口");
        var focus:MovieClip=world.createEmptyMovieClip("focus",3);focus._x=2400;focus._y=450;
        var handle:Object=HorizontalScroller.pushFocus(focus,0,true,5,0,0,0,0,{});
        var count:Number=HorizontalScroller.getInstance().getDebugInfo().updateCount;
        HorizontalScroller.getWorldViewport(out);
        check(out.followingPlayer === false,"新焦点在下一帧前也不冒认跟随玩家");
        check(handle.snapPending === true,"读取不消耗焦点首帧");
        check(HorizontalScroller.getInstance().getDebugInfo().updateCount === count,"读取不驱动相机");
        cameraStep();HorizontalScroller.getWorldViewport(out);
        check(out.followingPlayer === false,"镜头切离玩家后仍报告非玩家视口");
        HorizontalScroller.releaseFocus(handle);HorizontalScroller.followPlayer(true);cameraStep();
        _root.basicZoomScale=1.5;cameraStep();HorizontalScroller.getWorldViewport(out);
        same(out.scale,1.5,"非1倍率视口");
        same(out.right-out.left,Stage.width/1.5,"世界视口宽度逆变换缩放");
        var identity:Object=world.__stageReturnWorldIdentity;world.__stageReturnWorldIdentity={};
        check(HorizontalScroller.getWorldViewport(out).available === false,"世界身份失效不泄露旧视口");
        world.__stageReturnWorldIdentity=identity;
        HorizontalScroller.releaseScene(world,identity,HorizontalScroller.sceneScope(world,identity));
        check(HorizontalScroller.getWorldViewport(out).available === false,"DETACHED视口不可用");
        world.__stageReturnWorldIdentity={};_root.basicZoomScale=1;hero._xscale=100;
        HorizontalScroller.onSceneChanged(world,undefined,world.__stageReturnWorldIdentity);cameraStep();
    }
    private static function edgeTests():Void {
        var first:Object=SpawnPlacementResolver.resolveEdge(out,-1,world,{},0);
        check(first === out && out.available === true,"复用结果缓冲并返回合法候选");
        check(out.candidates === 8,"候选总数固定上限8");
        check(out.x < 100,"双侧屏外安全时roll0走左侧");
        SpawnPlacementResolver.resolveEdge(out,-1,world,{},1);
        check(out.x > 2900,"双侧屏外安全时roll1走右侧");
        SpawnPlacementResolver.resolveEdge(out,-1,world,{},2);
        check(out.x > 2900,"双侧屏外安全时roll2走右侧");
        SpawnPlacementResolver.resolveEdge(out,-1,world,{},0,0.125);
        same(out.y,414,"屏外安全候选保留较浅纵深样本");
        SpawnPlacementResolver.resolveEdge(out,-1,world,{},0,0.875);
        same(out.y,486,"屏外安全候选保留较深纵深样本");
        check(out.x < 100 && out.candidates === 8,"纵深采样不改左右偏好与候选上限");
        SpawnPlacementResolver.resolveEdge(out,-1,world,{},0,Number("invalid"));
        same(out.y,450,"非有限纵深参数确定性退回中点");
        hero._x=25;HorizontalScroller.followPlayer(true);cameraStep();
        SpawnPlacementResolver.resolveEdge(out,"left",world,{},0);
        check(out.x > 2900,"指定侧贴脸且对侧安全时换边");
        hero._x=2975;HorizontalScroller.followPlayer(true);cameraStep();
        SpawnPlacementResolver.resolveEdge(out,"right",world,{},1);
        check(out.x < 100,"右端站位避免右侧贴脸");
        hero._x=1500;HorizontalScroller.followPlayer(true);cameraStep();
        var env:Object={};env.左侧出生线={x0:80,x1:100,y0:410,y1:490};
        env.右侧出生线={x0:2900,x1:2940,y0:410,y1:490};
        SpawnPlacementResolver.resolveEdge(out,"left",world,env,0);
        same(out.x,90,"合法环境左出生线优先");
        SpawnPlacementResolver.resolveEdge(out,"right",world,env,1);
        same(out.x,2920,"合法环境右出生线优先");
        block(-10,390,100,510);
        SpawnPlacementResolver.resolveEdge(out,"left",world,{},0);
        check(out.available === true && out.x > 2900,"真实 hitTest 阻挡左侧后选择合法右侧");
        block(2900,390,3010,510);
        SpawnPlacementResolver.resolveEdge(out,-1,world,{},1);
        check(out.available === true && out.reason === "interior_fallback","双侧无合法候选后才用内侧兜底");
        check(out.x >= _root.Xmin && out.x <= _root.Xmax,"兜底不越出行走带");
        block(100,390,2900,510);
        SpawnPlacementResolver.resolveEdge(out,-1,world,{},1);
        check(out.available === false && out.reason === "no_legal_candidate","全遮挡明确拒绝而非伪造合法坐标");
        check(out.candidates === 8,"全遮挡仍有界终结");
        layer.clear();_root.Xmax=700;hero._x=650;world.背景长=700;
        SpawnPlacementResolver.resolveEdge(out,"back",world,{},1);
        check(out.available && out.x >= 0 && out.x <= 700,"单屏 back 不使用1024或越界外环");
        _root.Xmax=3000;world.背景长=3000;hero._x=1500;
        var oldLayer:MovieClip=_root.collisionLayer;delete _root.collisionLayer;
        SpawnPlacementResolver.resolveEdge(out,"front",world,{},1);
        check(out.available && out.x >= 0 && out.x <= 3000,"无碰撞层退回行走矩形");
        _root.collisionLayer=oldLayer;
        _root.Xmax=Number("invalid");
        SpawnPlacementResolver.resolveEdge(out,-1,world,{},1);
        check(out.available === false && out.reason === "invalid_bounds","NaN边界在比较前拦截");
        _root.Xmax=3000;
    }
    private static function pointTests():Void {
        var point:Object={_x:500,_y:450,Identifier:"testPortal",BiasX:80,BiasY:0};
        SpawnPlacementResolver.resolvePoint(out,point,0,80,0);
        check(out.x === 500 && out.y === 450 && out.candidates === 1,"单轴旧Bias字段不启用散布");
        point.BiasY=20;
        block(530,400,590,500);
        SpawnPlacementResolver.resolvePoint(out,point,0,80,0);
        check(out.available && out.legal && out.candidates === 2,"双轴Bias碰撞后有界换样");
        same(out.x,420,"换样仍局限同一出口散布域");
        layer.clear();block(300,390,700,510);
        SpawnPlacementResolver.resolvePoint(out,point,2,80,0);
        check(out.available && !out.legal && out.reason === "point_center_blocked","中心也阻挡时显式保留原出口事实");
        same(out.x,500,"全失败不跨图挪门");same(out.y,452,"中心保持门Offset");
        check(out.candidates === 8,"portal总候选不超过8");layer.clear();
        point.BiasX=0;
        SpawnPlacementResolver.resolvePoint(out,point,2,0,0);
        check(out.candidates === 1 && out.x === 500 && out.y === 452,"无散布保持中心一次判定");
    }
    private static function fixedAndFacingTests():Void {
        var spawner:Object=WaveSpawner.getInstance();spawner.gameworld=world;
        spawner.stageManager={environment:{}};spawner.spawnPoints=[];
        var parameters:Object={cf6BirthX:-777,cf6BirthZ:123.25};
        var born:MovieClip=spawner.spawnEnemy("fixture","fixed",parameters,"front",-777,123.25);
        same(born._x,-777,"显式x哪怕位于外环仍原样保存");
        same(born._y,123.25,"显式y不被动态解析改写");
        check(born.cf6BirthX === -777 && born.cf6BirthZ === 123.25,"固定席位出生锚点零漂移");
        hero._x=2975;HorizontalScroller.followPlayer(true);cameraStep();
        born=spawner.spawnEnemy("fixture","frontDynamic",{},"front");
        check(born._x < hero._x && born.方向 === "右","front最终落在左侧时面向玩家");
        born=spawner.spawnEnemy("fixture","authoredFacing",{方向:"左"},"front");
        check(born.方向 === "左","Parameters显式朝向继续优先");
    }
    public static function runAllTests():Void {
        passed=failed=0;setup();
        try { cameraTests();edgeTests();pointTests();fixedAndFacingTests(); }
        finally { cleanup(); }
        trace("SpawnPlacementTest Tests Passed: " + passed);
        trace("SpawnPlacementTest Tests Failed: " + failed);
        if (failed > 0) throw new Error("SpawnPlacementTest failed: " + failed);
    }
}
