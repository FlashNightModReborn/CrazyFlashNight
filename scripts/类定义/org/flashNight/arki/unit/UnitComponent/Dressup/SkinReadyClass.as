/**
 * SkinReadyClass - 装扮 deferred-ready 通道接收器
 *
 * 与 DressupReferenceManager.attach 的 register-attach-unregister 协议配对：
 * 仅当 unit.syncRefs[refName + ":ready"] === true 时，attach 会临时把 skinConfig
 * 绑到本类，attachMovie 注入 initObject {__unit, __publishKey}，由本类 onLoad
 * 在 load flush 阶段（子树含嵌套 attachMovie 全部就绪后）派发 deferred 事件。
 *
 * 时序契约见 agentsDoc/as2-load-timing.md 第 2.3 节、第 3 节方案 B-精准。
 */
dynamic class org.flashNight.arki.unit.UnitComponent.Dressup.SkinReadyClass extends MovieClip {

    public function SkinReadyClass() {
        // 空构造：initObject (__unit / __publishKey) 由 Flash 在 PlaceObject 后注入
    }

    // Missing endpoints and NaN can pass both forms of AVM1 range checks.
    // Require the positive integral frame numbers emitted by the XFL builder.
    public static function acceptsGaitFrame(gait:Object, frame:Number):Boolean {
        var first:Number = gait.first;
        var last:Number = gait.last;
        return !gait.retired && first === (first | 0) && last === (last | 0)
            && frame === (frame | 0) && first > 0 && frame >= first && frame <= last;
    }

    /** Called after attachMovie returns and before the deferred native load flush.
     * Capture ordinary identity here, never from this inside a delayed callback:
     * an old MovieClip reference may already resolve to a same-path successor.
     */
    public static function bindPlacement(skin:MovieClip, unit:MovieClip, key:String,
            expected:Object, placementKey:String):Void {
        var actor:MovieClip=unit;
        var publishKey:String=key;
        var identity:Object=expected;
        var registryKey:String=placementKey;
        // A persistent gait keeps man across poses. A pending walk skin may
        // finish loading after the actor entered run but before the new pose
        // has replaced its holders. Capture the old range and identity now.
        // Read the originating holder, never unit.man: during a native jump
        // from knockdown the latter can still resolve to the outgoing clip.
        var gait:Object=skin._parent._parent._parent.__gaitPlacement;
        skin.onLoad=function():Void {
            if (gait != undefined && !org.flashNight.arki.unit.UnitComponent.Dressup.SkinReadyClass.acceptsGaitFrame(
                    gait, actor._currentframe)) return;
            org.flashNight.arki.unit.UnitComponent.Dressup.SkinReadyClass.publishPlacement(
                actor,publishKey,identity,registryKey);
        };
    }

    private static function publishPlacement(unit:MovieClip,key:String,expected:Object,placementKey:String):Void {
        if (!unit || !unit._parent || !unit.dispatcher || !key) return;
        if (expected != undefined) {
            var placement:Object=unit.dressupRegistry[placementKey];
            if (placement == undefined || placement.identity !== expected || placement.enabled === false
                    || placement.mc["__dressupOwner_" + placement.instanceName] !== placement.owner) return;
        }
        unit.dispatcher.publish(key,unit);
    }

    public function onLoad():Void {
        var unit:MovieClip = this.__unit;
        var key:String = this.__publishKey;

        // 派发前活性校验：unit 可能在 load flush 之前就被卸载（死亡/切关/换装）
        if (!unit || !unit._parent || !unit.dispatcher || !key) {
            return;
        }

        // Managed placements receive the captured callback above. Never rebuild
        // its expected identity by reading a potentially rebound `this` here.
        if (this.__placementIdentity != undefined) {
            return;
        }

        unit.dispatcher.publish(key, unit);
    }
}
