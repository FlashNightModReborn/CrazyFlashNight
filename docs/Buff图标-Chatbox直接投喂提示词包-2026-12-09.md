# Buff 图标 Chatbox 直接投喂提示词包

> **用途**：配合 [Buff图标视觉规范与Chatbox生成指南](Buff图标视觉规范与Chatbox生成指南-2026-12-09.md) 使用。
> **核心升级（对照现役技能图标做“同血统但形态倒置”）**：仓库已为你把游戏里真实现役的 **16 枚典型技能图标**和 **9 瓶元素抗性药剂**拼成两张可直接上传给 Chatbox 的高清参考图：
> - 技能风格参考图：`tmp/buff-icon-design/cf7_skill_icons_ref_4x4.png`
> - 抗性色谱参考图：`tmp/buff-icon-design/cf7_resist_potions_ref_3x3.png`
>
> **总消耗额度**：`1 张 2×2 标定样张 + 6 张批量拼图（共 47 枚图标）= 7 次出图`，即可拿下全套图标！

---

## 操作流（共 4 步）

1. **建一个专门生图的 Chatbox 会话**：上传技能参考图 **`cf7_skill_icons_ref_4x4.png`**，附带 **【第 1 步：全局风格锁定卡】**，明确要求 **“学习它的 2D 扁平版画刀法，但反过来做成无方底、无小人的悬空状态徽标”**。
2. **跑【第 2 步：2×2 风格标定测试】**（仍挂着 `cf7_skill_icons_ref_4x4.png`）：花 1 次额度出样张，把生成图与技能参考图并排缩小到 ~`48px` 大小对比——确认 **“像同一个游戏的图标，但绝对分得清左边是技能按钮、右边是状态徽标”** 后保存为 **`ref_buff_style.png`**。
3. **挂着 `ref_buff_style.png` 顺序跑【第 3 步：Sheet A ～ Sheet F】**（跑 **Sheet B 九抗性** 时建议再顺便挂上抗性药剂色卡 `cf7_resist_potions_ref_3x3.png` 锁准颜色）：6 次额度搞定全部 47 枚图标。
4. **个别不满意的格子用【第 4 步：单张重绘模板】修补**，攒齐后全部交给 Agent 自动切图、去黑底、缩 `128×128` 接入 HUD。

---

## 第 1 步：Chatbox 全局风格锁定卡（上传 `cf7_skill_icons_ref_4x4.png` 并附本段）

> 也可以顺带把 [Buff图标视觉规范与Chatbox生成指南](Buff图标视觉规范与Chatbox生成指南-2026-12-09.md) 作为附件一并传给 Chatbox：

```text
请先仔细观察我上传的这张参考图（cf7_skill_icons_ref_4x4.png），这是我们动作游戏《CRAZYFLASHER 7》现役的 16 枚技能图标。
现在我需要你为它紧挨着的「Buff / Debuff 状态栏」绘制一套状态图标（游戏内最终仅显示 26×26 到 49×49 像素极小尺寸）。

为了做到“一眼看得出是同一个游戏出品，但在战斗中绝不会和技能按钮混在一起”，请严格执行以下【继承与区隔】铁律：

【一、必须继承的同源画风 DNA（像同一个游戏）】
1. 强反差 2D 扁平矢量版画 / 硬边镂空徽标（Bold high-contrast 2D flat-vector graphic emblem / stencil print）：仅使用 2–3 个干净利落的平涂色块，轮廓粗硬、转折锐利（可带 ~12.5° 战术斜切感）、内部靠干净的负空间镂空切割出结构层次。
2. 严禁出现 3D 体积渲染、写实金属反光、油画笔触、繁琐噪点、水彩晕染或模糊的大范围霓虹泛光。

【二、必须刻意拉开的形态区隔（绝不混淆技能按钮）】
1. 图底反转（最核心！）：参考图里的技能图标全都是“满铺红/蓝/白实心方形按钮背景 + 内部黑色剪影”；而我们要画的 Buff 图标 **绝对不要画方形按钮底色、不要画任何方框/边框/圆角卡框/四角括号**，而是 **直接用高纯度语义彩色绘制悬空徽标实体**，放置在纯平纯黑 `#000000` 背景上。
2. 意象抽象化（禁止画完整人类小人！）：参考图里的技能图标常画完整的人物战斗动作小人；Buff 图标 **严禁出现完整人形**（包括“霸体”也只画装甲肩甲徽记而不画站立人物），一律使用纯抽象符号或器物（盾牌、弹头、十字、星芒、锁链、裂纹、准星、六边盾壳等）。
3. 极简安全留白：每个图标只占所在正方形格子中间偏上的 **64%–70%**（底部与四角多留纯黑空白，用来给游戏界面叠放倒计时数字和角标）。
4. 零文字零数字：禁止任何中文字、字母、数字或类似文字的涂鸦。
5. 极性直觉编码：
   - 增益(benefit)：结构完整，高饱和明亮平涂色，带向上/向外扩张动势；
   - 减益(harm)：结构破碎/下坠/锁链缠绕/准星锁定感，核心或破口使用警示珊瑚红 `#FF6656` 或猩红 `#D93848`；
   - 中性/抗性(neutral)：银白冷钢骨架对称构图，无上下箭头。

收到并理解后请只回复“已锚定 CF7 技能版画基因并确认图底反转规约”，等待我发送 2×2 测试图指令。
```

> **背景补充说明**：若你的模型原生支持真正干净的透明 PNG 且不会画出灰白棋盘格，可把下文英文句尾的 `flat solid pure black #000000 background` 改为 `transparent background`；否则**务必保留 `#000000` 纯黑底**，切图时可一键无损抠除。

---

## 第 2 步：4 格风格标定测试 Prompt（挂着 `cf7_skill_icons_ref_4x4.png`，只花 1 次额度）

```text
Refer to the attached CF7 skill icons sheet for the bold 2D flat-vector graphic aesthetic (2-3 crisp flat colors, chunky sharp silhouettes, clean negative-space cutouts, zero 3D shading, zero blurry glow).
HOWEVER, deliberately DIFFERENTIATE the format as status badges rather than pressable skill buttons: DO NOT use full-bleed colored/white square backgrounds, DO NOT draw square card frames or borders, and DO NOT draw full human figures. Invert the figure-ground so each icon is a vibrant semantic-colored flat-vector emblem floating cleanly on a completely flat solid pure black #000000 background.

Generate a clean 2x2 icon sheet (1024x1024, four equal square cells, ZERO grid lines, ZERO dividers, ZERO text, ZERO letters, ZERO numbers, ZERO checkerboard). Each emblem fills ~66% of its cell, centered slightly upward:

- Top-Left [buff_atk_damage]: Offense Up emblem. Sleek flat-vector angled tactical bullet tip flying diagonally upward-right with bold blazing orange (#FF6B2B) and bright gold (#FFD166) rising chevron flames. Intact sharp stencil cutout style.
- Top-Right [buff_def_armor]: Physical Defense Up emblem. Bold heavy flat-vector kite shield in steel-blue (#4FA8E0) with a crisp silver-white (#DCE7F2) half-shield bevel and upward center notch cutout.
- Bottom-Left [debuff_def_down]: Defense Broken Debuff emblem. A cracked dark steel shield split diagonally downward, pierced by a bold downward coral-red (#FF6656) stencil arrow.
- Bottom-Right [buff_res_electric]: Electric Resistance emblem. Symmetrical hexagonal steel armor shield bezel (#2E3F4D plate with crisp #DCE7F2 silver rim, recessed #12181C dark core) housing a flat high-voltage yellow (#F2D624) jagged lightning bolt icon.
```

**验收这一张再批产**：
把这张图和 `cf7_skill_icons_ref_4x4.png` 并排缩到小预览图检查：
- 四格都没有底色方块、没有外框线、没有分隔线、没有字？
- 能感觉到是跟技能图标同一笔触风格的 2D 扁平矢量，但又一目了然区分出“按钮”与“状态徽标”？
- 满意后保存为 **`ref_buff_style.png`**！

---

## 第 3 步：6 组批量拼图 Prompt（共 47 枚完整图标）

> **每次复制 1 组**，把 **`ref_buff_style.png`** 作为参考图（可选附带一句话：`保持与 ref_buff_style.png 完全一致的 2D 扁平矢量画风、仅 2–3 个平涂色、无边框无网格线无文字无小人、纯黑底留白比例`）。

### Sheet A（3×3 = 9 格）：基础攻防与恢复（Core Combat & Vitals）

```text
Match the exact bold 2D flat-vector graphic stencil style, 2-3 flat color fills, crisp negative-space cutouts, zero 3D shading, zero blurry glow, ~66% upward-centered cell scale, NO frames, NO human figures, NO grid lines, NO text, and flat solid pure black #000000 background of the reference Buff image.
Generate a clean 3x3 sprite sheet (1536x1536, 9 equal square cells):

Row 1 Col 1 [buff_atk_damage]: Sleek angled bullet tip flying diagonally upward-right with blazing orange (#FF6B2B) and gold (#FFD166) rising thrust chevron flames.
Row 1 Col 2 [buff_atk_unarmed]: Bold single tactical armored fist silhouette punching upward with fiery orange (#FF7832) and bright gold (#FFE082) highlights and two sharp upward impact lines (fist only, NO human body).
Row 1 Col 3 [buff_atk_weapon_power]: Tactical rifle barrel and combat blade crossed in an upward X silhouette in crisp silver (#ECEFF4) accented by bold amber-orange (#FFA028) upward boost chevrons.

Row 2 Col 1 [buff_crit_rate]: Sharp radiant metallic gold (#FFD700 / #FFF08A) four-point star burst crosshair emblem with crisp dark stencil cutouts.
Row 2 Col 2 [buff_def_armor]: Intact heavy symmetrical kite shield in steel-blue (#4FA8E0) with bright brushed silver (#DCE7F2) edge half-tone and upward center ridge.
Row 2 Col 3 [buff_def_toughness]: Heavy trapezoidal mechanical anvil / bastion plate in flat amber-gold (#F1C970) and sturdy bronze (#8C6828), solid unyielding block silhouette.

Row 3 Col 1 [buff_def_superarmor]: Abstract heavy angular armored chest/pauldron crest emblem (NO human figure) in bold crimson-red (#E02828) and crisp white-silver (#F2F4F4) rim, backed by a sharp semicircular shock-guard arc.
Row 3 Col 2 [buff_regen_hp]: Bright emerald-green (#38E57A) bold medical cross capsule silhouette cut cleanly across by a white (#F4FFF8) upward ECG heartbeat pulse line.
Row 3 Col 3 [buff_regen_mp]: Bold flat-vector faceted cyan crystal vial (#2AE8FF / #E0FFFF) with two crisp rising cyan energy motes.

Strictly NO grid lines, NO borders, NO labels, NO text, NO 3D shading, NO checkerboard.
```

### Sheet B（3×3 = 9 格）：9 枚元素抗性（All + 8 Elemental Resistances）

> **强烈建议**：发这一组时**同时上传 `ref_buff_style.png` 和 `tmp/buff-icon-design/cf7_resist_potions_ref_3x3.png`**！Prompt 已把 9 个格子按 `cf7_resist_potions_ref_3x3.png` 完全一致的顺序列好，AI 看到 9 瓶药剂的颜色就能把每格色相锁死（包括最容易错的右下角「冲抗性 = 动能钢银白」）。

```text
Match the exact bold 2D flat-vector graphic stencil style, NO frames, NO grid lines, NO text, NO 3D shading, and flat solid pure black #000000 background of ref_buff_style.png, while matching the exact 9 elemental colors from the corresponding 3x3 resistance potion bottles sheet.
Generate a clean 3x3 sprite sheet (1536x1536, 9 equal square cells).
CRITICAL CONSISTENCY RULE: ALL 9 icons MUST use the EXACT same symmetrical hexagonal steel armor outer shield bezel (#2E3F4D dark gray plate with crisp #DCE7F2 silver beveled border and #12181C dark recessed interior), differing ONLY in the flat-vector central elemental core symbol:

Row 1 Col 1 [buff_res_all]: Central luminous faceted prism crystal in ice-cyan (#6CE0F5) & white (#E6FAFF) refracting sharp cyan (#5EEFFB), gold (#FFD700), and violet (#BC78F0) facets.
Row 1 Col 2 [buff_res_energy]: Central vibrant azure-blue (#2896E8) atom orbital rings & crisp four-point energy core.
Row 1 Col 3 [buff_res_electric]: Central crisp high-voltage electric yellow (#F2D624) jagged lightning bolt.

Row 2 Col 1 [buff_res_heat]: Central vibrant molten orange-red (#F06A38) sharp three-tongue flame emblem.
Row 2 Col 2 [buff_res_cold]: Central symmetrical six-point frost ice-cyan (#9AEAF2) crystalline snowflake.
Row 2 Col 3 [buff_res_wave]: Central bright violet-purple (#BC78F0) concentric acoustic wave arcs radiating from a core dot.

Row 3 Col 1 [buff_res_erosion]: Central acidic yellow-green (#C6D428) corroded hazard gear / triple-wedge decay symbol.
Row 3 Col 2 [buff_res_poison]: Central crisp toxic-emerald (#5AC478) smooth antitoxin droplet with sharp white highlight cutout.
Row 3 Col 3 [buff_res_impact]: Central kinetic steel-silver (#C8D2DC) & bright white (#F2F6FA) heavy hammerhead with dual shock-absorption arcs (match the silver-gray liquid of Cell 9).

Strictly NO grid lines, NO borders, NO labels, NO text, NO checkerboard.
```

### Sheet C（3×3 = 9 格）：护盾机动（3）+ 核心减益（6）

```text
Match the exact bold 2D flat-vector graphic stencil style, 2-3 crisp flat colors, zero 3D shading, NO frames, NO human figures, NO grid lines, NO text, and flat solid pure black #000000 background of ref_buff_style.png.
Generate a clean 3x3 sprite sheet (1536x1536, 9 equal square cells) with 3 buffs in Row 1 and 6 harmful debuffs in Rows 2-3:

Row 1 Col 1 [buff_shield_energy]: Open-cell hexagonal honeycomb energy barrier dome made of glowing DLS crystal cyan (#3DD5FF) and cobalt (#1A7BD6) flat vector lines (light holographic shield, NO heavy steel rim).
Row 1 Col 2 [buff_speed_move]: Sleek forward-tilted (~12.5 deg) aerodynamic wind-wing and simplified tactical boot sole in vivid aqua-mint (#4CE6C8) with pale cyan (#D0FFF5) sharp speed streaks (NO human body).
Row 1 Col 3 [buff_evasion]: Purely abstract triple stacked curved afterimage crescent trails & wind-dodge chevrons in crisp ice-cyan (#74E8FF) and silver (#DCE7F2) (NO human figure).

Row 2 Col 1 [debuff_def_down]: Cracked dark steel armor shield splitting downward, pierced by a bold downward coral-red (#FF6656) arrow.
Row 2 Col 2 [debuff_vulnerable]: Bold crimson-red (#D93848) cracked bullseye heart reticle pierced inward by three sharp warning darts (#FF9488).
Row 2 Col 3 [debuff_slow_root]: Heavy dark-violet (#8A56C4) interlocking X-chains clamping a halted boot silhouette with sharp coral-red (#FF6656) lock rivets.

Row 3 Col 1 [debuff_scan_mark]: Tilted sharp coral-red (#FF6656) tactical lock-on corner brackets framing a bright amber (#F1C970) exposed warning triangle.
Row 3 Col 2 [debuff_poison]: Stylized toxic acid-lime (#8CE619) geometric stencil skull bubble over deep dark violet (#321A4A) accent with two dripping neon-lime venom drops below.
Row 3 Col 3 [debuff_etch_bomb]: Unstable titanium-gray (#7C878E) diamond nano-bomb emblem split by glowing coral-orange (#FF6656) countdown cracks.

Strictly NO grid lines, NO borders, NO labels, NO text, NO checkerboard.
```

### Sheet D（3×3 = 9 格）：连携流派与核心套装（Combos & Armor Sets）

```text
Match the exact bold 2D flat-vector graphic stencil style, 2-3 crisp flat colors, zero 3D shading, NO frames, NO full human figures, NO grid lines, NO text, and flat solid pure black #000000 background of ref_buff_style.png.
Generate a clean 3x3 sprite sheet (1536x1536, 9 equal square cells) for signature combat combos and armor sets:

Row 1 Col 1 [buff_combo_blade]: Two stacked crisp crescent sword-slash arcs sweeping upward in DLS cyan (#3DD5FF) and bright silver (#DCE7F2).
Row 1 Col 2 [buff_combo_blade_detonate]: Explosive cross-slash twin crescent blades bursting outward in blazing gold (#FFD166) and fiery orange (#FF6B2B) stencil sparks.
Row 1 Col 3 [buff_combo_fist]: Dual stacked rapid punch fist silhouettes in vibrant amber-orange (#FF8C42) with sharp silver airwaves (fists only, NO human bodies).

Row 2 Col 1 [buff_combo_fist_burst]: Radiant crimson-orange (#FF4D22) & gold (#FFD700) heavy punch fist shattering through an expanding shockwave ring.
Row 2 Col 2 [buff_set_huofeng_flail]: Symmetrical spiked meteor-hammer flail ball with dark chain links flanked by twin crisp angular fiery phoenix wings (#FF5722 / #FFD166).
Row 2 Col 3 [buff_set_huofeng_nirvana]: Minimalist angular rising fire phoenix emblem (#FF3B1F / #FFF08A) ascending symmetrically out of an ember ring.

Row 3 Col 1 [buff_set_unified61_assist]: Tactical dark gunmetal-slate (#4D6068) exoskeleton chest-rig & shoulder harness featuring glowing mint-green (#38E57A) twin night-vision optics dots.
Row 3 Col 2 [buff_set_unified61_shield]: Layered geometric cyan (#3DD5FF) energy chest-buckler plate with a crisp white-silver (#DCE7F2) central micro-cannon emitter core.
Row 3 Col 3 [buff_set_blademaster_wrist]: Angled cybernetic armored forearm gauntlet extending twin cyan-glowing (#5EEFFB) wrist-blades with gold (#FFD700) surge accents.

Strictly NO grid lines, NO borders, NO labels, NO text, NO checkerboard.
```

### Sheet E（2×2 = 4 格）：特色武器战技与阵营爆发（Special Weapon & Unit Mechanics）

```text
Match the exact bold 2D flat-vector graphic stencil style, 2-3 crisp flat colors, zero 3D shading, NO frames, NO human figures, NO grid lines, NO text, and flat solid pure black #000000 background of ref_buff_style.png.
Generate a clean 2x2 sprite sheet (1024x1024, 4 equal square cells):

Row 1 Col 1 [buff_weapon_deadhand_overload]: Dark gunmetal broken-katana blade silhouette surging with sharp overcharged cyan (#8BE0F1) and gold (#FFD700) stencil lightning arcs along the edge.
Row 1 Col 2 [buff_skill_lion_might]: Noble angular geometric roaring lion head emblem with spiky radiant gold (#FFD700) & fiery orange (#FF6B2B) sunburst mane.
Row 2 Col 1 [buff_music_rhythm]: Tilted electric-guitar eighth-note icon in vibrant violet-purple (#B878E0) and cyan (#5EEFFB) with two sharp soundwave arcs.
Row 2 Col 2 [buff_enemy_rage]: Fierce crimson-scarlet (#D40606 / #FF6656) stylized glowing predator eyes slash silhouette backed by upward jagged rage spikes.

Strictly NO grid lines, NO borders, NO labels, NO text, NO checkerboard.
```

### Sheet F（3×3 = 7 枚扩展/兜底 + 2 格纯黑留白）：预留异常状态与未来扩展

```text
Match the exact bold 2D flat-vector graphic stencil style, 2-3 crisp flat colors, zero 3D shading, NO frames, NO human figures, NO grid lines, NO text, and flat solid pure black #000000 background of ref_buff_style.png.
Generate a clean 3x3 sprite sheet (1536x1536, 9 equal square cells). Fill Cells 1-7 below and leave Cells 8-9 COMPLETELY EMPTY SOLID BLACK (#000000):

Row 1 Col 1 [buff_generic_compound]: Interlocking metallic neutral gray (#969A98 / #DCE7F2) triple gear ring emblem with a crisp luminous cyan (#5EEFFB) center dot.
Row 1 Col 2 [buff_weapon_poison_coat]: Sleek silver combat blade angled upward-right with a sharp acid-lime nano-venom coated cutting edge (#74E61C).
Row 1 Col 3 [debuff_res_down]: Small hexagonal resistance shield split downward into fading violet (#9D5CFF) and coral-red (#FF6656) broken halves.

Row 2 Col 1 [debuff_paralysis]: Dimmed crooked electric-yellow (#E8C228) & dark-violet (#8A56C4) static arc shackles constricting a frozen mechanical joint icon.
Row 2 Col 2 [debuff_burn]: Downward-consuming jagged lava-crimson flames (#EE5628 / #FF9F43) engulfing a dark cracked cinder emblem.
Row 2 Col 3 [debuff_freeze]: Sharp crystal-blue ice spikes (#78D4EE / #3D5B78) locking down a darkened angular block with jagged frost teeth.

Row 3 Col 1 [buff_stealth_aim]: Semi-cloaked twilight violet-blue (#9999FF) sniper suppressor & scope crosshair reticle framing a crisp golden (#FFD700) center precision dot.
Row 3 Col 2: COMPLETELY EMPTY FLAT SOLID BLACK #000000.
Row 3 Col 3: COMPLETELY EMPTY FLAT SOLID BLACK #000000.

Strictly NO grid lines, NO borders, NO labels, NO text, NO checkerboard.
```

---

## 第 4 步：单个翻车格子的低额度单抽重绘模板

哪一格不满意（比如画出了方框、画了小人、出了文字或意象不够直觉），不要整张 3×3 重画——**附上该批拼图 + `ref_buff_style.png`**，只换括号内容单抽这一张（`512×512`）：

```text
Keep the exact bold 2D flat-vector graphic stencil style, 2-3 flat color fills, ~66% upward-centered scale, NO frames, NO human figures, NO text, and flat solid pure black #000000 background from the reference images.
Regenerate ONLY this single isolated status emblem (512x512):
[<粘贴对应图标 Key 与英文描述>]
Ensure razor-sharp silhouette clarity when scaled down to 26x26 pixels, NO square card background, NO border, NO letters or numbers, and NO checkerboard pattern.
```

---

## 拼图文件存放与网格索引（交给 Agent 一键切图用）

全部完成后放到临时目录（如 `tmp/buff-icons-raw/`），Agent 即可帮你一键批裁、去 `#000000` 纯黑底并缩成 `128×128` 接入 HUD：

- `sheet_A_core_3x3.png` → `buff_atk_damage`, `buff_atk_unarmed`, `buff_atk_weapon_power`, `buff_crit_rate`, `buff_def_armor`, `buff_def_toughness`, `buff_def_superarmor`, `buff_regen_hp`, `buff_regen_mp`
- `sheet_B_resist_3x3.png` → `buff_res_all`, `buff_res_energy`, `buff_res_electric`, `buff_res_heat`, `buff_res_cold`, `buff_res_wave`, `buff_res_erosion`, `buff_res_poison`, `buff_res_impact`
- `sheet_C_mobility_debuff_3x3.png` → `buff_shield_energy`, `buff_speed_move`, `buff_evasion`, `debuff_def_down`, `debuff_vulnerable`, `debuff_slow_root`, `debuff_scan_mark`, `debuff_poison`, `debuff_etch_bomb`
- `sheet_D_sets_combos_3x3.png` → `buff_combo_blade`, `buff_combo_blade_detonate`, `buff_combo_fist`, `buff_combo_fist_burst`, `buff_set_huofeng_flail`, `buff_set_huofeng_nirvana`, `buff_set_unified61_assist`, `buff_set_unified61_shield`, `buff_set_blademaster_wrist`
- `sheet_E_special_2x2.png` → `buff_weapon_deadhand_overload`, `buff_skill_lion_might`, `buff_music_rhythm`, `buff_enemy_rage`
- `sheet_F_extra_3x3.png` → `buff_generic_compound`, `buff_weapon_poison_coat`, `debuff_res_down`, `debuff_paralysis`, `debuff_burn`, `debuff_freeze`, `buff_stealth_aim`（最后两格留空跳过）
