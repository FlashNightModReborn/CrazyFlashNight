// CfxSbcDiag -- flight log and fill-failure latch for the SBC cannon patch.
//
// Kept out of CfxSbcPatch so that class stays under the AVM1 32 KiB bytecode ceiling (one
// jump island is already needed); nothing here touches the shell, the fire or the blast.
//
// The log answers one question the offline harness cannot: the harness proves the plume's
// arithmetic, the probe (FireProbe.as) proves the player paints it, so a plume that is
// missing in the live game is either a fill the player refused (latched here) or a shape
// that is drawn and then covered by something in the layer stack (the extents say which).
class CfxSbcDiag {

    // The plume is filled with a length gradient along its own axis. If the player refuses
    // that fill (a rejected matrix comes back as an exception), every shape behind it dies
    // with the call and the fire collapses to the solid fills only -- which is exactly the
    // "just an orange ring around the ball" report. One rejection latches the whole session
    // onto a flat fill in the same colours, so the silhouette always survives.
    static var gradDead:Boolean = false;
    static var gradNote:String = "";

    // One-shot flight log, written from the live game into a SharedObject: what the fire was
    // told (position, velocity, direction, radii) next to what it actually drew (the clip's
    // drawn bounds) is the only way to tell "the plume was never drawn" apart from "the plume
    // was drawn and then hidden", and the two want opposite fixes.
    static var live:Boolean = true;
    static var seq:Number = 0;       // shells logged so far
    static var len:Number = 0;
    static var log:String = "";
    static var bbErr:String = "-";
    static var act:Boolean = false;   // extents being tracked this frame
    static var minX:Number = 0;
    static var maxX:Number = 0;
    static var minY:Number = 0;
    static var maxY:Number = 0;
    static var pts:Number = 0;

    /** One line per shell at spawn: what the engine handed the patch and where the clips
     *  ended up. `dep` is the fire's depth against the shell's (the fire must be lower), and
     *  `ball` is the rendered ball box -- if the ball is drawn at 205% while `k` says 1.0, the
     *  fire is being drawn at a fraction of the ball's size and would sit inside it. */
    static function spawn(b:Object, st:Object, row:Number, vx:Number, vy:Number):Void {
        var fireO:Object = st.fire;
        var bodyO:Object = (fireO == null) ? null : fireO.body;
        var ballO:Object = st.ball;
        var dep:String = "-";
        var alp:String = "-";
        var bs:String = "-";
        var hostName:String = "?";
        var hostScale:Number = 0;
        try {
            hostName = String(b._parent._name);
            hostScale = Number(b._parent._xscale);
        } catch (e0:Error) {
        }
        try {
            if (bodyO != null) {
                dep = String(Math.round(Number(bodyO.getDepth()))) + "/"
                    + String(Math.round(Number(b.getDepth())));
                alp = String(Math.round(Number(bodyO._alpha))) + "/"
                    + String(Number(bodyO._visible ? 1 : 0));
            }
            if (ballO != null) {
                bs = n1(Number(ballO._width)) + "x" + n1(Number(ballO._height))
                    + " xs" + n1(Number(ballO._xscale))
                    + " at" + n1(Number(ballO._x)) + "," + n1(Number(ballO._y));
            }
        } catch (e1:Error) {
        }
        line("S" + st.diagId + " stage" + row + " v" + n1(vx) + "," + n1(vy)
            + " k" + n1(Number(st.scale)) + " air" + n1(Number(st.air))
            + " fly" + n1(Number(st.stepX)) + " ground" + n1(Number(st.ground))
            + " host" + hostName + "@" + n1(hostScale)
            + " xs" + n1(Number(b._xscale)) + " rot" + n1(Number(b._rotation))
            + " fx" + n1(Number(b._x)) + " fy" + n1(Number(b._y))
            + " sx" + n1(Number(b.shootX)) + " sy" + n1(Number(b.shootY))
            + " dep" + dep + " alpha" + alp + " ball" + bs);
    }

    static function n1(v:Number):String {
        if (!isFinite(v)) return "x";
        return String(Math.round(v * 10) / 10);
    }

    static function start():Void {
        CfxSbcDiag.minX = 1e9;
        CfxSbcDiag.maxX = -1e9;
        CfxSbcDiag.minY = 1e9;
        CfxSbcDiag.maxY = -1e9;
        CfxSbcDiag.pts = 0;
        CfxSbcDiag.act = true;
    }

    static function pt(x:Number, y:Number):Void {
        if (x < CfxSbcDiag.minX) CfxSbcDiag.minX = x;
        if (x > CfxSbcDiag.maxX) CfxSbcDiag.maxX = x;
        if (y < CfxSbcDiag.minY) CfxSbcDiag.minY = y;
        if (y > CfxSbcDiag.maxY) CfxSbcDiag.maxY = y;
        CfxSbcDiag.pts = CfxSbcDiag.pts + 1;
    }

    static function line(s:String):Void {
        if (CfxSbcDiag.len > 22000) return;
        CfxSbcDiag.log = CfxSbcDiag.log + s + "\n";
        CfxSbcDiag.len = CfxSbcDiag.len + s.length + 1;
    }

    static function flush():Void {
        if (CfxSbcDiag.log == "") return;
        try {
            var so:Object = SharedObject.getLocal("cfxSbcDiag");
            so.data.log = CfxSbcDiag.log;
            so.data.grad = (CfxSbcDiag.gradDead == true) ? ("dead " + CfxSbcDiag.gradNote) : "ok";
            so.flush();
        } catch (e:Error) {
        }
    }

}
