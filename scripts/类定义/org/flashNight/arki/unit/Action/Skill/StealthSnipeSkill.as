import org.flashNight.arki.component.Buff.*;
import org.flashNight.arki.component.Buff.Component.*;

/**
 * 狙击步枪 / 反器材武器通用潜行战术战技（池 B 非连乘暴击）。
 *
 * 四项硬契约：
 * 1. 显式冷却（12s）与 MP（35）消耗驱动，而非仅靠距离消音白嫖；
 * 2. 开火发射瞬间立即破隐，防止靠弹道飞行窗口连射多发吃加成；
 * 3. 仅单弹丸（split <= 1）享受战术暴击，多弹丸/联弹仅破隐不享加成；
 * 4. 仅限玩家侧（是否为敌人 !== true）且双持/切枪按实际开火槽位判消音策略，
 *    倍率归入池 B（基础 1.8x，长枪配消音升级 2.2x），与满血暴击/酒水通过
 *    CritResolver.composeTacticalCrit 取 max()，绝不连乘。
 */
class org.flashNight.arki.unit.Action.Skill.StealthSnipeSkill extends MetaBuff {

    public static var NAME:String = "潜行瞄准";
    public static var BUFF_ID:String = "潜行瞄准";
    public static var BASE_MULT:Number = 1.8;
    public static var SILENCED_MULT:Number = 2.2;
    public static var BASE_DURATION_FRAMES:Number = 180;
    public static var SILENCED_DURATION_FRAMES:Number = 240;

    private var _owner:Object;
    private var _timer:TimeLimitComponent;
    private var _consumed:Boolean;

    public function StealthSnipeSkill(owner:Object, durationFrames:Number, silenced:Boolean) {
        super([], [], 0);
        this._owner = owner;
        this._consumed = false;
        this._timer = new TimeLimitComponent(durationFrames);
        this.addComponent(this._timer);
        this.hudInfo = {
            icon: "buff_stealth_aim",
            name: silenced ? "潜行瞄准·消音" : NAME,
            description: silenced
                ? "下次单发消音射击触发2.2倍战术暴击（与满血暴击取大）；开火立即破隐。"
                : "下次单发长枪射击触发1.8倍战术暴击（与满血暴击取大）；开火立即破隐。",
            polarity: "benefit"
        };
        if (owner != null) {
            owner.__stealthSnipeBuff = this;
        }
    }

    public static function install(root:Object):Void {
        if (root == null) return;
        if (root.主动战技函数 == undefined) root.主动战技函数 = {};
        if (root.主动战技函数.长枪 == undefined) root.主动战技函数.长枪 = {};
        root.主动战技函数.长枪.潜行瞄准 = {
            初始化: null,
            释放许可判定: function(u:MovieClip):Boolean {
                return StealthSnipeSkill.canRelease(u);
            },
            释放: function(u:MovieClip):Boolean {
                return StealthSnipeSkill.release(u);
            }
        };
    }

    public static function canRelease(u:Object):Boolean {
        if (u == null || !(u.hp > 0) || u.是否为敌人 === true) return false;
        if (u.倒地 || u.浮空 || u.换弹中) return false;
        if (u.攻击模式 != "长枪") return false;
        if (isActive(u)) return false;
        return true;
    }

    public static function isActive(u:Object):Boolean {
        if (u == null) return false;
        var current:Object = u.__stealthSnipeBuff;
        return current != null
            && typeof current.isLive == "function"
            && current.isLive() === true;
    }

    public static function release(u:Object):Boolean {
        if (!canRelease(u)) return false;
        clear(u);

        var silenced:Boolean = (u.长枪消音策略 != null);
        var duration:Number = silenced ? SILENCED_DURATION_FRAMES : BASE_DURATION_FRAMES;
        var buff:StealthSnipeSkill = new StealthSnipeSkill(u, duration, silenced);

        var manager:Object = u.buffManager;
        if (manager != null && typeof manager.addBuffImmediate == "function") {
            if (manager.addBuffImmediate(buff, BUFF_ID) == null) {
                buff.destroy();
                if (u.__stealthSnipeBuff === buff) u.__stealthSnipeBuff = null;
                return false;
            }
        }

        if (typeof _root.发布消息 == "function" && u._name != undefined && u._name === _root.控制目标) {
            _root.发布消息(silenced ? "进入潜行瞄准（消音强化 2.2x）" : "进入潜行瞄准（1.8x）");
        }
        return true;
    }

    public static function clear(u:Object):Void {
        if (u == null) return;
        var existing:Object = u.__stealthSnipeBuff;
        u.__stealthSnipeBuff = null;
        var manager:Object = u.buffManager;
        if (manager != null) {
            if (existing != null && typeof manager.removeBuffIfCurrent == "function") {
                manager.removeBuffIfCurrent(BUFF_ID, existing);
            } else if (typeof manager.removeBuff == "function") {
                manager.removeBuff(BUFF_ID);
            }
        }
        if (existing != null && typeof existing.destroy == "function" && !existing.isDestroyed()) {
            existing.destroy();
        }
    }

    public function isLive():Boolean {
        return !this._consumed
            && !this.isDestroyed()
            && (this._timer == null || this._timer.getRemaining() > 0);
    }

    /**
     * 在武器开火派发子弹前消费潜行状态。
     * 返回 true 表示本次写入了 __tacticalCritMult，调用方须在派发后还原可复用模板。
     */
    public function consumeOnShot(owner:Object, weaponType:String, bulletProps:Object):Boolean {
        if (!this.isLive() || owner == null || owner !== this._owner) {
            if (owner != null && owner.__stealthSnipeBuff === this) {
                owner.__stealthSnipeBuff = null;
            }
            return false;
        }

        // 开火瞬间立即破隐，禁止依靠飞行时间差连射多发吃战术倍率。
        this._consumed = true;
        owner.__stealthSnipeBuff = null;

        var manager:Object = owner.buffManager;
        if (manager != null) {
            if (typeof manager.removeBuffIfCurrent == "function") {
                manager.removeBuffIfCurrent(BUFF_ID, this);
            } else if (typeof manager.removeBuff == "function") {
                manager.removeBuff(BUFF_ID);
            }
        }
        if (this._timer != null && !this.isDestroyed()) {
            this._timer.setRemaining(0);
        }

        if (owner.是否为敌人 === true || bulletProps == null) {
            return false;
        }

        // 单弹丸粒度限制：霰弹/联弹等 split > 1 仅触发破隐，不获得加成。
        var splitCount:Number = Number(bulletProps.霰弹值);
        if (isFinite(splitCount) && splitCount > 1) {
            return false;
        }

        // 双持/切枪按实际开火槽位独立判定消音策略；副手无消音开火仅破隐且无加成。
        var isSilencedSlot:Boolean = (owner[weaponType + "消音策略"] != null);
        var mult:Number = 0;
        if (weaponType == "长枪") {
            mult = isSilencedSlot ? SILENCED_MULT : BASE_MULT;
        } else if ((weaponType == "手枪" || weaponType == "手枪2") && isSilencedSlot) {
            mult = BASE_MULT;
        }

        if (mult > 1) {
            bulletProps.__tacticalCritMult = mult;
            return true;
        }
        return false;
    }

    public function update(deltaFrames:Number):StateInfo {
        if (this._consumed || this._owner == null || !(this._owner.hp > 0)) {
            if (this._timer != null) {
                this._timer.setRemaining(0);
            }
        }
        return super.update(deltaFrames);
    }

    public function destroy():Void {
        if (this._owner != null && this._owner.__stealthSnipeBuff === this) {
            this._owner.__stealthSnipeBuff = null;
        }
        this._owner = null;
        this._timer = null;
        super.destroy();
    }
}
