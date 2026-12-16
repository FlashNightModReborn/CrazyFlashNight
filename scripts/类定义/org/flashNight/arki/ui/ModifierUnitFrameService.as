import flash.display.BitmapData;
import flash.geom.Matrix;

class org.flashNight.arki.ui.ModifierUnitFrameService {
    private static var _sequence:Number = 0;

    public static function capture(spriteName:String):Object {
        var parent:MovieClip = _root.修改工具界面 != undefined && _root.修改工具界面.缩略图 != undefined ? _root.修改工具界面.缩略图 : _root;
        var holder:MovieClip = parent.createEmptyMovieClip("__modifierUnitFrame" + (++_sequence), parent.getNextHighestDepth());
        var inst:MovieClip = null;
        try {
            inst = holder.attachMovie(spriteName, "unit", 1);
        } catch (attachError) {
            inst = null;
        }
        if (inst == null && parent != _root) {
            holder.removeMovieClip();
            parent = _root;
            holder = parent.createEmptyMovieClip("__modifierUnitFrame" + (++_sequence), parent.getNextHighestDepth());
            try {
                inst = holder.attachMovie(spriteName, "unit", 1);
            } catch (fallbackAttachError) {
                inst = null;
            }
        }
        if (inst == null) {
            holder.removeMovieClip();
            return null;
        }
        var bitmap:BitmapData = null;
        try {
            inst._x = 0;
            inst._y = 0;
            inst.gotoAndStop(1);
            if (spriteName.indexOf("持盾") >= 0) {
                inst.gotoAndStop("持盾站立");
                if (inst.man == undefined) inst.gotoAndStop(1);
            }
            if (inst.man == undefined) {
                var idleLabels:Array = ["空手站立", "长枪站立", "兵器站立", "双枪站立", "站立"];
                for (var li:Number = 0; li < idleLabels.length; li++) {
                    inst.gotoAndStop(idleLabels[li]);
                    if (inst.man != undefined) break;
                }
                if (inst.man == undefined) inst.gotoAndStop(1);
            }
            var uiNames:Array = [
                "人物文字信息", "area", "头顶血槽", "血槽底", "血槽条",
                "无敌标签", "攻击点", "兵器使用标签", "枪口位置",
                "刀口位置1", "刀口位置2", "刀口位置3", "枪口",
                "思考标签", "控制块", "soldierDriver", "tankDriver",
                "刚体控制器", "暂时刚体控制器", "底层背景",
                "浮空控制", "DOT光环", "火焰背景"
            ];
            for (var ui:Number = 0; ui < uiNames.length; ui++) {
                var uiClip:MovieClip = inst[uiNames[ui]];
                if (uiClip != undefined) uiClip._visible = false;
            }
            var drawTarget:MovieClip = inst;
            var bounds:Object = null;
            if (inst.man != undefined) {
                inst.man.gotoAndStop(1);
                var manUiNames:Array = [
                    "area", "人物文字信息", "枪口位置", "枪口",
                    "攻击点", "刀口位置1", "刀口位置2", "刀口位置3"
                ];
                for (var mi:Number = 0; mi < manUiNames.length; mi++) {
                    var manUi:MovieClip = inst.man[manUiNames[mi]];
                    if (manUi != undefined) manUi._visible = false;
                }
                bounds = inst.man.getBounds(inst);
                if (!isNaN(bounds.xMin) && !isNaN(bounds.xMax)
                        && (bounds.xMax - bounds.xMin) >= 4 && (bounds.yMax - bounds.yMin) >= 4) {
                    drawTarget = inst.man;
                }
            }
            if (drawTarget != inst.man) {
                bounds = inst.getBounds(holder);
            }
            if (isNaN(bounds.xMin) || isNaN(bounds.xMax) || isNaN(bounds.yMin) || isNaN(bounds.yMax)) return null;
            var x0:Number = Math.floor(bounds.xMin);
            var y0:Number = Math.floor(bounds.yMin);
            var sourceW:Number = Math.ceil(bounds.xMax - bounds.xMin);
            var sourceH:Number = Math.ceil(bounds.yMax - bounds.yMin);
            if (sourceW < 1 || sourceH < 1) return null;
            var factor:Number = Math.min(2, 224 / Math.max(sourceW, sourceH));
            var width:Number = Math.max(1, Math.min(224, Math.ceil(sourceW * factor)));
            var height:Number = Math.max(1, Math.min(224, Math.ceil(sourceH * factor)));
            var drawMatrix:Matrix;
            if (drawTarget == inst.man && drawTarget.transform != undefined && drawTarget.transform.matrix != undefined) {
                drawMatrix = drawTarget.transform.matrix.clone();
                drawMatrix.concat(new Matrix(factor, 0, 0, factor, -x0 * factor, -y0 * factor));
            } else {
                drawMatrix = new Matrix(factor, 0, 0, factor, -x0 * factor, -y0 * factor);
            }
            bitmap = new BitmapData(width, height, true, 0);
            bitmap.draw(drawTarget, drawMatrix);
            var bytes:Array = [];
            for (var py:Number = 0; py < height; py++) {
                for (var px:Number = 0; px < width; px++) {
                    var color:Number = bitmap.getPixel32(px, py);
                    bytes.push((color >> 16) & 255, (color >> 8) & 255, color & 255, (color >>> 24) & 255);
                }
            }
            return {width:width, height:height, pixels:Base64.encodeBytes(bytes)};
        } catch (frameError) {
            return null;
        } finally {
            if (bitmap != null) bitmap.dispose();
            holder.removeMovieClip();
        }
    }
}