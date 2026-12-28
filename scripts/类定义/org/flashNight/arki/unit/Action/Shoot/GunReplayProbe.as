import flash.geom.Matrix;
import org.flashNight.arki.unit.Action.Shoot.GunVisualData;
import org.flashNight.arki.unit.UnitComponent.Initializer.RuntimeEquipmentProjection;
/**
 * Read-only observations for the isolated artwork trial. No keys, elapsed
 * time or transforms are written. Retain only scalars on the owning actor.
 * Measure accepted frames, not the arm's intermediate IK targets.
 */
class org.flashNight.arki.unit.Action.Shoot.GunReplayProbe {
    private static function sample(j:Object,key:String,m:Matrix,measure:Boolean,frame:Number,pos:Number):Void {
        if (m==null || !isFinite(m.tx+m.ty)) { j.bad++;return; }
        var prev:Object=j[key];
        if (prev==null) prev=j[key]={x:m.tx,y:m.ty,peak:0,frame:frame,at:pos};
        if (measure) {
            var u:Number=m.tx-prev.x;
            var v:Number=m.ty-prev.y;
            var delta:Number=u*u+v*v;
            if (delta>prev.peak) {
                prev.peak=delta;
                prev.frame=frame;
                prev.at=pos;
            }
        }
        prev.x=m.tx;prev.y=m.ty;
    }

    public static function record(unit:MovieClip,man:MovieClip,index:Object,rows:Array):Void {
        if (!_root._agentHarnessActive || _root.__gunReplaySlot!==_root.savePath || unit.man!==man ||
            unit!==_root.gameworld[_root.控制目标] || !man.换弹标签) return;
        var frame:Number=Number(_root.帧计时器.当前帧数);
        var elapsed:Number=Number(man.__reloadDriver.elapsed);
        var pos:Number=Number(man.__reloadDriver.position);
        if (!isFinite(frame+elapsed+pos)) return;
        var j:Object=unit.__gunReplayPose;
        if (j!=null && frame==j.last) return;
        if (j==null || elapsed<j.elapsed || j.mode!=unit.攻击模式 || frame<j.last) {
            unit.__gunReplayPose=j={mode:unit.攻击模式,first:frame,last:-1,elapsed:elapsed,
                count:0,bad:0,gaps:0,burden:man.reloadBurden};
        }
        var consecutive:Boolean=j.count>0 && frame==j.last+1;
        if (j.count>0 && !consecutive) ++j.gaps;
        ++j.count;
        j.elapsed=elapsed;
        j.last=frame;
        sample(j,"nh",rows[index.nearHand],consecutive,frame,pos);
        sample(j,"nf",rows[index.nearFore],consecutive,frame,pos);
        sample(j,"fh",rows[index.farHand],consecutive,frame,pos);
        sample(j,"ff",rows[index.farFore],consecutive,frame,pos);
    }

    // Direct projection after commit, independent of the preview transform.
    // Measure only the last launch for each committed hand in this frame.
    public static function painted(skin:MovieClip):Void {
        var p:Object=skin.__gunParts;
        if (p==null) return;
        var mark:Object=p.__paintSample;
        if (mark==null || mark.frame!==_root.帧计时器.当前帧数 || p.skin!==skin) return;
        delete p.__paintSample;
        var q:Object=p.bore;
        var marker:MovieClip=skin.枪口位置;
        if (!marker || marker._parent!==skin || q==null) return;
        var pt:Object={x:0,y:0};
        marker.localToGlobal(pt);
        _root.gameworld.globalToLocal(pt);
        var dx:Number=mark.x-pt.x;
        var dy:Number=mark.y-pt.y;
        var vx:Number=mark.fx-pt.x;
        var vy:Number=mark.fy-pt.y;
        if (!isFinite(dx+dy+vx+vy)) {q.bad++;return;}
        if (q.launchDeg!=null && isFinite(q.launchDeg)) {
            var start:Object={x:0,y:0}; var end:Object={x:256,y:0};
            skin.localToGlobal(start);skin.localToGlobal(end);
            _root.gameworld.globalToLocal(start);_root.gameworld.globalToLocal(end);
            q.visualDeg=Math.atan2(end.y-start.y,Math.abs(end.x-start.x))*57.29577951308232;
            q.axisGap=Math.abs(q.visualDeg-q.launchDeg);
            q.axisCount=(q.axisCount|0)+1;
        }
        q.painted=(q.painted|0)+1;
        q.postPin=Math.max(q.postPin||0,Math.sqrt(dx*dx+dy*dy));
        q.postFlash=Math.max(q.postFlash||0,Math.sqrt(vx*vx+vy*vy));
    }

    private static function active(child:MovieClip,unit:MovieClip):Boolean {
        while (child!=null && child!==unit) {
            if (!child._visible || child._alpha<1 || child._xscale==0 || child._yscale==0) return false;
            child=child._parent;
        }
        return child===unit;
    }

    public static function inspect(unit:MovieClip,row:Object):Void {
        if (!_root._agentHarnessActive || _root.__gunReplaySlot!==_root.savePath) return;
        var j:Object=unit.__gunReplayPose;
        if (j!=null) {
            row.gunTravel={mode:j.mode,first:j.first,last:j.last,count:j.count,gaps:j.gaps,bad:j.bad,
                burden:j.burden,nearWrist:Math.sqrt(j.nh.peak),nearElbow:Math.sqrt(j.nf.peak),
                farWrist:Math.sqrt(j.fh.peak),farElbow:Math.sqrt(j.ff.peak),nearAt:j.nf.at,farAt:j.ff.at};
        }
        row.gunData=GunVisualData.inspect();
        row.gunSub=org.flashNight.arki.bullet.BulletComponent.Shell.ShellSystem.inspectSubweapon(unit);
        var audio:Object=unit.man.__gunPoseProbe;
        row.gunRack={played:audio.rackSounds|0,muted:audio.rackSkips|0};
        var parts:Array=[];
        var blade:Object={borrowed:RuntimeEquipmentProjection.hasActiveAlias(unit,"刀","长枪"),
            equipped:unit.刀!=null,canonical:RuntimeEquipmentProjection.getCanonicalRef(unit,"刀")!=null,
            tracked:0,shown:0,held:0};
        // The harness observes the selected equipment and active placements
        // separately. No movie clip or equipment reference leaves the actor.
        if (unit.刀!=null && !blade.borrowed) {
            blade.item=String(unit.刀.name);
            blade.id=String(unit.刀_装扮);
            if (unit.刀.value!=null && unit.刀.value.tier!=null)
                blade.tier=String(unit.刀.value.tier);
        }
        row.gunBlade=blade;
        var table:Object=unit.dressupRegistry;
        for (var k:String in table) {
            var entry:Object=table[k];
            if (entry==null || !entry.mc || !entry.identity) continue;
            var skin:MovieClip=entry.mc[entry.instanceName];
            if (!skin || skin.__dressupPlacementIdentity!==entry.identity) continue;
            if (entry.role=="backBlade") {
                ++blade.tracked;
                if (active(skin,unit)) ++blade.shown;
            } else if (unit.攻击模式=="兵器" && entry.baseReferenceName=="刀_引用"
                    && active(skin,unit)) ++blade.held;
            if (skin.__gunAtlasId==null) continue;
            var st:Object=entry.identity.__staticGun;
            var dyn:Object=skin.__gunParts;
            var p:Object=dyn!=null ? dyn : st;
            var visible:Boolean=active(skin,unit);
            var attached:Boolean=p!=null && p.owner===entry.identity && p.root.__atlasOwner===p.owner &&
                p.root._parent===skin._parent && p.modLayer!=null && active(p.modLayer,unit);
            var pin:MovieClip=skin.枪口位置;
            var exact:Boolean=pin!=null && pin._parent===skin;
            parts.push({id:skin.__gunAtlasId,ref:entry.referenceName,slot:entry.baseReferenceName,
                visible:visible,st:st!=null,dyn:dyn!=null,draw:attached,layers:p.modGroups.length|0,
                equipped:p.modSnapshot==null ? "" : p.modSnapshot.join("|"),
                sight:p.modLayer.sight!=null || p.modCover.sight!=null,
                side:p.modLayer.illuminator!=null,cooler:p.modLayer.cooler!=null,
                tube:p.modLayer.muzzleDevice!=null,extension:p.modExtra!=null,dual:st!=null && dyn!=null,
                live:dyn!=null && dyn.texture!=null && dyn.texture.width>0,mark:exact,light:skin.手电口.__gunAtlasOutlet===true || skin.激光发射器.__gunAtlasOutlet===true});
        }
        row.gunPlacements=parts;
    }
}

