/** Research-only mathematical/transaction ports. No game registration. */
class cfn532.ContactKernel {
    // Strict epsilon = 0.000001 world units, using an unnormalised sampled bore axis.
    // Diagnostic primitive only: forwardness is NOT permission to hit.
    public static function forward(mx:Number, my:Number, ax:Number, ay:Number,
                                   tx:Number, ty:Number):Boolean {
        if ((mx-mx)!=0 || (my-my)!=0 || (ax-ax)!=0 || (ay-ay)!=0
                || (tx-tx)!=0 || (ty-ty)!=0) return false;
        var dx:Number=tx-mx;
        var dy:Number=ty-my;
        var dot:Number=dx*ax+dy*ay;
        var norm:Number=ax*ax+ay*ay;
        var square:Number=dot*dot;
        if ((dot-dot)!=0 || (norm-norm)!=0 || (square-square)!=0) return false;
        return norm>0 && dot>0 && square>norm*0.000000000001;
    }

    // Ordinary-object tokens supplied by the caller, never MovieClip identity.
    // This is a fixture contract, not an existing production snapshot API.
    public static function sameIntent(a:Object, b:Object):Boolean {
        return a.valid===true && b.valid===true && b.alive===true
            && b.paused!==true && b.reloading!==true
            && a.worldToken===b.worldToken && a.actorToken===b.actorToken
            && a.targetToken===b.targetToken && a.weaponToken===b.weaponToken
            && a.worldToken!==undefined && a.actorToken!==undefined
            && a.targetToken!==undefined && a.weaponToken!==undefined
            && (a.frame-a.frame)==0 && (a.sequence-a.sequence)==0
            && a.frame===b.frame && a.sequence===b.sequence && a.slot===b.slot;
    }

    // b is allocated once by the isolated caller. 2 analyses/frame is a TEST
    // ceiling, not a measured production budget. Every failed sequence is retired.
    public static function takeBudget(b:Object, frame:Number, sequence:Number):Boolean {
        if ((frame-frame)!=0 || (sequence-sequence)!=0 || !(frame>-1)
                || !(sequence>-1) || frame%1!=0 || sequence%1!=0) return false;
        if (frame<b.frame || !(sequence>b.sequence)) return false;
        b.sequence=sequence;
        if (frame>b.frame) { b.frame=frame; b.used=0; }
        if (!(b.used<2)) return false;
        b.used++;
        return true;
    }
}
