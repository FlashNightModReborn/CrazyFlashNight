// 只用于关卡指定的贴后界残骸。碰撞仍由原地图和移动逻辑裁决。
// 入场时从已注册的多边形取一次地面投影，行驶中只看将要经过的区间。
if(this.avoidRearWrecks==true){
    var roadScene:Object=_global.org.flashNight.arki.scene.SceneCollisionManager.instance;
    var barriers:Array=roadScene.collisions;
    this.vehicleRoad=[];
    for(var roadIndex:Number=0;roadIndex<barriers.length;roadIndex++){
        var points:Array=barriers[roadIndex].Point;
        var leftX:Number=_root.Xmax,rightX:Number=_root.Xmin;
        var rearZ:Number=_root.Ymax,frontZ:Number=_root.Ymin;
        for(var roadPoint:Number=0;roadPoint<points.length;roadPoint++){
            var xy:Array=points[roadPoint].split(",");
            var px:Number=Number(xy[0]),pz:Number=Number(xy[1]);
            if(px<leftX)leftX=px;
            if(px>rightX)rightX=px;
            if(pz<rearZ)rearZ=pz;
            if(pz>frontZ)frontZ=pz;
        }
        if(rearZ<=_root.Ymin && frontZ>_root.Ymin && frontZ+4<_root.Ymax){
            this.vehicleRoad.push({left:leftX,right:rightX,front:frontZ+4});
        }
    }
    this.vehicleRoadFloor=function(toX:Number):Number{
        var fromX:Number=this._x;
        var lo:Number=fromX<toX?fromX:toX,hi:Number=fromX<toX?toX:fromX;
        var floorZ:Number=_root.Ymin;
        for(var i:Number=0;i<this.vehicleRoad.length;i++){
            var shoulder:Object=this.vehicleRoad[i];
            if(lo<=shoulder.right && hi>=shoulder.left && shoulder.front>floorZ)floorZ=shoulder.front;
        }
        return floorZ;
    };
}
