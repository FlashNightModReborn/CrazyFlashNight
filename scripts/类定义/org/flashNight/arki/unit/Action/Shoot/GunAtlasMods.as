import org.flashNight.arki.item.BaseItem;
import org.flashNight.arki.item.equipment.ModRegistry;
import org.flashNight.arki.unit.Action.Shoot.GunModSockets;

/** Read-only projection of installed, active equipment. A carried weapon
 * never receives a light outlet, muzzle write or texture from this class. */
class org.flashNight.arki.unit.Action.Shoot.GunAtlasMods {
    private static var ink:Number = 0x090B0E;
    private static var steel:Number = 0x373C41;
    private static var bright:Number = 0x838B90;
    private static var shade:Number = 0x171A1F;
    private static var empty:Array = [];

    public static function release(skin:MovieClip):Void {
        var p:Object=skin.__gunParts;
        if (p==null || p.owner!==skin.__dressupPlacementIdentity) return;
        clear(p,skin);
        p.modSnapshot=null;
        p.modOwner=null;
    }

    // AVM1 may make an obsolete MovieClip reference point at the replacement.
    // Both the placement and the independently minted draw generation must match.
    public static function dropStatic(owner:Object):Void {
        if (owner==null) return;
        var old:Object=owner.__staticGun;
        if (old==null) return;
        delete owner.__staticGun;
        var group:MovieClip=old.root;
        if (group!=null && group.__gunMount===old.stamp && group.__atlasOwner===owner) {
            delete group.__gunMount;
            group.removeMovieClip();
        }
        old.root=null;
    }

    public static function sync(unit:MovieClip,slot:String,skin:MovieClip,profile:Object):Void {
        var p:Object=skin.__gunParts;
        if (p==null || p.owner!==skin.__dressupPlacementIdentity || p.profile!==profile || !p.root._parent) return;
        if (unit[slot+"_引用"]!==skin) return;
        var source:Object=p.owner.__gunWear;
        if ((source!=null && (source.unit!==unit || source.id!==profile.dressupId || source.item!==unit[slot]))
            || (unit[slot+"_装扮"]!=null && unit[slot+"_装扮"]!==profile.dressupId)) {
            // A new item can be committed before this holder is replaced.
            // Clear obsolete equipment without painting it onto the old skin.
            render(p,null,slot);
            return;
        }
        // The rig only enters here after completing its bitmap and kit.
        if (p.owner.__staticGun!=null) dropStatic(p.owner);
        p.skin=skin;
        render(p,unit[slot],slot);
    }

    public static function drawStatic(p:Object,item:Object,slot:String):Void {
        if (p==null || p.root==null || !p.carried || p.skin.__dressupPlacementIdentity!==p.owner) return;
        render(p,item,slot);
    }

    /** A carrier lives in skin coordinates at neutral, even if the parent
     * plate is partway through a stroke when the player modifies the weapon. */
    private static function carrier(p:Object,role:String):MovieClip {
        if (p.carried) role="root";
        var saved:MovieClip=p.frames[role];
        if (saved!=null) return saved;
        var dest:MovieClip=p.root;
        var ox:Number=0;var oy:Number=0;
        if (role!="root") {
            var cut:Array=GunModSockets.pivot(p.profile,role);
            if (cut==null || p[role]==null || p[role]._parent!==p.root) return carrier(p,"root");
            dest=p[role];ox=cut[1];oy=cut[2];
        }
        var mc:MovieClip=layer(dest,"__gunMods",-ox,-oy);
        retain(p,mc);
        p.frames[role]=mc;
        return mc;
    }

    private static function retain(p:Object,mc:MovieClip):Void {
        mc.__gunGearOwner=p.modStamp;
        p.modGroups.push(mc);
    }

    private static function clear(p:Object,skin:MovieClip):Void {
        var main:MovieClip=p.modLayer;
        if (main!=null && main.__subStamp!=null && main.__subStamp===p.modStamp) {
            delete main.__subPort;
            delete main.__subWeapon;
            delete main.__subStamp;
        }
        var groups:Array=p.modGroups;
        if (groups!=null) {
            for (var i:Number=groups.length-1;i>=0;i--) {
                var child:MovieClip=groups[i];
                if (child!=null && child.__gunGearOwner===p.modStamp && child._parent) {
                    delete child.__gunGearOwner;
                    child.removeMovieClip();
                }
            }
        }
        p.modGroups=p.frames=p.modStamp=null;
        p.modLayer=p.modExtra=p.modCover=p.grip=null;
        p.modMoving=null;
        p.unresolvedMods=null;
    }

    private static function render(p:Object,item:Object,slot:String):Void {
        if (item==null) {
            if (p.modOwner!=null) clear(p,p.skin);
            p.modOwner=null;
            p.modSnapshot=null;
            return;
        }
        var raw:Object=item.value.mods;
        var list:Array=raw instanceof Array ? raw : (raw==null ? empty : BaseItem.readInstalledMods(raw,true));
        var prev:Array=p.modSnapshot;
        var i:Number;
        if (p.modOwner===item && p.modSlot==slot && prev!=null && prev.length==list.length) {
            for (i=0;i<list.length && prev[i]===list[i];++i) {}
            if (i==list.length) {
                var missing:Array=p.unresolvedMods;
                if (missing==null) return;
                var ready:Object=ModRegistry.getModDict();
                if (!ready) return;
                for (i=0;i<missing.length && ready[missing[i]]==null;++i) {}
                if (i==missing.length) return;
            }
        }
        clear(p,p.skin);
        p.modOwner=item;p.modSlot=slot;p.modSnapshot=list.slice();
        var profile:Object=p.profile;
        var anchor:Object=profile.anchors;
        var support:Object=anchor.hands.offHandSupport;
        var fixedGrip:Boolean=profile.mechanism!=undefined && support.role=="foregrip";
        if (fixedGrip) p.grip={x:support.x,y:support.y};
        if (!list.length) return;
        var registry:Object=ModRegistry.getModDict();
        if (registry==null) {p.modSnapshot=null;return;}
        var active:Array=ModRegistry.activeMods(item.name,list,registry);
        var tags:Object={};
        var visible:Boolean=false;
        for (i=0;i<active.length;++i) {
            var record:Object=registry[active[i]];
            if (record==null) {
                // The item can precede the registry at scene startup.
                // Let the next real bind retry instead of caching a miss.
                if (p.unresolvedMods==null) p.unresolvedMods=[];
                p.unresolvedMods.push(active[i]);
                continue;
            }
            var tag:String=record.tagValue;
            if (!tag || tags[tag]!=undefined) continue;
            tags[tag]=active[i];
            if (tag=="导轨基座" || tag=="瞄具" || tag=="枪口" || tag=="侧导轨" || tag=="下导轨"
                || tag=="弹匣" || tag=="枪管外设" || tag=="挂饰") visible=true;
        }
        if (!visible) return;

        var config:Object=GunModSockets.resolve(profile);
        var s:Object=anchor.modSockets;
        var accent:Number=config.accent==undefined ? 0xCFA357 : config.accent;
        p.frames={};p.modGroups=[];p.modStamp={};
        var main:MovieClip=carrier(p,config.body);
        p.modLayer=main;
        var upper:MovieClip=main;
        var lower:MovieClip=main;
        var kit:Boolean=tags.导轨基座=="手枪卡宾转换套件";
        var base:Boolean=tags.导轨基座=="战术鱼骨零件" || tags.导轨基座=="战术导轨" || kit;
        var optic:Object=s.opticRail;
        var rail:Object=s.underbarrelRail;
        var side:Object=s.sideRail;
        var under:String=tags.下导轨;
        var grip:Boolean=under=="战术握把";
        var shield:Boolean=under=="矢量偏转枪盾";
        var launcher:Boolean=under=="M203榴弹发射器" || under=="下挂霰弹枪" || under=="下挂冲锋枪"
            || under=="下挂镇暴装置" || under=="下挂喷火器" || under=="下挂微型导弹发射器"
            || under=="下挂转轮霰弹枪" || under=="下挂金属风暴榴弹发射器" || under=="下挂铁血肩炮";
        var point:Object;
        var part:MovieClip;
        if (base || tags.瞄具) {
            // A bridge is attached to the frame. Direct slide-mounted optics
            // still belong to the moving cut, as do hinged factory covers.
            upper=carrier(p,base && config.upper=="bolt" ? "root" : config.upper);
            if (upper!==main) p.modCover=upper;
        }
        if (base || grip || launcher || shield) lower=carrier(p,config.lower);
        // A fitted conversion supplies its own mounting shoe. On weapons
        // without a factory rail, keep it short and seat it inside the stock.
        var basePlate:Boolean=base && !fixedGrip && !rail.hasBuiltInSubweapon;
        var lift:Number=config.sightDy || 0;
        var shift:Number=config.lowerDy || 0;
        if (base) {
            if (kit) carbine(p,main,optic.mountPoint,rail.mountPoint,accent);
            if (!optic.builtInOptic) {
                point=optic.mountPoint;
                var w:Number=Math.min(s.railBase.supported ? 150 : 54,optic.railSpan.x2-optic.railSpan.x1);
                if (config.railWidth!=undefined) w=Math.min(w,config.railWidth);
                drawRail(upper,point.x+(config.sightDx || 0),point.y+lift,w);
            } else if (!basePlate) {
                // The factory sight and lower device leave a short clamp
                // on the near side. Neither original device can be detached.
                point=optic.mountPoint;
                drawRail(upper,point.x,point.y+6,21);
            }
            if (basePlate) {
                point=rail.mountPoint;
                drawRail(lower,point.x,point.y+2+shift,Math.min(s.railBase.supported ? 150 : 60,rail.railSpan.x2-rail.railSpan.x1));
            }
            if (tags.导轨基座=="战术鱼骨零件" && s.railBase.supported && !rail.hasBuiltInSubweapon) fishbone(lower,rail,side,accent);
        }
        if (tags.瞄具=="透镜" || tags.瞄具=="突击型光学瞄具" || tags.瞄具=="小型液晶屏") {
            if (optic.builtInOptic) {
                bezel(upper,optic.mountPoint,config,tags.瞄具);
            } else if (optic.supported || base || (!profile.nativeBore && !profile.nativeFire)) {
                point=optic.mountPoint;
                var clipOn:Boolean=!optic.supported && !base;
                part=layer(upper,"sight",point.x+(config.sightDx || 0),point.y+lift-(base?5:(clipOn?-1:0)));
                part._xscale=part._yscale=clipOn ? 67 : config.sightScale;
                if (clipOn) {
                    box(part,-11,-1,22,4,1,ink);
                    stroke(part,-8,1,7,1,steel,1.3);
                }
                sight(part,tags.瞄具,accent,config.small || clipOn);
            }
        }
        var nose:Boolean=tags.枪口=="KM型消声器" || tags.枪口=="霰弹枪口收束器" || tags.枪口=="脉冲式惯性阻尼器";
        if (nose && !profile.nativeBore && s.muzzleDevice.supported && !s.muzzleDevice.builtInSuppressor) {
            point=s.muzzleDevice.mountPoint;
            part=layer(main,"muzzleDevice",point.x,point.y);
            part._xscale=part._yscale=config.muzzleScale;
            if (s.muzzleDevice.angleDeg) part._rotation=s.muzzleDevice.angleDeg;
            muzzle(part,tags.枪口,accent);
            // GunPartRig.interior owns the fixed inner barrel. Never add
            // a second sleeve over the neutral stock or an isolated handle.
        } else if (nose && !profile.nativeBore && (s.muzzleDevice.builtInSuppressor || !profile.nativeFire)) {
            // An integral suppressor or non-threaded barrel keeps its original
            // endpoint. The retention collar never publishes a bore length.
            point=s.muzzleDevice.mountPoint;
            part=layer(main,"retainingRing",point.x,point.y);
            part._xscale=part._yscale=config.muzzleScale;
            if (s.muzzleDevice.angleDeg) part._rotation=s.muzzleDevice.angleDeg;
            collar(part,tags.枪口,accent,s.muzzleDevice.builtInSuppressor);
        }
        if (tags.枪管外设=="水冷机构" && s.barrelPeripheral.supported) {
            point=s.barrelPeripheral.mountPoint;
            cooler(layer(main,"cooler",point.x,point.y));
        }
        if ((grip || launcher) && !rail.hasBuiltInSubweapon && (rail.supported || base)) {
            drawLower(p,lower,main,rail,config,under,grip,basePlate,accent);
        } else if (shield && !rail.hasBuiltInSubweapon) {
            drawShield(p,lower,rail.mountPoint,config);
        }
        if ((tags.侧导轨=="战术手电" || tags.侧导轨=="镭射瞄准具")
                && !side.hasBuiltInLaserOrLight && (side.supported || base)) {
            var sideGroup:MovieClip=carrier(p,config.side);
            point=side.mountPoint;
            if (config.sideDx!=undefined) point={x:point.x+config.sideDx,y:point.y};
            var laser:Boolean=tags.侧导轨=="镭射瞄准具";
            part=layer(sideGroup,"illuminator",point.x,point.y);
            if (sideGroup!==main) main.illuminator=part;
            light(part,laser);
            var angle:Number=side.emitDirDeg ? side.emitDirDeg : 0;
            part._rotation=angle;
            if (!p.carried) outlet(p,sideGroup,laser,point,angle);
        } else if ((tags.侧导轨=="战术手电" || tags.侧导轨=="镭射瞄准具") &&
                   side.hasBuiltInLaserOrLight && !profile.nativeBore) {
            // An existing emitter owns its timeline, orientation and light ray.
            point=side.mountPoint;
            part=layer(carrier(p,config.side),"emitterTrim",point.x,point.y);
            box(part,-8,-3.5,16,7,1.5,ink);
            box(part,-7,-2.5,14,4.5,1,steel);
            pin(part,-4,0);
            box(part,1,-2,5,3,0.5,shade);
            stroke(part,2,-0.5,5,-0.5,tags.侧导轨=="战术手电" ? 0xF9C166 : 0xD24034,1.5);
            stroke(part,-6,-3,4,-3,bright,0.7);
        }
        if (tags.弹匣=="加长弹匣") magazine(p,main,s.magExtension,anchor.magazine.topSeat,accent);
        if (tags.挂饰=="骨芯颅印" || tags.挂饰=="骨誓铭牌" || tags.挂饰=="骨约晨星") {
            point=s.charm.mountPoint;
            if (s.charm.supported && point!=null) pendant(layer(carrier(p,config.charm),"pendant",point.x+(config.charmDx||0),point.y+(config.charmDy||0)),tags.挂饰);
        }
    }

    // This empty marker is the only addition inside the active skin. It has
    // no shape, so it cannot contaminate the texture capture or bounds.
    private static function outlet(p:Object,group:MovieClip,laser:Boolean,point:Object,angle:Number):Void {
        var key:String=laser ? "激光发射器" : "手电口";
        var skin:MovieClip=p.skin;
        if (skin[key]!=null && skin[key]._parent) return;
        var rad:Number=angle*0.0174532925199433;
        var radius:Number=laser ? 16 : 20;
        var x:Number=point.x+radius*Math.cos(rad);
        var y:Number=point.y+radius*Math.sin(rad);
        var marker:MovieClip=layer(skin,key,x,y);
        retain(p,marker);
        marker.__gunAtlasOutlet=true;
        marker._rotation=angle;
        if (laser) layer(marker,"出光位置",0,0);
        if (group._parent!==p.root) {
            p.modMoving={marker:marker,frame:group._parent,x:x+group._x,y:y+group._y,angle:angle};
            follow(p);
        }
    }

    /** Called only for lights actually carried by the pump or barrel. */
    public static function follow(p:Object):Void {
        var data:Object=p.modMoving;
        if (data==null || p.skin.__dressupPlacementIdentity!==p.owner) return;
        var marker:MovieClip=data.marker;
        var frame:MovieClip=data.frame;
        if (!marker || marker.__gunGearOwner!==p.modStamp || marker._parent!==p.skin || frame._parent!==p.root) return;
        var angle:Number=frame._rotation*0.0174532925199433;
        var co:Number=Math.cos(angle);var sn:Number=Math.sin(angle);
        marker._x=frame._x+co*data.x-sn*data.y;
        marker._y=frame._y+sn*data.x+co*data.y;
        marker._rotation=frame._rotation+data.angle;
    }

    private static function bezel(g:MovieClip,point:Object,config:Object,model:String):Void {
        var x:Number=config.glassX==undefined ? point.x-3 : config.glassX;
        var y:Number=config.glassY==undefined ? point.y-5 : config.glassY;
        var colour:Number=model=="小型液晶屏" ? 0x30BFD4 : (model=="透镜" ? 0x56AACC : 0xD4744B);
        box(g,x,y,6,12,1,ink);
        box(g,x+1,y+1,3,9,0,colour);
        stroke(g,x+2,y+2,x+2,y+6,0xCEF4F9,1);
        stroke(g,x+5,y+4,x+5,y+8,steel,1);
    }

    private static function drawLower(p:Object,parent:MovieClip,main:MovieClip,rail:Object,config:Object,
            model:String,grip:Boolean,base:Boolean,c:Number):Void {
        var pt:Object=rail.mountPoint;
        var x:Number=grip ? config.gripX : config.lowerX;
        var y:Number=pt.y+(config.lowerDy || 0)+(base?1:-1);
        // A barrel clamp ahead of the magazine can sit higher than the rear grip rail.
        if (!grip && config.launcherDy!=undefined) y+=config.launcherDy;
        var scale:Number=grip ? 1 : config.lowerScale;
        var part:MovieClip;
        if (!grip && config.lower=="pump") {
            // The heavy receiver bridges below the slider. Its clamp is
            // forward of the pump even at its front stop. No change to
            // the handguard's original support point or trigger clock.
            var pivot:Array=GunModSockets.pivot(p.profile,"pump");
            var pts:Array=pivot[3];
            var front:Number=pts[0];var rear:Number=front;var bottom:Number=pts[1];
            for (var i:Number=2;i<pts.length;i+=2) {
                if (pts[i]>front) front=pts[i];
                if (pts[i]<rear) rear=pts[i];
                if (pts[i+1]>bottom) bottom=pts[i+1];
            }
            var tip:Object=p.profile.anchors.muzzle.visualTip;
            var end:Number=Math.min(tip.x-4,front+62);
            var clamp:Number=Math.min(front+14,end-7);
            scale=Math.min(1,(end-rear)/108);
            if (!(scale>0.4 && clamp>front+6)) return;
            x=end-78*scale;y=bottom+6;
            part=layer(carrier(p,"root"),"lower",x,y);
            part._xscale=part._yscale=scale*100;
            var u:Number=(clamp-x)/scale;
            var v:Number=(tip.y+2-y)/scale;
            box(part,u-5,v,10,7-v,1.6,ink);
            box(part,u-3,v+2,6,3-v,1,steel);
            stroke(part,u-2,v+3,u-2,0,bright,1);
            pin(part,u,v+4);
            moduleArt(p,main,part,model,c);
            var slide:Object=p.profile.anchors.hands.offHandSupport;
            p.grip={x:slide.x,y:slide.y};
            return;
        }
        if (config.fixed && grip) {
            // The original vertical grip is not removable. Wrap its palm pad.
            part=layer(parent,"gripPad",p.grip.x,p.grip.y);
            box(part,-6,-7,12,14,2,ink);
            box(part,-5,-6,10,12,1,shade);
            for (var j:Number=-4;j<6;j+=3) stroke(part,-4,j,4,j-1,steel,1);
            stroke(part,-4,4,2,3,c,1);
            return;
        }
        if (config.fixed) {
            var room:Number=p.profile.anchors.muzzle.visualTip.x-p.grip.x-11;
            if (room<49) {
                if (!rail.supported || room<31) return;
                if (model=="M203榴弹发射器" || model=="下挂霰弹枪" || model=="下挂冲锋枪") {
                    part=layer(parent,"aheadOfGrip",p.grip.x+11,y);
                    part._xscale=part._yscale=100*(room-2)/46;
                    shortLauncher(part,model,c);
                    subPort(p,main,part,model,7,9);
                    return;
                }
                scale=(room-2)/108;
                part=layer(parent,"aheadOfGrip",p.grip.x+11+30*scale,y);
                part._xscale=part._yscale=100*scale;
                moduleArt(p,main,part,model,c);
                return;
            }
            scale=Math.min(scale,(room-2)/108);
            x=Math.min(p.profile.anchors.muzzle.visualTip.x-2-78*scale,Math.max(x,p.grip.x+11+30*scale));
        }
        part=layer(parent,config.fixed?"aheadOfGrip":"lower",x,y);
        if (!config.fixed && parent!==main) main.lower=part;
        if (grip) {
            handle(part,c);
            p.grip={x:x-2,y:y+22};
        } else {
            part._xscale=part._yscale=100*scale;
            moduleArt(p,main,part,model,c);
            if (!config.fixed && config.launcherGrip=="handguard") {
                // Barrel-mounted hardware can sit beyond the support arm's reach.
                var hold:Object=p.profile.anchors.hands.offHandSupport;
                p.grip={x:hold.x,y:hold.y};
            } else if (!config.fixed) p.grip={x:x+14*scale,y:y+20*scale};
        }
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
        if (!(w>10)) return;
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
        var y:Number = Math.max(r.mountPoint.y-18,Math.min(r.mountPoint.y-5,s.mountPoint.y));
        var w:Number = r.railSpan.x2-x;
        if (!(w>12)) return;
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

    private static function collar(g:MovieClip,model:String,c:Number,integral:Boolean):Void {
        var h:Number=integral ? 9 : 6.5;
        var length:Number=model=="脉冲式惯性阻尼器" ? 15 : (model=="KM型消声器" ? 12 : 9);
        var x:Number=-length-3;
        box(g,x,-h,length,2*h,1.5,ink);
        box(g,x+1,-h+1,length-2,2*h-3,1,steel);
        stroke(g,x+2,2-h,-5,2-h,bright,0.8);
        box(g,x+1,h-4,length-2,2,0,shade);
        for (var rib:Number=x+2;rib<-7;rib+=3) {
            stroke(g,rib,3-h,rib,h-5,ink,1.2);
            stroke(g,rib+0.8,3-h,rib+0.8,h-6,bright,0.6);
        }
        stroke(g,-5,2-h,-5,h-4,model=="KM型消声器" ? 0x949DA6 : c,1.2);
    }

    // Open frame around the original pistol. Leave the slide window,
    // magazine, trigger guard and any painted muzzle unobstructed.
    private static function carbine(p:Object,parent:MovieClip,top:Object,shoe:Object,c:Number):Void {
        var end:Number=Math.min(p.profile.anchors.muzzle.visualTip.x-4,shoe.x+16);
        var rear:Number=Math.max(p.profile.bounds.xMin,top.x-54);
        var w:Number=end-rear;
        if (!(w>28)) return;
        var h:Number=Math.max(10,Math.min(38,shoe.y-top.y));
        var g:MovieClip=layer(parent,"carbineFrame",rear,top.y);
        var strut:Number=Math.min(18,w*0.25);
        // Outlined shoulder brace with a hollow center and rubber butt pad.
        polygon(g,ink,[4,2,-7,0,-45,2,-49,6,-49,28,-42,30,-38,13,2,11]);
        polygon(g,steel,[1,4,-42,5,-45,8,-45,23,-43,23,-40,10,1,8]);
        stroke(g,-39,5,-9,4,bright,1.1);
        stroke(g,-48,9,-48,25,bright,1.4);
        box(g,-10,1,7,10,1,0x794929);
        pin(g,-6,6);
        // Two separate struts, not a solid fill over the reciprocating art.
        polygon(g,ink,[0,0,w-6,0,w,6,w,h,w-strut,h,w-strut-3,8,12,8,6,h*0.68,-2,h*0.68]);
        polygon(g,steel,[2,2,w-7,2,w-3,6,w-3,h-2,w-strut+3,h-2,w-strut,6,10,6,5,h*0.68-2,1,h*0.68-2]);
        stroke(g,10,2,w-9,2,bright,1.1);
        box(g,w-strut-9,h-5,strut+9,7,1.6,ink);
        box(g,w-strut-8,h-4,strut+5,2,0.6,steel);
        for (var j:Number=0;j<3;j++) {
            stroke(g,w-strut+3+j*4,9,w-strut+3+j*4,Math.min(14,h-2),shade,2.4);
        }
        stroke(g,2,9,7,6,0x38CEDA,1.7);
        stroke(g,w-10,5,w-5,5,0x4AC5CD,1.7);
        pin(g,w-strut+3,h-2);
    }

    // Edge-on deflector housing clamped under the fore-end. The cyan
    // ceramic insert is static decoration, never a second shield effect.
    private static function drawShield(p:Object,parent:MovieClip,seat:Object,config:Object):Void {
        var tip:Number=p.profile.anchors.muzzle.visualTip.x;
        var x:Number=Math.min(tip-18,config.lowerX);
        var y:Number=seat.y+(config.lowerDy || 0)+(config.launcherDy || 0)-1;
        if (config.shieldScale!=undefined) {
            x=config.shieldX;y=config.shieldY;
        } else if (config.fixed) {
            if (tip-p.grip.x<31) return;
            x=Math.max(x,p.grip.x+18);
        }
        var g:MovieClip=layer(parent,"deflector",x,y);
        var s:Number=config.shieldScale!=undefined ? config.shieldScale*0.01 :
            Math.min(config.small ? 0.70 : 1, (tip-x-1)/16);
        g._xscale=g._yscale=s*100;
        box(g,-11,-3,22,8,1.4,ink);
        box(g,-9,-2,17,3,0.5,steel);
        polygon(g,ink,[-10,2,10,2,15,8,15,24,10,29,4,29,1,25,-8,25,-13,20,-13,7]);
        polygon(g,steel,[-9,4,9,4,13,9,13,23,9,26,5,26,3,22,-7,22,-11,19,-11,8]);
        polygon(g,0x10232B,[-7,8,5,8,8,11,8,20,3,20,0,17,-4,17,-7,20,-9,18,-9,11]);
        polygon(g,0x218997,[-6,10,4,10,6,12,6,17,1,15,-5,15,-7,17,-7,12]);
        stroke(g,-6,11,4,11,0x64F3FE,1.7);
        stroke(g,10,12,10,20,0x25D8ED,1.8);
        stroke(g,-7,4,7,4,bright,1);
        stroke(g,8,7,11,9,0xEDB434,1.4);
        pin(g,-6,5);
    }

    // Keep a placement-owned marker on the actual module. The secondary
    // firing code decides whether the round is cased. No marker in storage.
    private static function subPort(p:Object,main:MovieClip,g:MovieClip,model:String,x:Number,y:Number):Void {
        if (p.carried || main==null || g==null) return;
        var port:MovieClip=layer(g,"casePort",x,y);
        main.__subPort=port;
        main.__subWeapon=model;
        main.__subStamp=p.modStamp;
    }

    private static function moduleArt(p:Object,main:MovieClip,g:MovieClip,model:String,c:Number):Void {
        if (model=="M203榴弹发射器" || model=="下挂霰弹枪" || model=="下挂冲锋枪") {
            underGun(g,model,c);
            subPort(p,main,g,model,-10,13);
            return;
        }
        // The same 108-unit fit envelope is used in the obstruction test.
        box(g,-29,-1,63,9,2,ink);
        box(g,-27,0,60,4,1,steel);
        stroke(g,-24,1,25,1,bright,1);
        pin(g,-22,3);
        pin(g,28,3);
        if (model=="下挂转轮霰弹枪") {
            box(g,-25,6,69,16,3,ink);
            box(g,-24,7,66,10,2,steel);
            box(g,40,8,36,8,1,ink);
            box(g,43,9,30,3,1,bright);
            // Side view of the fluted cylinder, with its front and rear bands.
            polygon(g,ink,[-7,5,18,5,23,10,23,29,18,34,-7,34,-13,28,-13,11]);
            box(g,-10,8,30,23,3,steel);
            for (var j:Number=0;j<3;j++) {
                box(g,-6,10+7*j,22,4,1.6,shade);
                stroke(g,-5,10+7*j,14,10+7*j,bright,0.8);
            }
            stroke(g,17,11,17,28,c,1.5);
            stroke(g,-22,15,-15,15,0xCC4435,1.6);
        } else if (model=="下挂微型导弹发射器") {
            polygon(g,ink,[-28,5,66,5,74,10,74,30,-22,30,-28,24]);
            box(g,-25,8,86,17,2,steel);
            polygon(g,0x4F5B63,[-20,8,60,8,55,12,0,12,-5,16,-20,16]);
            stroke(g,10,14,49,14,0x39D9E7,1.8);
            stroke(g,-16,20,-12,20,0xCB432D,2);
            // Four recessed tube mouths, visible as a narrow bevel.
            for (j=0;j<4;j++) {
                var col:Number=61+(j%2)*6;
                var row:Number=j<2 ? 11 : 20;
                box(g,col,row,5.5,7,1.8,0x30A3B3);
                box(g,col+1,row+1.2,3.5,4.5,1,shade);
            }
        } else if (model=="下挂金属风暴榴弹发射器") {
            box(g,-27,4,102,22,3,ink);
            box(g,-25,6,97,16,2,steel);
            box(g,-24,6,19,20,2,shade);
            box(g,7,9,59,11,2,shade);
            stroke(g,10,11,64,11,bright,1.3);
            stroke(g,10,16,64,16,steel,1.7);
            for (j=0;j<4;j++) {
                box(g,-4+j*5,6,2,18,0.5,ink);
                stroke(g,23+j*10,8,26+j*10,8,0x56BFCC,1.4);
            }
            polygon(g,ink,[66,3,73,3,77,7,77,25,69,26]);
            stroke(g,71,7,74,9,0xD64A30,1.5);
        } else if (model=="下挂喷火器") {
            box(g,-28,4,75,17,2,ink);
            box(g,-26,6,70,10,1.5,steel);
            box(g,-18,17,43,15,3,ink);
            box(g,-16,19,39,10,1,steel);
            box(g,45,6,28,14,2,ink);
            box(g,47,8,24,10,1,bright);
            for (j=0;j<3;j++) {
                box(g,49+j*7,9,4,8,1,shade);
                stroke(g,-5+j*6,22,-5+j*6,25,0x48C6D3,1.5);
            }
            polygon(g,0xBC4C32,[6,7,10,14,2,14]);
            stroke(g,71,16,73,16,0xF3AC40,2);
            stroke(g,-21,10,-13,10,bright,1.5);
        } else if (model=="下挂镇暴装置") {
            box(g,-28,4,96,20,2,ink);
            polygon(g,0xA79063,[-24,6,41,6,51,11,51,20,-24,20]);
            stroke(g,-19,8,39,8,0xE0CCA3,1.5);
            box(g,-17,9,13,11,3,shade);
            pin(g,-11,14);
            box(g,43,5,23,18,2,steel);
            box(g,55,10,7,9,2,0x247E90);
            stroke(g,59,11,59,17,0x73ECF0,1.8);
            for (j=0;j<4;j++) box(g,6+j*6,15,3,6,0.7,0x4A453D);
        } else {
            // The shoulder cannon's copper shroud and recessed plasma lens.
            polygon(g,ink,[-28,8,-17,3,28,3,40,7,64,7,71,12,71,23,59,28,-18,28,-28,20]);
            box(g,-22,7,49,16,4,0x814F42);
            box(g,25,9,41,15,3,0xAA705C);
            stroke(g,-20,9,18,9,0xD89A7F,1.6);
            for (j=0;j<4;j++) {
                box(g,17+j*5,5,3,21,1,shade);
                stroke(g,18+j*5,7,18+j*5,16,0xB77B66,1);
            }
            box(g,-13,13,22,8,1,ink);
            stroke(g,-10,16,6,16,0x3ECBBB,2);
            box(g,59,10,9,14,3,0x11242C);
            box(g,62,12,4,9,1.2,0x41D6C0);
            stroke(g,44,12,53,12,shade,2);
        }
        subPort(p,main,g,model,-11,14);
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

    // The factory foregrip stays visible and owns the hand target. The short
    // forward section has a low-profile clamp instead of a second trigger grip.
    private static function shortLauncher(g:MovieClip,model:String,c:Number):Void {
        var launcher:Boolean=model=="M203榴弹发射器";
        var h:Number=launcher ? 18 : 12;
        box(g,0,-2,28,7,1,ink);
        box(g,1,-1,26,3,1,steel);
        box(g,0,2,45,h,1.5,ink);
        box(g,1,3,43,h-3,1,steel);
        stroke(g,2,4,41,4,bright,1);
        box(g,4,2,23,h,1,shade);
        for (var x:Number=6;x<26;x+=4) {
            box(g,x,3,2,h-2,0.5,ink);
            stroke(g,x+1,4,x+1,h-3,steel,0.7);
        }
        box(g,40,1,6,h+2,1,ink);
        box(g,41,3,2,h-5,0.5,steel);
        stroke(g,30,8,36,8,c,1.2);
        if (model=="下挂霰弹枪") {
            box(g,1,13,36,6,1,ink);
            stroke(g,3,15,34,15,bright,1);
        } else if (model=="下挂冲锋枪") {
            polygon(g,ink,[4,13,14,13,18,29,8,29]);
            stroke(g,7,15,10,27,steel,2);
        }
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

    // Components without a detachable box have their own visible reservoir:
    // a sleeve at the tube end, a rim on the cylinder, or a cassette shoe.
    private static function magazine(p:Object,g:MovieClip,socket:Object,seat:Object,c:Number):Void {
        var config:Object=GunModSockets.resolve(p.profile);
        var kind:String=config.style;
        var tip:Object=socket.mountPoint;
        var frame:MovieClip=g;
        var extra:MovieClip;
        var x:Number=tip.x;var y:Number=tip.y;
        var w:Number=config.width;
        if (kind=="rim") {
            frame=carrier(p,"cylinder");
            x=seat.x;y=seat.y;
        } else if (kind=="port") {
            // Permanently sealed or transforming weapons have no stable
            // external magazine. Never guess the location from a moving muzzle.
            if (p.profile.payloadOnly || p.profile.service || p.profile.nativeFire || config.mountX==undefined) return;
            x=config.mountX;y=config.mountY;
            kind=config.mountStyle;
        } else {
            if (config.mountX!=undefined) {x=config.mountX;y=config.mountY;}
            if (!p.carried) {
                if (!p.mag || !p.mag._parent) return;
                frame=p.mag;
                x-=seat.x;y-=seat.y;
            }
        }
        extra=layer(frame,"__gunExtension",x,y);
        retain(p,extra);
        p.modExtra=extra;
        if (config.mountScale!=undefined) extra._xscale=extra._yscale=config.mountScale;
        if (kind=="rim") {
            // Recessed ring locking tab, carried with the drum.
            polygon(extra,ink,[-6,-2,-4,-5,3,-5,6,-2,6,2,3,5,-4,5,-6,2]);
            polygon(extra,steel,[-5,-2,-3,-4,3,-4,5,-1,4,2,2,3,-4,3]);
            stroke(extra,-3,-3,3,-3,bright,0.9);
            stroke(extra,-4,2,1,2,c,0.8);
            pin(extra,1,0);
        } else if (kind=="cap") {
            box(extra,-4,-5,18,10,1.5,ink);
            box(extra,-3,-4,16,7,1,steel);
            box(extra,-2,1,14,2,0,shade);
            stroke(extra,-2,-3,11,-3,bright,1);
            for (var z:Number=1;z<9;z+=3) stroke(extra,z,-4,z,3,ink,0.8);
            stroke(extra,11,-4,11,3,c,1.2);
        } else if (kind=="saddle") {
            box(extra,-10,-4,20,9,1.5,ink);
            box(extra,-9,-3,18,6,0.5,steel);
            for (z=-6;z<=6;z+=6) {
                box(extra,z-2,-3,4,6,1,shade);
                stroke(extra,z-1,-2,z+1,-2,c,1.3);
                stroke(extra,z-1,0,z-1,2,bright,1);
            }
        } else if (kind=="belt") {
            if (!(w>0)) w=16;
            box(extra,-w,-5,2*w,17,2,ink);
            box(extra,1-w,-4,2*w-2,14,1,0x42463D);
            box(extra,1-w,-3,2*w-2,5,0,0x21251F);
            stroke(extra,2-w,-4,w-2,-4,bright,0.8);
            for (z=-1;z<=1;z+=2) {
                var rib:Number=z*(w-5);
                box(extra,rib-1,-2,3,13,0,shade);
                stroke(extra,rib,-2,rib,8,0x676D58,0.8);
            }
            stroke(extra,-4,5,4,5,c,1);
            stroke(extra,-4,7,2,7,bright,1);
        } else if (kind=="drum") {
            if (w>0 && config.mountScale==undefined)
                extra._xscale=extra._yscale=Math.min(100,100*w/17);
            if (config.mountAngle!=undefined) extra._rotation=config.mountAngle;
            polygon(extra,ink,[-14,-7,-11,-1,-7,4,6,4,11,0,14,-7,17,-6,14,2,8,8,-9,8,-15,2,-17,-6]);
            stroke(extra,-12,1,-8,5,steel,2);
            stroke(extra,-8,5,7,5,bright,1);
            stroke(extra,8,5,13,0,steel,2);
            stroke(extra,-3,6,3,6,c,1);
        } else if (kind=="cassette") {
            box(extra,-14,-4,28,8,2,ink);
            box(extra,-13,-3,26,5,1,steel);
            stroke(extra,-11,-2,10,-2,bright,0.85);
            for (z=-9;z<11;z+=4) box(extra,z,-1,2.4,2,0.4,c);
        } else if (kind=="gauge") {
            // Fixed tanks and single-shot launchers do not gain a detachable
            // box. The alloy reserve gauge stays on the fixed sidewall.
            var tone:Number=config.mountLight=="ember" ? 0xE95336 :
                (config.mountLight=="brass" ? c : (config.mountLight=="fuel" ? 0x88D09B : 0x70DDEA));
            polygon(extra,ink,[-10,-2,-7,-5,7,-5,10,-2,10,3,7,5,-7,5,-10,2]);
            box(extra,-9,-3,18,6,1,steel);
            stroke(extra,-6,-4,6,-4,bright,0.8);
            box(extra,-6,-2.5,12,5,0.5,shade);
            for (z=-5;z<5;z+=3) {
                stroke(extra,z,1,z+0.8,-1,tone,1.5);
                stroke(extra,z+0.5,-1,z+0.8,-1,0xFCE7C7,0.65);
            }
            stroke(extra,-8,0,-7,0,bright,0.8);
            stroke(extra,7,0,8,0,bright,0.8);
        } else if (kind=="overhead") {
            // Follow the sloped top seam. Keep the cap's ribs on the top face.
            extra._rotation=config.mountAngle || 0;
            if (!(w>0)) w=16;
            box(extra,-w,-10,2*w,13,1.5,ink);
            box(extra,1-w,-9,2*w-2,9,1,steel);
            box(extra,1-w,-4,2*w-2,4,1,shade);
            for (z=4-w;z<w-3;z+=6) {
                stroke(extra,z,-8,z,-2,shade,2.3);
                stroke(extra,z+1,-8,z+1,-3,bright,0.8);
            }
            box(extra,-w-1,-12,2*w+2,4,1,ink);
            stroke(extra,1-w,-11,w-2,-11,bright,0.9);
            stroke(extra,3-w,-1,8-w,-1,c,1);
        } else if (kind=="cell") {
            extra._rotation=config.mountAngle==undefined ? socket.extendDirDeg-90 : config.mountAngle;
            box(extra,-9,-5,18,10,2,ink);
            box(extra,-8,-4,16,7,1,steel);
            box(extra,-6,-3,12,4,1,shade);
            for (z=-5;z<6;z+=4) box(extra,z,-2,2,2,0,0x70B1C4);
            stroke(extra,-7,3,7,3,bright,0.8);
        } else if (kind=="window") {
            // 水平弹匣向后延伸，保留原透明计数窗。
            box(extra,-75,0,21,11,2,ink);
            box(extra,-73,1,18,7,1,steel);
            for(var j:Number=-70;j<-55;j+=5) box(extra,j,2,4,4,1,0x947248);
            stroke(extra,-72,1,-55,1,bright,0.8);
        } else if (kind=="crate") {
            box(extra,-18,-18,36,30,3,ink);
            box(extra,-16,-17,32,26,2,0x39423D);
            box(extra,-17,-17,34,5,1,0x242B26);
            box(extra,-12,-14,4,24,0,0x1A221E);
            box(extra,8,-14,4,24,0,0x1A221E);
            stroke(extra,-6,-9,5,-9,0xA7A68B,1);
            stroke(extra,-6,-6,2,-6,0xA7A68B,1);
        } else {
            extra._rotation = socket.extendDirDeg-90;
            // 底板宽由各外观沿延伸轴的垂直截面标定，不能用弯弹匣的外接框宽度。
            var h:Number = w;
            if (!(h > 0) || !isFinite(h)) h=14;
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
        var skull:Boolean=model=="骨芯颅印";
        var tag:Boolean=model=="骨誓铭牌";
        var c:Number=skull ? 0xBEAE8F : (tag ? 0x94A6AD : 0xD49C46);
        pin(g,0,0);
        stroke(g,0,1,0,10,ink,2.2);
        stroke(g,0,1,0,10,c,0.7);
        for (var i:Number=3;i<9;i+=3) stroke(g,-1,i,1,i,steel,0.9);
        if (skull) {
            polygon(g,ink,[-6,11,-3,8,3,8,6,11,6,16,4,19,3,22,-3,22,-4,19,-6,16]);
            polygon(g,c,[-5,12,-2,9,2,9,5,12,5,15,3,18,2,21,-2,21,-3,18,-5,15]);
            stroke(g,-3,11,1,10,0xF7E4BE,0.9);
            polygon(g,shade,[-4,13,-0.5,14,-1.5,16,-3,16]);
            polygon(g,shade,[4,13,0.5,14,1.5,16,3,16]);
            stroke(g,-2,15,-1.6,15,0xE94732,1.2);
            stroke(g,0,17,0,18,ink,1);
            stroke(g,-1,20,-1,21,shade,0.8);
            stroke(g,1,20,1,21,shade,0.8);
        } else if (tag) {
            polygon(g,ink,[-5,10,-3,8,3,8,5,10,5,21,3,23,-3,23,-5,21]);
            box(g,-4,9,8,13,1.7,c);
            box(g,-3,10,6,11,1.4,steel);
            stroke(g,-2,11,2,11,0xDCE9EF,0.8);
            stroke(g,0,12,0,17,c,1);
            stroke(g,-2,14,2,14,c,1);
            stroke(g,-2,19,2,19,0xDF9664,0.9);
        } else {
            polygon(g,ink,[-3,11,-6,9,-5,14,-9,16,-5,18,-6,23,-2,21,0,25,2,21,6,23,5,18,9,16,5,14,6,9,3,11,0,8]);
            polygon(g,c,[-4,13,-1,11,2,11,5,14,5,17,2,20,-2,20,-5,17]);
            polygon(g,shade,[-3,14,1,12,4,15,3,18,0,19,-3,17]);
            stroke(g,-3,13,0,11.7,0xFFE0A3,0.9);
            pin(g,0,15);
            stroke(g,-1,18,1,18,c,0.8);
        }
    }
}
