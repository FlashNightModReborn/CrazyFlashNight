import org.flashNight.gesh.xml.LoadXml.BaseXMLLoader;
import org.flashNight.gesh.object.ObjectUtil;
import org.flashNight.aven.Promise.ListLoader;

class org.flashNight.gesh.xml.LoadXml.EnemyPropertiesLoader extends BaseXMLLoader {
    private static var instance:EnemyPropertiesLoader = null;
    private static var path:String = "data/enemy_properties/";
    private var combinedData:Object = null;

    /**
     * 获取单例实例。
     * @return EnemyPropertiesLoader 实例。
     */
    public static function getInstance():EnemyPropertiesLoader {
        if (instance == null) {
            instance = new EnemyPropertiesLoader();
        }
        return instance;
    }

    /**
     * 构造函数，指定 list.xml 的相对路径。
     */
    private function EnemyPropertiesLoader() {
        super(path + "list.xml");
    }

    /**
     * 覆盖基类的 load 方法，实现敌人属性的加载逻辑。
     * @param onLoadHandler 加载成功后的回调函数，接收合并后的数据作为参数。
     * @param onErrorHandler 加载失败后的回调函数。
     */
    public function load(onLoadHandler:Function, onErrorHandler:Function):Void {
        this.loadEnemyProperties(onLoadHandler, onErrorHandler);
    }

    /**
     * 解析 list.xml 文件，根据其中内容，并行加载并合并子 XML 数据。
     * @param onLoadHandler 加载成功后的回调函数，接收合并后的数据作为参数。
     * @param onErrorHandler 加载失败后的回调函数。
     */
    public function loadEnemyProperties(onLoadHandler:Function, onErrorHandler:Function):Void {
        if (this.combinedData != null) {
            if (onLoadHandler != null) onLoadHandler(this.combinedData);
            return;
        }
        var self:EnemyPropertiesLoader = this;

        super.load(function(data:Object):Void {
            if (!data || !data.items) {
                if (onErrorHandler != null) onErrorHandler();
                return;
            }
            var entries:Array = ListLoader.normalizeToArray(data.items);

            ListLoader.loadChildren({
                entries:      entries,
                basePath:     path,
                mergeFn:      ListLoader.dictMerge(),
                initialValue: {}
            }).then(function(result:Object):Void {
                self.expandAliases(result);
                self.combinedData = result;
                if (onLoadHandler != null) onLoadHandler(self.combinedData);
            }).onCatch(function(reason:Object):Void {
                trace("[EnemyPropertiesLoader] " + reason);
                if (onErrorHandler != null) onErrorHandler();
            });
        }, function():Void {
            if (onErrorHandler != null) onErrorHandler();
        });
    }

    /**
     * 别名展开：条目用 <别名>a,b</别名> 声明共享同一份数据的兵种键（如双阶段单位的两套 linkage）。
     * 已存在的键不覆盖，未声明别名的条目不做任何处理。
     */
    private function expandAliases(data:Object):Void {
        var sources:Array = [];
        for (var key:String in data) {
            var entry:Object = data[key];
            if (entry != null && entry.别名 != null) sources.push(key);
        }
        for (var i:Number = 0; i < sources.length; i++) {
            var entry:Object = data[sources[i]];
            var aliases:Array = String(entry.别名).split(",");
            for (var j:Number = 0; j < aliases.length; j++) {
                var alias:String = stripSpaces(aliases[j]);
                if (alias == "" || data[alias] != null) continue;
                data[alias] = entry;
            }
        }
    }

    private function stripSpaces(value:String):String {
        var s:String = String(value);
        while (s.length > 0 && isSpaceCode(s.charCodeAt(0))) s = s.substr(1);
        while (s.length > 0 && isSpaceCode(s.charCodeAt(s.length - 1))) s = s.substr(0, s.length - 1);
        return s;
    }

    private function isSpaceCode(code:Number):Boolean {
        return code == 32 || code == 9 || code == 10 || code == 13;
    }

    /**
     * 获取已加载的敌人属性数据。
     * @return Object 合并后的数据对象，如果尚未加载，则返回 null。
     */
    public function getEnemyPropertiesData():Object {
        return this.combinedData;
    }

    /**
     * 覆盖基类的 reload 方法，实现敌人属性数据的重新加载逻辑。
     * @param onLoadHandler 加载成功后的回调函数。
     * @param onErrorHandler 加载失败后的回调函数。
     */
    public function reload(onLoadHandler:Function, onErrorHandler:Function):Void {
        // 清空现有数据
        this.combinedData = null;
        super.reload(onLoadHandler, onErrorHandler);
    }

    /**
     * 覆盖基类的 getData 方法，确保返回合并后的敌人属性数据。
     * @return Object 合并后的数据对象，如果尚未加载，则返回 null。
     */
    public function getData():Object {
        return this.combinedData;
    }
}



/*

import org.flashNight.gesh.xml.LoadXml.EnemyPropertiesLoader;
import org.flashNight.gesh.object.ObjectUtil;

// 获取 EnemyPropertiesLoader 实例
var enemyPropertiesLoader:EnemyPropertiesLoader = EnemyPropertiesLoader.getInstance();

// 加载敌人属性数据
enemyPropertiesLoader.loadEnemyProperties(
    function(combinedData:Object):Void {
        trace("主程序：敌人属性数据加载成功！");
        trace("合并后的数据: " + ObjectUtil.stringify(combinedData));
        // 在此处处理合并后的敌人属性数据
    },
    function():Void {
        trace("主程序：敌人属性数据加载失败！");
    }
);

*/