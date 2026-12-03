import org.flashNight.gesh.object.PersistedSnapshot;
import org.flashNight.arki.merc.MercLibrary;

/** 招募局的运行时边界；毕业写入只发生在书架返回原角色后的事务内。 */
class org.flashNight.arki.scene.WastelandRecruitService {
    public static function isBook(bookId:String):Boolean {
        return bookId === org.flashNight.arki.scene.WastelandRecruitDefinition.BOOK_ID;
    }
    public static function current():Object {
        var run:Object = _root._saveExt.bookRun;
        return isBook(run.bookId) && run.slot === String(_root.savePath) ? run : null;
    }
    public static function shouldFinishAtCap():Boolean {
        var run:Object = current();
        return run != null && org.flashNight.arki.scene.WastelandRecruitRules.canGraduate(run, Number(_root.等级));
    }
    public static function noteAdvance():Void {
        var run:Object = current();
        if (run == null || run.outcome != "active") return;
        var next:Number = Number(run.nextMapIndex) + 1;
        if (next >= run.route.length) next = run.route.length - 1;
        run.nextMapIndex = next;
        _root.存档系统.markDirty();
    }
    public static function captureOutcome(run:Object):Void {
        if (!isBook(run.bookId) || run.slot !== String(_root.savePath)) return;
        run.graduate = run.outcome == "victory" && run.debug !== true && Number(_root.等级) === 20;
        if (!run.graduate) return;
        run.graduateLevel = 20;
        var equipment:Object = {};
        var slots:Array = ["头部装备", "上装装备", "手部装备", "下装装备", "脚部装备", "颈部装备", "长枪", "手枪", "手枪2", "刀", "手雷"];
        for (var i:Number = 0; i < slots.length; i++) {
            var item:Object = _root.物品栏.装备栏.getItem(slots[i]);
            equipment[slots[i]] = item == null ? "" : String(item.name);
        }
        run.mercEquipment = equipment;
    }
    public static function graduateDefinition(run:Object):Object {
        return run == null ? null : org.flashNight.arki.scene.WastelandRecruitRules.graduate(run, run.outcome, run.mercEquipment);
    }
    public static function settleGraduate(run:Object):Boolean {
        var raw:Object = graduateDefinition(run);
        if (raw == null) return false;
        if (_root._saveExt.wastelandRecruit == null) _root._saveExt.wastelandRecruit = {v:1, graduates:[]};
        var feature:Object = _root._saveExt.wastelandRecruit;
        if (feature.v !== 1 || !(feature.graduates instanceof Array)) return false;
        var duplicate:Boolean = false;
        for (var i:Number = 0; i < feature.graduates.length; i++) {
            if (feature.graduates[i].id === raw.id) { duplicate = true; break; }
        }
        if (!duplicate) {
            if (feature.graduates.length >= 64) return false;
            feature.graduates.push(PersistedSnapshot.cloneData(raw));
        }
        MercLibrary.refreshPool(undefined, undefined);
        _root.发布消息(duplicate ? "该幸存者已在可雇佣列表中。" : "招募完成：" + raw.name + "，20级，已加入可雇佣列表。可从佣兵面板雇佣。");
        return true;
    }
    public static function savedDefinitions():Array {
        var feature:Object = _root._saveExt.wastelandRecruit;
        var result:Array = [];
        if (feature == null || feature.v !== 1 || !(feature.graduates instanceof Array)) return result;
        var seen:Object = {};
        for (var i:Number = 0; i < feature.graduates.length && result.length < 64; i++) {
            var raw:Object = feature.graduates[i];
            if (raw == null || typeof raw.id != "string" || raw.id.indexOf("wasteland:bookrun_") != 0
                    || raw.id.length > 148 || seen["$" + raw.id] === true || typeof raw.name != "string"
                    || raw.name.length < 1 || raw.name.length > 24 || raw.level !== 20
                    || (raw.gender !== "男" && raw.gender !== "女") || typeof raw.height != "number"
                    || raw.height < 150 || raw.height > 200 || Math.floor(raw.height) != raw.height
                    || typeof raw.face != "number" || raw.face < 0 || raw.face > 1
                    || typeof raw.hair != "number" || raw.hair < 0 || raw.hair > 76
                    || raw.equipment == null || typeof raw.equipment != "object") continue;
            seen["$" + raw.id] = true;
            result.push(PersistedSnapshot.cloneData(raw));
        }
        return result;
    }
}
