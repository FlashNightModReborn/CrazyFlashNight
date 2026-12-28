import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding;

/**
 * 武器形态反馈。控制器决定生效点，这里只投影已生效的状态。
 * 当前仅支持主长枪。每次安装有独立标识，重发快照不产生新的切换序号。
 */
class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.WeaponFormIntent {
    private static var nextBinding:Number = 0;
    private static var forms:Object = {
        dual870:{scatter:"霰弹", slug:"独头"},
        xl2:{pulse:"慢光", ray:"死光"},
        g1111:{rifle:"步枪", rocket:"导弹"}
    };

    public static function bind(ref:Object, family:String, mode:String):Void {
        var actor:MovieClip = ref.自机;
        var item:Object = actor.长枪;
        if (actor == null || item == null || ref.装备类型 != "长枪" || !forms.hasOwnProperty(family)
                || !forms[family].hasOwnProperty(mode)) return;
        var binding:Object = ref.gunBinding;
        if (binding != null && !GunLifecycleBinding.isLive(binding)) return;
        if (ref.inputItem != null && ref.inputItem !== item) return;
        var old:Object = actor.__weaponForm;
        if (old != null) release(old);
        var state:Object = {ref:ref, item:item, binding:binding, version:actor.version, family:family,
            display:{label:forms[family][mode], id:++nextBinding, seq:0}, mode:mode};
        actor.__weaponForm = state;
        _global.ASSetPropFlags(actor, ["__weaponForm"], 1, false);
        if (binding != null) binding.weaponForm = state;
        else ref.生命周期函数列表.push({动作:release, 额外参数:state});
    }

    /** 首次装备、过图、重新持枪只读快照。绝不回写 item.value。 */
    public static function current(actor:Object):Object {
        var state:Object = actor.__weaponForm;
        if (state == null || actor.攻击模式 != "长枪" || !(actor.hp > 0)
                || actor.长枪 !== state.item || actor.version !== state.version
                || _root.控制目标 !== actor._name || _root.gameworld[_root.控制目标] !== actor
                || (state.binding != null && !GunLifecycleBinding.isLive(state.binding))) return null;
        return state.display;
    }

    public static function commit(ref:Object, mode:String):Void {
        var actor:MovieClip = ref.自机;
        var state:Object = actor.__weaponForm;
        if (state == null || state.ref !== ref || state.binding !== ref.gunBinding || state.mode == mode
                || !forms[state.family].hasOwnProperty(mode) || actor.长枪 !== state.item
                || actor.version !== state.version || (state.binding != null && !GunLifecycleBinding.isLive(state.binding))) return;
        var old:Object = state.display;
        state.mode = mode;
        state.display = {label:forms[state.family][mode], id:old.id, seq:old.seq + 1};
        if (current(actor) == null || _root.暂停 === true || _root.gameworld.__combatAdmitted === false) return;
        // 冷路径隔离绘制故障，切换已由武器完成。
        try { show(state); }
        catch (drawError) { hide(state); }
    }

    public static function unbind(ref:Object):Void {
        var state:Object = ref.自机.__weaponForm;
        if (state != null && state.ref === ref) release(state);
    }

    public static function release(state:Object):Void {
        if (state == null) return;
        hide(state);
        var actor:MovieClip = state.ref.自机;
        if (actor.__weaponForm === state) delete actor.__weaponForm;
        if (state.binding != null && state.binding.weaponForm === state) delete state.binding.weaponForm;
    }

    private static function hide(state:Object):Void {
        var chip:MovieClip = state.chip;
        if (chip == null) return;
        delete state.chip;
        if (chip.ownerState !== state) return;
        delete chip.onEnterFrame;
        delete chip.ownerState;
        chip.removeMovieClip();
    }

    private static function rect(g:MovieClip, x:Number, y:Number, w:Number, h:Number, color:Number):Void {
        g.beginFill(color, 100);
        g.moveTo(x,y); g.lineTo(x+w,y); g.lineTo(x+w,y+h); g.lineTo(x,y+h); g.lineTo(x,y);
        g.endFill();
    }

    private static function show(state:Object):Void {
        var chip:MovieClip = state.chip;
        if (chip == null || chip.ownerState !== state) {
            // 与人物碰撞层和装扮分离，转身不镜像文字。
            chip = _root.createEmptyMovieClip("__weaponFormCue" + state.display.id, _root.getNextHighestDepth());
            if (!chip) return;
            state.chip = chip;
            chip.ownerState = state;
            chip.createTextField("caption", 1, -9, -11, 37, 23);
            chip.caption.selectable = false;
            chip.caption.embedFonts = false;
            chip.caption.setNewTextFormat(new TextFormat("微软雅黑", 13, 0xFAFCFF, true, false, false, null, null, "center"));
            chip.onEnterFrame = function():Void {
                org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.WeaponFormIntent.place(this);
            };
        }
        var mode:String = state.mode;
        var ink:Number = mode == "slug" || mode == "rocket" || mode == "ray" ? 0xFFBD52 : 0x64EAF7;
        chip.clear();
        chip.lineStyle(1, ink, 90);
        chip.beginFill(0x10171D, 93);
        chip.moveTo(-30,-10); chip.lineTo(30,-10); chip.lineTo(26,10); chip.lineTo(-34,10); chip.lineTo(-30,-10);
        chip.endFill();
        chip.lineStyle();
        if (mode == "scatter") {
            rect(chip,-25,-5,4,4,ink); rect(chip,-25,2,4,4,ink); rect(chip,-18,-2,4,4,ink);
        } else if (mode == "slug") {
            rect(chip,-24,-4,7,9,ink);
        } else if (mode == "ray" || mode == "pulse") {
            if (mode == "ray") rect(chip,-26,-1,14,3,ink);
            else for (var i:Number=0;i<3;i++) rect(chip,-26+5*i,-2,3,5,ink);
        } else {
            rect(chip,-26,-2,9,5,ink);
            if (mode == "rocket") rect(chip,-27,-5,3,11,ink);
            chip.beginFill(ink,100);
            chip.moveTo(-17,-3); chip.lineTo(-12,0); chip.lineTo(-17,4); chip.endFill();
        }
        chip.caption.text = state.display.label;
        chip.started = _root.server.gameFrame;
        place(chip);
    }

    public static function place(chip:MovieClip):Void {
        var state:Object = chip.ownerState;
        if (state == null) return;
        var actor:MovieClip = state.ref.自机;
        var age:Number = _root.server.gameFrame - chip.started;
        if (actor.__weaponForm !== state || current(actor) == null || !(age >= 0 && age < 24)) {
            hide(state);
            return;
        }
        var anchor:Number = Number(actor.icY);
        if (!(anchor < -10)) anchor = -Math.max(75, Number(actor.area._height) || 0);
        var pt:Object = {x:0, y:anchor - 20};
        actor.localToGlobal(pt);
        _root.globalToLocal(pt);
        chip._x = Math.round(Math.max(35, Math.min(989, pt.x)));
        chip._y = Math.round(Math.max(17, pt.y - age * 0.35));
        chip._alpha = age < 16 ? 100 : (24 - age) * 12.5;
    }
}
