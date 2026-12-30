import org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager;
import org.flashNight.arki.unit.UnitComponent.Dressup.SkinReadyClass;

/**
 * DressupReferenceManager Test Suite
 *
 * 通过 mock 验证 attach/refreshAll/doConfig 的纯逻辑路径，覆盖：
 * - 巨拳模式排除
 * - refNameAliases 数字后缀解析
 * - 女性 fallback 路径
 * - 同步 publish 条件触发
 * - deferred 路径 initObject 注入（含 fallback 路径）
 * - attach 数字后缀 regKey/actualRefName 生成
 * - attach 失效 MC regKey 复用
 * - unit.man 整体替换时活动分支接管规范引用，同分支真实并存仍溢出
 * - refreshAll 标记设置/清除 + 组级事件
 * - refreshAll 边遍历边删除 dead entry 同时执行 live entry
 *
 * Usage: DressupReferenceManagerTest.runAll();
 */
class org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManagerTest {

    private static var testCount:Number = 0;
    private static var passedTests:Number = 0;
    private static var failedTests:Number = 0;

    // ====================================================================
    // 断言 helpers
    // ====================================================================

    private static function assertTrue(name:String, cond:Boolean):Void {
        testCount++;
        if (cond) {
            passedTests++;
            trace("  [PASS] " + name);
        } else {
            failedTests++;
            trace("  [FAIL] " + name);
        }
    }

    private static function assertEquals(name:String, expected, actual):Void {
        testCount++;
        if (expected === actual) {
            passedTests++;
            trace("  [PASS] " + name + " (= " + actual + ")");
        } else {
            failedTests++;
            trace("  [FAIL] " + name + " expected=" + expected + " actual=" + actual);
        }
    }

    private static function assertNull(name:String, value):Void {
        testCount++;
        if (value === null || value === undefined) {
            passedTests++;
            trace("  [PASS] " + name + " (null)");
        } else {
            failedTests++;
            trace("  [FAIL] " + name + " expected null actual=" + value);
        }
    }

    private static function assertNotNull(name:String, value):Void {
        testCount++;
        if (value !== null && value !== undefined) {
            passedTests++;
            trace("  [PASS] " + name);
        } else {
            failedTests++;
            trace("  [FAIL] " + name + " value is null/undefined");
        }
    }

    // ====================================================================
    // Mock builders
    // ====================================================================

    private static function makeMockUnit(空手动作类型:String, 性别:String) {
        var unit = {};
        unit.空手动作类型 = (空手动作类型 != null) ? 空手动作类型 : "正常";
        unit.性别 = (性别 != null) ? 性别 : "男";
        unit.syncRefs = {};
        unit.publishLog = [];
        unit.dispatcher = {};
        unit.dispatcher.publish = function(key, u) {
            u.publishLog.push({key: key, unit: u});
        };
        return unit;
    }

    private static function makeMockMC() {
        var mc = {};
        mc.基本款 = { _name: "基本款" };
        mc.attachLog = [];
        mc.failLinkages = {};
        mc.attachMovie = function(linkage, instanceName, depth, initObject) {
            this.attachLog.push({
                linkage: linkage,
                instanceName: instanceName,
                depth: depth,
                initObject: initObject
            });
            if (this.failLinkages[linkage]) return undefined;
            var skin = { _parent: this, _name: instanceName, linkage: linkage };
            skin.removeMovieClip = function():Void { delete this._parent[this._name]; };
            if (initObject) {
                for (var k:String in initObject) skin[k] = initObject[k];
            }
            this[instanceName] = skin;
            return skin;
        };
        return mc;
    }

    // 让 attach() 内 movieClip._parent._parent._parent 能拿到 unit
    private static function wireParentChain(mc, unit):Void {
        mc._parent = { _parent: { _parent: unit } };
    }

    // holder → man → unit；同时满足 attach 的三级父链与活动 unit.man 判定。
    private static function wireManParentChain(mc, man, unit):Void {
        mc._parent = { _parent: man };
        man._parent = unit;
    }

    // ====================================================================
    // Tests
    // ====================================================================

    private static function test_doConfig_巨拳模式排除右下臂():Void {
        trace("--- doConfig: 巨拳模式排除右下臂 ---");
        var unit = makeMockUnit("巨拳", "男");
        var mc = makeMockMC();
        var result = DressupReferenceManager.doConfig(mc, "右下臂_装扮素材", "装扮", "右下臂_引用", unit);
        assertNull("巨拳模式右下臂_引用 doConfig 返回 null", result);
        assertEquals("attachMovie 未被调用", 0, mc.attachLog.length);
        assertEquals("publish 未触发", 0, unit.publishLog.length);
    }

    private static function test_doConfig_单臂巨拳不排除左下臂():Void {
        trace("--- doConfig: 单臂巨拳不排除左下臂 ---");
        var unit = makeMockUnit("单臂巨拳", "男");
        var mc = makeMockMC();
        var result = DressupReferenceManager.doConfig(mc, "左下臂_装扮素材", "装扮", "左下臂_引用", unit);
        assertNotNull("单臂巨拳左下臂_引用 doConfig 返回非 null", result);
        assertEquals("attachMovie 被调用 1 次", 1, mc.attachLog.length);
    }

    private static function test_doConfig_splitFistDressup_双侧分件覆盖手与下臂():Void {
        trace("--- doConfig: splitFistDressup 双侧分件覆盖手与下臂 ---");
        var unit = makeMockUnit("巨拳", "女");
        unit.手部装备数据 = {
            data: {
                dressup: "男变装-硬化巨拳",
                splitFistDressup: {
                    right: "男变装-硬化巨拳分件",
                    left: "男变装-硬化巨拳分件"
                }
            }
        };
        var pairs:Array = [
            {ref: "右手_引用", orig: "男变装-硬化巨拳右手", expect: "男变装-硬化巨拳分件右手"},
            {ref: "右下臂_引用", orig: "女变装-测试上装右下臂", expect: "男变装-硬化巨拳分件右下臂"},
            {ref: "左手_引用", orig: "男变装-硬化巨拳左手", expect: "男变装-硬化巨拳分件左手"},
            {ref: "左下臂_引用", orig: "女变装-测试上装左下臂", expect: "男变装-硬化巨拳分件左下臂"},
            {ref: "上臂_引用", orig: "女变装-测试上装上臂", expect: "女变装-测试上装上臂"}
        ];
        for (var i:Number = 0; i < pairs.length; i++) {
            var p:Object = pairs[i];
            var mc = makeMockMC();
            var skin = DressupReferenceManager.doConfig(mc, p.orig, "装扮", p.ref, unit);
            assertNotNull("双侧分件 " + p.ref + " 正常挂载", skin);
            assertEquals("双侧分件 " + p.ref + " linkage 正确", p.expect, skin.linkage);
            assertTrue("双侧分件 " + p.ref + " 隐藏基本款", !mc.基本款._visible);
            assertTrue("双侧分件 " + p.ref + " 引用指向新皮肤", unit[p.ref] === skin);
        }
    }

    private static function test_doConfig_splitFistDressup_单侧分件兼容单臂巨拳():Void {
        trace("--- doConfig: splitFistDressup 单侧分件兼容单臂巨拳 ---");
        var unit = makeMockUnit("单臂巨拳", "女");
        unit.手部装备数据 = {
            data: {
                dressup: "男变装-改造人巨拳",
                splitFistDressup: { right: "男变装-改造人巨拳分件" }
            }
        };
        var mcRH = makeMockMC();
        var sRH = DressupReferenceManager.doConfig(mcRH, "男变装-改造人巨拳右手", "装扮", "右手_引用", unit);
        assertEquals("单侧分件右手覆写", "男变装-改造人巨拳分件右手", sRH.linkage);

        var mcRA = makeMockMC();
        var sRA = DressupReferenceManager.doConfig(mcRA, "女变装-测试上装右下臂", "装扮", "右下臂_引用", unit);
        assertEquals("单侧分件右下臂覆写", "男变装-改造人巨拳分件右下臂", sRA.linkage);

        var mcLH = makeMockMC();
        var sLH = DressupReferenceManager.doConfig(mcLH, "男变装-改造人巨拳左手", "装扮", "左手_引用", unit);
        assertEquals("单侧分件左手保留原配置", "男变装-改造人巨拳左手", sLH.linkage);

        var mcLA = makeMockMC();
        var sLA = DressupReferenceManager.doConfig(mcLA, "女变装-测试上装左下臂", "装扮", "左下臂_引用", unit);
        assertEquals("单侧分件单臂巨拳左下臂保留衣袖", "女变装-测试上装左下臂", sLA.linkage);

        // 双臂巨拳若只声明右侧分件，未声明的左下臂仍回退排除规则
        unit.空手动作类型 = "巨拳";
        var mcLA2 = makeMockMC();
        var sLA2 = DressupReferenceManager.doConfig(mcLA2, "女变装-测试上装左下臂", "装扮", "左下臂_引用", unit);
        assertNull("双臂巨拳未声明左侧分件时左下臂仍被排除", sLA2);
    }

    private static function test_refreshAll_splitFistDressup_原地切换与卸装恢复():Void {
        trace("--- refreshAll: splitFistDressup 原地切换与卸装恢复 ---");
        var unit = makeMockUnit("巨拳", "女");
        unit.手部装备数据 = {
            data: {
                dressup: "男变装-硬化巨拳",
                splitFistDressup: {
                    right: "男变装-硬化巨拳分件",
                    left: "男变装-硬化巨拳分件"
                }
            }
        };
        unit.右手 = "男变装-硬化巨拳右手";
        unit.左手 = "男变装-硬化巨拳左手";
        unit.右下臂 = null;
        unit.左下臂 = null;

        var mcRH = makeMockMC(); wireParentChain(mcRH, unit);
        var mcRA = makeMockMC(); wireParentChain(mcRA, unit);
        var mcLH = makeMockMC(); wireParentChain(mcLH, unit);
        var mcLA = makeMockMC(); wireParentChain(mcLA, unit);

        DressupReferenceManager.attach(mcRH, unit.右手, "装扮", "右手_引用");
        DressupReferenceManager.attach(mcRA, unit.右下臂, "装扮", "右下臂_引用");
        DressupReferenceManager.attach(mcLH, unit.左手, "装扮", "左手_引用");
        DressupReferenceManager.attach(mcLA, unit.左下臂, "装扮", "左下臂_引用");
        assertEquals("初始挂载分件右手", "男变装-硬化巨拳分件右手", unit.右手_引用.linkage);
        assertEquals("初始挂载分件右下臂", "男变装-硬化巨拳分件右下臂", unit.右下臂_引用.linkage);
        assertEquals("初始挂载分件左下臂", "男变装-硬化巨拳分件左下臂", unit.左下臂_引用.linkage);

        // 1. 原地换普通拳套（小型拳套）：下臂应恢复女性裸臂，不残留分件下臂
        unit.空手动作类型 = "拳击";
        unit.手部装备数据 = { data: { dressup: "男变装-小型拳套" } };
        unit.右手 = "男变装-小型拳套右手";
        unit.左手 = "男变装-小型拳套左手";
        DressupReferenceManager.refreshAll(unit);
        assertEquals("换普通拳套后右手切换", "男变装-小型拳套右手", unit.右手_引用.linkage);
        assertEquals("换普通拳套后右下臂恢复女性裸臂", "女变装-裸体右下臂", unit.右下臂_引用.linkage);
        assertEquals("换普通拳套后左下臂恢复女性裸臂", "女变装-裸体左下臂", unit.左下臂_引用.linkage);

        // 2. 原地卸装手部装备（手部装备数据为 null）
        unit.空手动作类型 = null;
        unit.手部装备数据 = null;
        unit.右手 = null;
        unit.左手 = null;
        DressupReferenceManager.refreshAll(unit);
        assertEquals("卸装后右手恢复女性裸手", "女变装-裸体右手", unit.右手_引用.linkage);
        assertEquals("卸装后左手恢复女性裸手", "女变装-裸体左手", unit.左手_引用.linkage);

        // 3. 原地换回硬化巨拳（同时切换男性长袖场景）
        unit.性别 = "男";
        unit.空手动作类型 = "巨拳";
        unit.右下臂 = "男变装-防爆右下臂";
        unit.左下臂 = "男变装-防爆左下臂";
        unit.手部装备数据 = {
            data: {
                dressup: "男变装-硬化巨拳",
                splitFistDressup: {
                    right: "男变装-硬化巨拳分件",
                    left: "男变装-硬化巨拳分件"
                }
            }
        };
        unit.右手 = "男变装-硬化巨拳右手";
        unit.左手 = "男变装-硬化巨拳左手";
        DressupReferenceManager.refreshAll(unit);
        assertEquals("换回分件右手", "男变装-硬化巨拳分件右手", unit.右手_引用.linkage);
        assertEquals("换回分件右下臂覆盖长袖", "男变装-硬化巨拳分件右下臂", unit.右下臂_引用.linkage);
        assertEquals("换回分件左下臂覆盖长袖", "男变装-硬化巨拳分件左下臂", unit.左下臂_引用.linkage);

        // 4. 男性长袖下再换回普通拳套：应恢复男性长袖
        unit.空手动作类型 = "拳击";
        unit.手部装备数据 = { data: { dressup: "男变装-小型拳套" } };
        unit.右手 = "男变装-小型拳套右手";
        unit.左手 = "男变装-小型拳套左手";
        DressupReferenceManager.refreshAll(unit);
        assertEquals("男性换回普通拳套恢复右下臂衣袖", "男变装-防爆右下臂", unit.右下臂_引用.linkage);
        assertEquals("男性换回普通拳套恢复左下臂衣袖", "男变装-防爆左下臂", unit.左下臂_引用.linkage);
    }

    private static function test_refreshAll_巨拳下臂冷热切换(sex:String):Void {
        var actor:MovieClip = _root.createEmptyMovieClip("dressupFistTransition", _root.getNextHighestDepth());
        actor.性别 = sex;
        actor.空手动作类型 = "拳击";
        actor.右下臂 = "TestProbeSkin";
        actor.syncRefs = {};
        actor.events = [];
        actor.dispatcher = {publish: function(key, u) { u.events.push(key); }};
        var man:MovieClip = actor.createEmptyMovieClip("man", 1);
        var outer:MovieClip = man.createEmptyMovieClip("arms", 1);
        var warm:MovieClip = outer.createEmptyMovieClip("warm", 1);
        warm.createEmptyMovieClip("基本款", 8);
        var sleeve:MovieClip = DressupReferenceManager.attach(warm, actor.右下臂, "装扮", "右下臂_引用");
        var entry:Object = actor.dressupRegistry["右下臂_引用@装扮"];
        var owner:Object = entry.owner;
        var identity:Object = entry.identity;
        var version:Number = actor.dressupPlacementVersion;
        assertTrue(sex + " 普通拳套穿上真实衣袖", sleeve._parent === warm && identity != undefined
            && sleeve.__dressupPlacementIdentity === identity);

        actor.空手动作类型 = "单臂巨拳";
        actor.syncRefs["右下臂_引用"] = actor.syncRefs["右下臂_引用:ready"] = true;
        actor.syncRefs["右下臂_引用#1"] = actor.syncRefs["右下臂_引用#1:ready"] = true;
        actor.syncRefs["dressup:refreshed"] = true;
        var cold:MovieClip = outer.createEmptyMovieClip("cold", 2);
        cold.createEmptyMovieClip("基本款", 8);
        assertNull(sex + " 巨拳首次挂同部位返回空",
            DressupReferenceManager.attach(cold, actor.右下臂, "装扮", "右下臂_引用"));
        var overflow:Object = actor.dressupRegistry["右下臂_引用#1@装扮"];
        assertTrue(sex + " 冷建不创建皮肤身份或递增版本", overflow.identity == undefined
            && actor.dressupPlacementVersion == version);
        DressupReferenceManager.refreshAll(actor);
        assertTrue(sex + " 原地排除移除旧衣袖并撤销身份", !warm.装扮 && entry.identity == undefined);
        assertTrue(sex + " 热切与冷建基本款可见性一致", warm.基本款._visible == (sex != "女")
            && cold.基本款._visible == (sex != "女"));
        assertTrue(sex + " 规范与 #1 各指向自己的基本款", actor.右下臂_引用 === warm.基本款
            && actor["右下臂_引用#1"] === cold.基本款);
        assertTrue(sex + " 保留挂点登记和 owner", actor.dressupRegistry["右下臂_引用@装扮"] === entry
            && warm.__dressupOwner_装扮 === owner && entry.owner === owner);
        assertEquals(sex + " 只为原有衣袖撤销一次版本", version + 1, actor.dressupPlacementVersion);
        DressupReferenceManager.refreshAll(actor);
        assertEquals(sex + " 重复排除不再递增版本", version + 1, actor.dressupPlacementVersion);
        assertEquals(sex + " 每次排除刷新仅发一个组事件", "dressup:refreshed,dressup:refreshed", actor.events.join(","));

        actor.空手动作类型 = "拳击";
        actor.syncRefs = {};
        DressupReferenceManager.refreshAll(actor);
        assertTrue(sex + " 换回拳击两条原登记都重挂", warm.装扮._parent === warm && cold.装扮._parent === cold
            && actor.右下臂_引用 === warm.装扮 && actor["右下臂_引用#1"] === cold.装扮);
        assertTrue(sex + " 重挂建立新身份并隐藏基本款", entry.identity != undefined && entry.identity !== identity
            && warm.装扮.__dressupPlacementIdentity === entry.identity && !warm.基本款._visible && !cold.基本款._visible);
        actor.removeMovieClip();
    }

    private static function test_refreshAll_巨拳不删除异主同名皮肤():Void {
        var unit = makeMockUnit("拳击", "男");
        var mc = makeMockMC();
        wireParentChain(mc, unit);
        delete mc.基本款;
        DressupReferenceManager.attach(mc, null, "装扮", "左下臂_引用");
        var version:Number = unit.dressupPlacementVersion;
        var other = makeMockMC();
        mc.装扮 = other.attachMovie("异主衣袖", "装扮", 1);
        unit.空手动作类型 = "巨拳";
        DressupReferenceManager.refreshAll(unit);
        assertTrue("双臂巨拳排除左侧时保护异主同名皮肤", other.装扮 != undefined && other.装扮._parent === other);
        assertTrue("无基本款的排除挂点回退本身", unit.左下臂_引用 === mc);
        assertTrue("无自有皮肤仍撤销上一轮基本款登记身份", unit.dressupRegistry["左下臂_引用@装扮"].identity == undefined
            && unit.dressupPlacementVersion == version + 1);
    }

    private static function test_doConfig_refNameAliases_小腿1解析为小腿():Void {
        trace("--- doConfig: refNameAliases 小腿1_引用 → 小腿_引用 base ---");
        // 巨拳排除规则只对 baseRefName 检查；小腿1_引用 不应被巨拳排除
        // 同时 femaleFallbacks 用 base 名（小腿_引用 → 女变装-裸体小腿）
        var unit = makeMockUnit("正常", "女");
        var mc = makeMockMC();
        mc.failLinkages["primary_skin"] = true;  // 让主 attach 失败，触发女性 fallback
        var result = DressupReferenceManager.doConfig(mc, "primary_skin", "装扮", "小腿1_引用", unit);
        assertNotNull("fallback 路径返回非 null", result);
        // 检查第二次 attachMovie 用的是 baseRefName(小腿_引用) 对应的 fallback
        assertEquals("第二次 attach 用 base 名映射的 fallback", "女变装-裸体小腿", mc.attachLog[1].linkage);
    }

    private static function test_doConfig_女性fallback触发():Void {
        trace("--- doConfig: 女性 fallback 路径 ---");
        var unit = makeMockUnit("正常", "女");
        var mc = makeMockMC();
        mc.failLinkages["primary_skin"] = true;
        var result = DressupReferenceManager.doConfig(mc, "primary_skin", "装扮", "身体_引用", unit);
        assertEquals("attachMovie 被调用 2 次（主 + fallback）", 2, mc.attachLog.length);
        assertEquals("第一次 attach 是 primary_skin", "primary_skin", mc.attachLog[0].linkage);
        assertEquals("第二次 attach 是女变装-裸体身体", "女变装-裸体身体", mc.attachLog[1].linkage);
        assertEquals("unit.身体_引用 指向 fallback skin", "装扮", unit.身体_引用._name);
    }

    private static function test_doConfig_男性无fallback():Void {
        trace("--- doConfig: 男性无 fallback，引用降级到基本款 ---");
        var unit = makeMockUnit("正常", "男");
        var mc = makeMockMC();
        mc.failLinkages["primary_skin"] = true;
        var result = DressupReferenceManager.doConfig(mc, "primary_skin", "装扮", "身体_引用", unit);
        assertEquals("attachMovie 仅调用 1 次（无 fallback）", 1, mc.attachLog.length);
        assertEquals("unit.身体_引用 降级到基本款", "基本款", unit.身体_引用._name);
    }

    private static function test_doConfig_脱装恢复基本款():Void {
        var unit = makeMockUnit("正常", "男");
        var refs:Array = ["身体_引用", "上臂_引用", "左下臂_引用", "右下臂_引用",
            "左手_引用", "右手_引用", "屁股_引用", "左大腿_引用", "右大腿_引用", "小腿1_引用", "脚_引用"];
        for (var i:Number = 0; i < refs.length; i++) {
            var mc = makeMockMC();
            DressupReferenceManager.doConfig(mc, "clothed", "装扮", refs[i], unit);
            assertEquals("穿装隐藏基本款 " + refs[i], false, mc.基本款._visible);
            DressupReferenceManager.doConfig(mc, null, "装扮", refs[i], unit);
            assertEquals("脱装恢复基本款 " + refs[i], true, mc.基本款._visible);
            assertEquals("脱装引用回到基础肢体 " + refs[i], mc.基本款, unit[refs[i]]);
            DressupReferenceManager.doConfig(mc, "clothed", "装扮", refs[i], unit);
            assertEquals("再穿装无双层肢体 " + refs[i], false, mc.基本款._visible);
        }
        unit = makeMockUnit("正常", "女");
        mc = makeMockMC();
        DressupReferenceManager.doConfig(mc, null, "装扮", "身体_引用", unit);
        assertEquals("女性 fallback 隐藏男性基本款", false, mc.基本款._visible);
        mc.failLinkages["女变装-裸体身体"] = true;
        DressupReferenceManager.doConfig(mc, null, "装扮", "身体_引用", unit);
        assertEquals("fallback 缺失时不丢失肢体", true, mc.基本款._visible);
    }

    private static function test_doConfig_同步publish条件触发():Void {
        trace("--- doConfig: 同步 publish 仅在 syncRefs 设置时触发 ---");
        var unit1 = makeMockUnit("正常", "男");
        var mc1 = makeMockMC();
        DressupReferenceManager.doConfig(mc1, "skin", "装扮", "身体_引用", unit1);
        assertEquals("syncRefs 未设置时 publish 不触发", 0, unit1.publishLog.length);

        var unit2 = makeMockUnit("正常", "男");
        var mc2 = makeMockMC();
        unit2.syncRefs["身体_引用"] = true;
        DressupReferenceManager.doConfig(mc2, "skin", "装扮", "身体_引用", unit2);
        assertEquals("syncRefs 设置时 publish 触发 1 次", 1, unit2.publishLog.length);
        assertEquals("publish key 正确", "身体_引用", unit2.publishLog[0].key);
    }

    private static function test_doConfig_deferred路径initObject注入():Void {
        trace("--- doConfig: deferred 路径正确注入 initObject ---");
        var unit = makeMockUnit("正常", "男");
        var mc = makeMockMC();
        unit.syncRefs["刀_引用:ready"] = true;
        DressupReferenceManager.doConfig(mc, "_test_dressup_skin_001", "装扮", "刀_引用", unit);

        assertEquals("attachMovie 被调用 1 次", 1, mc.attachLog.length);
        var initObj = mc.attachLog[0].initObject;
        assertNotNull("initObject 已注入", initObj);
        assertEquals("initObject.__publishKey 正确", "刀_引用:ready", initObj.__publishKey);
        assertTrue("initObject.__unit === unit", initObj.__unit === unit);
        // 清理（doConfig 内已 unregister，再保险一次）
        Object.registerClass("_test_dressup_skin_001", null);
    }

    private static function test_doConfig_deferred_fallback路径同样注入initObject():Void {
        trace("--- doConfig: deferred 路径下 fallback 也注入 initObject ---");
        var unit = makeMockUnit("正常", "女");
        var mc = makeMockMC();
        mc.failLinkages["_test_dressup_skin_002"] = true;  // 主路径失败
        unit.syncRefs["身体_引用:ready"] = true;
        DressupReferenceManager.doConfig(mc, "_test_dressup_skin_002", "装扮", "身体_引用", unit);

        assertEquals("attachMovie 被调用 2 次", 2, mc.attachLog.length);
        // 主路径 attach 也带 initObject（会被女性 fallback 覆盖）
        assertNotNull("主路径 initObject 已注入", mc.attachLog[0].initObject);
        // fallback 路径必须也带 initObject（这是 Plan B 易漏点）
        var fbInit = mc.attachLog[1].initObject;
        assertNotNull("fallback 路径 initObject 已注入", fbInit);
        assertEquals("fallback initObject.__publishKey 正确", "身体_引用:ready", fbInit.__publishKey);
        Object.registerClass("_test_dressup_skin_002", null);
        Object.registerClass("女变装-裸体身体", null);
    }

    private static function test_doConfig_未订阅deferred时不传initObject():Void {
        trace("--- doConfig: 未订阅 :ready 时 attachMovie 不带 initObject ---");
        var unit = makeMockUnit("正常", "男");
        var mc = makeMockMC();
        // 不设置 syncRefs[:ready]
        DressupReferenceManager.doConfig(mc, "skin", "装扮", "刀_引用", unit);
        assertEquals("attachMovie 被调用 1 次", 1, mc.attachLog.length);
        assertNull("initObject 未注入", mc.attachLog[0].initObject);
    }

    private static function test_doConfig_hairAbove互换发型面具深度():Void {
        trace("--- doConfig: hairAbove 逐件标记互换 发型/面具 attach 深度 ---");
        // 缺省（无标记）：发型=1、面具=2（面具压发型，历史顺序）
        var unitDefault = makeMockUnit("正常", "男");
        var mcDefault = makeMockMC();
        DressupReferenceManager.doConfig(mcDefault, "skin_hair", "装扮2", "发型_引用", unitDefault);
        DressupReferenceManager.doConfig(mcDefault, "skin_mask", "装扮3", "面具_引用", unitDefault);
        assertEquals("缺省时 发型_引用 depth=1", 1, mcDefault.attachLog[0].depth);
        assertEquals("缺省时 面具_引用 depth=2", 2, mcDefault.attachLog[1].depth);

        // 当前头部装备声明 hairAbove=true：互换为 面具=1、发型=2（发型压面具）
        var unitMarked = makeMockUnit("正常", "男");
        unitMarked.头部装备数据 = { hairAbove: true };
        var mcMarked = makeMockMC();
        DressupReferenceManager.doConfig(mcMarked, "skin_hair", "装扮2", "发型_引用", unitMarked);
        DressupReferenceManager.doConfig(mcMarked, "skin_mask", "装扮3", "面具_引用", unitMarked);
        assertEquals("hairAbove=true 时 发型_引用 depth=2", 2, mcMarked.attachLog[0].depth);
        assertEquals("hairAbove=true 时 面具_引用 depth=1", 1, mcMarked.attachLog[1].depth);

        // 标记不影响非头部引用（身体仍走默认 undefined 深度）
        DressupReferenceManager.doConfig(mcMarked, "skin_body", "装扮", "身体_引用", unitMarked);
        assertEquals("hairAbove=true 时 身体_引用 depth 仍为 undefined",
            undefined, mcMarked.attachLog[2].depth);
    }

    private static function test_attach_不同mc同refName_溢出命名空间():Void {
        trace("--- attach: 不同 mc 撞同 referenceName 时走 #N 溢出命名空间 ---");
        var unit = makeMockUnit("正常", "男");
        var mc1 = makeMockMC();
        wireParentChain(mc1, unit);
        DressupReferenceManager.attach(mc1, "skin", "装扮", "小腿_引用");

        var mc2 = makeMockMC();
        wireParentChain(mc2, unit);
        DressupReferenceManager.attach(mc2, "skin", "装扮", "小腿_引用");

        // 第一次：regKey = "小腿_引用@装扮"，actualRefName = "小腿_引用"
        // 第二次：regKey = "小腿_引用#1@装扮"，actualRefName = "小腿_引用#1"
        // # 后缀避开 刀1_引用/刀2_引用/刀3_引用（FLA 合法副手/刀鞘引用名）
        var entry1 = unit.dressupRegistry["小腿_引用@装扮"];
        var entry2 = unit.dressupRegistry["小腿_引用#1@装扮"];
        assertNotNull("第一次 entry 存在", entry1);
        assertNotNull("第二次 entry 存在（#1 溢出 regKey）", entry2);
        assertEquals("第一次 actualRefName = 小腿_引用", "小腿_引用", entry1.referenceName);
        assertEquals("第二次 actualRefName = 小腿_引用#1", "小腿_引用#1", entry2.referenceName);
        // baseReferenceName 始终是原始名
        assertEquals("第二次 baseReferenceName = 小腿_引用", "小腿_引用", entry2.baseReferenceName);
        // 不能去抢合法 FLA 引用名
        assertNull("没有生成 小腿1_引用@装扮（避免命名空间污染）",
            unit.dressupRegistry["小腿1_引用@装扮"]);
    }

    private static function test_attach_同mc重入_复用regKey():Void {
        trace("--- attach: 同 mc 二次 attach 复用 regKey（不溢出） ---");
        var unit = makeMockUnit("正常", "男");
        var mc = makeMockMC();
        wireParentChain(mc, unit);
        DressupReferenceManager.attach(mc, "skin", "装扮", "刀_引用");
        DressupReferenceManager.attach(mc, "skin", "装扮", "刀_引用");
        DressupReferenceManager.attach(mc, "skin", "装扮", "刀_引用");

        // 三次同 mc 调用应共用 regKey，registry 只有一条 刀_引用@装扮 entry
        assertNotNull("regKey 复用，刀_引用@装扮 entry 仍存在",
            unit.dressupRegistry["刀_引用@装扮"]);
        assertNull("没有生成 刀_引用#1@装扮", unit.dressupRegistry["刀_引用#1@装扮"]);
        assertNull("没有抢占 刀1_引用@装扮", unit.dressupRegistry["刀1_引用@装扮"]);
        assertNull("没有抢占 刀2_引用@装扮", unit.dressupRegistry["刀2_引用@装扮"]);
        assertEquals("entry.mc === 当前 mc", mc,
            unit.dressupRegistry["刀_引用@装扮"].mc);
    }

    private static function test_attach_失效MC复用regKey():Void {
        trace("--- attach: 旧 entry MC 失效时复用 regKey ---");
        var unit = makeMockUnit("正常", "男");
        var mc1 = makeMockMC();
        wireParentChain(mc1, unit);
        DressupReferenceManager.attach(mc1, "skin", "装扮", "刀_引用");
        // 模拟 mc1 被卸载：去掉 _parent
        unit.dressupRegistry["刀_引用@装扮"].mc._parent = null;

        var mc2 = makeMockMC();
        wireParentChain(mc2, unit);
        DressupReferenceManager.attach(mc2, "skin2", "装扮", "刀_引用");

        // 应当复用同一 regKey，没有数字后缀
        assertNotNull("regKey 复用，刀_引用@装扮 entry 仍存在", unit.dressupRegistry["刀_引用@装扮"]);
        assertNull("没有生成 刀1_引用@装扮", unit.dressupRegistry["刀1_引用@装扮"]);
        assertEquals("entry.mc 是新的 mc2", mc2, unit.dressupRegistry["刀_引用@装扮"].mc);
    }

    private static function test_attach_活动man接管旧分支规范引用():Void {
        trace("--- attach: 新活动 man 接管旧分支仍存活的规范引用 ---");
        var unit = makeMockUnit("正常", "男");
        var oldMan = {};
        var newMan = {};
        unit.man = oldMan;

        var oldMC = makeMockMC();
        wireManParentChain(oldMC, oldMan, unit);
        DressupReferenceManager.attach(oldMC, "old_skin", "装扮", "长枪_引用");
        var oldSkin = unit["长枪_引用"];

        // 模拟 Flash 换动作帧：unit.man 已指向新分支，但旧 holder 的 _parent
        // 在同一 load flush 中仍非 null，旧实现会把新视觉错误命名为 #1。
        unit.man = newMan;
        var newMC = makeMockMC();
        wireManParentChain(newMC, newMan, unit);
        DressupReferenceManager.attach(newMC, "new_skin", "装扮", "长枪_引用");

        var canonical = unit.dressupRegistry["长枪_引用@装扮"];
        assertNotNull("规范 regKey 仍存在", canonical);
        assertEquals("规范 regKey 已由新活动分支接管", newMC, canonical.mc);
        assertNull("未生成错误的 长枪_引用#1", unit.dressupRegistry["长枪_引用#1@装扮"]);
        assertTrue("unit.长枪_引用 已切到新皮肤", unit["长枪_引用"] !== oldSkin
            && unit["长枪_引用"]._parent === newMC);
        assertNotNull("旧 holder 即使尚未 detach 也能被识别为旧分支", oldMC._parent);
    }

    private static function test_attach_步态接管卸载中同名分支():Void {
        var cases:Array = ["takeover", "live", "missing", "expired", "outside", "displaced", "dynamic",
                           "noFirst", "noLast", "nanFirst", "nanLast", "zero", "fraction", "reversed"];
        for (var i:Number = 0; i < cases.length; i++) {
            var mode:String = cases[i];
            var unit = makeMockUnit("正常", "男");
            unit._currentframe = 10;
            var oldMan = {_name:"man", layer:mode == "live" ? -16380 : -16388};
            var nextMan = {_name:"man", layer:mode == "dynamic" ? 0 : -16381};
            oldMan.getDepth = nextMan.getDepth = function():Number { return this.layer; };
            if (mode != "missing") {
                var range:Object = {first:mode == "outside" ? 20 : 10, last:29, retired:mode == "expired"};
                if (mode == "noFirst") delete range.first;
                if (mode == "noLast") delete range.last;
                if (mode == "nanFirst") range.first = NaN;
                if (mode == "nanLast") range.last = NaN;
                if (mode == "zero") range.first = 0;
                if (mode == "fraction") range.first = 9.5;
                if (mode == "reversed") range.last = 9;
                nextMan.__gaitPlacement = range;
            }
            unit.man = oldMan;
            unit.physicalMan = mode == "displaced" ? oldMan : nextMan;
            unit.getInstanceAtDepth = function(depth:Number) {
                return depth == this.physicalMan.layer ? this.physicalMan : undefined;
            };
            var oldMC = makeMockMC();
            var newMC = makeMockMC();
            wireManParentChain(oldMC, oldMan, unit);
            wireManParentChain(newMC, nextMan, unit);
            DressupReferenceManager.attach(oldMC, "old_skin", "装扮", "身体_引用");
            DressupReferenceManager.attach(newMC, "new_skin", "装扮", "身体_引用");
            var expected = mode == "takeover" ? newMC : oldMC;
            assertTrue("步态接管边界 " + mode, unit.dressupRegistry["身体_引用@装扮"].mc === expected
                && unit.身体_引用._parent === expected);
            if (mode == "takeover") {
                var sibling = makeMockMC();
                wireManParentChain(sibling, nextMan, unit);
                DressupReferenceManager.attach(sibling, "second_skin", "装扮", "身体_引用");
                assertTrue("旧名称滞后时保留新分支并存挂点",
                    unit.dressupRegistry["身体_引用@装扮"].mc === newMC
                    && unit.dressupRegistry["身体_引用#1@装扮"].mc === sibling);
            }
            if (mode == "takeover" || i >= 7 || mode == "expired" || mode == "outside") {
                var skin = {_parent:newMC};
                var observed:Object = {calls:0};
                unit._parent = {};
                unit.dispatcher = {publish:function():Void { observed.calls++; }};
                SkinReadyClass.bindPlacement(skin, unit, "ready", undefined, "test");
                skin.onLoad();
                assertEquals("步态延迟加载边界 " + mode, mode == "takeover" ? 1 : 0, observed.calls);
            }
        }
    }

    private static function test_attach_活动man同分支真实并存仍溢出():Void {
        trace("--- attach: 同一活动 man 内不同 holder 仍保留 #N ---");
        var unit = makeMockUnit("正常", "男");
        var man = {};
        unit.man = man;
        var mc1 = makeMockMC();
        var mc2 = makeMockMC();
        wireManParentChain(mc1, man, unit);
        wireManParentChain(mc2, man, unit);

        DressupReferenceManager.attach(mc1, "skin1", "装扮", "长枪_引用");
        DressupReferenceManager.attach(mc2, "skin2", "装扮", "长枪_引用");

        assertEquals("同分支规范引用不被第二 holder 抢占", mc1,
            unit.dressupRegistry["长枪_引用@装扮"].mc);
        assertEquals("同分支第二 holder 使用 #1", mc2,
            unit.dressupRegistry["长枪_引用#1@装扮"].mc);
    }

    private static function test_attach_skinKeyOverrides武器走装扮后缀():Void {
        trace("--- attach: 武器 skinKeyName 走 _装扮 后缀，肢体走 split ---");
        var unit = makeMockUnit("正常", "男");
        var mc1 = makeMockMC();
        wireParentChain(mc1, unit);
        DressupReferenceManager.attach(mc1, "skin", "装扮", "刀_引用");
        assertEquals("刀_引用 → skinKeyName=刀_装扮", "刀_装扮",
            unit.dressupRegistry["刀_引用@装扮"].skinKeyName);

        var mc2 = makeMockMC();
        wireParentChain(mc2, unit);
        DressupReferenceManager.attach(mc2, "skin", "装扮", "身体_引用");
        assertEquals("身体_引用 → skinKeyName=身体（split fallback）", "身体",
            unit.dressupRegistry["身体_引用@装扮"].skinKeyName);
    }

    private static function test_refreshAll_成对肢体的装备与女性底图():Void {
        var fields:Array = ["小腿", "脚", "上臂"];
        for (var i:Number = 0; i < fields.length; i++) {
            var field:String = fields[i];
            var unit = makeMockUnit("正常", "女");
            var refs:Array = [field + "_引用", field + "_引用", field + "1_引用"];
            var holders:Array = [];
            for (var j:Number = 0; j < refs.length; j++) {
                var mc = makeMockMC();
                wireParentChain(mc, unit);
                DressupReferenceManager.attach(mc, "原装备", "装扮", refs[j]);
                holders.push(mc);
            }
            unit[field] = null;
            DressupReferenceManager.refreshAll(unit);
            for (j = 0; j < holders.length; j++) {
                assertEquals("脱装显示女性底图 " + field + j, "女变装-裸体" + field, holders[j].装扮.linkage);
            }
            unit[field] = "新装备" + field;
            DressupReferenceManager.refreshAll(unit);
            for (j = 0; j < holders.length; j++) {
                assertEquals("重穿从同一部位读取装备 " + field + j, unit[field], holders[j].装扮.linkage);
            }
        }
    }

    private static function test_refreshAll_标记与组级事件():Void {
        trace("--- refreshAll: dressupRefreshing 标记与组级事件 ---");
        var unit = makeMockUnit("正常", "男");
        var mc = makeMockMC();
        wireParentChain(mc, unit);
        DressupReferenceManager.attach(mc, "skin", "装扮", "身体_引用");
        unit["身体"] = "skin";  // skinConfig 来源（refresh 会读 unit[skinKeyName]）
        unit.publishLog = [];

        // case A: 不订阅组级事件
        DressupReferenceManager.refreshAll(unit);
        assertEquals("未订阅组级事件时 publish 0 次", 0, unit.publishLog.length);
        assertTrue("dressupRefreshing 在 refresh 后清零", unit.dressupRefreshing === false);

        // case B: 订阅组级事件
        unit.syncRefs["dressup:refreshed"] = true;
        unit.publishLog = [];
        DressupReferenceManager.refreshAll(unit);
        assertEquals("订阅后组级事件触发 1 次", 1, unit.publishLog.length);
        assertEquals("组级事件 key 正确", "dressup:refreshed", unit.publishLog[0].key);
    }

    private static function test_refreshAll_dead_entry清理与live同处理():Void {
        trace("--- refreshAll: dead entry 删除 + live entry 仍处理 ---");
        var unit = makeMockUnit("正常", "男");

        // 注册两个 entry，一个稍后失效
        var deadMC = makeMockMC();
        wireParentChain(deadMC, unit);
        DressupReferenceManager.attach(deadMC, "skin", "装扮", "身体_引用");

        var liveMC = makeMockMC();
        wireParentChain(liveMC, unit);
        DressupReferenceManager.attach(liveMC, "skin", "装扮", "刀_引用");

        // dead MC 失效（_parent 置 null）
        unit.dressupRegistry["身体_引用@装扮"].mc._parent = null;
        unit["身体"] = "skin";
        unit["刀_装扮"] = "skin";

        // 清空 attach log（refresh 会再次调用）
        liveMC.attachLog = [];

        DressupReferenceManager.refreshAll(unit);

        assertNull("dead entry 已被清理", unit.dressupRegistry["身体_引用@装扮"]);
        assertNotNull("live entry 仍存在", unit.dressupRegistry["刀_引用@装扮"]);
        assertTrue("live entry 的 attachMovie 被再次调用", liveMC.attachLog.length > 0);
    }

    // ====================================================================
    // 多 unit 同帧 attach scope 隔离（验证 register-attach-unregister per-call）
    //
    // 注意：曾尝试 Object.registerClass 全局 spy 来验证 register/unregister
    // 调用对数与顺序，但 AS2/FP20 不允许覆写 Object 内置静态方法（赋值
    // Object.registerClass = function(){} 静默失败，调用方仍走原方法）。
    // 因此放弃 spy 思路，改为通过 mock attachMovie 抓取 initObject 来间接
    // 验证 deferred 路径的正确性。register-attach-unregister 是否真隔离，
    // 由 agentsDoc/as2-load-timing.md 第 2.3 节 trace 已实测确认。
    // ====================================================================

    private static function test_multi_unit_perAttach_scope_隔离_异步订阅():Void {
        trace("--- multi-unit: A 订阅 :ready / B 不订阅，initObject 不串扰 ---");
        var unitA = makeMockUnit("正常", "男");
        unitA.syncRefs["刀_引用:ready"] = true;
        var mcA = makeMockMC();

        var unitB = makeMockUnit("正常", "男");
        var mcB = makeMockMC();

        // 同一脚本块连续 attach 同名 linkage
        DressupReferenceManager.doConfig(mcA, "_shared_test_skin", "装扮", "刀_引用", unitA);
        DressupReferenceManager.doConfig(mcB, "_shared_test_skin", "装扮", "刀_引用", unitB);

        // 清理（doConfig 内已 unregister，再保险一次）
        Object.registerClass("_shared_test_skin", null);

        assertNotNull("unitA 的 attachMovie 收到 initObject", mcA.attachLog[0].initObject);
        assertNull("unitB 的 attachMovie 不带 initObject", mcB.attachLog[0].initObject);
        assertTrue("unitA initObject.__unit === unitA", mcA.attachLog[0].initObject.__unit === unitA);
    }

    private static function test_multi_unit_perAttach_scope_隔离_双订阅():Void {
        trace("--- multi-unit: A/B 都订阅，各自 initObject 指向自己的 unit ---");
        var unitA = makeMockUnit("正常", "男");
        unitA.syncRefs["刀_引用:ready"] = true;
        var mcA = makeMockMC();

        var unitB = makeMockUnit("正常", "男");
        unitB.syncRefs["刀_引用:ready"] = true;
        var mcB = makeMockMC();

        DressupReferenceManager.doConfig(mcA, "_shared_test_skin", "装扮", "刀_引用", unitA);
        DressupReferenceManager.doConfig(mcB, "_shared_test_skin", "装扮", "刀_引用", unitB);

        Object.registerClass("_shared_test_skin", null);

        // 关键：A 的 initObject.__unit === unitA, B 的 === unitB（非串扰）
        assertNotNull("unitA initObject 已注入", mcA.attachLog[0].initObject);
        assertNotNull("unitB initObject 已注入", mcB.attachLog[0].initObject);
        assertTrue("unitA initObject.__unit === unitA", mcA.attachLog[0].initObject.__unit === unitA);
        assertTrue("unitB initObject.__unit === unitB", mcB.attachLog[0].initObject.__unit === unitB);
        assertTrue("A/B initObject 是不同对象", mcA.attachLog[0].initObject !== mcB.attachLog[0].initObject);
    }

    // ====================================================================
    // SkinReadyClass.onLoad 防御性检查
    // 直接通过 prototype.onLoad.apply 调用，避开 attachMovie/displayList 路径
    // ====================================================================

    private static function test_SkinReadyClass_onLoad_unit_为null时不crash():Void {
        trace("--- SkinReadyClass.onLoad: __unit 为 null ---");
        var fakeSkin = { __unit: null, __publishKey: "x_引用:ready" };
        SkinReadyClass.prototype.onLoad.apply(fakeSkin);
        assertTrue("调用未抛错", true);
    }

    private static function test_SkinReadyClass_onLoad_unit已卸载时不publish():Void {
        trace("--- SkinReadyClass.onLoad: unit._parent 为 null（已卸载） ---");
        var publishLog = [];
        var fakeUnit = {
            _parent: null,
            dispatcher: {
                publish: function(k, u) { publishLog.push({key: k, unit: u}); }
            }
        };
        var fakeSkin = { __unit: fakeUnit, __publishKey: "x_引用:ready" };
        SkinReadyClass.prototype.onLoad.apply(fakeSkin);
        assertEquals("publish 未被调用", 0, publishLog.length);
    }

    private static function test_SkinReadyClass_onLoad_publishKey缺失时不publish():Void {
        trace("--- SkinReadyClass.onLoad: __publishKey 缺失 ---");
        var publishLog = [];
        var fakeUnit = {
            _parent: {},
            dispatcher: { publish: function(k, u) { publishLog.push(k); } }
        };
        var fakeSkin = { __unit: fakeUnit };  // __publishKey 缺失
        SkinReadyClass.prototype.onLoad.apply(fakeSkin);
        assertEquals("publish 未被调用", 0, publishLog.length);
    }

    private static function test_SkinReadyClass_onLoad_alive时正常publish():Void {
        trace("--- SkinReadyClass.onLoad: 全条件满足，正常 publish ---");
        var publishLog = [];
        var fakeUnit = {
            _parent: {},
            dispatcher: {
                publish: function(k, u) { publishLog.push({key: k, unit: u}); }
            }
        };
        var fakeSkin = { __unit: fakeUnit, __publishKey: "x_引用:ready" };
        SkinReadyClass.prototype.onLoad.apply(fakeSkin);
        assertEquals("publish 被调用 1 次", 1, publishLog.length);
        assertEquals("publish key 正确", "x_引用:ready", publishLog[0].key);
        assertTrue("publish unit 是 fakeUnit", publishLog[0].unit === fakeUnit);
    }

    // ====================================================================
    // Benchmark
    // ====================================================================

    private static function bench(name:String, fn:Function, iterations:Number):Void {
        var t0:Number = getTimer();
        for (var i:Number = 0; i < iterations; i++) {
            fn();
        }
        var dt:Number = getTimer() - t0;
        var avgUs:Number = (dt * 1000) / iterations;
        // AS2 Number 无 toFixed，手动两位精度
        var avgUsStr:String = String(Math.round(avgUs * 100) / 100);
        trace("[BENCH] " + name + " : " + iterations + " iter,  total=" + dt + "ms,  avg=" + avgUsStr + "us");
    }

    public static function runBench():Void {
        trace("================================================================");
        trace("DressupReferenceManager Benchmarks");
        trace("================================================================");

        // baseline: empty wrapper（衡量 fn() 调用本身的开销，对照基线）
        bench("(baseline empty wrapper)", function() {}, 100000);

        // bench 1: doConfig，未订阅 deferred，纯逻辑路径
        var u1 = makeMockUnit("正常", "男");
        var m1 = makeMockMC();
        bench("doConfig (no deferred, no fallback)", function() {
            DressupReferenceManager.doConfig(m1, "skin", "装扮", "身体_引用", u1);
        }, 50000);

        // bench 2: doConfig，订阅 deferred，包含真实 Object.registerClass 双调用
        var u2 = makeMockUnit("正常", "男");
        u2.syncRefs["刀_引用:ready"] = true;
        var m2 = makeMockMC();
        bench("doConfig (deferred, real registerClass x2)", function() {
            DressupReferenceManager.doConfig(m2, "_bench_skin_a", "装扮", "刀_引用", u2);
        }, 20000);

        // bench 3: doConfig，女性 fallback 路径（attachMovie 双调用）
        var u3 = makeMockUnit("正常", "女");
        var m3 = makeMockMC();
        m3.failLinkages["primary_skin"] = true;
        bench("doConfig (female fallback, no deferred)", function() {
            DressupReferenceManager.doConfig(m3, "primary_skin", "装扮", "身体_引用", u3);
        }, 20000);

        // bench 4: attach（含 registry 写入 + doConfig）
        // 每次 attach 都会增加 registry entry，counter 不断递增 → 单测无意义
        // 改用：每次 fresh unit + 单次 attach，代价 = setup + attach
        bench("attach (fresh unit, 1 attach)", function() {
            var u = makeMockUnit("正常", "男");
            var mm = makeMockMC();
            wireParentChain(mm, u);
            DressupReferenceManager.attach(mm, "skin", "装扮", "身体_引用");
        }, 10000);

        // bench 5: refreshAll，11 entries（模拟主角真实装备数）
        var u5 = makeMockUnit("正常", "男");
        var refs = ["头部_引用", "身体_引用", "上臂_引用", "右下臂_引用", "左下臂_引用",
                    "屁股_引用", "右大腿_引用", "左大腿_引用", "小腿_引用", "脚_引用", "刀_引用"];
        for (var i:Number = 0; i < refs.length; i++) {
            var mm = makeMockMC();
            wireParentChain(mm, u5);
            DressupReferenceManager.attach(mm, "skin", "装扮", refs[i]);
            u5[refs[i].split("_引用")[0]] = "skin";  // skinConfig 来源
        }
        u5["刀_装扮"] = "skin";
        bench("refreshAll (11 entries, no deferred)", function() {
            DressupReferenceManager.refreshAll(u5);
        }, 5000);

        trace("================================================================");
    }

    // ====================================================================
    // Runner
    // ====================================================================

    private static function test_refreshAll_真实同路径换槽不复活旧登记():Void {
        var actor:MovieClip = _root.createEmptyMovieClip("__dressupSlotReplacement", _root.getNextHighestDepth());
        actor.syncRefs = {}; actor.手枪_装扮 = actor.长枪_装扮 = "TestProbeSkin";
        var man:MovieClip = actor.createEmptyMovieClip("man", actor.getNextHighestDepth());
        actor.man = man;
        var outer:MovieClip = man.createEmptyMovieClip("枪", man.getNextHighestDepth());
        var inner:MovieClip = outer.createEmptyMovieClip("枪", outer.getNextHighestDepth());
        var pistol:MovieClip = DressupReferenceManager.attach(inner, "TestProbeSkin", "装扮", "手枪_引用");
        var oldIdentity:Object = actor.dressupRegistry["手枪_引用@装扮"].identity;
        assertTrue("真实皮肤持有独立 placement 身份", oldIdentity != undefined && pistol.__dressupPlacementIdentity === oldIdentity);
        outer.removeMovieClip();
        outer = man.createEmptyMovieClip("枪", man.getNextHighestDepth());
        inner = outer.createEmptyMovieClip("枪", outer.getNextHighestDepth());
        var gun:MovieClip = DressupReferenceManager.attach(inner, "TestProbeSkin", "装扮", "长枪_引用");
        assertTrue("同路径换槽产生新的普通对象身份", gun.__dressupPlacementIdentity !== oldIdentity);
        DressupReferenceManager.refreshAll(actor);
        assertNull("整体刷新清除旧手枪登记", actor.dressupRegistry["手枪_引用@装扮"]);
        assertTrue("整体刷新保留当前长枪登记", inner.装扮.__dressupPlacementIdentity === actor.dressupRegistry["长枪_引用@装扮"].identity);
        outer.removeMovieClip();
        outer = man.createEmptyMovieClip("枪", man.getNextHighestDepth());
        inner = outer.createEmptyMovieClip("枪", outer.getNextHighestDepth());
        pistol = DressupReferenceManager.attach(inner, "TestProbeSkin", "装扮", "手枪_引用");
        DressupReferenceManager.refreshAll(actor);
        assertNull("切回手枪后整体刷新清除旧长枪登记", actor.dressupRegistry["长枪_引用@装扮"]);
        assertTrue("切回手枪的规范引用和身份仍正确", actor.手枪_引用 === inner.装扮
            && inner.装扮.__dressupPlacementIdentity === actor.dressupRegistry["手枪_引用@装扮"].identity);
        // 新槽位已经登记，但当前没有皮肤可用来区分同路径的两个槽位。
        actor.长枪_装扮 = null;
        DressupReferenceManager.attach(inner, null, "装扮", "长枪_引用");
        DressupReferenceManager.refreshAll(actor);
        assertNull("空挂点换槽后旧手枪登记已清除", actor.dressupRegistry["手枪_引用@装扮"]);
        assertNotNull("空挂点保留当前长枪登记", actor.dressupRegistry["长枪_引用@装扮"]);
        actor.长枪_装扮 = "TestProbeSkin";
        DressupReferenceManager.refreshAll(actor);
        assertTrue("空挂点重穿后挂上真实长枪皮肤", inner.装扮._parent === inner
            && inner.装扮.__dressupPlacementIdentity === actor.dressupRegistry["长枪_引用@装扮"].identity);
        actor.removeMovieClip();
    }

    public static function runAll():Void {
        trace("================================================================");
        trace("DressupReferenceManager Test Suite");
        trace("================================================================");

        var t0:Number = getTimer();
        testCount = 0;
        passedTests = 0;
        failedTests = 0;

        test_doConfig_巨拳模式排除右下臂();
        test_doConfig_单臂巨拳不排除左下臂();
        test_doConfig_splitFistDressup_双侧分件覆盖手与下臂();
        test_doConfig_splitFistDressup_单侧分件兼容单臂巨拳();
        test_refreshAll_splitFistDressup_原地切换与卸装恢复();
        test_refreshAll_巨拳下臂冷热切换("男");
        test_refreshAll_巨拳下臂冷热切换("女");
        test_refreshAll_巨拳不删除异主同名皮肤();
        test_doConfig_refNameAliases_小腿1解析为小腿();
        test_doConfig_女性fallback触发();
        test_doConfig_男性无fallback();
        test_doConfig_脱装恢复基本款();
        test_doConfig_同步publish条件触发();
        test_doConfig_deferred路径initObject注入();
        test_doConfig_deferred_fallback路径同样注入initObject();
        test_doConfig_未订阅deferred时不传initObject();
        test_doConfig_hairAbove互换发型面具深度();
        test_attach_不同mc同refName_溢出命名空间();
        test_attach_同mc重入_复用regKey();
        test_attach_失效MC复用regKey();
        test_attach_活动man接管旧分支规范引用();
        test_attach_步态接管卸载中同名分支();
        test_attach_活动man同分支真实并存仍溢出();
        test_refreshAll_成对肢体的装备与女性底图();
        test_attach_skinKeyOverrides武器走装扮后缀();
        test_refreshAll_标记与组级事件();
        test_refreshAll_dead_entry清理与live同处理();
        test_refreshAll_真实同路径换槽不复活旧登记();
        test_multi_unit_perAttach_scope_隔离_异步订阅();
        test_multi_unit_perAttach_scope_隔离_双订阅();
        test_SkinReadyClass_onLoad_unit_为null时不crash();
        test_SkinReadyClass_onLoad_unit已卸载时不publish();
        test_SkinReadyClass_onLoad_publishKey缺失时不publish();
        test_SkinReadyClass_onLoad_alive时正常publish();

        var dt:Number = getTimer() - t0;
        trace("================================================================");
        trace("Result: " + passedTests + "/" + testCount + " passed, " + failedTests + " failed  (" + dt + " ms)");
        trace("================================================================");
    }

    /** focused TestLoader runner 的统一入口别名。 */
    public static function runAllTests():Void {
        runAll();
    }
}
