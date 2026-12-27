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

    private static function strip(s:MovieClip,c:Number,x:Number,y:Number,w:Number,h:Number):Void {
        piece(s,c,100,[x,y,x+w,y,x+w,y+h,x,y+h]);
    }

    // The prop origin is the middle of an ordinary cartridge, the aft
    // seating shoulder of a front-loaded round or the nose for a rear load.
    private static function shot(s:MovieClip,y:Number,finish:String):Void {
        var silver:Boolean=finish=="gauge";
        piece(s,0x241713,100,[-13,y-5,-11,y-5,-10,y-4.4,10,y-4.4,12,y-3,12,y+3,
            10,y+4.4,-10,y+4.4,-11,y+5,-13,y+5]);
        strip(s,0x9e281c,-9,y-3.6,19.6,7.2);
        strip(s,0xe87245,-8,y-3,18.6,1.5);
        strip(s,0x671e14,-8,y+1,18.6,2.6);
        strip(s,0x571b17,8.3,y-3.5,1,7);
        strip(s,silver ? 0x8d9097 : 0xaf7d3d,-11.5,y-3.7,5.4,7.4);
        strip(s,silver ? 0xe0e4eb : 0xf1d289,-11,y-3.1,4.2,1.6);
        strip(s,silver ? 0x515056 : 0x724726,-11,y+1,4.6,2.5);
        strip(s,silver ? 0xcee1ed : 0xf6d77b,-12.5,y-4.2,1.3,8.4);
        if (finish=="ice" || finish=="ember")
            strip(s,finish=="ice" ? 0x9ceff9 : 0xffae39,-5.5,y-3.8,3,7.6);
        if (finish=="blast") {
            strip(s,0xdaad36,-5,y-3.8,11,7.6);
            piece(s,0x18191c,100,[-5,y+2,-1,y-4,2,y-4,-3,y+4,-5,y+4]);
            piece(s,0x18191c,100,[0,y+4,5,y-4,6,y-4,6,y-1,3,y+4]);
        }
    }

    private static function brass(s:MovieClip,longCase:Boolean,y:Number,finish:String):Void {
        var x:Number=longCase ? -15.2 : -8;
        var n:Number=longCase ? 15.4 : 9.5;
        var silver:Boolean=finish=="silver";
        piece(s,0x20170f,100,[x-1.5,y-3.7,x+1,y-3.7,x+1,y-3.2,3,y-3.2,6,y-2.4,
            n-4,y-2.4,n,y-.55,n,y+.55,n-4,y+2.4,6,y+2.4,3,y+3.2,x+1,y+3.2,x+1,y+3.7,x-1.5,y+3.7]);
        piece(s,silver ? 0x8d909b : 0xb37635,100,[x+1,y-2.4,3,y-2.4,5.6,y-1.6,5.6,y+1.6,3,y+2.5,x+1,y+2.5]);
        strip(s,silver ? 0xcfdeeb : 0xf1cd77,x+1,y-2.3,2.5-x,1.4);
        strip(s,silver ? 0x535863 : 0x674024,x+1,y+1.4,2.5-x,1.1);
        strip(s,0xc9a45d,x-1,y-3,1.5,6);
        strip(s,0x432c21,x+.9,y-2.5,1.1,5);
        piece(s,silver ? 0x393d45 : 0xb96039,100,[5.6,y-1.8,n-4,y-1.8,n-.6,y,n-4,y+1.8,5.6,y+1.8]);
        strip(s,silver ? 0x81858d : 0xe89761,5.6,y-1.5,n-9.6,1.1);
        if (finish=="ice" || finish=="ember")
            strip(s,finish=="ice" ? 0x87e0ff : 0xff8631,1,y-2.5,2.5,5);
    }

    private static function grenade(s:MovieClip,cannon:Boolean,finish:String):Void {
        var tip:Number=cannon ? 24 : 18;
        piece(s,0x171816,100,[-18,-9,-15,-9,-15,-8,6,-8,12,-7,tip,-2,tip,2,12,7,6,8,-15,8,-15,9,-18,9]);
        strip(s,0xb98948,-16,-7,14,14);
        strip(s,0xeed58a,-15,-6,13,3);
        strip(s,0x71502f,-15,3,13,4);
        strip(s,0xf8d891,-17,-8,2,16);
        strip(s,0x6f4826,-14,-7,1.5,14);
        piece(s,cannon ? 0x455264 : 0x586146,100,[-1,-7,5,-7,11,-6,tip-1,-1.5,tip-1,1.5,11,6,5,7,-1,7]);
        piece(s,cannon ? 0x8493a3 : 0x929b72,100,[0,-6,6,-6,11,-4.7,tip-4,-1.5,0,-3]);
        piece(s,0x202628,62,[0,3,tip-3,1.5,10,5.5,5,6.6,0,6.6]);
        strip(s,cannon ? 0x81bdcc : 0xd5ae48,2,-7,2.2,14);
        strip(s,0x161711,-2,-7.4,1.4,14.8);
        if (finish=="frag" || finish=="ion") {
            var ion:Boolean=finish=="ion";
            strip(s,ion ? 0x8a9da9 : 0x51573e,-16,-7,22,14);
            strip(s,ion ? 0xdbe7f2 : 0x828a64,-15,-6,19,2.5);
            strip(s,ion ? 0x485c69 : 0x343925,-15,3.8,20,3);
            strip(s,ion ? 0x274760 : 0xc4914b,1,-7.2,2,14.4);
            piece(s,ion ? 0x3476ac : 0xb42920,100,[6,-6.8,11,-6,15,-4,17,0,15,4,11,6,6,6.8]);
            piece(s,ion ? 0x9ae7ff : 0xf06045,100,[7,-6,12,-5,15,-2,8,-2]);
        }
    }

    /** This lip clips only the inert round. It never masks the weapon,
     * the script-owned projectile, the sight or the carrier's hand. */
    private static function throat(p:Object,s:MovieClip,front:Boolean):Void {
        var a:MovieClip=p.root.createEmptyMovieClip("supplyLip",61);
        a._x=s._x;a._y=s._y;
        if (front) strip(a,0,0,-112,340,260);
        else strip(a,0,-260,-112,260,260);
        s.setMask(a);
    }

    private static function frontRound(p:Object,s:MovieClip,shortBody:Boolean):Void {
        // Match the native head as it takes over. The narrow tail enters
        // first. A negative loading direction does not reverse the warhead.
        piece(s,0x181b16,100,[-41,-4,-23,-4,-20,-6,14,-6,14,6,-20,6,-23,4,-41,4]);
        strip(s,0x67684e,-39,-3,36,6);
        strip(s,0xa4a286,-38,-2.6,32,1.3);
        strip(s,0x887344,-19,-5,4,10);
        if (shortBody) {
            piece(s,0x131212,100,[-3,-17,6,-17,6,-14,39,-11,50,-8,57,-3,57,3,50,8,39,11,6,14,6,17,-3,17]);
            piece(s,0x695944,100,[7,-12,39,-10,50,-7,56,-2,56,2,50,7,39,10,7,12]);
            piece(s,0xc0ac87,100,[9,-9,38,-8,48,-6,52,-3,9,-2]);
            strip(s,0x342c23,8,3,29,6);
            strip(s,0xc99139,39,-9,3,18);
            strip(s,0xa77735,0,-15,3,30);
        } else {
            piece(s,0x1c2013,100,[-2,-10,10,-10,10,-13,16,-13,16,-10,47,-10,47,-13,73,-17,119,-17,
                187,-6,198,-6,202,-3,202,3,198,6,187,6,119,17,73,17,47,13,47,10,16,10,16,13,10,13,10,10,-2,10]);
            strip(s,0x686e45,0,-8,49,16);
            strip(s,0x8d9063,0,-7,48,3);
            strip(s,0x363920,1,4,47,3);
            strip(s,0x282d17,17,-9,3,18);
            strip(s,0x282d17,36,-9,3,18);
            piece(s,0x666d45,100,[49,-11,74,-15,119,-15,187,-4.8,196,-4.8,198,0,196,4.8,187,4.8,119,15,74,15,49,11]);
            piece(s,0x8b9060,100,[50,-10,75,-14,118,-14,169,-6,88,-8,50,-5]);
            piece(s,0x474d2d,100,[50,7,79,6,148,5,188,3,118,14,74,14,50,10]);
            strip(s,0x272b1b,72,-16,3,32);
            strip(s,0x292b1a,96,-16,2,32);
            strip(s,0xb79c54,187,-5,2,10);
        }
        throat(p,s,true);
    }

    private static function rearRound(p:Object,s:MovieClip):Void {
        piece(s,0x141912,100,[-65,-9,-60,-9,-59,-8,-23,-8,-10,-6,-2,-3,0,0,-2,3,-10,6,-23,8,-59,8,-60,9,-65,9]);
        piece(s,0x555d42,100,[-62,-7,-23,-7,-10,-5,-2,0,-10,5,-23,7,-62,7]);
        strip(s,0x858f64,-61,-6,39,3);
        strip(s,0x373b2b,-61,3,39,4);
        strip(s,0xd6ad4d,-27,-7,3,14);
        strip(s,0x242b23,-59,-8,4,16);
        strip(s,0x81755e,-64,-8,3,16);
        if (p.profile.supplyFinish=="tandem") {
            piece(s,0x9a9da0,100,[-18,-6,-9,-4,0,0,-9,4,-18,6]);
            strip(s,0xd0d4d9,-18,-5,4,10);
            strip(s,0x393b39,-12,-4,2,8);
        }
        throat(p,s,false);
    }

    // Four forward-pointing rounds on a curved strip. The first nose
    // defines the feed contact, independent of any moving box.
    private static function leader(s:MovieClip,ap:Boolean):Void {
        for (var i:Number=3;i>=0;i--) {
            var x:Number=-i*i*0.62;
            var y:Number=i*8;
            piece(s,0x111315,100,[x-36,y-3.8,x-33,y-3.8,x-32,y-3,x-15,y-3,
                x-12,y-2.3,x-6,y-2.3,x,y,x-6,y+2.3,x-12,y+2.3,x-15,y+3,
                x-32,y+3,x-33,y+3.8,x-36,y+3.8]);
            strip(s,ap ? 0x55583a : 0x9d6836,x-33,y-2.6,18,5.2);
            strip(s,ap ? 0xabad66 : 0xf2c776,x-32,y-2.1,17,1.6);
            strip(s,0xbd9149,x-35,y-3,1.8,6);
            strip(s,0x9e8252,x-15,y-1.8,4,3.6);
            piece(s,ap ? 0x079bd4 : 0xb96539,100,
                [x-11,y-1.9,x-6,y-1.9,x-1,y,x-6,y+1.9,x-11,y+1.9]);
            strip(s,0x151819,x-28,y-3.6,8,7.2);
            strip(s,0x4f5658,x-27,y-2.8,6,5.4);
            strip(s,0xadb3aa,x-27,y-2.4,6,1.4);
            if (i>0) strip(s,0x747b78,x-25,y-5.8,5,2.4);
        }
    }

    /** Only a gun with a painted detachable box parents its links here. */
    public static function links(p:Object,plate:MovieClip):Void {
        var chain:MovieClip=plate.createEmptyMovieClip("linkedRounds",1);
        p.linkedRounds=chain;
        chain._visible=false;
        chain._x=20;
        chain._y=-26;
        leader(chain,p.profile.supplyFinish=="du");
    }

    private static function special(s:MovieClip,kind:String):Void {
        if (kind=="potato") {
            piece(s,0x3d2a1b,100,[-15,-1,-11,-7,-4,-10,7,-9,14,-4,16,3,10,9,-3,10,-11,6]);
            piece(s,0xb68950,100,[-13,0,-10,-6,-4,-8,7,-7,13,-3,14,3,9,7,-2,8,-9,5]);
            piece(s,0xe0b377,100,[-10,-2,-5,-7,6,-6,10,-3,3,-3,-6,1]);
            strip(s,0x774427,-6,3,2.4,1.5);strip(s,0x845d38,6,-4,2.2,1.3);
        } else if (kind=="candy") {
            disc(s,10.5,0x381721);disc(s,9,0xc93b44);
            piece(s,0xffeadb,100,[-7,-5,-3,-8,3,-8,1,-1,5,3,8,1,6,6,1,9,-4,7,-2,1]);
            strip(s,0xffb397,-5,-6,3,2);
        } else if (kind=="flint") {
            piece(s,0x433423,100,[-11,-5,3,-5,8,-3,11,-6,11,5,8,3,3,5,-11,5]);
            strip(s,0xb09364,-10,-4,13,8);
            strip(s,0xe5ce96,-10,-3,12,2.4);
            strip(s,0x735438,2,-4,2,8);
            strip(s,0x33241d,5,-3,1.5,6);
        } else if (kind=="valve") {
            piece(s,0x1a191b,100,[-10,-18,-6,-21,-2,-21,-2,-25,2,-25,2,-21,6,-21,10,-18,10,17,7,19,-7,19,-10,17]);
            strip(s,0x8f9296,-8.7,-15,17.4,31);
            strip(s,0xb9c0c4,-7,-13,3,26);
            strip(s,0x5a6063,4,-14,4,29);
            strip(s,0xb58a53,-8.7,-18,17.4,4);
            strip(s,0xf6cc46,-8.7,8,17.4,4);
            piece(s,0xbb281b,100,[-5,3,-6,-4,-2,-2,-2,-10,2,-6,4,-7,6,0,3,5,-2,5]);
        } else if (kind=="core") {
            // Slotted black-and-silver casing from the Angelic cartridge
            // inventory icon. The green aperture and yellow key stay visible.
            piece(s,0x09090b,100,[-22,-8,-19,-10,-16,-9,15,-9,20,-3,23,-2,23,2,20,3,15,9,-16,9,-19,10,-22,8]);
            strip(s,0x242526,-18,-7.5,32,14.8);
            strip(s,0x494748,-17,-6.8,28,1.6);
            strip(s,0x959393,-21,-8.5,3,17);
            strip(s,0xdddede,-20,-7.5,1.5,12);
            strip(s,0x0c1410,-13,-2.5,23,7.5);
            strip(s,0x175c39,-12,-1.5,21,5);
            strip(s,0x46ba67,-11,-1.5,19,1.5);
            for (var j:Number=0;j<4;j++) strip(s,0xcccbca,j*4-6,-5,2,2);
            strip(s,0xe7b44b,-17,-1,3,6);
            piece(s,0x8d9198,100,[11,-8,15,-8,19,-3,21,-1,21,1,15,8,11,8]);
            piece(s,0xd4d8da,100,[12,-7,14,-7,19,-2,14,2,12,2]);
            strip(s,0xbcbfc1,18,-1,5,2);
        }
    }

    // The near face of the loader is made from the same cartridges the hand
    // can insert singly. The carrier disappears when topping up one chamber.
    private static function cluster(p:Object,s:MovieClip,longCase:Boolean):Void {
        var extra:MovieClip=s.createEmptyMovieClip("bundle",1);
        p.stripRounds=extra;
        extra._visible=false;
        if (longCase) {
            for (var i:Number=1;i<=4;i++) brass(extra,true,-6.6*i,p.profile.supplyFinish);
            strip(extra,0x222324,-17,-30,5,33);
            strip(extra,0x858589,-16,-29,1.5,31);
            var slot:MovieClip=p.root.createEmptyMovieClip("supplyLip",61);
            slot._x=s._x;slot._y=s._y;
            strip(slot,0,-86,-115,158,118);
            s.setMask(slot);
        } else {
            brass(extra,false,-6.4,p.profile.supplyFinish);
            brass(extra,false,6.4,p.profile.supplyFinish);
            piece(extra,0x161412,100,[-17,-5,-14,-5,-14,-10,-7,-10,-7,10,-14,10,-14,5,-17,5]);
            strip(extra,0x6d6b65,-13,-9,4,18);
            strip(extra,0xa8abad,-12.3,-8,1,15);
            strip(extra,0x443728,-17,-4,3,8);
            strip(extra,0xd79e4a,-16,-3,1.3,6);
        }
    }

    /** Called once after setting the shell's feed origin. The grip driver
     * owns translation and visibility. A real cut or native valve needs no prop. */
    public static function draw(p:Object,s:MovieClip):Boolean {
        var r:Object=p.profile;
        var kind:String=r.supplyKind;
        if (kind=="sbc") {ball(p,s);return true;}
        if (kind=="g1111") {cartridge(s);return true;}
        if (r.noRound || kind=="none") return true;
        s._xscale=s._yscale=r.supplyScale*100;
        if (kind=="rotary") leader(s,r.supplyFinish=="du");
        else if (kind=="heat" || kind=="sleeve") frontRound(p,s,kind=="sleeve");
        else if (kind=="rocket") rearRound(p,s);
        else if (kind=="grenade" || kind=="lead") grenade(s,kind=="lead",r.supplyFinish);
        else if (kind=="shell" || kind=="buck" || kind=="breakPair") {
            shot(s,0,r.supplyFinish);
            if (kind=="breakPair") {
                p.secondRound=s.createEmptyMovieClip("lower",1);
                shot(p.secondRound,9.8,r.supplyFinish);
            }
        } else if (kind=="rifle" || kind=="brass" || kind=="loader" || kind=="clip") {
            var longCase:Boolean=kind=="rifle" || kind=="clip";
            brass(s,longCase,0,r.supplyFinish);
            if (kind=="loader" || kind=="clip" || (kind=="brass" && r.mechanism!="gate"))
                cluster(p,s,longCase);
        } else {
            special(s,kind);
            if (kind=="flint") {
                var grains:MovieClip=s.createEmptyMovieClip("grains",1);
                p.grains=grains;grains._visible=false;
                strip(grains,0x342722,10,-1,1.3,1.5);
                strip(grains,0x5b4637,12,0.4,1.5,1.7);
                strip(grains,0x211c18,14,1.2,1.4,1.3);
            }
        }
        return true;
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
            // Keep the whole ball below the rim on approach. A long
            // horizontal sweep outruns the wrist during the entry blend.
            target.reach=ease(t/0.23)*(1-ease((t-0.80)/0.20));
            target.carryWeight=ease(t/0.22)*(1-ease((t-0.79)/0.21));
            var forward:Number=ease((t-0.30)/0.19);
            var lift:Number=ease((t-0.48)/0.16);
            var seat:Number=ease((t-0.64)/0.15);
            s.x=-26+59*forward-62*seat;
            s.y=82+9*forward-91*lift;
            s.angle=44*forward+26*lift-49*seat;
            s.visible=t>=0.33 && t<0.80;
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
