import org.flashNight.arki.scene.StageReturnFlow;
import org.flashNight.arki.scene.CutsceneService;
import org.flashNight.arki.dialogue.NativeDialogueService;
import org.flashNight.arki.unit.UnitComponent.Initializer.ElementComponent.BoxInteractionArbiter;
import org.flashNight.arki.unit.Action.PickUp.PickUpManager;

/**
SceneManager.as
——————————————————————————————————————————
*/
class org.flashNight.arki.scene.SceneInteractionManager {

    public static var instance:SceneInteractionManager; // 单例引用

    public var interactionInfoList:Array;
    public var currentMC;
    private var currentIdentity:Object;
    private var world:MovieClip;
    private var worldIdentity:Object;
    private var armedPress:Number;
    private var armedActor:Object;
    private var lastGestureFrame:Number;
    private var lastGestureSeq:Number;
    private var lastRepeatFrame:Number;

    /**
     * 单例获取：返回全局唯一实例
     */
    public static function getInstance():SceneInteractionManager {
        return instance || (instance = new SceneInteractionManager());
    }
    
    // ————————————————————————
    // 构造函数（私有）
    // ————————————————————————
    private function SceneInteractionManager() {
    }

    public function init():Void {
        dispose();
        var self = this;
        this.interactionInfoList = [];
        this.currentMC = null;
        var gameworld:MovieClip = _root.gameworld;
        world = gameworld;
        worldIdentity = StageReturnFlow.worldIdentity(gameworld);
        gameworld.dispatcher.subscribe("HeroMoved", this.update, this);
        if (_root.GameInput.passiveActive !== true)
            gameworld.dispatcher.subscribeGlobal("interactionKeyDown", this.interact, this);
        var identity:Object = worldIdentity;
        gameworld.addInteraction = function(mc:MovieClip, distX:Number, distZ:Number, x:Number, y:Number):Void {
            if (self.worldIdentity === identity) self.addInteraction(mc, distX, distZ, x, y);
        };
    }


    private static function canInvoke(target:Object, identity:Object):Boolean {
        return identity != null && target.__cf7SceneInteractionIdentity === identity
            && target._parent != null && target.enableInteractionKey === true
            && typeof target.onInteract == "function";
    }

    private function selectInteraction(heroX:Number, heroZ:Number):Object {
        var nearest:Object = null;
        var best:Number = 9999;
        var interactions:Array = this.interactionInfoList;
        for (var i:Number = 0; i < interactions.length; i++) {
            var info:Object = interactions[i];
            if (!canInvoke(info.mc, info.identity)) continue;
            var dx:Number = Math.abs(info.x - heroX);
            var dz:Number = Math.abs(info.y - heroZ);
            var distance:Number = dx + dz;
            if (dx < info.distX && dz < info.distZ && distance < best) {
                nearest = info;
                best = distance;
            }
        }
        return nearest;
    }

    private function sameWorld(identity:Object):Boolean {
        return identity != null && identity === this.worldIdentity
            && _root.gameworld.__stageReturnWorldIdentity === identity;
    }

    public function update(heroX:Number, heroZ:Number):Void {
        refreshHighlight(selectInteraction(heroX, heroZ), this.worldIdentity);
    }

    private function refreshHighlight(selection:Object, identity:Object):Boolean {
        var selected:MovieClip = selection.mc;
        var selectedIdentity:Object = selection.identity;
        var previous:MovieClip = this.currentMC;
        var previousIdentity:Object = this.currentIdentity;
        if ((previous !== selected || previousIdentity !== selectedIdentity)
                && previousIdentity != null && previous.__cf7SceneInteractionIdentity === previousIdentity) {
            previous.onUnhighlight();
        }
        if (!sameWorld(identity)) return false;
        if (selected != null) {
            if (!canInvoke(selected, selectedIdentity)) return false;
            selected.onHighlight();
            if (!sameWorld(identity) || !canInvoke(selected, selectedIdentity)) return false;
        }
        this.currentMC = selected;
        this.currentIdentity = selectedIdentity;
        return true;
    }

    public function interact():Void {
        invokeSelected(this.currentMC, this.currentIdentity, this.worldIdentity, null);
    }

    private function invokeSelected(target:MovieClip, targetIdentity:Object, identity:Object, gesture:Object):Void {
        if (!sameWorld(identity) || !canInvoke(target, targetIdentity)) return;
        if (this.currentIdentity === targetIdentity && this.currentMC === target) {
            this.currentMC = null;
            this.currentIdentity = null;
        }
        target.onUnhighlight();
        if (!sameWorld(identity) || !canInvoke(target, targetIdentity)
                || (gesture != null && !keyboardStillAdmitted(gesture))) return;
        // 调用即取得本次交互所有权；回调的 Void/undefined 不参与瀑布回退。
        target.onInteract();
    }

    private function keyboardStillAdmitted(gesture:Object):Boolean {
        var input:Object = _root.GameInput;
        var actor:MovieClip = gesture.actor;
        return sameWorld(gesture.worldIdentity) && !_root.暂停 && this.world.__combatAdmitted !== false
            && input === gesture.input && input.isInputCurrent(gesture.epoch, gesture.cancelSerial, gesture.config)
            && actor.__cf7InputIdentity === gesture.actorIdentity && input.isCurrentActor(actor) && actor.hp > 0
            && !CutsceneService.blocksWorldInteraction() && !NativeDialogueService.hasActiveSession();
    }

    public function keyboardInteraction(repeat:Boolean):Void {
        var input:Object = _root.GameInput;
        if (!input.isInputAdmitted() || _root.暂停 || !sameWorld(this.worldIdentity)
                || this.world.__combatAdmitted === false) return;
        var actor:MovieClip = this.world[_root.控制目标];
        if (!input.isCurrentActor(actor) || !(actor.hp > 0)) return;
        var vk:Number = _root.互动键;
        var press:Number = input.getActorPress(actor, vk);
        var frame:Number = input.snapshot.systemFrame;
        if (repeat) {
            if (press == 0 || press !== this.armedPress || this.armedActor !== actor.__cf7InputIdentity
                    || this.lastRepeatFrame === frame) return;
            this.lastRepeatFrame = frame;
        } else {
            var edge:Object = input.dispatchEdge;
            if (edge == null || !edge.down || edge.vk !== vk
                    || (this.lastGestureFrame === frame && this.lastGestureSeq === edge.seq)) return;
            this.lastGestureFrame = this.lastRepeatFrame = frame;
            this.lastGestureSeq = edge.seq;
            this.armedPress = press;
            this.armedActor = actor.__cf7InputIdentity;
        }

        var gesture:Object = {worldIdentity:this.worldIdentity, actor:actor, actorIdentity:actor.__cf7InputIdentity,
            input:input, epoch:input.getKeyboardEpoch(), cancelSerial:input.getCancelSerial(), config:input.configInc};
        if (!keyboardStillAdmitted(gesture)) return;
        var selection:Object = selectInteraction(actor._x, actor.Z轴坐标);
        var selected:MovieClip = selection.mc;
        var selectedIdentity:Object = selection.identity;
        if (!refreshHighlight(selection, gesture.worldIdentity) || !keyboardStillAdmitted(gesture)) return;
        var pickups:PickUpManager = _root.pickupItemManager;
        if (pickups != null) pickups.setKeyboardHighlight(this.world, true);
        if (selected != null) {
            invokeSelected(selected, selectedIdentity, gesture.worldIdentity, gesture);
            return;
        }
        if (keyboardStillAdmitted(gesture) && !BoxInteractionArbiter.dispatchKeyboard(this.world, actor)
                && pickups != null && pickups === _root.pickupItemManager && keyboardStillAdmitted(gesture)) {
            pickups.pickUpKeyboard(this.world, actor);
        }
    }

    public function cancelPassiveInput():Void {
        this.armedPress = 0;
        this.armedActor = null;
        var pickups:PickUpManager = _root.pickupItemManager;
        if (pickups != null && this.worldIdentity != null && this.world.__stageReturnWorldIdentity === this.worldIdentity)
            pickups.setKeyboardHighlight(this.world, false);
    }

    public function addInteraction(mc:MovieClip, distX:Number, distZ:Number, x:Number, y:Number):Void{
        if (mc.__cf7SceneInteractionIdentity == null) mc.__cf7SceneInteractionIdentity = {};
        var info = {
            mc: mc,
            identity: mc.__cf7SceneInteractionIdentity,
            distX: distX > 0 ? distX : 50,
            distZ: distZ > 0 ? distZ : 50,
            x: x > 0 ? x : mc._x,
            y: y > 0 ? y : mc._y
        }
        if(mc.enableInteractionKey == null){
            mc.enableInteractionKey = true;
        }

        this.interactionInfoList.push(info);
    }


    /**
     * 完整清理方法（幂等）
     * 用于游戏重启时的彻底清理
     */
    public function dispose():Void {
        cancelPassiveInput();
        if (worldIdentity != null && world.__stageReturnWorldIdentity === worldIdentity && world.dispatcher != null) {
            world.dispatcher.unsubscribe("HeroMoved", this.update, this);
            if (_root.GameInput.passiveActive !== true)
                world.dispatcher.unsubscribeGlobal("interactionKeyDown", this.interact, this);
        }
        world = null;
        worldIdentity = null;
        currentIdentity = null;
        currentMC = null;
        interactionInfoList = [];
    }

    /**
     * 重置单例状态（用于游戏重启后重新初始化）
     */
    public function reset():Void {
        dispose();
    }

}
