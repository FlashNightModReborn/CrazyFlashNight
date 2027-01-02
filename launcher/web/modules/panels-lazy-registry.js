/**
 * Panels Lazy Registry — 多个 panel 的依赖声明 + 占位注册。
 *
 * 这里只声明依赖；真正的 Panels.register('id', {create, onOpen, ...}) 由各 panel.js 自己
 * 在被加载时执行。Panels.open(id) 命中 _lazy entry 时，先按依赖列表注入 <script>，
 * 加载完成后调 registerFn() —— 由于各 panel.js 是顶层 IIFE 自注册风格，registerFn 通常空函数即可。
 *
 * 共享依赖：
 *  - minigames/shared/host-bridge.js 被 lockbox / pinalign / gobang / blackmarket / warlord 共用，
 *    LazyLoader 内置 url 去重，列多次只会真正加载一次。
 *
 * 不在这里管：
 *  - map-panel-data.js 是 map-hud (常驻 HUD) + map panel 共享，仍 boot 同步加载
 *  - CSS 仍在 overlay.html head 里 boot 加载（量小且非热点）
 */
(function() {
    'use strict';

    if (typeof Panels === 'undefined' || typeof LazyLoader === 'undefined') {
        console.error('[panels-lazy-registry] Panels or LazyLoader not loaded');
        return;
    }

    // 各 panel 的 IIFE 自注册执行后，会调 Panels.register('id', {...}) 覆盖 _lazy 占位。
    // 所以 registerFn 在大多数情况下是空 noop。
    function noop() {}
    Panels.registerLazy('map-workbench',
        ['modules/panel-runtime.js', 'modules/workbench-lifecycle.js', 'modules/workbench-focus.js',
         'modules/workbench-primitives.js', 'modules/workbench-profile.js', 'modules/workbench.js', 'modules/workbench-components.js',
         'modules/map/authoring/controls.js', 'modules/map/authoring/editors.js', 'modules/map/authoring/help.js', 'modules/map-workbench.js'], noop);

    Panels.registerLazy('asset-workbench',
          ['modules/panel-runtime.js', 'modules/workbench-lifecycle.js',
         'modules/workbench-focus.js', 'modules/workbench-primitives.js',
         'modules/workbench-profile.js', 'modules/workbench.js',
           'modules/workbench-components.js', 'modules/asset-workbench-help.js',
           'modules/asset-timeline.js', 'modules/dressup-doll-renderer.js',
         'modules/asset-workbench.js'], noop);

    Panels.registerLazy('book-comic', ['modules/book-comic-content.js', 'modules/book-comic-panel.js'], noop);

    // ── ragchat（通讯终端：iframe 承载本机 cfn-rag 内嵌聊天页面）──
    Panels.registerLazy('ragchat', ['modules/ragchat.js'], noop);

    // ── tablet（平板电脑：基建/联络/图鉴 Hub；素材由 tools/bake-tablet-assets.js 烘焙）──
    // panel-runtime 供 domain 信封 mux；shop-portrait-resolver 供联络视图解析 NPC 头像；
    // workbench-focus 管理基建报价弹窗的焦点和底层禁用。
    // 图标复用 overlay boot 的 Icons；重复执行 icons.js 会清空已加载的 manifest。
    Panels.registerLazy('tablet',
        ['modules/panel-runtime.js',
         'modules/workbench-lifecycle.js', 'modules/workbench-focus.js',
         'modules/shop-portrait-resolver.js', 'modules/tablet.js'], noop);

    Panels.registerLazy('bookshelf',
        ['modules/panel-runtime.js',
         'modules/asset-timeline.js',
         'modules/dressup-doll-renderer.js',
         'modules/merc-portrait-renderer.js',
         'modules/bootstrap-save-portraits.js',
         'modules/bootstrap-save-equipment.js',
         'modules/bookshelf-signature.js',
         'modules/bookshelf-runtime.js',
         'modules/bookshelf-viewmodel.js',
         'modules/bookshelf-media.js',
         'modules/bookshelf-reader.js',
         'modules/bookshelf-original.js',
         'modules/bookshelf-panel.js'],
        noop);

    // ── kshop ──
    Panels.registerLazy('kshop',
        ['modules/panel-runtime.js',
         'modules/workbench-lifecycle.js',
         'modules/workbench-focus.js',
         'modules/workbench-primitives.js',
         'modules/workbench-profile.js',
         'modules/workbench.js',
         'modules/workbench-components.js',
         'modules/item-filter.js',
         'modules/kshop-runtime.js',
         'modules/inventory-runtime.js',
         'modules/grade-presentation.js',
         'modules/inventory-ui.js',
         'modules/kshop-views.js',
         'modules/kshop-cart-controller.js',
         'modules/kshop-catalog-presenter.js',
         'modules/kshop-owned-inventory-presenter.js',
         'modules/kshop-tooltip-presenter.js',
         'modules/kshop-procurement-navigation.js',
         'modules/kshop-claim-batch.js',
         'modules/kshop.js'],
        noop);

    // ── 背包—战备箱（独立 inventory-domain 工作台，不进入商城生命周期）──
    Panels.registerLazy('workbench',
        ['modules/panel-runtime.js',
         'modules/workbench-lifecycle.js',
         'modules/workbench-focus.js',
         'modules/workbench-primitives.js',
         'modules/workbench-profile.js',
         'modules/workbench.js',
         'modules/workbench-components.js',
         'modules/item-filter.js',
         'modules/inventory-runtime.js',
         'modules/grade-presentation.js',
         'modules/inventory-ui.js',
         'modules/inventory-workbench-config.js',
         'modules/inventory-workbench-preparation-menu.js',
         'modules/inventory-workbench-navigation.js',
         'modules/inventory-workbench-header.js',
         'modules/inventory-workbench-quick-transfer.js',
         'generated/guidance-catalog.js', 'generated/tutorial-journeys.js',
         'modules/guidance-inventory-demo.js', 'modules/guidance-tutorials.js',
         'modules/inventory-workbench-owned-view.js',
         'modules/inventory-workbench-stash-source.js',
         'modules/inventory-workbench-storage-source.js',
         'modules/inventory-workbench-storage-controls.js',
         'modules/equipment-compare.js',
         'modules/inventory-workbench-feature-loader.js',
         'modules/inventory-workbench-stash-navigation.js',
         'modules/inventory-storage-workbench.js',
         'modules/inventory-workbench.js'],
        noop);

    // ── 地图资源箱战利品（独立 loot domain；背包 ← 战利品单向 transfer-pair）──
    // 顺序固定为共享 runtime/lifecycle/focus/primitives/components，再到 feature 与 facade。
    Panels.registerLazy('loot',
        ['modules/panel-runtime.js',
         'modules/workbench-lifecycle.js',
         'modules/workbench-focus.js',
         'modules/workbench-primitives.js',
         'modules/workbench-profile.js',
         'modules/workbench.js',
          'modules/workbench-components.js',
          'modules/grade-presentation.js',
          'modules/inventory-ui.js',
          'modules/portrait-resolver.js',
          'modules/inventory-runtime.js',
         'modules/loot/loot-runtime.js',
         'modules/loot/loot-state.js',
         'modules/loot/loot-view.js',
         'modules/loot/loot-organizer.js',
         'modules/loot/loot-panel.js'],
        noop);

    // ── NPC 金币商店（商品目录 + 背包/材料/情报同级 View）──
    Panels.registerLazy('npcshop',
        ['modules/panel-runtime.js',
         'modules/workbench-lifecycle.js',
         'modules/workbench-focus.js',
         'modules/workbench-primitives.js',
         'modules/workbench-profile.js',
         'modules/workbench.js',
         'modules/workbench-components.js',
         'modules/item-filter.js',
         'modules/inventory-runtime.js',
         'modules/grade-presentation.js',
         'modules/inventory-ui.js',
         'modules/npcshop-runtime.js',
         'modules/npcshop-themes.js',
         'modules/shop-portrait-resolver.js',
         'modules/npcshop-keeper.js',
         'modules/npcshop-material-navigation.js',
         'modules/npcshop-secondary-pages.js',
         'modules/npcshop.js'],
        noop);

    // ── 合成工作台（配方目录 + Flash 权威预览/一次性提交）──
    Panels.registerLazy('crafting',
        ['modules/panel-runtime.js',
         'modules/workbench-lifecycle.js',
         'modules/workbench-focus.js',
         'modules/workbench-primitives.js',
         'modules/workbench-profile.js',
         'modules/workbench.js',
         'modules/workbench-components.js',
         'modules/item-filter.js',
         'modules/portrait-resolver.js',
         'modules/shop-portrait-resolver.js',
         'modules/asset-timeline.js',
         'modules/dressup-doll-renderer.js',
         'modules/workbench-inspection-viewport.js',
         'modules/equipment-inspector.js',
         'modules/crafting-inspector.js',
         'modules/crafting-materials.js',
         'modules/crafting-detail-presenter.js',
         'modules/inventory-runtime.js',
         'modules/crafting-runtime.js',
         'modules/crafting-workshop-session.js',
         'modules/cooking.js',
         'modules/chemistry.js',
         'modules/commune.js',
         'modules/bartending.js',
         'modules/armory.js',
         'modules/ironspear.js',
         'modules/crafting.js'],
        noop);

    // ── 床铺睡眠：原画拨针闹钟，AS2 权威一次性跳时 ──
    Panels.registerLazy('sleep',
        ['modules/panel-runtime.js', 'assets/sleep/palette.js', 'modules/sleep-runtime.js', 'modules/sleep-panel.js'], noop);

    // ── 健身房全程训练：AS2 提供目录并裁决完成结算 ──
    Panels.registerLazy('gym',
        ['modules/workbench-lifecycle.js',
         'modules/workbench-focus.js',
         'modules/workbench-primitives.js',
         'modules/workbench-profile.js',
         'modules/workbench.js',
         'modules/workbench-components.js',
         'modules/asset-timeline.js',
         'modules/dressup-doll-renderer.js',
         'modules/character-appearance-preview.js',
         'modules/gym/gym-motion-renderer.js',
         'modules/gym/gym-panel.js'], noop);

    // ── 医务室整形（共享身份控件与稳定取景，AS2 权威提交）──
    Panels.registerLazy('garage', ['modules/panel-runtime.js', 'modules/garage-purchase-runtime.js', 'modules/garage-purchase.js'], noop);

    // ── U7 地铁线路与彩蛋地图选关：AS2 保留门槛/目的地/进关权威 ──
    Panels.registerLazy('subway', ['modules/panel-runtime.js', 'modules/subway-select-runtime.js', 'modules/subway-select.js'], noop);
    Panels.registerLazy('egg-stage-select', ['modules/panel-runtime.js', 'modules/egg-stage-select-runtime.js', 'modules/egg-stage-select.js'], noop);

    Panels.registerLazy('surgery',
        ['modules/panel-runtime.js', 'modules/asset-timeline.js', 'modules/dressup-doll-renderer.js',
         'modules/character-identity-controls.js', 'modules/character-appearance-preview.js',
         'modules/plastic-surgery-runtime.js', 'modules/plastic-surgery.js'], noop);

    // ── 理发店（AS2 权威目录 + 本地纸娃娃预览 + 单一 commit）──
    // PanelScale 已由 overlay boot，不重复执行；AssetTimeline → renderer
    // 沿用现有纸娃娃消费者的显式依赖顺序。CharacterAppearancePreview
    // 是全身预览（战斗 rig 合并取景）的共享包装，位于 renderer 之后。
    Panels.registerLazy('hairdresser',
        ['modules/panel-runtime.js',
         'modules/asset-timeline.js',
         'modules/dressup-doll-renderer.js',
         'modules/character-appearance-preview.js',
         'modules/hairdresser-runtime.js',
         'modules/hairdresser.js'],
        noop);

    // ── 技能（独立 domain；不复用物品格 lease/write coordinator）──
    Panels.registerLazy('skills',
        ['modules/panel-runtime.js',
         'modules/workbench-lifecycle.js',
         'modules/workbench-focus.js',
         'modules/workbench-primitives.js',
         'modules/workbench-profile.js',
         'modules/workbench.js',
         'modules/workbench-components.js',
         'modules/item-filter.js',
         'modules/skills-runtime.js',
         'modules/skills-library.js',
         'modules/skills-trainer.js',
         'modules/skills-loadout.js',
         'modules/skills-interactions.js',
         'modules/skills-render.js',
         'modules/skills-diagnostics.js',
         'modules/skills.js'],
        noop);

    // ── help ──
    // marked.min.js 在 boot 时已加载（panel content 用 markdown 渲染）
    Panels.registerLazy('help',
        ['modules/workbench-lifecycle.js', 'modules/workbench-focus.js',
         'modules/workbench-primitives.js', 'modules/workbench-profile.js',
         'modules/workbench.js', 'modules/workbench-components.js', 'modules/grade-presentation.js',
         'modules/inventory-ui.js',
         'modules/inventory-workbench-quick-transfer.js', 'generated/guidance-catalog.js',
         'generated/tutorial-journeys.js', 'modules/guidance-inventory-demo.js',
         'modules/guidance-tutorials.js', 'modules/help-panel.js'],
        noop);

    // ── jukebox ──
    Panels.registerLazy('jukebox',
        ['modules/jukebox/jukebox-panel.js'],
        noop);

    Panels.registerLazy('stage-film', ['modules/stage-film.js'], noop);

    // ── lut-lab（LUT 实验室 v2 · dev）──
    // cube 解析器 → WebGL2 渲染器（双集合双档）→ 桥封装 → 内置 fixture → 面板壳；
    // A|B 联动检视为面板内自写共享相机实现，不依赖 workbench-inspection-viewport。
    Panels.registerLazy('lut-lab',
        ['modules/lut-lab/lut-lab-cube.js',
         'modules/lut-lab/lut-lab-renderer.js',
         'modules/lut-lab/lut-lab-bridge.js',
         'modules/lut-lab/lut-lab-fixtures.js',
         'modules/lut-lab/lut-lab-panel.js'],
        noop);

    // ── dressup ──
    // Dialogue portrait paper-doll preview. Runtime data comes from baked PNG
    // frame sequences and manifest metadata, so no Flash sampling is needed.
    Panels.registerLazy('dressup',
        ['modules/asset-timeline.js',
         'modules/dressup-doll-renderer.js',
         'modules/dressup/dressup-panel.js'],
        noop);

    // ── map ──
    // map-panel-data.js / map-fit-presets.js 已 boot 加载（map-hud 依赖），不在此列
    // stage-select-data.js 供 map panel 派生 hotspot -> 选关页签副动作，不加载 stage-select UI 本体。
    Panels.registerLazy('map',
        ['modules/map-scale-policy.js',
         'modules/map-avatar-source-data.js',
         'modules/stage-select-data.js',
         'modules/map-canvas-stage-renderer.js',
         'modules/map/map-hittest-engine.js',
         'modules/map/map-hotspot-hitcapture.js',
         'modules/map/map-scene-visual-layer.js',
         'modules/map/map-avatar-layer.js',
         'modules/map-panel.js'],
        noop);

    // ── stage-select ──
    // panel-scale.js 虽由 overlay.html boot 加载，仍按竞技场教训在 lazy 闭包内显式声明
    // （panel 之前），防 boot 顺序变化时生产冷打开缺依赖；重复加载为幂等 IIFE 重赋值。
    // stage-select-fixtures.js（P1-B 自 data 拆出）紧随 data：非纯 dev，runtime bridge 失败时
    // 面板 snapshot 合并兜底走 StageSelectData.getFixture → StageSelectFixtures，必须在 panel 之前。
    // P4-a 工程拆分：core（状态容器+跨模块工具，首载）→ card-layout（纯几何）→
    // view-model（纯数据层）→ renderer（空间 DOM 舞台+生命周期编排）→ inspector
    // （选中与难度提交 intent）→ bridge（请求信封+回包守卫）→ stage-select-panel.js 薄 facade。
    // 中间模块只守 core（+vm/renderer），跨模块调用解析于调用时（arena P4 同款纪律）。
    Panels.registerLazy('stage-select',
        ['modules/asset-timeline.js',
         'modules/dressup-doll-renderer.js',
         'modules/merc-portrait-renderer.js',
         'modules/portrait-resolver.js',
         'modules/workbench-lifecycle.js',
         'modules/workbench-focus.js',
         'modules/workbench-primitives.js',
         'modules/workbench-profile.js',
         'modules/workbench.js',
         'modules/stage-select-data.js',
         'modules/stage-select-fixtures.js',
         'modules/panel-scale.js',
          'modules/stage-select/stage-select-core.js',
          'modules/stage-select/stage-select-card-layout.js',
          'modules/stage-select/stage-select-diorama-data.js',
          'modules/stage-select/stage-select-blackiron-data.js',
          'modules/stage-select/stage-select-fallen-data.js',
          'modules/stage-select/stage-select-desert-data.js',
          'modules/stage-select/stage-select-diorama.js',
         'modules/stage-select/stage-select-view-model.js',
         'modules/stage-select/stage-select-renderer.js',
         'modules/stage-select/stage-select-inspector.js',
         'modules/stage-select/stage-select-quick.js',
         'modules/stage-select/stage-select-intel-data.js',
         'modules/stage-select/stage-select-focus.js',
         'modules/stage-select/stage-select-camera-editor.js',
         'modules/stage-select/stage-select-bridge.js',
         'modules/stage-select-panel.js'],
        noop);

    // ── lockbox ──
    Panels.registerLazy('lockbox',
        ['modules/minigames/shared/host-bridge.js',
         'modules/minigames/lockbox/core/index.js',
         'modules/minigames/lockbox/core/solver.js',
         'modules/minigames/lockbox/core/generator.js',
         'modules/minigames/lockbox/lockbox-audio.js',
         'modules/minigames/lockbox/lockbox-panel.js'],
        noop);

    // ── pinalign ──
    Panels.registerLazy('pinalign',
        ['modules/minigames/shared/host-bridge.js',
         'modules/minigames/pinalign/core/index.js',
         'modules/minigames/pinalign/app/level-specs.js',
         'modules/minigames/pinalign/adapter/dom-adapter.js',
         'modules/minigames/pinalign/pinalign-audio.js',
         'modules/minigames/pinalign/pinalign-panel.js'],
        noop);

    // ── gobang ──
    Panels.registerLazy('gobang',
        ['modules/minigames/shared/host-bridge.js',
         'modules/minigames/gobang/core/index.js',
         'modules/minigames/gobang/gobang-audio.js',
         'modules/minigames/gobang/gobang-panel.js'],
        noop);

    // ── 游戏设置（角色设置和键位由游戏应用、Host 存档，本机偏好由 Host/Web 管理）──
    Panels.registerLazy('settings',
        ['modules/panel-runtime.js',
         'modules/settings-preferences.js',
         'modules/settings-runtime.js',
         'modules/settings-panel.js'],
        noop);

    // ── blackmarket（匿名合成影子测试；装备走实时纸娃娃/武器本体渲染，购买前快照与 DOM 零身份）──
    Panels.registerLazy('blackmarket',
        ['modules/minigames/shared/host-bridge.js',
         'modules/asset-timeline.js',
         'modules/dressup-doll-renderer.js',
         'modules/merc-portrait-renderer.js',
         'modules/workbench-inspection-viewport.js',
         'modules/equipment-inspector.js',
         'modules/minigames/blackmarket/visual/visual-pool-manifest.js',
         'modules/minigames/blackmarket/core/index.js',
         'modules/minigames/blackmarket/visual/inspection-focus.js',
         'modules/minigames/blackmarket/visual/equipment-preview.js',
         'modules/minigames/blackmarket/visual/item-surface.js',
         'modules/minigames/blackmarket/blackmarket-panel.js'],
        noop);

    // ── warlord（军阀战术演习；确定性 Web 规则候选，不写正式游戏状态）──
    // classic facade 在 onOpen 内动态导入版本化 ESM runtime；头像继续走正式 resolver，
    // 不把 Three/vendor 或单位头像复制进 boot 闭包。
    Panels.registerLazy('warlord',
        ['modules/minigames/shared/host-bridge.js',
         'modules/asset-timeline.js',
         'modules/dressup-doll-renderer.js',
         'modules/merc-data.js',
         'modules/merc-portrait-renderer.js',
         'modules/portrait-resolver.js',
         'modules/minigames/warlord/warlord-panel.js'],
        noop);

    // ── cf6-highway（闪客快打6 A07 公路突围；史实线 / 61 计划双路线同步接入）──
    Panels.registerLazy('cf6-highway',
        ['modules/minigames/shared/host-bridge.js',
         'modules/minigames/cf6-highway/cf6-highway-keys.js',
         'modules/minigames/cf6-highway/cf6-highway-audio.js',
         'modules/minigames/cf6-highway/cf6-highway-sim.js',
         'modules/minigames/cf6-highway/cf6-highway-render.js',
         'modules/minigames/cf6-highway/cf6-highway-panel.js'],
        noop);

    // ── intelligence ──
    Panels.registerLazy('intelligence',
        ['modules/panel-runtime.js', 'modules/bookshelf-runtime.js', 'modules/lee-story-entry.js',
         'modules/intelligence-components.js',
         'modules/font-pack-banner.js',
         'modules/intelligence-panel.js'],
        noop);

    // ── meridians（经脉）──
    // 数据权威在 AS2 MeridianPanelService（state/light 两命令），Web 只做呈现与意图收集。
    Panels.registerLazy('meridians',
        ['modules/meridians-panel.js'],
        noop);

    // ── arena ──
    // P2 起接入 workbench 共享层，闭包构成/顺序固定（team 同款）：共享层（lifecycle/focus/primitives/
    // profile/shell/components；arena 不消费 inspection-viewport，不列入）→ 领域模块 → 壳（arena-panel）。
    // arena-meta-rosters.js（由 meta_teams.json 派生）+ arena-factions.js（由 arena_factions.json 派生的
    // 势力卡展示投影）先于 panel 载入。P5 的经济/表达式/爬升池由 Host arenaAuthority 下发；缺失时
    // arena 面板 fail-closed，不回退 Web 本地经济真值。
    // P4 工程拆分：原 arena-panel.js 单文件 IIFE 拆为 modules/arena/ 六模块（纯移动）——core（状态容器+
    // 共享工具，首载并守卫 workbench 共享层）→ shell / challenge-browser / preview-authority /
    // custom-editor / result（中间模块只守 core，跨模块调用解析于调用时）→ arena-panel.js 薄 facade
    //（Panels.register 装配 + QA 接口，守六模块全集）。EnemyPortraits / MercPortraits 在 core 前加载，
    // 供挑战目录、对手预览与全兵种目录共用身份解析 / 纸娃娃胸像 / fail-soft 回退。
    Panels.registerLazy('arena',
        ['modules/workbench-lifecycle.js',
         'modules/workbench-focus.js',
         'modules/workbench-primitives.js',
         'modules/workbench-profile.js',
         'modules/workbench.js',
         'modules/workbench-components.js',
         'modules/arena-meta-rosters.js',
         'modules/arena-factions.js',
         'modules/arena-unit-catalog.js',
         'modules/arena-unit-param-presets.js',
         'modules/arena-custom-presets.js',
         'modules/arena-custom-match-code.js',
         'modules/arena-custom-parameters.js',
         'modules/arena-custom-undo.js',
         'modules/arena-custom-polling.js',
         'modules/arena-custom-param-editor.js',
         'modules/arena-custom-result-view.js',
         'modules/asset-timeline.js',
         'modules/dressup-doll-renderer.js',
         'modules/merc-data.js',
         'modules/merc-portrait-renderer.js',
         'modules/portrait-resolver.js',
         'modules/enemy-fullbody-resolver.js',
         'modules/arena/arena-core.js',
         'modules/arena/arena-shell.js',
         'modules/arena/arena-formation-stage.js',
         'modules/arena/arena-challenge-browser.js',
         'modules/arena/arena-preview-authority.js',
         'modules/arena/arena-custom-editor.js',
         'modules/arena/arena-result.js',
         'modules/arena-panel.js'],
        noop);

    // ── team (战队：佣兵 / 伙伴 / 战宠 / 机械) ──
    // 子视图继续使用 pets / mercs 协议，但只有 team 是生产 Panel。
    // team 已接入 workbench 共享层，顺序固定：共享层（lifecycle/focus/primitives/profile/shell/
    // components/inspection-viewport）→ 领域（asset-timeline/dressup/merc-data/merc-portrait/team-shared/pet/merc）→ 壳（team-panel）。
    Panels.registerLazy('team',
        ['modules/workbench-lifecycle.js',
         'modules/workbench-focus.js',
         'modules/workbench-primitives.js',
         'modules/workbench-profile.js',
         'modules/workbench.js',
         'modules/workbench-components.js',
         'modules/workbench-inspection-viewport.js',
         'modules/asset-timeline.js',
         'modules/dressup-doll-renderer.js',
         'modules/merc-data.js',
         'modules/merc-portrait-renderer.js',
         'modules/team/team-shared.js',
         'modules/loadout-picker/loadout-picker-action-view.js',
         'modules/loadout-picker/loadout-picker-candidate-state.js',
         'modules/loadout-picker/loadout-picker-slot-grid.js',
         'modules/loadout-picker/loadout-picker-drop-policy.js',
         'modules/loadout-picker/loadout-picker-candidate-drag.js',
         'modules/loadout-picker/loadout-picker-candidate-pane.js',
         'modules/loadout-picker/loadout-picker.js',
         'modules/merc/merc-loadout-drop-policy.js',
         'modules/merc/merc-loadout-channel.js',
         'modules/equipment-compare.js',
         'modules/merc/merc-loadout-actions.js',
         'modules/merc/merc-loadout-picker.js',
         'modules/portrait-resolver.js',
         'modules/pet-panel.js',
         'modules/merc-panel.js',
         'modules/team/team-panel.js'],
        noop);

    // ── tasks (任务：我的任务 / 事件日志 / 成就) ──
    // achievement-tab.js 须先于 task-panel.js 加载（task-panel createDOM 时装配 TaskAchievementTab）。
    Panels.registerLazy('tasks',
        ['modules/asset-timeline.js',
         'modules/dressup-doll-renderer.js',
         'modules/dialogue/dialogue-view.js',
         'modules/tasks/achievement-tab.js',
         'modules/tasks/mission-brief-view.js',
         'modules/tasks/dispatch-board-view.js',
         'modules/tasks/task-panel.js'],
        noop);
})();
