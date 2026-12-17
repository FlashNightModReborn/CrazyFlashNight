// 全身敌人的挂件跟着真实的动作分支走。切换帧可能早于子元件 load。
// 普通枪架也用于双持的被击、近战和起身，这些动作没有第二条独立手臂轨。
if (this.是否为敌人 != false && this.tnOriginalState == undefined) {
    this.tnMount = function(socket:MovieClip, slot:String):Void {
        var rack:MovieClip = socket._parent;
        if (rack._parent !== this.man || !socket) return;
        var pair:Boolean = slot == "长枪" && this.手枪_装扮 && this.手枪2_装扮;
        if (pair) slot = "手枪";
        var skin:String = this[slot + "_装扮"];
        socket.基本款._visible = false;
        if (!skin) return;
        if (socket.装扮._parent !== socket) {
            _root.装备引用配置.配置装扮(socket, skin, "装扮", slot + "_引用");
        }
        if (pair && !rack.tnSide) {
            var side:MovieClip = rack.createEmptyMovieClip("tnSide", rack.getNextHighestDepth());
            side._x = socket._x - 36;
            side._y = socket._y + 67;
            side._rotation = 12;
            _root.装备引用配置.配置装扮(side, this.手枪2_装扮, "装扮", "手枪2_引用");
        }
    };
    this.tnDress = function():Void {
        var m:MovieClip = this.man;
        if (m.枪2) {
            this.tnMount(m.枪.枪, "手枪");
            this.tnMount(m.枪2.枪, "手枪2");
        } else if (m.枪.枪) {
            this.tnMount(m.枪.枪, "长枪");
        }
    };

    // 在身体被时间轴移除前只取当前装备的图像。碎片没有物品、拾取或射击脚本。
    this.tnRelease = function(slot:String, index:Number):Void {
        var world:MovieClip = this._parent;
        var skin:String = this[slot + "_装扮"];
        var lib:Object = _root.地图元件;
        if (!skin || typeof(lib.地图元件破碎动画) != "function") return;
        var src:MovieClip = this[slot + "_引用"];
        var restore:Boolean = !src || src._parent._parent._parent !== this.man;
        var depth:Number = world.getNextHighestDepth();
        var group:MovieClip = world.createEmptyMovieClip("tnScrap" + depth, depth);
        if (restore) src = group.attachMovie(skin, "pose", 2);
        if (!src) {
            group.removeMovieClip();
            return;
        }
        var b:Object = src.getBounds(src);
        // 战术版贴图带有一个超出实体数百像素的发光层，不能把光束印进地面。
        var edge:Number = src.枪口位置._x;
        if (edge>0 && b.xMax-edge>180) b.xMax = edge+7;
        var center:Object = {x:(b.xMin+b.xMax)*0.5, y:(b.yMin+b.yMax)*0.5};
        var axis:Object = {x:center.x+100, y:center.y};
        src.localToGlobal(center);
        src.localToGlobal(axis);
        world.globalToLocal(center);
        world.globalToLocal(axis);
        var dx:Number = axis.x-center.x, dy:Number = axis.y-center.y;
        var sign:Number = this.方向 == "右" ? 1 : -1;
        var scale:Number = restore ? Math.abs(this._yscale)*0.00278 : Math.sqrt(dx*dx+dy*dy)*0.01;
        var w:Number = Math.ceil((b.xMax-b.xMin)*scale)+2;
        var h:Number = Math.ceil((b.yMax-b.yMin)*scale)+2;
        if (!(w>2 && h>2 && w<=640 && h<=240)) {
            group.removeMovieClip();
            return;
        }
        var pixels:flash.display.BitmapData = new flash.display.BitmapData(w,h,true,0);
        pixels.draw(src,new flash.geom.Matrix(scale,0,0,scale,1-b.xMin*scale,1-b.yMin*scale));
        if (restore) src.removeMovieClip();
        var part:MovieClip = group.createEmptyMovieClip("part1",1);
        var art:MovieClip = part.createEmptyMovieClip("visual",1);
        art.attachBitmap(pixels,1,"auto",true);
        art._x = -w*0.5;
        art._y = -h*0.5;
        group._x = restore ? this._x+sign*30 : center.x;
        group._y = this.Z轴坐标;
        part._y = restore ? -90-index*20 : Math.min(-16,center.y-group._y);
        part._xscale = (restore ? sign : dx<0 ? -1 : 1)*100;
        part._rotation = restore ? 0 : Math.atan2(dy*part._xscale,dx*part._xscale)*180/Math.PI;
        var side:Number = index == 1 ? -sign : sign;
        if (group._x < _root.Xmin+100) side = 1;
        if (group._x > _root.Xmax-100) side = -1;
        group.pixels = pixels;
        group.age = 0;
        group.rest = 0;
        group.tilt = Math.sin(group._x)*8;
        group.onUnload = function():Void {
            if (this.flight>=0) _root.地图元件.停止地图元件破碎动画(this.flight);
            this.pixels.dispose();
        };
        var cfg:Object = {fragmentCount:1, direction:side, gravity:1.7, groundY:-3,
            baseVelocityX:2.5, velocityXRange:2.8, velocityYMin:3, velocityYMax:7,
            rotationRange:13, bounce:0.24, friction:0.61, massScale:1800, collisionProbability:0};
        group.flight = lib.地图元件破碎动画(group,"part",cfg);
        if (!(group.flight>=0) || typeof(group.onEnterFrame)!="function") {
            group.removeMovieClip();
            return;
        }
        this.tnDropCount++;
        group.advance = group.onEnterFrame;
        group.onEnterFrame = function():Void {
            if (_root.暂停) return;
            this.advance();
            // 第一次触地后逐步放平。连续触地即落定，避免亚像素弹跳一直占用回调。
            var piece:MovieClip = this.part1;
            this.rest = piece._y >= -3.1 ? this.rest+1 : 0;
            var error:Number = piece._rotation-this.tilt;
            if (error>90) error -= 180;
            if (error< -90) error += 180;
            if (this.rest>0) piece._rotation -= error*0.42;
            var running:Boolean = this.onEnterFrame != undefined;
            if (running && this.rest<7 && ++this.age<44) return;
            if (running) _root.地图元件.停止地图元件破碎动画(this.flight);
            this.flight = -1;
            piece._y = -3;
            piece._rotation = Math.abs(piece._rotation-this.tilt)>90 ? this.tilt+180 : this.tilt;
            this._alpha = 86;
            _root.add2map(this,2);
            this.removeMovieClip();
        };
    };
    this.tnOriginalState = this.状态改变;
    this.状态改变 = function(next:String):Void {
        if (next == this.状态) return;
        if (next == "血腥死" && this.tnDropCount == undefined && this.是否为敌人 == true) {
            this.tnDropCount = 0;
            if (this.手枪_装扮 && this.手枪2_装扮) {
                this.tnRelease("手枪",0);
                this.tnRelease("手枪2",1);
            } else {
                this.tnRelease("长枪",0);
            }
        }
        this.tnOriginalState(next);
        this.tnDress();
    };
    this.tnDress();
}
