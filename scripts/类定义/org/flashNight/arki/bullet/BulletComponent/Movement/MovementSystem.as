import org.flashNight.arki.bullet.BulletComponent.Loader.*;
import org.flashNight.arki.bullet.BulletComponent.Movement.*;
import org.flashNight.arki.bullet.BulletComponent.Movement.Util.*;
import org.flashNight.neur.Server.*;

/**
 * MovementSystem
 * 
 * 管理子弹的移动行为，根据配置数据选择合适的移动类型
 * 接收和处理 MovementLoader 加载的数据
 */
class org.flashNight.arki.bullet.BulletComponent.Movement.MovementSystem {
    // 移动数据映射（由InfoLoader加载）
    private static var movementMap:Object = {};
    // 初始化标志
    private static var initialized:Boolean = false;

    /**
     * 初始化方法：注册InfoLoader回调，加载移动数据
     */
    public static function initialize():Void {
        InfoLoader.getInstance().onLoad(function(data:Object):Void {
            MovementSystem.onMovementDataLoad(data);
        });
    }

    /**
     * 当加载完成 InfoLoader 数据后调用此方法
     * 设置 movementMap 数据
     */
    private static function onMovementDataLoad(data:Object):Void {
        movementMap = data.movementData;
        initialized = true;
        
        // 调试信息
        var server = ServerManager.getInstance();
        server.sendServerMessage("MovementSystem: 移动数据加载成功");
    }

    /**
     * 根据子弹类型创建适当的移动组件
     * 
     * @param bulletType:String - 子弹类型名称
     * @param shooter:Object - 发射者
     * @param bulletInstance:Object - 子弹实例
     * @param speedX:Number - X轴速度
     * @param speedY:Number - Y轴速度
     * @param zyRatio:Number - ZY比例参数
     * @param velocity:Number - 子弹速度
     * @param rotation:Number - 子弹旋转角度
     * @param zOffset:Number - Z 仿射偏移（可选，undefined 按 0 处理；仅线性移动消费）
     * @return IMovement - 子弹移动接口实现
     */
    public static function createMovementForBullet(
        bulletType:String,
        shooter:MovieClip,
        speedX:Number,
        speedY:Number,
        zyRatio:Number,
        velocity:Number,
        rotation:Number,
        zOffset:Number,
        aimDepth:Object
    ):IMovement {
        // 如果系统未初始化或无此子弹类型的移动数据，使用默认线性移动
        if (!initialized || !movementMap || !movementMap[bulletType]) {
            return LinearBulletMovement.create(speedX, speedY, zyRatio, zOffset, aimDepth);
        }
        
        // 获取此子弹类型的移动信息
        var movementInfo:Object = movementMap[bulletType];
        var movementFunc:String = movementInfo.func;
        
        // 根据func类型创建移动组件
        switch (movementFunc) {
            case "DefaultMissile":
                // 获取导弹配置名称和参数
                var configName:String = "predatorPlasma"; // 默认配置
                var usePreLaunch:Boolean = true; // 默认值
                
                if (movementInfo.param) {
                    if (movementInfo.param.missileConfig) {
                        configName = movementInfo.param.missileConfig;
                    }
                    
                    if (movementInfo.param.usePreLaunch !== undefined) {
                        usePreLaunch = movementInfo.param.usePreLaunch;
                    }
                }
                
                var missileCfg:Object = MissileConfig.getInstance().getConfig(configName);
                if (missileCfg != null && missileCfg.mode == "loitering") {
                    return org.flashNight.arki.bullet.BulletComponent.Movement.LoiteringMissileMovement.create(
                        shooter,
                        velocity,
                        rotation,
                        missileCfg,
                        usePreLaunch
                    );
                }

                // 构建参数并创建导弹移动
                var missileParams:Object = DefaultMissileCallbacks.build(
                    shooter, 
                    velocity, 
                    rotation,
                    missileCfg
                );
                
                missileParams.usePreLaunch = usePreLaunch;
                // 仅显式声明 useConfigPhysics 的配置（如连携追踪剑气）把 XML 的 dragCoefficient 等物理参数传给运动组件；
                // 既有导弹保持原有默认行为，避免改变既有弹道手感。
                if (missileCfg && (missileCfg.useConfigPhysics == true || missileCfg.useConfigPhysics == "true")) {
                    missileParams.config = missileCfg;
                }
                return MissileMovement.create(missileParams);

            case "LoiteringMissile":
                var loiterConfigName:String = "smallMissile";
                var loiterPreLaunch:Boolean = false;
                if (movementInfo.param) {
                    if (movementInfo.param.missileConfig) {
                        loiterConfigName = movementInfo.param.missileConfig;
                    }
                    if (movementInfo.param.usePreLaunch !== undefined) {
                        loiterPreLaunch = movementInfo.param.usePreLaunch;
                    }
                }
                var loiterCfg:Object = MissileConfig.getInstance().getConfig(loiterConfigName);
                return org.flashNight.arki.bullet.BulletComponent.Movement.LoiteringMissileMovement.create(
                    shooter,
                    velocity,
                    rotation,
                    loiterCfg,
                    loiterPreLaunch
                );
            
            case "freeFall":
                // 自由落体线性移动，提供给榴弹
                var grenade:FreeFallLinearMovement=FreeFallLinearMovement.create(speedX, speedY, zyRatio);
                if (aimDepth!=null) grenade.bindAimDepth(aimDepth);
                return grenade;


            case "accelerated":
                // 加速运动，提供给火箭弹
                return AcceleratedMovement.create(speedX, speedY, 1);
                
            case "linear":
            default:
                // 默认使用线性移动
                return LinearBulletMovement.create(speedX, speedY, zyRatio, zOffset, aimDepth);
        }
    }
    
    /**
     * 检查是否已初始化
     */
    public static function isInitialized():Boolean {
        return initialized;
    }
    
    /**
     * 获取加载的移动数据
     */
    public static function getMovementData():Object {
        return movementMap;
    }
}