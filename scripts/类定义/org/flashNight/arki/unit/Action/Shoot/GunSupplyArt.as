import flash.geom.Matrix;

/**
 * Visuals attached to a live gun's disposable parts layer. No inventory,
 * timeline, projectile, muzzle or actor mutation. Draw once at bind time.
 */
class org.flashNight.arki.unit.Action.Shoot.GunSupplyArt {
    private static function rim(s:MovieClip,r:Number):Void {
        var k:Number=0.41421356237*r;
        var d:Number=0.70710678118*r;
        s.moveTo(r,0);
        s.curveTo(r,k,d,d);
        s.curveTo(k,r,0,r);
        s.curveTo(-k,r,-d,d);
        s.curveTo(-r,k,-r,0);
        s.curveTo(-r,-k,-d,-d);
        s.curveTo(-k,-r,0,-r);
        s.curveTo(k,-r,d,-d);
        s.curveTo(r,-k,r,0);
    }
    private static function disc(s:MovieClip,r:Number,c:Number):Void {
        s.beginFill(c,100);
        rim(s,r);
        s.endFill();
    }
    private static function piece(s:MovieClip,c:Number,alpha:Number,q:Array):Void {
        s.beginFill(c,alpha);
        s.moveTo(q[0],q[1]);
        for (var j:Number=2;j<q.length;j+=2) s.lineTo(q[j],q[j+1]);
        s.lineTo(q[0],q[1]);
        s.endFill();
    }

    // The visible bore is about 98 local units high. The carried ball has a
    // 50-unit diameter. It is an inert drawing, independent of shot scale.
    private static function ball(p:Object,s:MovieClip):Void {
        disc(s,25.5,0x131316);
        var g:Matrix=new Matrix();
        g.createGradientBox(68,68,0,-42,-43);
        s.beginGradientFill("radial",[0x939497,0x636466,0x444346,0x29282d,0x17161a],
                [100,100,100,100,100],[0,60,147,212,255],g);
        rim(s,24.6);
        s.endFill();
        piece(s,0x584137,82,[-20,-7,-17,-14,-14,-15,-13,-18,-9,-20,-6,-17,-9,-15,-8,-13,-14,-12,-14,-8,-17,-6]);
        piece(s,0x654536,80,[-7,-2,-4,-4,-5,-6,-2,-8,0,-6,-1,-4,2,-3,-2,0,-5,0]);
        piece(s,0x674a3a,72,[10,-19,14,-16,15,-12,18,-9,17,-6,14,-8,13,-13]);
        piece(s,0x805339,62,[-16,16,-12,15,-8,17,-9,19,-5,20,-7,22,-13,20]);
        piece(s,0x724833,60,[10,20,12,17,15,16,15,14,19,12,16,17]);
        s.lineStyle(0.95,0xb0aaa0,50);
        s.moveTo(-17,-16);s.curveTo(-10,-23,-2,-23);
        s.lineStyle();
        // The mouth masks this prop only. The lower extension lets it pass
        // below the cannon before rising to the right of the rim.
        var a:MovieClip=p.root.createEmptyMovieClip("supplyLip",61);
        a._x=s._x;a._y=s._y;
        piece(a,0,100,[0,-70,100,-70,100,164,-158,164,-158,55,0,55]);
        s.setMask(a);
    }
    private static function cartridge(s:MovieClip):Void {
        disc(s,13,0x071113);
        disc(s,11.9,0x27787c);
        disc(s,11.1,0x122528);
        disc(s,9.2,0x030b0c);
        disc(s,7.9,0x19afbd);
        disc(s,7.2,0x142428);
        disc(s,4.5,0x030b0c);
        disc(s,3.1,0x75edfa);
        disc(s,1.9,0x148995);
        for (var i:Number=0;i<8;i++) {
            var a:Number=i*0.785398163397;
            var x:Number=Math.cos(a);var y:Number=Math.sin(a);
            piece(s,i%2==0 ? 0x63e8f1 : 0x5a7e82,100,
                [9.8*x+y,9.8*y-x,11*x+y,11*y-x,11*x-y,11*y+x,9.8*x-y,9.8*y+x]);
        }
        piece(s,0x64767b,100,[5,-1,7,-3,12,-3,12,3,7,3,5,1]);
        piece(s,0x182528,100,[7,-1,12,-1,12,1,7,1]);
    }

    /** Call after p.shell=s and its feed anchor have been set in payload(). */
    public static function draw(p:Object,s:MovieClip):Boolean {
        if (p.id=="枪-长枪-Antigravity-SBC大炮") {ball(p,s);return true;}
        if (p.id=="枪-长枪-G1111") {cartridge(s);return true;}
        return p.id=="枪-长枪-混沌使者";
    }
    /** Additional filter after placement, owner, frame and original pin checks. */
    public static function permitted(unit:MovieClip,slot:String,p:Object):Boolean {
        var skin:MovieClip=p.skin;
        if (p.id=="枪-长枪-Antigravity-SBC大炮") {
            var a:MovieClip=skin.动画;
            return a!=null && a._parent===skin && a._currentframe==1 && a._totalframes==4;
        }
        if (p.id=="枪-长枪-G1111") return skin._totalframes==44 && skin._currentframe==1;
        if (p.id!="枪-长枪-混沌使者") return true;
        var ref:Object=unit.__ancientTurret[slot];
        return ref!=null && ref.自机===unit && unit.version===ref.版本号
            && ref.ancientRegistry===unit.__ancientTurret && ref.ancientSlot==slot
            && ref.ancientDispatcher===unit.dispatcher && ref.ancientMode=="chaos"
            && ref.item===unit[slot] && ref.gunBinding!=null && ref.gunBinding===ref.ancientBinding
            && ref.disposed!==true && ref.turretOn!==true && ref.ending!==true
            && ref.state=="idle" && ref.backPending!==true && ref.graceActivation==null
            && !(ref.handGraceUntilMs>0) && !(ref.silenceUntilMs>getTimer())
            && ref.art!==skin && skin._visible && skin._currentframe==1;
    }
    private static function ease(t:Number):Number {
        return !(t>0) ? 0 : (t>=1 ? 1 : t*t*(3-2*t));
    }
    /** t is the current request's start-to-commit fraction. Inputs are the
     * local pose records, never the live artwork. The owning rig displays them. */
    public static function sample(p:Object,t:Number,pack:Object,bolt:Object,s:Object,target:Object):Boolean {
        var id:String=p.id;
        var ballMode:Boolean=id=="枪-长枪-Antigravity-SBC大炮";
        var ring:Boolean=id=="枪-长枪-G1111";
        if (!ballMode && !ring && id!="枪-长枪-混沌使者") return false;
        var reach:Number=ease(t/0.23)*(1-ease((t-0.76)/0.24));
        var f:Object=p.profile.anchors.magazine.wellCenter;
        target.reach=reach;
        target.transfer=ease(t);
        if (ballMode) {
            var forward:Number=ease((t-0.12)/0.31);
            var lift:Number=ease((t-0.41)/0.20);
            var seat:Number=ease((t-0.61)/0.21);
            s.x=-88+121*forward-62*seat;
            s.y=98+9*forward-107*lift;
            s.angle=44*forward+26*lift-49*seat;
            s.visible=t>=0.12 && t<0.82;
            target.tx=f.x+s.x-12+24*seat;
            target.ty=f.y+s.y+15-10*seat;
        } else if (ring) {
            var dock:Number=ease((t-0.16)/0.42);
            var lock:Number=ease((t-0.56)/0.19);
            s.x=34*(1-dock);
            s.y=68*(1-dock);
            s.angle=-40*(1-dock)-24*(1-lock);
            s.visible=t>=0.16 && t<0.76;
            target.tx=f.x+s.x+4;
            target.ty=f.y+s.y+6;
        } else {
            var draw:Number=ease((t-0.19)/0.19)*(1-ease((t-0.44)/0.20));
            var shift:Number=ease((t-0.61)/0.18);
            pack.x=-4*draw;pack.y=24*draw;pack.angle=-9*draw;
            pack.visible=true;
            bolt.x=-13*ease((t-0.71)/0.09)*(1-ease((t-0.80)/0.11));
            var angle:Number=pack.angle*0.01745329252;
            var dx:Number=f.x-pack.ox;var dy:Number=f.y-pack.oy;
            var px:Number=pack.ox+pack.x+dx*Math.cos(angle)-dy*Math.sin(angle);
            var py:Number=pack.oy+pack.y+dx*Math.sin(angle)+dy*Math.cos(angle);
            target.tx=px+(bolt.ox+bolt.x-px)*shift;
            target.ty=py+(bolt.oy-py)*shift;
            s.visible=false;
        }
        return true;
    }
}
