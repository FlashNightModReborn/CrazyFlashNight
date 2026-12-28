import org.flashNight.arki.bullet.BulletComponent.Loader.*;
import org.flashNight.arki.bullet.BulletComponent.Config.TeslaRayConfig;
import org.flashNight.arki.bullet.BulletComponent.Lifecycle.TimedDetonationProfile;
import org.flashNight.arki.bullet.BulletComponent.Lifecycle.ExplosionScatterProfile;
import org.flashNight.arki.bullet.BulletComponent.Lifecycle.RicochetProfile;


class org.flashNight.arki.bullet.BulletComponent.Loader.AttributeLoader implements IComponentLoader {

    public static function parseContinuationChance(raw):Number {
        if (typeof raw != "number" && typeof raw != "string") return 0;
        var chance:Number = Number(raw);
        return (chance == 25 || chance == 50 || chance == 75 || chance == 100) ? chance : 0;
    }

    public function AttributeLoader() {
        // 构造函数，可用于初始化参数
    }

    /**
     * 实现 IComponentLoader 接口的方法，解析 <attribute> 节点中的数据
     * @param data:Object 子弹的原始数据节点
     * @return Object 解析后的属性信息对象
     *
     * === XML属性转换机制 ===
     * 部分XML属性会被直接转换为 stateFlags 预置值，而非作为独立属性传递：
     * • FLAG_GRENADE → stateFlags |= STATE_GRENADE_XML
     *
     * 这样设计的好处：
     * 1. 避免"污染"传播到 Obj，无需后续 delete 清理
     * 2. 减少运行时开销（delete 操作在AS2中有一定成本）
     * 3. 职责清晰：加载器负责格式转换，初始化器只做合并
     */
    public function load(data:Object):Object {
        // === 宏展开：状态标志位常量（函数内局部变量） ===
        #include "../macros/STATE_GRENADE_XML.as"
        #include "../macros/FLAG_RAY.as"
        #include "../macros/FLAG_UNIT_BULLET.as"

        var attributeNode:Object = data.attribute;

        // 如果 attribute 节点存在，则读取配置项
        if(attributeNode != undefined) {
            var attributeInfo:Object = {};
            var sf:Number = 0;  // 预置的 stateFlags

            // 可选表现层沿现役弹型数据准入；未知值不改变逻辑父链。
            if (attributeNode.displayLayer == "Overlay") {
                attributeInfo.displayOverlay = true;
            }

            if (attributeNode.continuationChance !== undefined) {
                attributeInfo.continuationChance = parseContinuationChance(attributeNode.continuationChance);
            }

            if(attributeNode.pierceLimit != undefined) {
                attributeInfo.pierceLimit = Number(attributeNode.pierceLimit);
            }

            // FLAG_GRENADE 不再作为属性传递，直接转换为 stateFlags 位
            if(attributeNode.FLAG_GRENADE != undefined && Boolean(attributeNode.FLAG_GRENADE)) {
                sf |= STATE_GRENADE_XML;
            }

            if(attributeNode.hitMark != undefined) {
                attributeInfo.hitMark = String(attributeNode.hitMark);
            }

            // 实际命中终结是子弹类型的静态结算能力，必须在 attachMovie / 首帧脚本前
            // 进入 Obj；这样普通 MC、透明弹与无 MC settlement bullet 共用同一权威。
            if(attributeNode.actualTerminal != undefined && Boolean(attributeNode.actualTerminal)) {
                attributeInfo.实际命中强制击杀 = true;
            }

            // === 射线配置解析 ===
            // 通过 <rayConfig> 节点存在性判定射线类型，同时设置 FLAG_RAY
            // 使用 additionalFlags 存储，由 BulletInitializer.initializeBulletProperties 位或合并到 Obj.flags
            // 这样避免覆盖 BulletTypesetter.setTypeFlags 设置的基础 flags
            if(attributeNode.rayConfig != undefined) {
                // 解析射线配置到 rayConfig 属性
                attributeInfo.rayConfig = TeslaRayConfig.fromXML(attributeNode.rayConfig);
                // 设置附加标志位（由 BulletInitializer 合并到 flags）
                attributeInfo.additionalFlags = FLAG_RAY;
            }

            // === 可拦截单位子弹配置解析 ===
            // 通过 <unitBullet> 节点配置子弹的单位属性（hitPoint、击中效果等）
            // FLAG_UNIT_BULLET 与 FLAG_TRANSPARENCY / FLAG_RAY 互斥
            if(attributeNode.unitBullet != undefined) {
                var ubNode:Object = attributeNode.unitBullet;
                attributeInfo.unitBulletConfig = {
                    hitPoint:   Number(ubNode.hitPoint) || 3,
                    hitEffect:  (ubNode.hitEffect  != undefined) ? String(ubNode.hitEffect)  : "火花",
                    zTolerance: (ubNode.zTolerance != undefined) ? Number(ubNode.zTolerance) : 0
                };
                if(attributeInfo.additionalFlags == undefined) attributeInfo.additionalFlags = 0;
                attributeInfo.additionalFlags |= FLAG_UNIT_BULLET;
            }

            if (attributeNode.timedDetonation != undefined) {
                var timed:TimedDetonationProfile = TimedDetonationProfile.fromXML(attributeNode.timedDetonation);
                if (timed != null) attributeInfo.timedDetonation = timed;
                else trace("[AttributeLoader] invalid timedDetonation: " + data.name);
            }

            var rawScatter:Object = (attributeNode.explosionScatter != undefined)
                ? attributeNode.explosionScatter : attributeNode.clusterScatter;
            if (rawScatter != undefined) {
                var scatterProfile:ExplosionScatterProfile = ExplosionScatterProfile.fromXml(rawScatter);
                if (scatterProfile != null) attributeInfo.explosionScatter = scatterProfile;
                else trace("[AttributeLoader] invalid explosionScatter: " + data.name);
            }

            if (attributeNode.ricochet != undefined) {
                var ricochetProfile:RicochetProfile = RicochetProfile.fromXml(attributeNode.ricochet);
                if (ricochetProfile != null) attributeInfo.ricochet = ricochetProfile;
                else trace("[AttributeLoader] invalid ricochet: " + data.name);
            }

            // 仅当有预置状态位时才写入
            if(sf != 0) {
                attributeInfo.stateFlags = sf;
            }

            return attributeInfo;
        }

        return null;
    }
}
