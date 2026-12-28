// 文件路径：org.flashNight.arki.bullet.BulletComponent.Movement.LinearBulletMovement.as

import org.flashNight.arki.bullet.BulletComponent.Movement.IMovement;

class org.flashNight.arki.bullet.BulletComponent.Movement.LinearBulletMovement implements IMovement {
    private var _speedX:Number;
    private var _speedY:Number;
    private var _zyRatio:Number;
    // Z 仿射偏移（2026-12-04 吞子弹修复）：updateWithFullMovement 每帧
    // Z轴坐标 = _y × ZY比例 + Z偏移。undefined 按 0 处理，旧弹道（纯比例）完全兼容。
    private var _zOffset:Number;
    private var _aimDepth:Object;
    private var _remaining:Number;
    private var _landAtCursor:Boolean;

    private static var BASIC:LinearBulletMovement = new LinearBulletMovement(null, null, null);

    /**
     * 构造函数，后续需要考虑是否应该设置成私有避免外部构造
     * @param speedX:Number 子弹的 X 轴速度。
     * @param speedY:Number 子弹的 Y 轴速度。
     * @param zyRatio:Number ZY 比例，用于计算 Z 轴坐标。
     * @param zOffset:Number Z 仿射偏移（可选）；锚定出生深度的锁定弹道传
     *                       Z偏移 = shootZ − ZY比例 × shootY，使子弹出生帧的 Z
     *                       恰等于发射者深度、飞行中深度在 [shootZ, 目标Z] 间线性推进，
     *                       消除纯比例式在枪口高度（_y ≠ 0）下的深度过冲撞墙。
     */
    public function LinearBulletMovement(speedX:Number, speedY:Number, zyRatio:Number, zOffset:Number) {
        this._speedX = speedX;
        this._speedY = speedY;
        this._zyRatio = zyRatio;
        this._zOffset = (zOffset == undefined) ? 0 : zOffset;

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

    /** 手动瞄准和机枪目镜的纵深快照。每个弹体单独计时。 */
    public function bindAimDepth(aim:Object, landAtCursor:Boolean):Void {
        this._aimDepth=aim;
        this._remaining=aim.frames;
        this._landAtCursor=landAtCursor && aim.ground;
        this.updateMovement=this.updateWithAimDepth;
    }

    private function updateWithAimDepth(target:MovieClip):Void {
        var aim:Object=this._aimDepth;
        // 补弹复位后，父弹的地图探测从枪口重新起算。点地倒计时仍是整组硬终点。
        if (!this._landAtCursor && target.chainGroup != null && target.chainGroup.verticalGun
                && target._x == target.shootX && target._y == target.shootY) this._remaining=aim.frames;
        this._remaining-=1;
        if (this._remaining<=0 && this._landAtCursor) {
            // AVM1 会把坐标量化到缇。点地的到达事实属于这发弹，不能由读回的 Y 与 Z 反推。
            #include "../macros/STATE_AIM_LANDED.as"
            target._x=aim.x;
            target._y=aim.z;
            target.Z轴坐标=aim.z;
            target.stateFlags |= STATE_AIM_LANDED;
            return;
        }
        target._x+=this._speedX;
        target._y+=this._speedY;
        // 过准星后沿该纵深继续飞行，不把深度误差外推到后续穿透目标。
        target.Z轴坐标=this._remaining>0 ? aim.z-this._remaining*aim.step : aim.z;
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
     * @param speedX:Number 子弹的 X 轴速度。
     * @param speedY:Number 子弹的 Y 轴速度。
     * @param zyRatio:Number ZY 比例，用于计算 Z 轴坐标。
     * @param zOffset:Number Z 仿射偏移（可选，undefined 按 0 处理）。
     * @param aimDepth:Object 本次手动射击的纵深快照，可省略。
     * @return LinearBulletMovement 实例。
     */
    public static function create(speedX:Number, speedY:Number, zyRatio:Number, zOffset:Number, aimDepth:Object):LinearBulletMovement {
        var movement:LinearBulletMovement=new LinearBulletMovement(speedX,speedY,zyRatio,zOffset);
        if (aimDepth!=null) movement.bindAimDepth(aimDepth,true);
        return movement;
    }
}
