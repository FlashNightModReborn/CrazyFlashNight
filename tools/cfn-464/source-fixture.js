'use strict';

// Reuse the #396 executor and #451/#452 lifecycle fixture. Display, raw zoom
// output and transport are ports. Camera/resolver/scheduler/ledger are source.
const {createFixture} = require('../cfn-451-452/source-fixture');
const BASE = 'scripts/类定义/org/flashNight/';

function fixture() {
    const f = createFixture();
    const {r,c,world,rt} = f;
    c.Stage = {width:1024,height:576};
    c.ZoomController = {resetState(){},setCurrentScale(){},updateScale(){throw Error('dynamic zoom is outside this fixture');}};
    c.ParallaxBackground = {refreshOnZoom(){},updateParallax(){}};
    rt.setPackage('org.flashNight.arki.camera.ZoomController',c.ZoomController);
    rt.setPackage('org.flashNight.arki.camera.ParallaxBackground',c.ParallaxBackground);
    world._parent = r;
    world._x = world._y = 0;
    world._xscale = world._yscale = 100;
    world.背景长 = 3000;world.背景高 = 800;
    r.天空盒 = {_x:0,_y:0,地平线高度:0};
    r.启用后景 = false;r.cameraZoomToggle = false;r.basicZoomScale = 1;
    r.帧计时器 = {当前帧数:0,offsetTolerance:0};
    r.Xmin = 50;r.Xmax = 3000;r.Ymin = 400;r.Ymax = 600;
    Object.assign(world.hero,{_x:1500,_y:500,Z轴坐标:500,_xscale:100});
    f.sp.prepareScene(f.info);
    const camera = c.HorizontalScroller;
    function pose(options={}) {
        Object.assign(c.Stage,{width:options.width || c.Stage.width,height:options.height || c.Stage.height});
        if (options.scale !== undefined) r.basicZoomScale = options.scale;
        if (options.facing !== undefined) world.hero._xscale = options.facing;
        if (options.x !== undefined) world.hero._x = options.x;
        if (options.z !== undefined) world.hero._y = world.hero.Z轴坐标 = options.z;
        camera.onSceneChanged(world,undefined,world.__stageReturnWorldIdentity);
        camera.onViewportChanged();
        // A neutral real focus on the player supplies AS2's optional focus bag.
        // It avoids rewriting the camera method to emulate undefined.prop in JS;
        // the authored scale/bounds/facing/snap formula is executed unchanged.
        const focus = camera.pushFocus(world.hero,0,true,10,0,0,0,0,{});
        r.帧计时器.当前帧数++;
        camera.update();
        camera.releaseFocus(focus);
        return camera.getWorldViewport({});
    }
    rt.load(BASE+'arki/scene/Cf6SoldierRoster.as');
    return Object.assign(f,{camera,pose});
}
module.exports = {fixture,BASE};
