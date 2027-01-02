import org.flashNight.gesh.object.PersistedSnapshot;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.item.EquipmentUtil;

/*
 * 物品基类
 */
 
class org.flashNight.arki.item.BaseItem{

    /*
    *  每个物品基类有3个必要属性 name, value, lastUpdate
    */
    // name 为物品的唯一标识符，用于获取物品数据
    public var name:String;

    // 装备物品的 value 为 Object，记录装备强化度，射击次数等所有详细数据；其余物品的 value 为 Number，表示物品数量
    public var value;

    // lastUpdate 表示物品最后更改的时间戳
    public var lastUpdate:Number;



    public var itemData:Object; // 通过 getData() 函数获取的物品数据会储存在物品基类对象中。目前暂未启用


    /*
     * 创建物品基类对象的三种函数
     */
    // 通过 name, value(Number), lastUpdate 创建物品对象。value 在创建装备时会自动转换为强化度。
    public static function create(__name:String, __value:Number, __lastUpdate:Number):BaseItem{
        if(__value <= 0 || !ItemUtil.isItem(__name)) return null;
        if(ItemUtil.isEquipment(__name)) {
            // 动态获取最大强化等级，避免硬编码
            var maxLevel:Number = EquipmentUtil.getMaxLevel();
            return new BaseItem(
                __name,
                __value > maxLevel ? {level: 1, mods: []} : {level: __value, mods: []},
                __lastUpdate
            );
        }
        return new BaseItem(__name, __value, __lastUpdate);
    }

    /** 拆分已有数字堆叠的校验工厂：禁止把装备拆成伪数字堆，已知目录物品走 BaseItem.create 校验。 */
    public static function splitStack(sourceItem:Object, count:Number):BaseItem {
        if (sourceItem == null || typeof sourceItem.name != "string" || sourceItem.name.length == 0
                || typeof sourceItem.value != "number" || !isFinite(sourceItem.value)
                || typeof count != "number" || !isFinite(count) || Math.floor(count) != count
                || count < 1 || count >= Number(sourceItem.value)) {
            return null;
        }
        var itemName:String = String(sourceItem.name);
        var lastUpdate:Number = Number(sourceItem.lastUpdate);
        if (ItemUtil.isEquipment(itemName)) return null;
        if (ItemUtil.isItem(itemName)) {
            var created:BaseItem = create(itemName, count, lastUpdate);
            return created != null && typeof created.value == "number" ? created : null;
        }
        return new BaseItem(itemName, count, lastUpdate);
    }

    // 通过一个 initObject 创建物品对象。
    /** 与实际构造共享判定。载入前先查整组，避免失败项成为可覆写的空槽。 */
    public static function canRestore(raw:Object):Boolean {
        return raw != null && typeof raw.name == "string" && raw.name.length > 0
            && !!raw.value && ItemUtil.isItem(raw.name)
            && (!(raw.value instanceof Array) || !ItemUtil.isEquipment(raw.name));
    }

    public static function createFromObject(initObject:Object):BaseItem{
        if (!canRestore(initObject)) return null;
        var __name = initObject.name;
        var __value = initObject.value;
        if(ItemUtil.isEquipment(__name) && !(__value.mods instanceof Array)){
            __value.mods = readInstalledMods(__value.mods, true);
        }
        return new BaseItem(__name, __value, initObject.lastUpdate);
    }

    /** 旧槽位对象用字符串值或插件名键记录配件，空对象仍归一化为空数组。 */
    public static function readInstalledMods(mods, restoreOrder:Boolean):Array {
        if (mods instanceof Array) return mods;
        var normalized:Array = [];
        if (mods === null || typeof mods != "object") return normalized;
        var keys:Array = restoreOrder ? [] : null;
        var numericSlots:Boolean = true;
        for (var key:String in mods) {
            if (key.substr(0, 2) == "__"
                    || (typeof mods.hasOwnProperty == "function" && !mods.hasOwnProperty(key))) continue;
            if (keys) {
                keys.push(key);
                var index:Number = Number(key);
                if (numericSlots && (!isFinite(index) || index < 0 || index != Math.floor(index) || String(index) != key)) {
                    numericSlots = false;
                }
            } else {
                normalized.push(typeof mods[key] == "string" ? String(mods[key]) : key);
            }
        }
        if (keys) {
            if (numericSlots) keys.sort(compareLegacyModSlots);
            else keys.sort(compareLegacyModKeys);
            for (var i:Number = 0; i < keys.length; i++) {
                key = keys[i];
                normalized.push(typeof mods[key] == "string" ? String(mods[key]) : key);
            }
        }
        return normalized;
    }

    private static function compareLegacyModKeys(left:String, right:String):Number {
        var length:Number = Math.min(left.length, right.length);
        for (var i:Number = 0; i < length; i++) {
            var difference:Number = left.charCodeAt(i) - right.charCodeAt(i);
            if (difference != 0) return difference;
        }
        return left.length - right.length;
    }

    private static function compareLegacyModSlots(left:String, right:String):Number {
        return Number(left) - Number(right);
    }

    /** 完整装备值可以在暂存、拾取与快捷装备之间使用同一构造入口。 */
    public static function createDetachedEquipment(raw:Object):BaseItem {
        if (raw == null || !ItemUtil.isEquipment(String(raw.name)) || raw.value == null
                || typeof raw.value != "object" || raw.value instanceof Array) return null;
        return createFromObject(PersistedSnapshot.cloneData(raw));
    }

    public static function placeFullEquipment(raw:Object, inventory:Object, slot, placement:Object):BaseItem {
        var item:BaseItem = createDetachedEquipment(raw);
        if (item == null || inventory == null) return null;
        org.flashNight.arki.item.PlayerAssetTransaction.markDirtyRequired(_root.存档系统);
        if (placement != null) placement.entered = true;
        return inventory.add(slot, item, placement) ? item : null;
    }

    // 通过字符串创建物品对象。输入字符串为 name#value#tier 的形式，value 和 tier 在创建装备时会自动转换为强化度和进阶。
    public static function createFromString(str:String):BaseItem{
        var strArr = str.split("#");
        var __name = strArr[0];
        if(!ItemUtil.isItem(__name)) return null;
        var __value = Number(strArr[1]);
        if(__value <= 0) __value = 1; // 若value不为正数或不为数字则修改为1
        var newItem:BaseItem = create(__name, __value);
        if(ItemUtil.isEquipment(__name)){
            if(strArr[2]) {
                // 为新创建的物品加入多阶参数
                newItem.value.tier = strArr[2];
            }
            if(strArr[3]){
                var modArr = strArr[3].split(",");
                var modList = [];  // 修复：使用数组而非对象
                for(var i = 0; i < modArr.length; i++){
                    if(EquipmentUtil.modDict[modArr[i]]){
                        modList.push(modArr[i]);  // 修复：直接push配件名到数组
                    }
                }
                newItem.value.mods = modList;  // 修复：赋值为数组
            }
        }
        return newItem;
    }


    /*
     * 物品基类构造函数，一般情况下不直接调用而是使用上述三种创建函数
     */
    public function BaseItem(__name:String, __value, __lastUpdate:Number){
        this.name = __name;
        this.value = __value;
        this.lastUpdate = isNaN(__lastUpdate) ? new Date().getTime() : __lastUpdate
    }



    /*
     * 根据物品对象获取并缓存物品数据。装备数值会在这个过程中自动计算。
     */
    /** 仅供缺项恢复时辨认物品；不包含可用于计算或提交的装备属性。 */
    public function getIdentityData():Object {
        var raw:Object = ItemUtil.getRawItemData(this.name);
        return {
            name:this.name,
            displayname:raw == null ? this.name : raw.displayname,
            icon:raw == null ? this.name : raw.icon,
            type:raw == null ? "" : raw.type,
            use:raw == null ? "" : raw.use,
            weapontype:raw == null ? "" : raw.weapontype,
            mods:typeof this.value == "object"
                ? PersistedSnapshot.cloneData(this.value.mods) : []
        };
    }

    /** 角色构筑和健身预览共用；只复制实例有效数据中的显示字段。 */
    public static function projectEquipmentAppearance(effective:Object):Object {
        if (effective == null || effective.data == null) return null;
        var data:Object = effective.data;
        return {
            dressup:appearanceText(data.dressup),
            dressup1:appearanceText(data.dressup1),
            dressup2:appearanceText(data.dressup2),
            dressup3:appearanceText(data.dressup3),
            helmet:Boolean(effective.helmet),
            hairAbove:Boolean(effective.hairAbove)
        };
    }

    private static function appearanceText(value):String {
        return typeof value == "string" ? String(value) : "";
    }

    public function getData():Object{
        // if(this.itemData) return this.itemData; // 如果有缓存的物品数据则直接返回

        var _itemData:Object = ItemUtil.getItemData(this.name);

        if(ItemUtil.isEquipment(this.name)) {
            EquipmentUtil.calculateData(this, _itemData);
            if (_itemData && _itemData._hitBehaviorInvalid === true) {
                return null;
            }
        }

        return _itemData; // return this.itemData = _itemData;
    }

    /*
     * 刷新物品的时间戳，并清除缓存的物品数据。
     */
    public function update(__lastupdate:Number):Void{
        if(isNaN(__lastupdate)) this.lastUpdate = new Date().getTime();
        else if(__lastupdate > this.lastUpdate) this.lastUpdate = __lastupdate;
        // this.itemData = null;
    }


    /*
     * 剥离物品的存档数据并返回一个Object。
     */
    public function toObject():Object{
        return {
            name: this.name,
            value: PersistedSnapshot.cloneData(this.value),
            lastUpdate: this.lastUpdate
        };
    }

    public function toString():String{
        return this.name;
    }
}
