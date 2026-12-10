/**
 * 真实上身夹具停用了装扮装配，只隔离枪口坐标和弹体出口。
 * 正常动画提供枪口时，仍按生产路径传递其实际 MovieClip。
 */
class org.flashNight.arki.unit.Action.Shoot.tests.NativeTimelineMuzzle {
    public static function bind(actor:MovieClip, slot:String, emitter:Function):Void {
        if (actor.__nativeTimelineMuzzle == null) {
            actor.__nativeTimelineMuzzle = actor.createEmptyMovieClip("__nativeTimelineMuzzle", actor.getNextHighestDepth());
            actor.__nativeTimelineMuzzleFallbacks = 0;
        }
        actor[slot + "射击"] = wrap(slot, emitter);
    }

    private static function wrap(slot:String, emitter:Function):Function {
        return function(muzzle:MovieClip, props:Object):Boolean {
            if (muzzle == null) {
                var holder:MovieClip = slot == "手枪2" && this.攻击模式 == "双枪" ? this.man.枪2 : this.man.枪;
                var authored:MovieClip = holder.枪.基本款.枪口位置;
                muzzle = typeof authored == "movieclip" ? authored : this.__nativeTimelineMuzzle;
                this.__nativeTimelineMuzzleFallbacks++;
            }
            return emitter.call(this, muzzle, props);
        };
    }
}
