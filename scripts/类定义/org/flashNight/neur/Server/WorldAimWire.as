/** 世界指针的可选回包。连接、角色、场景和撤销仍由 ServerManager 核对。 */
class org.flashNight.neur.Server.WorldAimWire {
    /** 复用输入协议的整数解析器。普通回包只能完成对应的未决请求。 */
    public static function accept(sample:Object, parts:Array, currentFrame:Number, keyboardEpoch:Number, inputUInt:Function):Void {
        var epoch:Number = inputUInt(parts[4], 1);
        var request:Number = inputUInt(parts[5], 1);
        var scope:Number = inputUInt(parts[6], 1);
        var sequence:Number = inputUInt(parts[7], 1);
        var pointerEpoch:Number = inputUInt(parts[8], 1);
        var geometry:Number = inputUInt(parts[9], 1);
        var valid:Number = inputUInt(parts[10], 0);
        var x:Number = inputUInt(parts[11], 0);
        var y:Number = inputUInt(parts[12], 0);
        // LR1 的主副键已按玩家设置映射。两路各自只有 0 松开、1 按住、2 短按。
        var trigger:Number = sample.left || sample.both ? inputUInt(parts[13], 0) : 0;
        var secondary:Number = sample.both ? inputUInt(parts[14], 0) : 0;
        var turn:Number = sample.both ? inputUInt(parts[15], 0) : 0;
        if ((trigger !== 0 && trigger !== 1 && trigger !== 2)
                || (secondary !== 0 && secondary !== 1 && secondary !== 2)
                || (turn !== 0 && turn !== 1 && turn !== 2)
                || (valid != 1 && (trigger != 0 || secondary != 0 || turn != 0))) return;
        if (epoch !== sample.epoch || epoch !== keyboardEpoch || scope !== sample.scope
                || request < 1 || request > sample.lastRequest || request < sample.acceptedRequest
                || sequence <= sample.sequence || pointerEpoch < 1 || geometry < 1
                || (sample.pointerEpoch > 0 && (pointerEpoch < sample.pointerEpoch || geometry < sample.geometryVersion))
                || (valid !== 0 && valid !== 1) || x < 0 || x >= 262144 || y < 0 || y >= 147456
                || (valid == 0 && (x != 0 || y != 0))) return;
        // Positive replies must settle the one exact outstanding request.
        // A later invalidation may revoke that same accepted reply without a new poll.
        if (valid == 1 && (request !== sample.pendingRequest
                || currentFrame < sample.pendingFrame || currentFrame - sample.pendingFrame > 3)) return;
        if (request === sample.pendingRequest) sample.pendingRequest = 0;
        sample.acceptedRequest = request;
        sample.sequence = sequence;
        sample.pointerEpoch = pointerEpoch;
        sample.geometryVersion = geometry;
        sample.stageX = x / 256;
        sample.stageY = y / 256;
        sample.trigger = trigger;
        sample.secondary = secondary;
        sample.turn = turn;
        sample.firstTapFrame = sample.firstSubTapFrame = null;
        sample.receivedFrame = valid == 1 ? sample.pendingFrame : currentFrame;
        // A negative reply cancels both button gestures in the host. Remember
        // it through the next positive sample, even if no combo poll ran at idle.
        if (valid == 0) sample.lastReleaseSequence = sequence;
        sample.valid = valid == 1;
    }

    /** 在消费帧重新应用镜头变换。同一帧的姿势、起射和投影可以共用一次短按。 */
    public static function readPoint(sample:Object, world:MovieClip, out:Object, currentFrame:Number):Boolean {
        var age:Number = currentFrame - sample.receivedFrame;
        if (sample.valid !== true || age < 0 || age > 3) return false;
        // Host already mapped display viewport -> source client -> logical stage.
        // Apply the CURRENT camera/world matrix instead of retaining world coords.
        out.x = sample.stageX;
        out.y = sample.stageY;
        world.globalToLocal(out);
        if ((out.x - out.x) != 0 || (out.y - out.y) != 0) return false;
        out.pointerEpoch = sample.pointerEpoch;
        out.geometryVersion = sample.geometryVersion;
        out.sequence = sample.sequence;
        out.lastReleaseSequence = sample.lastReleaseSequence;
        // A tap arriving after the rig's tick must still be visible to the first
        // consumer. Preparation and emission can re-read it in that same frame.
        if (sample.trigger==2 && sample.firstTapFrame==null) sample.firstTapFrame=currentFrame;
        out.trigger = sample.trigger == 2 && sample.firstTapFrame != currentFrame ? 0 : sample.trigger;
        if (sample.secondary==2 && sample.firstSubTapFrame==null) sample.firstSubTapFrame=currentFrame;
        out.secondary = sample.secondary == 2 && sample.firstSubTapFrame != currentFrame ? 0 : sample.secondary;
        out.turn = sample.turn;
        out.valid = true;
        return true;
    }
}
