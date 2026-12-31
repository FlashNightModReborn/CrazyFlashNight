import org.flashNight.neur.Event.EventBus;
import org.flashNight.gesh.object.*;
import org.flashNight.aven.Coordinator.*;
import org.flashNight.neur.Timer.*;
import org.flashNight.neur.Event.Delegate;
import org.flashNight.arki.render.FrameBroadcaster;

/*
 * =============================================================================
 *  KeyManager (进一步优化版，带详细中文文档注释)
 * -----------------------------------------------------------------------------
 *  功能说明：
 *    本类用于管理键盘事件监听，支持如下功能：
 *      1. 单键按下/松开 (KeyDown/KeyUp)
 *      2. 长按 (LongPress)
 *      3. 组合键 (Combination)
 *      4. 双击 (DoubleTap)
 *      5. 重复触发 (Repeat)
 *
 *  优化思路：
 *    1. 避免遍历所有键码，采用 watchedKeys 限定需要监听的按键集合，
 *       通过 updateWatchedKeys() 和 ensureWatchedKey() 方法动态管理监听范围。
 *    2. 采用事件名缓存 (watchedEventNames 及各功能的 eventName 字段)，
 *       将 "KeyDown_键名"、"KeyUp_键名" 等字符串提前拼接好，减少每帧轮询时的字符串拼接开销。
 *    3. 在 pollKeys() 方法中分三大部分：
 *         (1) 遍历 watchedKeys，检测按键状态变化（按下/松开），并同步处理双击、长按、重复的初始状态；
 *         (2) 对本帧持续按下的键统一处理长按与重复触发逻辑；
 *         (3) 针对组合键配置进行检查，通过快速查表 pressedThisFrame 判断是否满足所有按键同时按下。
 *    4. 各 onXxx 方法调用时自动调用 ensureWatchedKey() 保证对应按键被加入监听集合，同时更新事件名缓存。
 *
 *  使用说明：
 *    - 外部通过 onKeyDown、onKeyUp、onLongPress、onCombination、onDoubleTap、onRepeat 等方法
 *      订阅相应事件，事件名在内部缓存，不需要额外担心字符串拼接性能问题。
 *    - 通过 refreshKeySettings() 方法刷新按键映射，同时更新 _root 上的键值设定。
 *    - updateWatchedKeys() 方法允许动态调整需要监听的按键范围。
 *
 *  注意：
 *    - 本类为静态类，不建议实例化，所有方法均以静态方式调用。
 *    - 详细的内部字段说明及流程注释已在代码中标明，便于后续维护和扩展。
 * =============================================================================
 */
class org.flashNight.arki.key.KeyManager {

    //============================
    // 基础字段定义
    //============================

    /**
     * keyMap: 键码到键名的映射表，初始在 init() 方法中构建。
     */
    private static var keyMap:Object = KeyManager.init(); 

    /**
     * keySettingsCache: 键位设定缓存，通过 refreshKeySettings() 更新，存储 [键名 -> 键码] 映射。
     */
    private static var keySettingsCache:Object; 

    /**
     * 读档阶段若把历史键位表补齐/纠正，必须把“尚未持久化”保留到真正存盘成功。
     * 设置面板不能只比较刷新后的 35 行，否则会漏掉已经在 load 阶段完成的迁移。
     */
    private static var keySettingsMigrationPending:Boolean = false;
    private static var keyMigrationSerial:Number = 0;
    public static function keyMigrationGeneration():Number { return keyMigrationSerial; }
    private static var keySettingsMigrationInfo:Object = null;
    private static var lastNormalizationMigrationInfo:Object = null;
    private static var DRUG_SWITCH_ID:String = "药剂组切换键";
    private static var DRUG_SWITCH_DEFAULT_CODE:Number = 54;
    private static var DRUG_SWITCH_FALLBACK_CODES:Array = [84, 89, 86, 88, 90];

    /**
     * watchedKeys: 用于记录需要轮询的键（keycode），目的是避免遍历全部键码以提高性能。
     * 例如：{ 69:true, ... }
     */
    private static var watchedKeys:Object = initWatchedKeys();

    /**
     * watchedKeyNames: 存储每个 watchedKeys 键码对应的逻辑键名数组。
     * 同一物理键可能被历史存档绑定给多个逻辑键，必须逐项发布，不能后写覆盖前写。
     */
    private static var watchedKeyNames:Object = initWatchedKeyNames();

    /**
     * watchedLogicalNames: 订阅身份的真源。键位刷新只重建“逻辑键名 -> 当前物理键码”投影，
     * 不销毁既有 EventBus 订阅。
     */
    private static var watchedLogicalNames:Object = initWatchedLogicalNames();

    /**
     * watchedEventNames: 存储每个 watchedKeys 中按键的事件名缓存，
     * 格式： { 69:[{ down:"KeyDown_互动键", up:"KeyUp_互动键" }, ...] }
     * 这样可避免每次轮询时拼接字符串。
     */
    private static var watchedEventNames:Object = {};

    /**
     * keyStates: 存储每个键的当前按下状态，true表示按下，false表示松开。
     * 格式： { 69:true/false, ... }
     */
    private static var keyStates:Object = initKeyStates();

    /**
     * 初始化 watchedKeys，默认监听一个示例按键（69）。
     */
    private static function initWatchedKeys():Object {
        var obj:Object = new Object();
        obj[69] = true; // 示例：69（E键）被默认监听
        return obj;
    }

    /**
     * 初始化 watchedKeyNames，默认记录按键 69 对应的键名。
     */
    private static function initWatchedKeyNames():Object {
        var obj:Object = new Object();
        obj[69] = ["互动键"];
        return obj;
    }

    private static function initWatchedLogicalNames():Object {
        var obj:Object = new Object();
        obj["互动键"] = true;
        return obj;
    }

    /**
     * 初始化 keyStates，默认将示例按键设为未按下状态。
     */
    private static function initKeyStates():Object {
        var obj:Object = new Object();
        obj[69] = false;
        return obj;
    }

    //============================
    // 帧计数器及定时器
    //============================

    /**
     * frameCount: 帧计数器，每帧增加，用于时间计算（基于帧数）。
     */
    private static var frameCount:Number = 0;
    private static var passiveSystemFrame:Number = -1;
    private static var keySettingsRevision:Number = 0;
    private static var keySettingsCount:Number = 0;


    //============================
    // 事件总线实例
    //============================

    /**
     * eventBus: 事件总线实例，所有事件通过此总线发布。
     */
    private static var eventBus:EventBus = EventBus.getInstance();

    //============================
    // 各功能配置表及开关标志
    //============================

    /**
     * hasLongPress: 长按功能是否已启用。
     */
    private static var hasLongPress:Boolean = false;
    /**
     * longPressConfigs: 长按功能配置表，按逻辑键名为 key。
     * 每项格式：
     * {
     *   threshold: Number,    // 需要达到的帧数阈值
     *   startFrame: Number,   // 按下时的帧计数
     *   triggered: Boolean,   // 是否已触发长按事件，防止重复触发
     *   eventName: String     // 缓存的事件名（例如 "LongPress_互动键"）
     * }
     */
    private static var longPressConfigs:Object = {};

    /**
     * hasCombination: 组合键功能是否已启用。
     */
    private static var hasCombination:Boolean = false;
    /**
     * combinationConfigs: 组合键配置数组，每项格式：
     * {
     *   combinationName: String, // 组合键名称（例如 "Ctrl+C"）
     *   keyNames: Array,         // 参与组合的逻辑键名（每帧解析当前键码）
     *   continuous: Boolean,     // 是否连续触发（每帧触发）
     *   active: Boolean,         // 用于记录上一次是否已经触发过（防止重复触发）
     *   eventName: String        // 缓存的事件名（例如 "Combination_Ctrl+C"）
     * }
     */
    private static var combinationConfigs:Array = [];

    /**
     * hasDoubleTap: 双击功能是否已启用。
     */
    private static var hasDoubleTap:Boolean = false;
    /**
     * doubleTapConfigs: 双击功能配置表，按逻辑键名为 key。
     * 每项格式：
     * {
     *   interval: Number,      // 两次按下间隔最大帧数
     *   lastTapFrame: Number,  // 上一次按下记录的帧计数
     *   eventName: String      // 缓存的事件名（例如 "DoubleTap_互动键"）
     * }
     */
    private static var doubleTapConfigs:Object = {};

    /**
     * hasRepeat: 重复触发功能是否已启用。
     */
    private static var hasRepeat:Boolean = false;
    /**
     * repeatConfigs: 重复触发功能配置表，按逻辑键名为 key。
     * 每项格式：
     * {
     *   interval: Number,         // 每次重复触发的间隔帧数
     *   lastTriggerFrame: Number, // 上一次触发时的帧计数
     *   eventName: String         // 缓存的事件名（例如 "Repeat_互动键"）
     * }
     */
    private static var repeatConfigs:Object = {};

    //============================
    // 构造函数
    //============================
    /**
     * 构造函数：本类为静态类，不建议实例化。
     */
    public function KeyManager() {
        // 一般不会调用此构造函数
    }

    //============================
    // init() 方法：初始化与帧轮询
    //============================
    /**
     * init(): 初始化键盘映射表，并设置每帧轮询机制。
     *   1. 构建 keyMap：键码 -> 键名 的映射。
     *   2. 在 _root 创建一个空 MovieClip(keyPollMC)，
     *      并将其 onEnterFrame 方法设为调用 pollKeys()。
     *   3. 每帧自动增加 frameCount，基于帧数计算时间间隔。
     *
     * 返回值：
     *   返回构建好的 keyMap 对象。
     */
    public static function init():Object {
        keyMap = {};
        keyMap[8] = "Backspace";
        keyMap[9] = "Tab";
        keyMap[12] = "Clear";
        keyMap[13] = "Enter";
        keyMap[16] = "Shift";
        keyMap[17] = "Control";
        keyMap[18] = "Alt";
        keyMap[20] = "Caps Lock";
        keyMap[27] = "Esc";
        keyMap[32] = "Spacebar";
        keyMap[33] = "Page Up";
        keyMap[34] = "Page Down";
        keyMap[35] = "End";
        keyMap[36] = "Home";
        keyMap[37] = "左方向键";
        keyMap[38] = "上方向键";
        keyMap[39] = "右方向键";
        keyMap[40] = "下方向键";
        keyMap[45] = "Insert";
        keyMap[46] = "Delete";
        keyMap[47] = "Help";
        keyMap[48] = "0";
        keyMap[49] = "1";
        keyMap[50] = "2";
        keyMap[51] = "3";
        keyMap[52] = "4";
        keyMap[53] = "5";
        keyMap[54] = "6";
        keyMap[55] = "7";
        keyMap[56] = "8";
        keyMap[57] = "9";
        keyMap[65] = "A";
        keyMap[66] = "B";
        keyMap[67] = "C";
        keyMap[68] = "D";
        keyMap[69] = "E";
        keyMap[70] = "F";
        keyMap[71] = "G";
        keyMap[72] = "H";
        keyMap[73] = "I";
        keyMap[74] = "J";
        keyMap[75] = "K";
        keyMap[76] = "L";
        keyMap[77] = "M";
        keyMap[78] = "N";
        keyMap[79] = "O";
        keyMap[80] = "P";
        keyMap[81] = "Q";
        keyMap[82] = "R";
        keyMap[83] = "S";
        keyMap[84] = "T";
        keyMap[85] = "U";
        keyMap[86] = "V";
        keyMap[87] = "W";
        keyMap[88] = "X";
        keyMap[89] = "Y";
        keyMap[90] = "Z";
        keyMap[96] = "Num0";
        keyMap[97] = "Num1";
        keyMap[98] = "Num2";
        keyMap[99] = "Num3";
        keyMap[100] = "Num4";
        keyMap[101] = "Num5";
        keyMap[102] = "Num6";
        keyMap[103] = "Num7";
        keyMap[104] = "Num8";
        keyMap[105] = "Num9";
        keyMap[106] = "*";
        keyMap[107] = "+";
        keyMap[108] = "Enter";
        keyMap[109] = "_";
        keyMap[110] = ".";
        keyMap[111] = "/";
        keyMap[112] = "F1";
        keyMap[113] = "F2";
        keyMap[114] = "F3";
        keyMap[115] = "F4";
        keyMap[116] = "F5";
        keyMap[117] = "F6";
        keyMap[118] = "F7";
        keyMap[119] = "F8";
        keyMap[120] = "F9";
        keyMap[121] = "F10";
        keyMap[122] = "F11";
        keyMap[123] = "F12";
        keyMap[144] = "Num Lock";
        keyMap[186] = ";:";
        keyMap[187] = "=+";
        keyMap[189] = "-_";
        keyMap[191] = "/?";
        keyMap[192] = "`~";
        keyMap[219] = "[{";
        keyMap[220] = "\\|";
        keyMap[221] = "]}";
        keyMap[222] = "‘”";

        // The isolated bootstrap has already established this capability before
        // this class's static initializer runs. Keep labels, omit legacy polling.
        if (org.flashNight.arki.input.IsolatedInputPolicy.forbidsLegacyDrivers()) {
            KeyManager.pollKeys = org.flashNight.arki.input.IsolatedInputPolicy.rejectLegacyTask;
            return keyMap;
        }
        // 在 _root 中创建 keyPollMC 以便每帧调用 pollKeys() 进行轮询
        if (_root.keyPollMC == undefined) {
            _root.createEmptyMovieClip("keyPollMC", _root.getNextHighestDepth());
        }
        _root.keyPollMC.onEnterFrame = function() {
            if (_root.GameInput.passiveActive === true) return;
            KeyManager.frameCount++;
            KeyManager.pollKeys(null, null);
        };

        return keyMap;
    }

    //============================
    // pollKeys() 方法：每帧检测按键状态变化及功能处理
    //============================
    /**
     * pollKeys(): 每帧调用，用于检测 watchedKeys 中每个键的状态变化，
     * 处理以下逻辑：
     *   1. 检测按键状态变化（KeyDown/KeyUp），并发布相应事件（直接使用缓存的事件名）。
     *   2. 若按下状态变化，初始化双击、长按、重复触发的计时状态。
     *   3. 针对本帧仍处于按下状态的键，统一判断长按与重复触发是否满足条件，
     *      并发布对应事件（采用配置表中的缓存 eventName）。
     *   4. 针对组合键配置，通过检查所有组合键中各键是否同时按下，
     *      若满足则根据连续触发或一次性触发的逻辑发布组合键事件。
     */

    public static function tickPassiveInput(snapshot:Object, gateOpen:Boolean):Void {
        if (snapshot.systemFrame === passiveSystemFrame) return;
        passiveSystemFrame = snapshot.systemFrame;
        ++frameCount;
        _root.GameInput.recordPhase("keyManager", passiveSystemFrame);
        if (gateOpen) pollKeys(snapshot.words, snapshot.edges);
    }

    public static function cancelPassiveInput():Void {
        keyStates = {};
        resetTransientFeatureState();
    }

    public static function getKeySettingsRevision():Number {
        return keySettingsRevision;
    }

    private static function pollKeys(words:Array, edges:Array):Void {
        var nowFrame:Number = frameCount;

        // 若没有任何监听按键，则快速返回，避免无意义的循环
        if (!hasAnyWatchedKey()) {
            return;
        }

        var eb:EventBus = eventBus;
        var revision:Number = keySettingsRevision;
        var pressedThisFrame:Object = {}; // 用于记录本帧按下的键，便于组合键判断

        // Passive mode applies real edges first, including presses and releases in one frame.
        if (edges != null) {
            for (var edgeIndex:Number = 0; edgeIndex < edges.length; ++edgeIndex) {
                var edge:Object = edges[edgeIndex];
                if (watchedKeys[edge.vk] === true && (keyStates[edge.vk] === true) != edge.down) {
                    var input:Object = _root.GameInput;
                    input.dispatchEdge = edge;
                    publishTransition(edge.vk, edge.down, nowFrame, eb);
                    input.dispatchEdge = null;
                    if (keySettingsRevision !== revision) return;
                }
            }
        }

        // --- 1) 遍历 watchedKeys 检测 KeyDown / KeyUp 变化 ---
        for (var keycodeStr:String in watchedKeys) {
            var keycode:Number = Number(keycodeStr);
            var wasDown:Boolean = (keyStates[keycode] == true);
            var isDownNow:Boolean = words != null
                ? ((words[keycode >>> 5] >>> (keycode & 31)) & 1) !== 0
                : (Key.isDown(keycode)
                    || (_root._agentHarnessActive === true && _root._agentHarnessBridge != undefined
                        && _root._agentHarnessBridge.isKeyDown(keycode) === true));

            if (words == null && isDownNow != wasDown) publishTransition(keycode, isDownNow, nowFrame, eb);

            // 被动模式的 long/repeat 只能由已分发的真实 Down 武装。
            if (isDownNow && (words == null || wasDown)) {
                pressedThisFrame[keycode] = true;
            }
        }

        // --- 2) 针对本帧按下的键处理长按与重复触发 ---
        var needSecondPass:Boolean = (hasLongPress || hasRepeat);
        if (needSecondPass) {
            for (var codeStr:String in pressedThisFrame) {
                var code:Number = Number(codeStr);
                var elapsedFrames:Number;
                var namesForCode:Array = watchedKeyNames[code];
                if (!namesForCode) continue;
                for (var nameIndex:Number = 0; nameIndex < namesForCode.length; nameIndex++) {
                    var nameForCode:String = String(namesForCode[nameIndex]);
                    // 处理长按 (LongPress)
                    if (hasLongPress) {
                        var lpObj:Object = longPressConfigs[nameForCode];
                        if (lpObj && !lpObj.triggered && lpObj.startFrame >= 0) {
                            elapsedFrames = nowFrame - lpObj.startFrame;
                            if (elapsedFrames >= lpObj.threshold) {
                                eventBus.publish(lpObj.eventName);
                                if (keySettingsRevision !== revision) return;
                                lpObj.triggered = true;
                            }
                        }
                    }
                    // 处理重复触发 (Repeat)
                    if (hasRepeat) {
                        var rptObj:Object = repeatConfigs[nameForCode];
                        if (rptObj) {
                            elapsedFrames = nowFrame - rptObj.lastTriggerFrame;
                            if ((words == null || rptObj.lastTriggerFrame >= 0) && elapsedFrames >= rptObj.interval) {
                                eventBus.publish(rptObj.eventName);
                                if (keySettingsRevision !== revision) return;
                                rptObj.lastTriggerFrame = nowFrame;
                            }
                        }
                    }
                }
            }
        }

        // --- 3) 处理组合键 (Combination) ---
        if (hasCombination && combinationConfigs.length > 0) {
            for (var i:Number = 0; i < combinationConfigs.length; i++) {
                var combo:Object = combinationConfigs[i];
                var comboNames:Array = combo.keyNames;
                var allPressed:Boolean = comboNames.length > 0;
                // 每帧从逻辑键名解析当前键码；改键后无需重订阅组合键。
                for (var j:Number = 0; j < comboNames.length; j++) {
                    var currentCode:Number = getKeySetting(String(comboNames[j]));
                    if (isNaN(currentCode) || !pressedThisFrame[currentCode]) {
                        allPressed = false;
                        break;
                    }
                }
                // 如果所有按键均按下，则根据是否连续触发决定是否发布事件
                if (allPressed) {
                    if (combo.continuous) {
                        eventBus.publish(combo.eventName);
                    } else {
                        if (!combo.active) {
                            combo.active = true;
                            eventBus.publish(combo.eventName);
                        }
                    }
                } else {
                    combo.active = false;
                }
                if (keySettingsRevision !== revision) return;
            }
        }
    }

    private static function publishTransition(keycode:Number, isDownNow:Boolean, nowFrame:Number, eb:EventBus):Void {
        keyStates[keycode] = isDownNow;
        var revision:Number = keySettingsRevision;

        // 一个物理键可承载多个逻辑键；逐路由发布，避免历史重复绑定互相覆盖。
        var eNames:Array = watchedEventNames[keycode];
        if (eNames) {
            for (var routeIndex:Number = 0; routeIndex < eNames.length; routeIndex++) {
                var route:Object = eNames[routeIndex];
                eb.publish(isDownNow ? route.down : route.up);
                if (keySettingsRevision !== revision) return;
            }
        }

        var logicalNames:Array = watchedKeyNames[keycode];
        if (logicalNames) {
            for (var logicalIndex:Number = 0; logicalIndex < logicalNames.length; logicalIndex++) {
                var logicalName:String = String(logicalNames[logicalIndex]);
                // 当按下时，初始化双击、长按、重复触发的计时状态
                if (isDownNow) {
                    if (hasDoubleTap) {
                        var dtCfg:Object = doubleTapConfigs[logicalName];
                        if (dtCfg) {
                            if (dtCfg.lastTapFrame >= 0 &&
                                (nowFrame - dtCfg.lastTapFrame) <= dtCfg.interval) {
                                eb.publish(dtCfg.eventName);
                                if (keySettingsRevision !== revision) return;
                                dtCfg.lastTapFrame = -1;
                            } else {
                                dtCfg.lastTapFrame = nowFrame;
                            }
                        }
                    }
                    if (hasLongPress) {
                        var lpCfg:Object = longPressConfigs[logicalName];
                        if (lpCfg) {
                            lpCfg.startFrame = nowFrame;
                            lpCfg.triggered = false;
                        }
                    }
                    if (hasRepeat) {
                        var rptCfg:Object = repeatConfigs[logicalName];
                        if (rptCfg) rptCfg.lastTriggerFrame = nowFrame;
                    }
                } else if (hasLongPress) {
                    var lpCfg2:Object = longPressConfigs[logicalName];
                    if (lpCfg2) {
                        lpCfg2.startFrame = -1;
                        lpCfg2.triggered = false;
                    }
                }
            }
        }
    }

    /**
     * hasAnyWatchedKey(): 判断 watchedKeys 是否存在任何监听按键。
     * 用于在 pollKeys() 中快速判断是否需要进行轮询操作。
     *
     * 返回值：
     *   Boolean，若存在任一键则返回 true，否则返回 false。
     */
    private static function hasAnyWatchedKey():Boolean {
        for (var k:String in watchedKeys) {
            return true;
        }
        return false;
    }

    //============================
    // 键位映射及刷新接口
    //============================
    /**
     * getKeyName(keycode): 根据键码获取对应的键名。
     *
     * @param keycode:Number - 键码
     * @return String - 对应的键名，如不存在返回空字符串。
     */
    public static function getKeyName(keycode:Number):String {
        return keyMap[keycode] || "";
    }

    /**
     * addKeyMapping(keycode, keyname): 添加键码与键名映射。
     *
     * @param keycode:Number - 键码
     * @param keyname:String - 键名
     */
    public static function addKeyMapping(keycode:Number, keyname:String):Void {
        keyMap[keycode] = keyname;
    }

    /**
     * removeKeyMapping(keycode): 移除指定键码的映射关系。
     *
     * @param keycode:Number - 键码
     */
    public static function removeKeyMapping(keycode:Number):Void {
        if (keyMap[keycode] != undefined) {
            delete keyMap[keycode];
        }
    }

    /**
     * hasKeyName(keycode): 检查指定键码是否存在映射。
     *
     * @param keycode:Number - 键码
     * @return Boolean - 存在返回 true，否则返回 false。
     */
    public static function hasKeyName(keycode:Number):Boolean {
        return keyMap[keycode] != undefined;
    }

    /**
     * getAllKeycodes(): 获取所有映射的键码。
     *
     * @return Array - 所有键码的数组。
     */
    public static function getAllKeycodes():Array {
        var keycodes:Array = [];
        for (var keycode in keyMap) {
            keycodes.push(Number(keycode));
        }
        return keycodes;
    }

    /**
     * getAllKeynames(): 获取所有映射的键名。
     *
     * @return Array - 所有键名的数组。
     */
    public static function getAllKeynames():Array {
        var keynames:Array = [];
        for (var keycode in keyMap) {
            keynames.push(keyMap[keycode]);
        }
        return keynames;
    }

    /**
     * refreshKeySettings(keySettings, translationFunction, controlSettings):
     *   刷新键位设定，包括更新 _root 上的键值设定、更新 keySettingsCache 以及
     *   重新设置控制表（例如 上键、下键、左键、右键）。
     *
     * @param keySettings:Array - 键位设定数组，格式如 [[显示名称, 唯一标识, 键码], ...]
     * @param translationFunction:Function - 翻译函数，可用于转换显示名称
     * @param controlSettings:Array - 控制表数组，如 [上键, 下键, 左键, 右键]
     */
    public static function refreshKeySettings(
        keySettings:Array, 
        translationFunction:Function, 
        controlSettings:Array
    ):Void {
        // 以逻辑键 ID 合并，而不是因旧存档少两行就整表重置。这样 33 键历史存档会
        // 保留既有自定义值，并只追加“奔跑键/组合键”等缺失默认项。
        var incoming:Array = keySettings;
        keySettings = normalizeKeySettings(keySettings, _root.默认键值设定);
        if (!sameKeySettingsByIdAndCode(incoming, keySettings)) {
            keyMigrationSerial++;
            keySettingsMigrationPending = true;
            if (lastNormalizationMigrationInfo != null) {
                keySettingsMigrationInfo = copyMigrationInfo(lastNormalizationMigrationInfo);
            }
        }
        _root.键值设定 = keySettings;

        var cell:Object = _root.GameInput;
        var passive:Boolean = cell.passiveActive === true;
        var bindingsChanged:Boolean = passive && keySettings.length != keySettingsCount;
        if (passive && !bindingsChanged) {
            for (var bindingIndex:Number = 0; bindingIndex < keySettings.length; ++bindingIndex) {
                var binding:Array = keySettings[bindingIndex];
                if (keySettingsCache[binding[1]] !== binding[2]) {
                    bindingsChanged = true;
                    break;
                }
            }
        }
        keySettingsCount = keySettings.length;

        if (bindingsChanged) {
            ++keySettingsRevision;
            cell.reboundSystemFrame = cell.snapshot.systemFrame;
            if (typeof cell.clearKeyPresses == "function") cell.clearKeyPresses();
            // Invalidate old K and origins before exposing the new root bindings.
            FrameBroadcaster.advanceVersionedConfig();
        }

        // 更新或重置 keySettingsCache
        if (!KeyManager.keySettingsCache) {
            KeyManager.keySettingsCache = {};
        } else {
            for (var k in KeyManager.keySettingsCache) {
                delete KeyManager.keySettingsCache[k];
            }
        }

        // 遍历键位设定数组，更新 _root 与 keySettingsCache
        for (var i:Number = 0; i < keySettings.length; i++) {
            var keyName:String = keySettings[i][1];
            var keyValue:Number = keySettings[i][2];
            _root[keyName] = keyValue;
            KeyManager.keySettingsCache[keyName] = keyValue;
        }

        // 更新控制表（例如方向键），保持原有逻辑
        if (controlSettings != undefined) {
            controlSettings[0] = _root.上键;
            controlSettings[1] = _root.下键;
            controlSettings[2] = _root.左键;
            controlSettings[3] = _root.右键;
        }

        // 订阅绑定属于逻辑键名；键码变化后重建物理投影，旧订阅立即跟随新键。
        if (!passive || bindingsChanged) rebuildWatchedBindings(!bindingsChanged);
        if (bindingsChanged) {
            var timer:Object = _root.帧计时器;
            if (timer != null && typeof timer.onPassiveKeySettingsChanged == "function")
                timer.onPassiveKeySettingsChanged();
        }
    }

    /** 返回与输入完全解耦的三元组副本。 */
    public static function copyKeySettings(source:Array):Array {
        var copied:Array = [];
        if (!(source instanceof Array)) return copied;
        for (var i:Number = 0; i < source.length; i++) {
            var row:Object = source[i];
            if (!(row instanceof Array) || row.length < 3) continue;
            copied.push([row[0], String(row[1]), Number(row[2])]);
        }
        return copied;
    }

    /**
     * 按 defaults 的 ID/顺序生成权威表；source 中同 ID 的合法键码优先，否则回落默认值。
     * 额外未知 ID 会被丢弃，避免存档内容扩张成未注册的 _root 写入口。
     */
    public static function normalizeKeySettings(source:Array, defaults:Array):Array {
        var authority:Array = (defaults instanceof Array && defaults.length > 0)
            ? defaults : source;
        var normalized:Array = [];
        lastNormalizationMigrationInfo = null;
        if (!(authority instanceof Array)) return normalized;

        // 先冻结全部历史注册 ID 的有效值，以及其他缺失 ID 将采用的默认值。
        // 新切换键随后只能从真正空闲的合法键中选择，不能偷走旧绑定。
        var selectedById:Object = {};
        var usedCodes:Object = {};
        for (var scanIndex:Number = 0; scanIndex < authority.length; scanIndex++) {
            var scanDefault:Object = authority[scanIndex];
            if (!(scanDefault instanceof Array) || scanDefault.length < 3) continue;
            var scanId:String = String(scanDefault[1]);
            var scanSelected:Object = findSettingById(source, scanId);
            var scanCode:Number = scanSelected == null ? NaN : Number(scanSelected[2]);
            var scanValid:Boolean = !isNaN(scanCode) && hasKeyName(scanCode);
            if (scanValid) selectedById[scanId] = scanSelected;

            if (scanId != DRUG_SWITCH_ID) {
                var reservedCode:Number = scanValid ? scanCode : Number(scanDefault[2]);
                if (!isNaN(reservedCode) && hasKeyName(reservedCode)) {
                    usedCodes[reservedCode] = true;
                }
            } else if (scanValid) {
                usedCodes[scanCode] = true;
            }
        }

        for (var i:Number = 0; i < authority.length; i++) {
            var defaultRow:Object = authority[i];
            if (!(defaultRow instanceof Array) || defaultRow.length < 3) continue;
            var id:String = String(defaultRow[1]);
            var selected:Object = selectedById[id];
            var code:Number = selected == null ? Number(defaultRow[2]) : Number(selected[2]);
            if (id == DRUG_SWITCH_ID && selected == null) {
                code = chooseDrugSwitchMigrationCode(usedCodes, authority);
                lastNormalizationMigrationInfo = {
                    id:DRUG_SWITCH_ID,
                    defaultCode:DRUG_SWITCH_DEFAULT_CODE,
                    assignedCode:code
                };
                usedCodes[code] = true;
            } else if (isNaN(code) || !hasKeyName(code)) {
                code = Number(defaultRow[2]);
            }
            normalized.push([defaultRow[0], id, code]);
        }
        return normalized;
    }

    /** 只读查询：历史键位归一是否仍未经过成功的全量存盘。 */
    public static function hasPendingKeySettingsMigration():Boolean {
        return keySettingsMigrationPending;
    }

    /** 返回药剂组切换键自动分配结果的副本；其他历史归一只影响 pending，不伪造信息。 */
    public static function getPendingKeySettingsMigrationInfo():Object {
        if (!keySettingsMigrationPending || keySettingsMigrationInfo == null) return null;
        return copyMigrationInfo(keySettingsMigrationInfo);
    }

    /** 仅允许权威存盘成功路径清除。 */
    public static function clearPendingKeySettingsMigration():Void {
        keySettingsMigrationPending = false;
        keySettingsMigrationInfo = null;
        lastNormalizationMigrationInfo = null;
    }

    private static function findSettingById(source:Array, id:String):Object {
        if (!(source instanceof Array)) return null;
        for (var i:Number = 0; i < source.length; i++) {
            var candidate:Object = source[i];
            if (candidate instanceof Array && candidate.length >= 3
                    && String(candidate[1]) == id) {
                return candidate;
            }
        }
        return null;
    }

    private static function chooseDrugSwitchMigrationCode(usedCodes:Object, defaults:Array):Number {
        if (isAvailableMigrationCode(DRUG_SWITCH_DEFAULT_CODE, usedCodes)) {
            return DRUG_SWITCH_DEFAULT_CODE;
        }

        for (var i:Number = 0; i < DRUG_SWITCH_FALLBACK_CODES.length; i++) {
            var preferred:Number = Number(DRUG_SWITCH_FALLBACK_CODES[i]);
            if (isAvailableMigrationCode(preferred, usedCodes)) return preferred;
        }

        if (defaults instanceof Array) {
            for (i = 0; i < defaults.length; i++) {
                var row:Object = defaults[i];
                if (!(row instanceof Array) || row.length < 3) continue;
                var defaultCode:Number = Number(row[2]);
                if (isAvailableMigrationCode(defaultCode, usedCodes)) return defaultCode;
            }
        }

        // keyMap 当前最大键码为 222；升序扫描固定上界保证结果不受 Object 枚举顺序影响。
        for (var code:Number = 0; code <= 255; code++) {
            if (isAvailableMigrationCode(code, usedCodes)) return code;
        }

        // 正常映射表不可能耗尽；保底保持默认值，避免生成 NaN root 写入口。
        return DRUG_SWITCH_DEFAULT_CODE;
    }

    private static function isAvailableMigrationCode(code:Number, usedCodes:Object):Boolean {
        if (isNaN(code) || !hasKeyName(code) || usedCodes[code] === true) return false;
        if (code == 27 || (code >= 112 && code <= 123)) return false;
        return true;
    }

    private static function copyMigrationInfo(info:Object):Object {
        if (info == null) return null;
        return {
            id:String(info.id),
            defaultCode:Number(info.defaultCode),
            assignedCode:Number(info.assignedCode)
        };
    }

    private static function sameKeySettingsByIdAndCode(left:Array, right:Array):Boolean {
        if (!(left instanceof Array) || !(right instanceof Array) || left.length != right.length) {
            return false;
        }
        for (var i:Number = 0; i < left.length; i++) {
            if (!(left[i] instanceof Array) || !(right[i] instanceof Array)
                    || String(left[i][1]) != String(right[i][1])
                    || Number(left[i][2]) != Number(right[i][2])) {
                return false;
            }
        }
        return true;
    }

    /** 清理按键时序状态，避免改键瞬间把旧物理键的半次按压带到新键。 */
    private static function resetTransientFeatureState():Void {
        for (var longName:String in longPressConfigs) {
            longPressConfigs[longName].startFrame = -1;
            longPressConfigs[longName].triggered = false;
        }
        for (var tapName:String in doubleTapConfigs) {
            doubleTapConfigs[tapName].lastTapFrame = -1;
        }
        for (var repeatName:String in repeatConfigs) {
            repeatConfigs[repeatName].lastTriggerFrame = -1;
        }
        for (var i:Number = 0; i < combinationConfigs.length; i++) {
            combinationConfigs[i].active = false;
        }
    }

    /** 从逻辑订阅集合重建当前物理键轮询表。 */
    private static function rebuildWatchedBindings(keepPassiveHolds:Boolean):Void {
        var passive:Boolean = _root.GameInput.passiveActive === true;
        var previousStates:Object = keyStates;
        watchedKeys = {};
        watchedKeyNames = {};
        watchedEventNames = {};
        keyStates = {};

        for (var keyName:String in watchedLogicalNames) {
            var code:Number = getKeySetting(keyName);
            if (isNaN(code)) continue;
            watchedKeys[code] = true;
            if (!(watchedKeyNames[code] instanceof Array)) watchedKeyNames[code] = [];
            if (!(watchedEventNames[code] instanceof Array)) watchedEventNames[code] = [];
            watchedKeyNames[code].push(keyName);
            watchedEventNames[code].push({
                down:"KeyDown_" + keyName,
                up:"KeyUp_" + keyName
            });
            if (keyStates[code] == undefined) {
                keyStates[code] = passive
                    ? keepPassiveHolds && previousStates[code] === true : Key.isDown(code);
            }
        }
        if (!passive || !keepPassiveHolds) resetTransientFeatureState();
    }

    /** 只读诊断：用于冻结“既有逻辑订阅在改键后跟随新物理键”的契约。 */
    public static function resolvesWatchedBinding(keyName:String, keycode:Number):Boolean {
        var names:Array = watchedKeyNames[keycode];
        if (!(names instanceof Array)) return false;
        for (var i:Number = 0; i < names.length; i++) {
            if (String(names[i]) == keyName) return true;
        }
        return false;
    }

    /**
     * getKeySetting(keyName): 根据键名获取对应的键码。
     *
     * @param keyName:String - 键名
     * @return Number - 对应的键码，如不存在返回 NaN。
     */
    public static function getKeySetting(keyName:String):Number {
        return KeyManager.keySettingsCache[keyName];
    }

    /**
     * isKeyDown(keyName): 判断指定键是否处于按下状态。
     *
     * @param keyName:String - 键名
     * @return Boolean - 如果键被按下返回 true，否则返回 false。
     */
    public static function isKeyDown(keyName:String):Boolean {
        var code:Number = getKeySetting(keyName);
        if (isNaN(code)) {
            return false;
        }
        // Level queries share the committed snapshot even inside an edge callback.
        if (_root.GameInput.passiveActive === true) return Key.isDown(code);
        return keyStates[code] === true;
    }

    //============================
    // KeyDown / KeyUp 事件的订阅及取消接口
    //============================
    /**
     * onKeyDown(keyName, callback, scope):
     *   订阅指定键按下事件，事件名格式为 "KeyDown_键名"，
     *   同时通过 ensureWatchedKey() 确保该键加入监听范围。
     *
     * @param keyName:String - 键名
     * @param callback:Function - 回调函数
     * @param scope:Object - 回调执行时的作用域
     */
    public static function onKeyDown(keyName:String, callback:Function, scope:Object):Void {
        eventBus.subscribe("KeyDown_" + keyName, callback, scope);
        ensureWatchedKey(keyName);
    }
    /**
     * offKeyDown(keyName, callback): 取消订阅指定键的按下事件。
     *
     * @param keyName:String - 键名
     * @param callback:Function - 之前订阅时的回调函数
     */
    public static function offKeyDown(keyName:String, callback:Function):Void {
        eventBus.unsubscribe("KeyDown_" + keyName, callback);
    }
    /**
     * onceKeyDown(keyName, callback, scope): 订阅一次性按下事件，
     *   回调触发一次后自动取消订阅，同时确保键在监听范围内。
     *
     * @param keyName:String - 键名
     * @param callback:Function - 回调函数
     * @param scope:Object - 作用域
     */
    public static function onceKeyDown(keyName:String, callback:Function, scope:Object):Void {
        eventBus.subscribeOnce("KeyDown_" + keyName, callback, scope);
        ensureWatchedKey(keyName);
    }

    /**
     * onKeyUp(keyName, callback, scope):
     *   订阅指定键松开事件，事件名格式为 "KeyUp_键名"，
     *   同时确保该键加入监听范围。
     *
     * @param keyName:String - 键名
     * @param callback:Function - 回调函数
     * @param scope:Object - 作用域
     */
    public static function onKeyUp(keyName:String, callback:Function, scope:Object):Void {
        eventBus.subscribe("KeyUp_" + keyName, callback, scope);
        ensureWatchedKey(keyName);
    }
    /**
     * offKeyUp(keyName, callback): 取消订阅指定键的松开事件。
     *
     * @param keyName:String - 键名
     * @param callback:Function - 回调函数
     */
    public static function offKeyUp(keyName:String, callback:Function):Void {
        eventBus.unsubscribe("KeyUp_" + keyName, callback);
    }
    /**
     * onceKeyUp(keyName, callback, scope): 订阅一次性松开事件，
     *   回调触发一次后自动取消订阅，同时确保该键加入监听范围。
     *
     * @param keyName:String - 键名
     * @param callback:Function - 回调函数
     * @param scope:Object - 作用域
     */
    public static function onceKeyUp(keyName:String, callback:Function, scope:Object):Void {
        eventBus.subscribeOnce("KeyUp_" + keyName, callback, scope);
        ensureWatchedKey(keyName);
    }

    /**
     * ensureWatchedKey(keyName):
     *   确保指定的键加入 watchedKeys，并更新 watchedKeyNames 与事件名缓存 watchedEventNames。
     *
     * @param keyName:String - 键名
     */
    private static function ensureWatchedKey(keyName:String):Void {
        var code:Number = getKeySetting(keyName);
        if (!isNaN(code)) {
            watchedLogicalNames[keyName] = true;
            rebuildWatchedBindings(true);
        }
    }

    //============================
    // 长按 (LongPress) 事件接口
    //============================
    /**
     * onLongPress(keyName, thresholdFrames, callback, scope):
     *   订阅长按事件，当指定键持续按下达到 thresholdFrames 帧时，
     *   触发事件，事件名为 "LongPress_键名"（已缓存）。
     *   同时确保该键加入监听范围。
     *
     * @param keyName:String - 键名
     * @param thresholdFrames:Number - 长按阈值（帧数）
     * @param callback:Function - 回调函数
     * @param scope:Object - 作用域
     */
    public static function onLongPress(
        keyName:String, 
        thresholdFrames:Number, 
        callback:Function, 
        scope:Object
    ):Void {
        eventBus.subscribe("LongPress_" + keyName, callback, scope);
        var code:Number = getKeySetting(keyName);
        if (!isNaN(code)) {
            // 在配置表中记录长按相关参数与缓存事件名
            longPressConfigs[keyName] = {
                threshold: thresholdFrames,
                startFrame: -1,
                triggered: false,
                eventName: "LongPress_" + keyName
            };
            hasLongPress = true;
            ensureWatchedKey(keyName);
        }
    }
    /**
     * offLongPress(keyName, callback): 取消指定键的长按事件订阅。
     *
     * @param keyName:String - 键名
     * @param callback:Function - 回调函数
     */
    public static function offLongPress(keyName:String, callback:Function):Void {
        eventBus.unsubscribe("LongPress_" + keyName, callback);
        delete longPressConfigs[keyName];
        checkLongPressEmpty();
    }
    /**
     * checkLongPressEmpty(): 检查长按配置表是否为空，若为空则关闭长按功能标志。
     */
    private static function checkLongPressEmpty():Void {
        for (var k:String in longPressConfigs) {
            return;
        }
        hasLongPress = false;
    }

    //============================
    // 组合键 (Combination) 事件接口
    //============================
    /**
     * onCombination(combinationName, keyNames, callback, scope, continuous):
     *   订阅组合键事件，当 keyNames 数组中所有键同时按下时，
     *   触发事件，事件名格式为 "Combination_组合名称"（已缓存）。
     *   参数 continuous 控制是否连续触发（每帧触发）或仅触发一次。
     *
     * @param combinationName:String - 组合键事件名称，如 "Ctrl+C"
     * @param keyNames:Array - 参与组合的键名数组
     * @param callback:Function - 回调函数
     * @param scope:Object - 作用域
     * @param continuous:Boolean - 是否连续触发（可选，默认 false）
     */
    public static function onCombination(
        combinationName:String,
        keyNames:Array,
        callback:Function,
        scope:Object,
        continuous:Boolean
    ):Void {
        if (continuous == undefined) continuous = false;
        var eventN:String = "Combination_" + combinationName;
        eventBus.subscribe(eventN, callback, scope);

        var logicalNames:Array = [];
        // 保留逻辑键名；物理键码在 poll 时解析，确保改键后组合订阅继续有效。
        for (var i:Number = 0; i < keyNames.length; i++) {
            var logicalName:String = String(keyNames[i]);
            var c:Number = getKeySetting(logicalName);
            if (!isNaN(c)) {
                logicalNames.push(logicalName);
                ensureWatchedKey(logicalName);
            }
        }
        // 添加组合键配置到数组中
        combinationConfigs.push({
            combinationName: combinationName,
            keyNames: logicalNames,
            continuous: continuous,
            active: false,
            eventName: eventN
        });
        hasCombination = true;
    }
    /**
     * offCombination(combinationName, callback): 取消指定组合键事件订阅。
     *
     * @param combinationName:String - 组合键事件名称
     * @param callback:Function - 回调函数
     */
    public static function offCombination(
        combinationName:String, 
        callback:Function
    ):Void {
        eventBus.unsubscribe("Combination_" + combinationName, callback);
        // 遍历组合键配置数组，移除匹配的项
        for (var i:Number = combinationConfigs.length - 1; i >= 0; i--) {
            if (combinationConfigs[i].combinationName == combinationName) {
                combinationConfigs.splice(i, 1);
            }
        }
        checkCombinationEmpty();
    }
    /**
     * checkCombinationEmpty(): 检查组合键配置数组是否为空，更新 hasCombination 标志。
     */
    private static function checkCombinationEmpty():Void {
        hasCombination = (combinationConfigs.length > 0);
    }

    //============================
    // 双击 (DoubleTap) 事件接口
    //============================
    /**
     * onDoubleTap(keyName, intervalFrames, callback, scope):
     *   订阅双击事件，当指定键在 intervalFrames 帧内连续按下两次时，
     *   触发事件，事件名格式为 "DoubleTap_键名"（已缓存）。
     *
     * @param keyName:String - 键名
     * @param intervalFrames:Number - 双击允许的最大帧间隔
     * @param callback:Function - 回调函数
     * @param scope:Object - 作用域
     */
    public static function onDoubleTap(
        keyName:String, 
        intervalFrames:Number, 
        callback:Function, 
        scope:Object
    ):Void {
        eventBus.subscribe("DoubleTap_" + keyName, callback, scope);
        var code:Number = getKeySetting(keyName);
        if (!isNaN(code)) {
            doubleTapConfigs[keyName] = {
                interval: intervalFrames,
                lastTapFrame: -1,
                eventName: "DoubleTap_" + keyName
            };
            hasDoubleTap = true;
            ensureWatchedKey(keyName);
        }
    }
    /**
     * offDoubleTap(keyName, callback): 取消指定键的双击事件订阅。
     *
     * @param keyName:String - 键名
     * @param callback:Function - 回调函数
     */
    public static function offDoubleTap(keyName:String, callback:Function):Void {
        eventBus.unsubscribe("DoubleTap_" + keyName, callback);
        delete doubleTapConfigs[keyName];
        checkDoubleTapEmpty();
    }
    /**
     * checkDoubleTapEmpty(): 检查双击配置表是否为空，更新 hasDoubleTap 标志。
     */
    private static function checkDoubleTapEmpty():Void {
        for (var k:String in doubleTapConfigs) {
            return;
        }
        hasDoubleTap = false;
    }

    //============================
    // 重复触发 (Repeat) 事件接口
    //============================
    /**
     * onRepeat(keyName, intervalFrames, callback, scope):
     *   订阅重复触发事件，当指定键持续按下，每隔 intervalFrames 帧触发一次，
     *   事件名格式为 "Repeat_键名"（已缓存）。
     *
     * @param keyName:String - 键名
     * @param intervalFrames:Number - 重复触发的间隔帧数
     * @param callback:Function - 回调函数
     * @param scope:Object - 作用域
     */
    public static function onRepeat(
        keyName:String, 
        intervalFrames:Number, 
        callback:Function, 
        scope:Object
    ):Void {
        eventBus.subscribe("Repeat_" + keyName, callback, scope);
        var code:Number = getKeySetting(keyName);
        if (!isNaN(code)) {
            repeatConfigs[keyName] = {
                interval: intervalFrames,
                lastTriggerFrame: -1,
                eventName: "Repeat_" + keyName
            };
            hasRepeat = true;
            ensureWatchedKey(keyName);
        }
    }
    /**
     * offRepeat(keyName, callback): 取消指定键的重复触发事件订阅。
     *
     * @param keyName:String - 键名
     * @param callback:Function - 回调函数
     */
    public static function offRepeat(keyName:String, callback:Function):Void {
        eventBus.unsubscribe("Repeat_" + keyName, callback);
        delete repeatConfigs[keyName];
        checkRepeatEmpty();
    }
    /**
     * checkRepeatEmpty(): 检查重复触发配置表是否为空，更新 hasRepeat 标志。
     */
    private static function checkRepeatEmpty():Void {
        for (var k:String in repeatConfigs) {
            return;
        }
        hasRepeat = false;
    }

    //============================
    // 动态修改监听按键范围接口
    //============================
    /**
     * updateWatchedKeys(newKeyNames):
     *   通过传入的键名数组，重新构建 watchedKeys、watchedKeyNames、keyStates 以及
     *   watchedEventNames 的内容。便于只监听指定的按键，避免不必要的轮询消耗。
     *
     * @param newKeyNames:Array - 需要监听的键名数组，例如 ["互动键", "武器技能键"]
     */
    public static function updateWatchedKeys(newKeyNames:Array):Void {
        watchedLogicalNames = {};
        for (var i:Number = 0; i < newKeyNames.length; i++) {
            var name:String = newKeyNames[i];
            var code:Number = getKeySetting(name);
            if (!isNaN(code)) watchedLogicalNames[name] = true;
        }
        rebuildWatchedBindings(true);
    }

    //============================
    // 带生命周期管理的扩展方法（自动取消订阅）
    //============================
    /**
     * onKeyDownL(keyName, callback, scope, host):
     *   带生命周期管理的 KeyDown 事件订阅，
     *   当 host MovieClip 卸载时自动取消订阅。
     *
     * @param keyName:String - 键名
     * @param callback:Function - 回调函数
     * @param scope:Object - 作用域
     * @param host:MovieClip - 托管生命周期的 MovieClip 对象
     */
    public static function onKeyDownL(keyName:String, callback:Function, scope:Object, host:MovieClip):Void {
        onKeyDown(keyName, callback, scope);
        var unsubFunc:Function = function() {
            KeyManager.offKeyDown(keyName, callback);
        };
        host = host || scope || _root;
        EventCoordinator.addUnloadCallback(host, unsubFunc);
    }

    /**
     * onceKeyDownL(keyName, callback, scope, host):
     *   带生命周期管理的一次性 KeyDown 事件订阅，
     *   回调触发后自动取消订阅，并在 host 卸载时取消订阅。
     */
    public static function onceKeyDownL(keyName:String, callback:Function, scope:Object, host:MovieClip):Void {
        onceKeyDown(keyName, callback, scope);
        var unsubFunc:Function = function() {
            KeyManager.offKeyDown(keyName, callback);
        };
        host = host || scope || _root;
        EventCoordinator.addUnloadCallback(host, unsubFunc);
    }

    /**
     * onKeyUpL(keyName, callback, scope, host):
     *   带生命周期管理的 KeyUp 事件订阅，
     *   当 host 卸载时自动取消订阅。
     */
    public static function onKeyUpL(keyName:String, callback:Function, scope:Object, host:MovieClip):Void {
        onKeyUp(keyName, callback, scope);
        var unsubFunc:Function = function() {
            KeyManager.offKeyUp(keyName, callback);
        };
        host = host || scope || _root;
        EventCoordinator.addUnloadCallback(host, unsubFunc);
    }

    /**
     * onceKeyUpL(keyName, callback, scope, host):
     *   带生命周期管理的一次性 KeyUp 事件订阅，触发后自动取消订阅。
     */
    public static function onceKeyUpL(keyName:String, callback:Function, scope:Object, host:MovieClip):Void {
        onceKeyUp(keyName, callback, scope);
        var unsubFunc:Function = function() {
            KeyManager.offKeyUp(keyName, callback);
        };
        host = host || scope || _root;
        EventCoordinator.addUnloadCallback(host, unsubFunc);
    }

    /**
     * onLongPressL(keyName, thresholdFrames, callback, scope, host):
     *   带生命周期管理的长按事件订阅，自动管理订阅生命周期。
     */
    public static function onLongPressL(
        keyName:String, 
        thresholdFrames:Number, 
        callback:Function, 
        scope:Object, 
        host:MovieClip
    ):Void {
        onLongPress(keyName, thresholdFrames, callback, scope);
        var unsubFunc:Function = function() {
            KeyManager.offLongPress(keyName, callback);
        };
        host = host || scope || _root;
        EventCoordinator.addUnloadCallback(host, unsubFunc);
    }

    /**
     * onCombinationL(combinationName, keyNames, callback, scope, continuous, host):
     *   带生命周期管理的组合键事件订阅。
     */
    public static function onCombinationL(
        combinationName:String,
        keyNames:Array,
        callback:Function,
        scope:Object,
        continuous:Boolean,
        host:MovieClip
    ):Void {
        onCombination(combinationName, keyNames, callback, scope, continuous);
        var unsubFunc:Function = function() {
            KeyManager.offCombination(combinationName, callback);
        };
        host = host || scope || _root;
        EventCoordinator.addUnloadCallback(host, unsubFunc);
    }

    /**
     * onDoubleTapL(keyName, intervalFrames, callback, scope, host):
     *   带生命周期管理的双击事件订阅。
     */
    public static function onDoubleTapL(
        keyName:String, 
        intervalFrames:Number, 
        callback:Function, 
        scope:Object, 
        host:MovieClip
    ):Void {
        onDoubleTap(keyName, intervalFrames, callback, scope);
        var unsubFunc:Function = function() {
            KeyManager.offDoubleTap(keyName, callback);
        };
        host = host || scope || _root;
        EventCoordinator.addUnloadCallback(host, unsubFunc);
    }

    /**
     * onRepeatL(keyName, intervalFrames, callback, scope, host):
     *   带生命周期管理的重复触发事件订阅。
     */
    public static function onRepeatL(
        keyName:String, 
        intervalFrames:Number, 
        callback:Function, 
        scope:Object, 
        host:MovieClip
    ):Void {
        onRepeat(keyName, intervalFrames, callback, scope);
        var unsubFunc:Function = function() {
            KeyManager.offRepeat(keyName, callback);
        };
        host = host || scope || _root;
        EventCoordinator.addUnloadCallback(host, unsubFunc);
    }
}
