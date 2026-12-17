

_root.add2map = _root.add2map2 = DeathEffectRenderer.renderCorpse;
_root.add2map3 = DeathEffectRenderer.renderRotatedCorpse;
_root.add2map4 = DeathEffectRenderer.renderExactCorpse;

_root.createEmptyMovieClip("collisionLayer", _root.getNextHighestDepth());

_root.绘制地图碰撞箱 = function () {
	var 地图 = _root.gameworld.地图;
	if(地图.初始化完毕 !== true){
		var point:Vector = SceneCoordinateManager.calculateOffset();

		// 定义边界坐标
		var xmin:Number = _root.Xmin - point.x;
		var xmax:Number = _root.Xmax - point.x;
		var ymin:Number = _root.Ymin - point.y;
		var ymax:Number = _root.Ymax - point.y;

		// 调用统一渲染器绘制边界碰撞箱
		CollisionLayerRenderer.drawBoundary(
			_root.collisionLayer,
			xmin, xmax, ymin, ymax,
			300,  // margin
			_root.调试模式
		);

		// 调试模式下显示地图层
		if(_root.调试模式) {
			地图._visible = true;
			地图._alpha = 66;
		} else {
			地图._visible = false;
		}

		地图.初始化完毕 = true;
	}
}


_root.通过数组绘制地图碰撞箱 = function(arr:Array) {
	// 调用统一渲染器绘制多边形碰撞箱
	CollisionLayerRenderer.drawPolygons(_root.collisionLayer, arr);
	org.flashNight.arki.scene.SceneCollisionManager.instance.addCollisions(arr);
}

_root.通过影片剪辑外框绘制地图碰撞箱 = function(mc:MovieClip, forceUpdate:Boolean) {
	org.flashNight.arki.unit.UnitComponent.Initializer.ElementComponent.ObstacleRenderer.renderMovieClipCollision(mc, forceUpdate);
}

_root.移除影片剪辑外框地图碰撞箱 = function(mc:MovieClip, forceUpdate:Boolean) {
	org.flashNight.arki.scene.SceneCollisionManager.instance.removeMovieClipCollision(mc, forceUpdate);
}


_root.贴背景图 = function(force:Boolean){
	// if(_root.无限过图模式) _root.配置无限过图背景参数(); //弃用
	var 游戏世界 = _root.gameworld;
	var 背景层 = 游戏世界.背景;
	// CF6复杂矢量小图也会主动烘焙；凭据只属于当前世界和当前加载URL。
	var cf6BakeOwner:Object = null;
	var cf6BakeSource:String = "";
	if (_root._saveExt.bookRun.bookId === "cf6-sting"
			&& org.flashNight.arki.scene.BookDefinition.isCf6Route(_root._saveExt.bookRun.routeId)
			&& _root._saveExt.bookRun.outcome === "active"
			&& _root._saveExt.bookRun.slot === String(_root.savePath)
			&& _root.当前关卡名 === "书中历险-毒刺行动") {
		cf6BakeOwner = org.flashNight.arki.scene.StageReturnFlow.worldIdentity(游戏世界);
		cf6BakeSource = String(游戏世界.场景背景url || "");
		var oldBake:Object = 游戏世界.__cf6BackgroundBake;
		if (oldBake.drawCompleted === true && oldBake.worldIdentity === cf6BakeOwner
				&& oldBake.sourceUrl === cf6BakeSource && cf6BakeSource != ""
				&& oldBake.background === 背景层 && 背景层._width === 0 && 背景层._height === 0) {
			return org.flashNight.arki.scene.Cf6MapPresentation.matchesBake(游戏世界, cf6BakeOwner, 背景层, oldBake);
		}
	}
	if (force === true && (背景层 == undefined || !(背景层._width > 0) || !(背景层._height > 0))) return;
	if (cf6BakeOwner != null
			&& !org.flashNight.arki.scene.Cf6MapPresentation.applyBackground(游戏世界, cf6BakeOwner, 背景层)) return false;
	var 天气系统:WeatherSystem = WeatherSystem.getInstance();

	// 排查：背景元件未命名为"背景"（如散放在"背景"图层）时 gameworld.背景 为 undefined，该图背景无法转位图
	if (背景层 == undefined) {
		var logMsg:String = "[贴背景图] 未找到 gameworld.背景 实例 — 地图:" + _root.关卡地图帧值 + " 关卡标志:" + _root.关卡标志 + " — 背景不会转位图（需把背景打包成实例名为'背景'的元件）";
		_root.发布消息(logMsg);
		_root.服务器.发布服务器消息(logMsg);
	}

	if(背景层 != null && !背景层.已更新环境配置){
		if(_root.天空盒){
			天气系统.spaceCondition = "室外";
			天气系统.visualCondition = "光照";
			天气系统.maxLight = 9;
			天气系统.minLight = 0;
		}else{
			天气系统.spaceCondition = "室内";
			天气系统.visualCondition = "灯光";
			天气系统.maxLight = 8;
			天气系统.minLight = 5;
		}
	}

	游戏世界.已更新天气 = false;
	_global.ASSetPropFlags(游戏世界, ["已更新天气"], 1, false);


	if (背景层._width <= 1300 && force !== true) return;

	// ── Bake：把 背景 烤进 deadbody.layers[0] ──
	// 兼容作者随手摆 _x/_y/_xscale/_yscale，包括负坐标背景：
	//   (1) transform.matrix.clone() 继承 背景 自身缩放/旋转（老写死单位阵会把
	//       _xscale!=100 的 背景 烤成原始矢量尺寸）。
	//   (2) 先用 gameworld 坐标系 bounds 扩展 deadbody.layerOrigin/BD 尺寸；
	//       deadbody 自身移动到 layerOrigin，无需额外 wrapper MC。所有直接写 BD
	//       的调用方统一写 world - layerOrigin 后的像素坐标。
	var deadbody:MovieClip = 游戏世界.deadbody;
	var b:Object = 背景层.getBounds(游戏世界);

	SceneManager.getInstance().ensureBodyLayerBounds(b.xMin, b.yMin, b.xMax, b.yMax);
	var bd:flash.display.BitmapData = deadbody.layers[0];
	// AVM1 对缺失对象的方法调用可能静默返回，不能据此记已绘制并卸载矢量。
	if ((force === true || cf6BakeOwner != null)
			&& (!(bd instanceof flash.display.BitmapData) || !(bd.width > 0) || !(bd.height > 0))) return false;

	var bgMat:flash.geom.Matrix = 背景层.transform.matrix.clone();
	var dbMat:flash.geom.Matrix = deadbody.transform.matrix.clone();
	dbMat.invert();
	bgMat.concat(dbMat);                    // 背景 局部 → deadbody 局部（= world - layerOrigin）

	背景层._visible = true;
	bd.draw(背景层, bgMat, new flash.geom.ColorTransform(), "normal", undefined, true);
	背景层._visible = false;
	// 仅记录已实际完成的draw。unload可能结束来源MovieClip的调用栈，消费者还须核空壳。
	if (cf6BakeOwner != null && cf6BakeSource != "" && 游戏世界 === _root.gameworld
			&& cf6BakeOwner === org.flashNight.arki.scene.StageReturnFlow.worldIdentity(游戏世界)
			&& cf6BakeSource === String(游戏世界.场景背景url || "") && 背景层 === 游戏世界.背景) {
		游戏世界.__cf6BackgroundBake = {worldIdentity:cf6BakeOwner, sourceUrl:cf6BakeSource,
			background:背景层, drawCompleted:true,
			assetMatrix:{x:背景层._x,y:背景层._y,scaleX:背景层._xscale,scaleY:背景层._yscale}};
		_global.ASSetPropFlags(游戏世界, ["__cf6BackgroundBake"], 1, false);
	}

	// 背景已烤进 deadbody 位图，unloadMovie 清空原背景夹、释放全部矢量子级内存
	// （对时间轴负深度实例同样有效；外部图则连 外部动画加载壳mc 一并清；留空壳故 gameworld.背景 不会变 undefined）
	org.flashNight.arki.ui.SceneTransitionService.backgroundBaked(游戏世界, 背景层);
	背景层.unloadMovie();
};

_root.配置场景环境信息 = function(){
	var 游戏世界 = _root.gameworld;
	var 环境信息 = WeatherSystem.getInstance().getEnvConfig().getSceneEnv(_root.关卡标志);
	//寻找出生点，但似乎由于异步原因没有生效
	// var 出生点列表 = [];
	// for (var 单位 in 游戏世界){
	// 	var 出生点 = 游戏世界[单位];
	// 	if (出生点.是否从门加载主角 && 单位 != "出生地"){
	// 		出生点列表.push(出生点);
	// 	}
	// }

	// 游戏世界.出生点列表 = 出生点列表;
	if(环境信息){
        if (_root.当前为战斗地图 !== true && 环境信息.基地供电项目 === "基地供电与照明") {
            _root.基建系统.发现项目(环境信息.基地供电项目);
        }
		if (!SceneManager.getInstance().calibrateDepth(环境信息.Ymin, 环境信息.Ymax)) return;
		//配置地图尺寸
		_root.Xmax = 环境信息.Xmax;
		_root.Xmin = 环境信息.Xmin;
		_root.Ymax = 环境信息.Ymax;
		_root.Ymin = 环境信息.Ymin;
		游戏世界.背景长 = 环境信息.背景长;
		游戏世界.背景高 = 环境信息.背景高;

		// 添加动态尺寸的位图层
		SceneManager.getInstance().addBodyLayers(游戏世界.背景长, 游戏世界.背景高);

		//配置天气和后景
		WeatherSystem.getInstance().configureEnvironment(环境信息);
		_root.加载后景(环境信息);
		// 配置碰撞箱
		var collision = 环境信息.Collision || 环境信息.地图碰撞箱 || null;

		_root.绘制地图碰撞箱();
		if(collision) _root.通过数组绘制地图碰撞箱(collision);

		//加载随机佣兵
		游戏世界.面积系数 = isNaN(环境信息.佣兵刷新数据.AreaMultiplier) ? 1 : 环境信息.佣兵刷新数据.AreaMultiplier;
		if(!isNaN(环境信息.佣兵刷新数据.Initial)){
			_root.场景刷可雇用玩家(环境信息.佣兵刷新数据.Initial);
		}
		// 一次性场景加载快照，给标定看 area/mult/target
		org.flashNight.arki.merc.MercBudget.emitLoad();
		//播放场景bgm（支持单曲/专辑/序列两种模式）
		if(typeof 环境信息.BGM == "object" && (环境信息.BGM.sequence != undefined || 环境信息.BGM.Sequence != undefined)){
			var sceneSequence:String = String(环境信息.BGM.sequence != undefined ? 环境信息.BGM.sequence : 环境信息.BGM.Sequence);
			var sceneIndex:Number = Number(环境信息.BGM.index != undefined ? 环境信息.BGM.index : 环境信息.BGM.Index);
			if(isNaN(sceneIndex)) sceneIndex = undefined;
			var sceneLoopValue:Object = 环境信息.BGM.loop != undefined ? 环境信息.BGM.loop : 环境信息.BGM.Loop;
			var sceneLoop:Boolean = sceneLoopValue === true || String(sceneLoopValue) == "true";
			var sceneAdvanceValue:Object = 环境信息.BGM.advance != undefined ? 环境信息.BGM.advance : 环境信息.BGM.Advance;
			var sceneAdvance:Boolean = sceneAdvanceValue === true || String(sceneAdvanceValue) == "true";
			_root.soundEffectManager.playSequenceBGM(sceneSequence, "scene", sceneLoop, sceneIndex, sceneAdvance);
		} else if(typeof 环境信息.BGM == "object" && 环境信息.BGM.album != undefined){
			// 专辑模式: <BGM album="TFR"/> 或 <BGM album="TFR" default="Dialtone"/>
			_root.soundEffectManager.playAlbumBGM(环境信息.BGM.album, "scene", true, 环境信息.BGM["default"]);
		} else if(环境信息.BGM != null){
			if(环境信息.BGM == "stop") _root.soundEffectManager.stopBGM();
			else _root.soundEffectManager.playBGMWithSource(环境信息.BGM, "scene", true, null);
		}
		// 兜底: 如果场景无 BGM 配置但 jukebox 激活，确保 jukebox 恢复
		_root.soundEffectManager.resumeJukeboxIfNeeded();
	}else{
		天气系统.spaceCondition = "室外";
		天气系统.visualCondition = "光照";
		天气系统.maxLight = 9;
		天气系统.minLight = 0;
		if (!SceneManager.getInstance().calibrateDepth(330, 600)) return;
		SceneManager.getInstance().addBodyLayers(2880, 1000);
	}
	org.flashNight.arki.merc.MercSpawner.configureGate(游戏世界, Number(环境信息.佣兵刷新数据.Entrance));
	_global.ASSetPropFlags(游戏世界, ["面积系数","出生点列表"], 1, false);

	//完成并贴背景图
	游戏世界.背景.已更新环境配置 = true;
	_root.贴背景图();
}

_root.加载场景背景 = function (动画名){
	var 游戏世界 = _root.gameworld;
	delete 游戏世界.__cf6BackgroundBake; // 新加载即退役旧烘焙凭据，含同URL重载。
	var 背景层 = 游戏世界.背景;
	背景层.attachMovie("外部动画加载壳mc","外部动画加载壳mc",背景层.getNextHighestDepth());
	var list = 动画名.split("/")
	var url = list[list.length-1];
	var 环境配置 = WeatherSystem.getInstance().getEnvConfig().getStageEnv(url);
	_root.服务器.发布服务器消息("加载场景背景 " + url + " " + _root.格式化对象为字符串(环境配置));
	if(环境配置) {
		WeatherSystem.getInstance().configureEnvironment(环境配置);
		背景层.已更新环境配置 = true;
	}
	游戏世界.场景背景url = org.flashNight.arki.ui.SceneTransitionService.resolveBackgroundUrl(动画名);
	_global.ASSetPropFlags(游戏世界, ["场景背景url"], 1, false);
	org.flashNight.arki.ui.SceneTransitionService.loadBackground(游戏世界, 游戏世界.场景背景url, 背景层.外部动画加载壳mc);
	// if(环境配置.背景元素){
	// 	for(var i = 0; i < 环境配置.背景元素.length; i++){
	// 		_root.加载背景元素(环境配置.背景元素[i].url, 环境配置.背景元素[i].name, 环境配置.背景元素[i].x, 环境配置.背景元素[i].y, 环境配置.背景元素[i].depth);
	// 	}
	// }
}

// _root.加载背景元素 = function(url, 实例名, x, y, 层级){
//     if(!url) return;
// 	if(!实例名) 实例名 = "instance" + random(99);
// 	var 游戏世界 = _root.gameworld;
//     var instance = 游戏世界.createEmptyMovieClip(实例名, 游戏世界.getNextHighestDepth());
//     instance._x = x;
//     instance._y = y;
//     instance.loadMovie(url);
//     var depth = y;
//     if(!isNaN(层级)) depth = 层级;
//     else if(层级 === "前景") depth += 1000;
//     else if(层级 === "后景") depth -= 1000;
//     instance.swapDepths(depth);
// }

_root.横版卷屏 = function() {
    HorizontalScroller.update();
    // 主场景实例可以在近、远景一起移完后对齐跨层特效，不重复推进战斗帧。
    var stageFx:MovieClip = _root.gameworld.stageInstance0;
    if (typeof stageFx.onCameraSettled == "function") stageFx.onCameraSettled();
};

_root.cameraZoomToggle = false;
_root.basicZoomScale = 1;

EventBus.getInstance().subscribe("SceneReady", HorizontalScroller.onSceneChanged, HorizontalScroller); 
EventBus.getInstance().subscribe("FlashFullScreenChanged", HorizontalScroller.onFullScreenChanged, HorizontalScroller); 
// Zoom reset 归属通过身份校验的新 camera scope，不再作为匿名 SceneReady 副作用。
