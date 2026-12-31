
// ==================== SaveManager shim 层 ====================
// 注意：不能用 var sm = SaveManager.getInstance() 然后闭包捕获 sm
// 因为帧脚本局部变量在 asLoader 卸载后被回收（AS2 闭包陷阱）
// 每个委托函数必须每次调用时通过 SaveManager.getInstance() 获取实例

// 初始化 SaveManager 单例（确保构造运行）
SaveManager.getInstance();
// 启动前门建角命令与 attempt-bound SceneReady 监听全部驻留在 class 内；
// 帧脚本只做同步 install，避免 asLoader 卸载后闭包局部变量失效。
CharacterCreationService.install();

_root.存档系统 = {dirtyMark:false};

_root.读取本地存盘 = function() { SaveManager.getInstance().preload(); };
_root.读取存盘 = function() { return SaveManager.getInstance().loadAll(); };
_root.是否存过盘 = function() { return SaveManager.getInstance().hasSaveData(); };
_root.存档恢复等待中 = function() { return SaveManager.getInstance().isRecoveryPending(); };

SaveManager.getInstance().installSaveApiShims();

// Agent 专用：启动器已完成 Protocol 2 存档决议后，自动执行原 UI 的“进入游戏”动作。
// 必须跳到主时间轴“读盘”帧，让原流程统一负责 loadAll、任务恢复、出生点和地图跳转；
// 不可在这里提前 loadAll，否则会消费 launcher snapshot 后停留在主菜单。
_root.agentEnterResolvedSave = function() {
    // 与标题画面“进入游戏”同构：先推送 s:1 唤醒 NativeHud，再进入读盘帧。
    // 本入口在 asLoader frame3 定义，而 notifyGameEntered 到 frame41 才注入；
    // 过早调用必须 fail-closed，不能继续消费 launcher snapshot。
    if (typeof _root.notifyGameEntered != "function") {
        _root.debugLastResult = "agentEnterResolvedSave blocked: notifyGameEntered unavailable";
        return false;
    }
    _root.notifyGameEntered();
    if (_root._saveRuntimeLoaded == true) {
        _root.debugLastResult = "agentEnterResolvedSave already loaded role=" + _root.角色名 + " level=" + _root.等级;
        return true;
    }
    _root.debugLastResult = "agentEnterResolvedSave goto read frame";
    _root.gotoAndStop("读盘");
    return true;
};

_root.允许存档 = true;
