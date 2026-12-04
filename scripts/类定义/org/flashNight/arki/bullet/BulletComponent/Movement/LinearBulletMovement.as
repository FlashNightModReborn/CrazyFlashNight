// 文件路径：org.flashNight.arki.bullet.BulletComponent.Movement.LinearBulletMovement.as

import org.flashNight.arki.bullet.BulletComponent.Movement.IMovement;

class org.flashNight.arki.bullet.BulletComponent.Movement.LinearBulletMovement implements IMovement {
    private var _speedX:Number;
    private var _speedY:Number;
    private var _zyRatio:Number;
    // Z 仿射偏移（2026-12-04 吞子弹修复）：updateWithFullMovement 每帧
    // Z轴坐标 = _y × ZY比例 + Z偏移。undefined 按 0 处理，旧弹道（纯比例）完全兼容。
    private var _zOffset:Number;

    private static var BASIC:LinearBulletMovement = new LinearBulletMovement(null, null, null);

    /**
     * 构造函数，后续需要考虑是否应该设置成私有避免外部构造
     * @param _speedX:Number 子弹的 X 轴速度。
     * @param _speedY:Number 子弹的 Y 轴速度。
     * @param _zyRatio:Number ZY 比例，用于计算 Z 轴坐标。
     * @param _zOffset:Number Z 仿射偏移（可选）；锚定出生深度的锁定弹道传
     *                       Z偏移 = shootZ − ZY比例 × shootY，使子弹出生帧的 Z
     *                       恰等于发射者深度、飞行中深度在 [shootZ, 目标Z] 间线性推进，
     *                       消除纯比例式在枪口高度（_y ≠ 0）下的深度过冲撞墙。
     */
    public function LinearBulletMovement(_speedX:Number, _speedY:Number, _zyRatio:Number, _zOffset:Number) {
        this._speedX = _speedX;
        this._speedY = _speedY;
        this._zyRatio = _zyRatio;
        this._zOffset = (_zOffset == undefined) ? 0 : _zOffset;

        // 初始化代理函数
        this.updateMovement = this.getUpdateMovementFunction();
    }

    /**
     * 根据参数选择更新逻辑。
     * @return Function 更新逻辑函数。
     */
    private function getUpdateMovementFunction():Function {
        var _speedX:Number = this._speedX;
        var _speedY:Number = this._speedY;

        var isBasicCase:Boolean = 
            !isFinite(_speedX + _speedY) &&  // 捕获 NaN/undefined/null 等非有效数值
            (_speedX == null) &&             // 显式排除 0 值
            (_speedY == null);               // 显式排除 0 值
        if (isBasicCase) {
            return this.updateWithDefaultMovement;
        } else if (this._zyRatio == undefined) {
            return this.updateWithoutZCoordinate;
        } else {
            return this.updateWithFullMovement;
        }
    }

    /**
     * 更新运动逻辑 - 默认使用 xmov 和 ymov。
     * @param target:MovieClip 目标对象。
     */
    private function updateWithDefaultMovement(target:MovieClip):Void {
        target._x += target.xmov;
        target._y += target.ymov;
    }

    /**
     * 更新运动逻辑 - 无需 Z 坐标。
     * @param target:MovieClip 目标对象。
     */
    private function updateWithoutZCoordinate(target:MovieClip):Void {
        target._x += this._speedX;
        target._y += this._speedY;
    }

    /**
     * 更新运动逻辑 - 完整更新包括 Z 坐标。
     * 2026-12-04：Z 改为仿射映射（_y × ZY比例 + Z偏移）。Z偏移未传时与旧纯比例一致。
     * @param target:MovieClip 目标对象。
     */
    private function updateWithFullMovement(target:MovieClip):Void {
        target._x += this._speedX;
        target._y += this._speedY;
        target.Z轴坐标 = target._y * this._zyRatio + this._zOffset;
    }

    /**
     * 更新运动逻辑。
     * 运行时会被动态替换
     * @param target:MovieClip 要移动的目标对象。
     */
    public function updateMovement(target:MovieClip):Void {
        
    }

    /**
     * 静态方法构建实例。
     * @param _speedX:Number 子弹的 X 轴速度。
     * @param _speedY:Number 子弹的 Y 轴速度。
     * @param _zyRatio:Number ZY 比例，用于计算 Z 轴坐标。
     * @param _zOffset:Number Z 仿射偏移（可选，undefined 按 0 处理）。
     * @return LinearBulletMovement 实例。
     */
    public static function create(_speedX:Number, _speedY:Number, _zyRatio:Number, _zOffset:Number):LinearBulletMovement {
        // 利用类型转换特性进行智能判断
        /*
        var isBasicCase:Boolean = 
            !isFinite(_speedX + _speedY) &&  // 捕获 NaN/undefined/null 等非有效数值
            (_speedX == null) &&             // 显式排除 0 值
            (_speedY == null);               // 显式排除 0 值

        _root.发布消息(isBasicCase)
        
        return isBasicCase ? LinearBulletMovement.BASIC : new LinearBulletMovement(
            _speedX, _speedY, _zyRatio
        );
        */

        return new LinearBulletMovement(
            _speedX, _speedY, _zyRatio, _zOffset
        );
    }
}
