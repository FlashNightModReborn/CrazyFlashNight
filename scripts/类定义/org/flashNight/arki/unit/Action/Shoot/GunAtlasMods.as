import org.flashNight.arki.item.BaseItem;
import org.flashNight.arki.item.equipment.ModRegistry;

/** 只读已装备物件，装配许可、发射、光束及弹量仍由原系统决定。 */
class org.flashNight.arki.unit.Action.Shoot.GunAtlasMods {
    private static var ink:Number = 0x090B0E;
    private static var steel:Number = 0x373C41;
    private static var bright:Number = 0x838B90;
    private static var shade:Number = 0x171A1F;
    private static var empty:Array = [];

    public static function release(skin:MovieClip):Void {
        var p:Object = skin.__gunParts;
        if (p == null || p.owner !== skin.__dressupPlacementIdentity) return;
        clear(p, skin);
        p.modSnapshot = null;
        p.modOwner = null;
    }

    /** 重复姿态采样不建图、不拼字符串；也能捕捉原数组等长替换。 */
    public static function sync(unit:MovieClip, slot:String, skin:MovieClip, profile:Object):Void {
        var p:Object = skin.__gunParts;
        var item:Object = unit[slot];
        if (p == null || !p.root._parent || p.profile !== profile) return;
        if (item == null) {
            if (p.modOwner != null) release(skin);
            return;
        }
        var raw:Object = item.value.mods;
        var list:Array = raw instanceof Array ? raw : (raw == null ? empty : BaseItem.readInstalledMods(raw, true));
        var prev:Array = p.modSnapshot;
        var i:Number;
        if (p.modOwner === item && p.modSlot == slot && prev != null && prev.length == list.length) {
            for (i=0; i<list.length && prev[i] === list[i]; ++i) {}
            if (i == list.length) return;
        }
        clear(p, skin);
        p.modOwner = item;
        p.modSlot = slot;
        p.modSnapshot = list.slice();
        var anchor:Object = profile.anchors;
        var support:Object = anchor.hands.offHandSupport;
        // 本批标注的前握把已画在枪上。即使无插件也要保留实际支撑点。
        // P90 的一体式拇指孔沿用原有持枪姿势。
        var fixedGrip:Boolean = profile.mechanism != undefined && support.role == "foregrip";
        if (fixedGrip) p.grip = {x:support.x, y:support.y};
        if (list.length == 0) return;
        var registry:Object = ModRegistry.getModDict();
        if (registry == null) {
            p.modSnapshot = null;
            return;
        }
        var active:Array = ModRegistry.activeMods(item.name, list, registry);
        var tags:Object = {};
        // 历史存档出现同挂位重叠时不重复造件。
        for (i=0; i<active.length; ++i) {
            var record:Object = registry[active[i]];
            if (record == null) continue;
            var tag:String = record.tagValue;
            if (tag && tags[tag] == undefined) tags[tag] = active[i];
        }
        var s:Object = anchor.modSockets;
        var compact:Boolean = profile.mechanism == "grip" || item.name == "Glock 18";
        var name:String = item.name;
        var hot:Boolean = profile.dressupId == "枪-长枪-M4A1狱火";
        var accent:Number = hot ? 0xFF8831 : 0xCFA357;
        var main:MovieClip = layer(p.root, "__gunMods", 0, 0);
        p.modLayer = main;
        var upper:MovieClip = main;
        if (name == "M249" && p.cover._parent && (tags.瞄具 || tags.导轨基座)) {
            upper = layer(p.cover, "__gunSightMount", -77, 55);
            p.modCover = upper;
        } else if (name == "WaltherP99C" && tags.瞄具 && p.bolt._parent) {
            // P99C 的拉机分件是整段套筒，镜座和小镜必须跟着它走。
            // 使用未运动的图谱枢轴，避免后坐/换弹中原位换件时重复叠位移。
            upper = layer(p.bolt, "__gunSlideSight", -anchor.chargingHandle.x, -anchor.chargingHandle.y);
            p.modCover = upper;
        }
        var base:Boolean = tags.导轨基座 == "战术鱼骨零件" || tags.导轨基座 == "战术导轨";
        var optic:Object = s.opticRail;
        var rail:Object = s.underbarrelRail;
        var side:Object = s.sideRail;
        var under:String = tags.下导轨;
        var grip:Boolean = under == "战术握把";
        var launcher:Boolean = under == "M203榴弹发射器" || under == "下挂霰弹枪" || under == "下挂冲锋枪";
        var point:Object;
        var part:MovieClip;
        if (base && s.railBase.supported) {
            if (!optic.builtInOptic) {
                point = optic.mountPoint;
                drawRail(upper, point.x, point.y, optic.railSpan.x2 - optic.railSpan.x1);
            }
            if (!fixedGrip && !rail.hasBuiltInSubweapon) {
                point = rail.mountPoint;
                drawRail(main, point.x, point.y+4, rail.railSpan.x2 - rail.railSpan.x1);
            }
            if (tags.导轨基座 == "战术鱼骨零件") fishbone(main, rail, side, accent);
        }
        if (tags.瞄具 == "透镜" || tags.瞄具 == "突击型光学瞄具" || tags.瞄具 == "小型液晶屏") {
            if (optic.builtInOptic && name == "P90") {
                // 原瞄具换镜片镶框，禁止在提把上再摞一支镜。
                box(upper, 58,-56, 5,12, 1, ink);
                box(upper, 59,-55, 2,8, 0, 0x56AACC);
                stroke(upper, 60,-54,60,-50,0xCEF4F9,1);
            } else if (optic.supported && !optic.builtInOptic) {
                point = optic.mountPoint;
                part = layer(upper,"sight",point.x,point.y-(base?5:0));
                if (compact) part._xscale = part._yscale = 72;
                sight(part, tags.瞄具, accent, compact);
            }
        }
        if (!profile.nativeBore && s.muzzleDevice.supported && !s.muzzleDevice.builtInSuppressor &&
                (tags.枪口 == "KM型消声器" || tags.枪口 == "霰弹枪口收束器" || tags.枪口 == "脉冲式惯性阻尼器")) {
            point = s.muzzleDevice.mountPoint;
            part = layer(main,"muzzleDevice",point.x,point.y);
            if (compact || name == "P90") part._xscale = part._yscale = 82;
            if (s.muzzleDevice.angleDeg) part._rotation = s.muzzleDevice.angleDeg;
            muzzle(part, tags.枪口, accent);
        }
        if (tags.枪管外设 == "水冷机构" && s.barrelPeripheral.supported) {
            point = s.barrelPeripheral.mountPoint;
            cooler(layer(main,"cooler",point.x,point.y));
        }
        if ((grip || launcher) && !fixedGrip && !rail.hasBuiltInSubweapon && (rail.supported || base)) {
            point = rail.mountPoint;
            part = layer(main,"lower",point.x,point.y+(base?3:-1));
            if (grip) {
                handle(part, accent);
                p.grip = {x:part._x-2, y:part._y+22};
            } else {
                underGun(part, under, accent);
                p.grip = {x:part._x+14, y:part._y+20};
            }
        }
        if ((tags.侧导轨 == "战术手电" || tags.侧导轨 == "镭射瞄准具")
                && !side.hasBuiltInLaserOrLight && (side.supported || base)) {
            point = side.mountPoint;
            var laser:Boolean = tags.侧导轨 == "镭射瞄准具";
            part = layer(main,"illuminator",point.x,point.y);
            light(part,laser);
            var angle:Number = side.emitDirDeg ? side.emitDirDeg : 0;
            var radius:Number = laser ? 16 : 20;
            var rad:Number = angle*0.0174532925199433;
            part._rotation = angle;
            outlet(skin,laser,point.x+radius*Math.cos(rad),point.y+radius*Math.sin(rad),angle);
        }
        if (tags.弹匣 == "加长弹匣") magazine(p, main, name, s.magExtension, anchor.magazine.topSeat, accent);
        if (tags.挂饰 == "骨芯颅印" || tags.挂饰 == "骨誓铭牌" || tags.挂饰 == "骨约晨星") {
            point = s.charm.mountPoint;
            pendant(layer(main, "pendant",point.x,point.y), tags.挂饰);
        }
    }

    /** 仅清除自己的空发光锚点。原画及原手电生命周期从未转移所有权。 */
    private static function clear(p:Object, skin:MovieClip):Void {
        if (p.modLayer && p.modLayer._parent === p.root) p.modLayer.removeMovieClip();
        if (p.modCover && p.modCover._parent &&
                (p.modCover._parent === p.cover || p.modCover._parent === p.bolt)) p.modCover.removeMovieClip();
        if (p.modExtra && p.modExtra._parent && p.modExtra._parent === p.mag) p.modExtra.removeMovieClip();
        var marker:MovieClip = skin.手电口;
        if (marker.__gunAtlasOutlet === true) marker.removeMovieClip();
        marker = skin.激光发射器;
        if (marker.__gunAtlasOutlet === true) marker.removeMovieClip();
        p.modLayer = p.modExtra = p.modCover = p.grip = null;
    }

    private static function outlet(skin:MovieClip, laser:Boolean, x:Number, y:Number, angle:Number):Void {
        // 旧光源控制器检查装扮祖先。空标记不参与遮罩或图形，真正的灯体在分件层。
        var key:String = laser ? "激光发射器" : "手电口";
        if (skin[key]._parent) return;
        var marker:MovieClip = layer(skin,key,x,y);
        marker.__gunAtlasOutlet = true;
        marker._rotation = angle;
        if (laser) layer(marker,"出光位置",0,0);
    }

    private static function layer(parent:MovieClip, key:String, x:Number, y:Number):MovieClip {
        var depth:Number = parent.getNextHighestDepth();
        var child:MovieClip = parent.createEmptyMovieClip(key,depth<100 ? 100 : depth);
        child._x=x;
        child._y=y;
        return child;
    }

    private static function polygon(g:MovieClip, c:Number, a:Array):Void {
        g.lineStyle();
        g.beginFill(c);
        g.moveTo(a[0],a[1]);
        for (var j:Number=2;j<a.length;j+=2) g.lineTo(a[j],a[j+1]);
        g.lineTo(a[0],a[1]);
        g.endFill();
    }

    private static function box(g:MovieClip,x:Number,y:Number,w:Number,h:Number,b:Number,c:Number):Void {
        polygon(g,c,[x+b,y,x+w-b,y,x+w,y+b,x+w,y+h-b,x+w-b,y+h,x+b,y+h,x,y+h-b,x,y+b]);
    }

    private static function stroke(g:MovieClip, x:Number, y:Number, u:Number, v:Number, c:Number, w:Number):Void {
        g.lineStyle(w,c,100);
        g.moveTo(x,y);
        g.lineTo(u,v);
        g.lineStyle();
    }

    private static function pin(g:MovieClip,x:Number,y:Number):Void {
        box(g,x-2,y-2,4,4,1,ink);
        box(g,x-1.25,y-1.25,2.5,2.5,0.7,bright);
        stroke(g,x-0.7,y+0.7,x+0.7,y-0.7,shade,0.7);
    }

    private static function drawRail(g:MovieClip,x:Number,y:Number,w:Number):Void {
        var left:Number=x-w*0.5;
        box(g,left,y-4,w,6,1.5,ink);
        box(g,left+1,y-3,w-2,2,0,steel);
        for (var i:Number=left+1;i<left+w-4;i+=6) {
            box(g,i,y-5,4,3,0.5,ink);
            stroke(g,i+0.4,y-4.5,i+3.6,y-4.5,bright,0.8);
        }
    }

    private static function fishbone(g:MovieClip,r:Object,s:Object,c:Number):Void {
        var x:Number = r.railSpan.x1+2;
        var y:Number = s.mountPoint.y;
        var w:Number = r.railSpan.x2-x;
        box(g,x,y-5,w,10,2,ink);
        box(g,x+1,y-4,w-2,7,1,steel);
        stroke(g,x+3,y-4,x+w-3,y-4,bright,0.8);
        for(var j:Number=x+9;j<x+w-10;j+=8) {
            polygon(g,ink,[j,y-2,j+5,y-2,j+3,y+2,j-2,y+2]);
        }
        pin(g,x+4,y);
        pin(g,x+w-5,y);
        stroke(g,x+9,y+3,x+16,y+3,c,1);
    }

    private static function sight(g:MovieClip, model:String, c:Number, compact:Boolean):Void {
        box(g,-15,-6,30,7,1,ink);
        box(g,-14,-5,28,3,0.8,steel);
        pin(g,-9,-3);
        pin(g,9,-3);
        if(model=="突击型光学瞄具" && !compact) {
            polygon(g,ink,[-27,-21,-15,-21,-10,-18,7,-18,15,-23,27,-23,27,-5,14,-5,7,-8,-10,-8,-15,-5,-27,-5]);
            polygon(g,steel,[-26,-19,-15,-19,-10,-16,8,-16,16,-21,25,-21,25,-9,15,-9,8,-11,-12,-11,-16,-9,-26,-9]);
            stroke(g,-25,-18,-15,-18,bright,1.2);
            stroke(g,16,-20,24,-20,bright,1.2);
            box(g,-7,-19,5,15,1,shade);
            box(g,4,-19,5,15,1,shade);
            box(g,-4,-23,9,6,1,ink);
            box(g,-3,-22,7,2,0,bright);
            box(g,24,-21,2,13,0,0x68BFC1);
            stroke(g,25,-20,25,-16,0xE2FBF6,1.2);
            pin(g,1,-13);
            for(var i:Number=-24;i<-15;i+=3) stroke(g,i,-19,i,-10,shade,1);
        } else {
            var lcd:Boolean = model == "小型液晶屏";
            polygon(g,ink,[-13,-5,-11,-15,-5,-21,10,-21,13,-16,13,-4]);
            polygon(g,steel,[-11,-6,-9,-14,-4,-19,9,-19,11,-15,11,-9]);
            polygon(g,lcd?0x298F9C:0x733428,[-6,-14,-3,-18,8,-18,9,-14,9,-11,-6,-11]);
            polygon(g,lcd?0x9AEADF:0xF89859,[-5,-14,-2,-17,6,-17,2,-14]);
            stroke(g,-5,-19,8,-19,bright,1);
            pin(g,-6,-8);
            stroke(g,1,-8,6,-8,c,1.1);
        }
    }

    private static function muzzle(g:MovieClip, model:String, c:Number):Void {
        var sil:Boolean = model == "KM型消声器";
        var vent:Boolean = model == "脉冲式惯性阻尼器";
        var w:Number = sil ? 67 : (vent ? 35 : 25);
        var h:Number = sil ? 8 : (vent ? 10 : 7);
        g.__boreLength=w+1;
        box(g,-5,-6,11,12,1,ink);
        box(g,-3,-5,8,3,0,steel);
        box(g,1,-h,w,2*h,2,ink);
        box(g,2,-h+1,w-2,2*h-3,1,steel);
        box(g,2,1,w-2,h-2,0,shade);
        stroke(g,4,-h+2,w-3,-h+2,bright,1.1);
        box(g,w-3,-h,4,2*h,1,ink);
        stroke(g,w-2,-h+2,w-2,-1,bright,0.8);
        for (var j:Number=4;j<13;j+=3) stroke(g,j,-h+1,j,h-1,ink,1.2);
        if(sil) {
            stroke(g,16,-h+1,16,h-1,shade,1.3);
            stroke(g,19,-h+2,19,h-2,c,1.3);
            stroke(g,25,-2,36,-2,bright,0.7);
            stroke(g,25,0,31,0,bright,0.7);
            for (j=52;j<61;j+=3) stroke(g,j,-h+1,j,h-1,shade,1);
        } else if(vent) {
            for (j=15;j<29;j+=6) polygon(g,ink,[j,-6,j+4,-6,j+1,5,j-3,5]);
            stroke(g,14,7,29,7,c,1.5);
        } else {
            stroke(g,14,-5,14,4,c,2);
        }
    }

    private static function handle(g:MovieClip, c:Number):Void {
        box(g,-13,-1,26,9,2,ink);
        box(g,-12,0,24,5,1,steel);
        pin(g,-8,3);
        pin(g,8,3);
        polygon(g,ink,[-10,6,10,6,9,12,5,38,7,42,4,45,-11,45,-14,42,-11,37,-7,12]);
        polygon(g,steel,[-7,8,8,8,3,38,-9,38,-5,12]);
        polygon(g,shade,[3,8,8,8,4,39,-1,39]);
        for (var j:Number=0;j<6;++j) stroke(g,-6-j*0.65,13+j*4,6-j*0.65,13+j*4,ink,1.7);
        stroke(g,-9,41,3,41,steel,1.6);
        stroke(g,0,3,4,3,c,1);
    }

    private static function underGun(g:MovieClip, model:String,c:Number):Void {
        var m203:Boolean = model == "M203榴弹发射器";
        var smg:Boolean = model == "下挂冲锋枪";
        box(g,-29,-1,63,10,2,ink);
        box(g,-27,0,59,5,1,steel);
        pin(g,-22,3);
        pin(g,28,3);
        polygon(g,ink,[-29,6,7,6,15,14,8,24,-22,24,-30,19]);
        polygon(g,steel,[-27,7,5,7,5,19,-24,19,-28,15]);
        stroke(g,-25,9,1,9,bright,1);
        pin(g,-20,14);
        stroke(g,-13,14,-6,14,c,1.5);
        stroke(g,-26,23,-23,31,ink,2.5);
        stroke(g,-23,31,-11,31,ink,2.5);
        stroke(g,-11,31,-8,23,ink,2.5);
        stroke(g,-21,23,-18,27,ink,2);
        box(g,0,5,m203?78:69,m203?23:15,2,ink);
        box(g,1,7,m203?75:65,m203?12:8,1,steel);
        stroke(g,3,8,m203?75:65,8,bright,1.3);
        box(g,-2,5,46,m203?24:17,2,shade);
        for(var j:Number=1;j<43;j+=5) {
            box(g,j,6,3,m203?21:14,0.6,ink);
            stroke(g,j+1,8,j+1,m203?22:16,steel,1.2);
        }
        if (m203) {
            box(g,71,4,7,25,1,ink);
            box(g,72,6,3,14,1,steel);
            stroke(g,73,6,73,10,bright,1.1);
        } else if (smg) {
            polygon(g,ink,[4,20,18,20,24,49,9,49]);
            polygon(g,steel,[6,21,11,21,16,47,11,47]);
        } else {
            box(g,0,20,56,8,1,ink);
            stroke(g,4,22,54,22,bright,1);
        }
    }

    private static function light(g:MovieClip,laser:Boolean):Void {
        var w:Number = laser ? 16 : 20;
        box(g,-17,-6,30,13,2,ink);
        box(g,-15,-5,25,8,1,steel);
        stroke(g,-13,-4,8,-4,bright,1);
        pin(g,-10,0);
        box(g,-4,-3,9,5,1,shade);
        box(g,-2,-1,5,1.5,0,laser?0xE64A31:0xF5D17A);
        box(g,8,laser?-5:-8,w-7,laser?10:16,1,ink);
        box(g,10,laser?-4:-7,w-11,laser?5:9,1,steel);
        stroke(g,w-2,laser?-3:-6,w-2,laser?3:6,laser?0xE24129:0xFFE8AB,2);
        stroke(g,w-1,-2,w-1,1,0xFFF4E0,1.5);
    }

    private static function cooler(g:MovieClip):Void {
        box(g,-32,-10,64,20,3,ink);
        box(g,-31,-9,62,13,2,steel);
        box(g,-29,-6,58,7,1,0x19465A);
        stroke(g,-27,-4,27,-4,0x6BCBC7,2);
        for(var j:Number=-27;j<29;j+=9) {
            box(g,j,-10,4,19,1,shade);
            stroke(g,j+1,-8,j+1,0,bright,1.2);
        }
    }

    private static function magazine(p:Object, g:MovieClip, name:String, socket:Object, seat:Object, c:Number):Void {
        var tip:Object = socket.mountPoint;
        if (name == "Mossberg500") {
            // 管弹仓使用细管前帽，避免生成脱离枪身的盒匣。
            box(g,214,-29,23,10,2,ink);
            box(g,215,-28,20,5,1,steel);
            stroke(g,216,-27,233,-27,bright,1);
            stroke(g,232,-28,232,-20,c,1.5);
            return;
        }
        if (!p.mag._parent) return;
        var extra:MovieClip = layer(p.mag,"__gunExtension",tip.x-seat.x,tip.y-seat.y);
        p.modExtra = extra;
        if (name == "P90") {
            // 水平弹匣向后延伸，保留原透明计数窗。
            box(extra,-75,0,21,11,2,ink);
            box(extra,-73,1,18,7,1,steel);
            for(var j:Number=-70;j<-55;j+=5) box(extra,j,2,4,4,1,0x947248);
            stroke(extra,-72,1,-55,1,bright,0.8);
        } else if (name == "M249") {
            box(extra,-18,-18,36,30,3,ink);
            box(extra,-16,-17,32,26,2,0x39423D);
            box(extra,-17,-17,34,5,1,0x242B26);
            box(extra,-12,-14,4,24,0,0x1A221E);
            box(extra,8,-14,4,24,0,0x1A221E);
            stroke(extra,-6,-9,5,-9,0xA7A68B,1);
            stroke(extra,-6,-6,2,-6,0xA7A68B,1);
        } else if (socket.supported) {
            extra._rotation = socket.extendDirDeg-90;
            // 底板宽由各外观沿延伸轴的垂直截面标定，不能用弯弹匣的外接框宽度。
            var h:Number = p.profile.extensionHalfWidth;
            if (!(h > 0) || !isFinite(h)) h = name=="Glock 18" ? 8 : 14;
            box(extra,-h,-3,2*h,16,1.5,ink);
            box(extra,1-h,-2,2*h-2,12,1,steel);
            box(extra,1-h,0,h-2,10,0,shade);
            box(extra,-h-1,10,2*h+2,5,1,ink);
            stroke(extra,-h+1,11,h-1,11,bright,0.8);
            stroke(extra,h-4,1,h-4,8,c,1.2);
            if (p.profile.mechanism == "rock") {
                // 弧形匣底两道加强筋延续原件转向。
                stroke(extra,-h+4,0,-h+5,8,steel,1.3);
                stroke(extra,-h+7,0,-h+8,8,ink,0.8);
            } else if (p.profile.mechanism == "grip") {
                // 窄握把匣使用带小卡槽的橡胶底托。
                box(extra,-h,12,2*h,3,0.7,shade);
                stroke(extra,-h+2,13,-h+5,13,bright,0.7);
            }
        }
    }

    private static function pendant(g:MovieClip,model:String):Void {
        var c:Number = model=="骨芯颅印" ? 0xBEAE8F : (model=="骨誓铭牌" ? 0x94A6AD : 0xD49C46);
        pin(g,0,0);
        stroke(g,0,1,0,10,ink,2);
        stroke(g,0,1,0,10,c,0.8);
        box(g,-5,9,10,13,2,ink);
        box(g,-4,10,8,11,1,c);
        polygon(g,shade,[-3,13,0,11,3,13,2,16,0,19,-2,16]);
        stroke(g,-1,14,1,14,c,1);
    }
}
