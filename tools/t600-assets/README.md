# T600 全身与半截

三款 T600 使用 `things1` 中现役 T800 的动作、枪架、握点与断身帧。R02 的 18 件钢骨、4 件橡胶覆盖件及 5 件织物覆盖件取自原始附件，依次叠加。构建时仅为受覆盖件影响的动作分出副本，其余元件共用。实机直接播放静态装配好的原生 Flash 时间轴。

| 外观 | 全身 / 半截兵种编号 | 默认配枪 |
| --- | --- | --- |
| 纯钢骨 | 486 / 487 | G36 |
| 橡胶头 | 488 / 489 | M1911、M1911 |
| 织物伪装 | 490 / 491 | M134、G36 |

兵种键为 `终结者.T600.<外观>`，半截追加 `.半截`。配枪取自 `data/units/units.json`。两条断身动作均从同款半截的兵种配置生成活体，继承原单位的等级、身高、阵营和产生位置。第三条死亡动作正常结束。半截沿用原版的空手爬行与近身自爆。

[原始 R02 素材包](https://github.com/FlashNightModReborn/cf7-evidence/releases/download/test-evidence-assets/issue418-file5756-t600-blender-return-r02.zip) 的 SHA-256 为 `00b982074d2474334ef80dde56efb810ca94b81fcbb6b89064458f17ece00a77`。所用 SVG 保存在 `flashswf/arts/new/Codex素材源稿/T600-R02`。调整母版时间轴或 SVG 后，从仓库根目录运行以下命令。

```powershell
python -B -X utf8 tools/t600-assets/build.py --write
python -B -X utf8 tools/t600-assets/build.py
scripts/compile_test.ps1 -Target 'flashswf/arts/new/Codex终结者素材/Codex终结者素材.xfl' -PublishOnly -VerifySwf 'flashswf/arts/new/Codex终结者素材.swf'
```

共享入口 `things-new.fla` 第 4 帧挂载本库。入口名称或地址变更时还需发布 `flashswf/arts/things-new.swf`。

#438 后，生成器在复制每个 donor 元件前检查原生 Button（包括从定义继承类型的实例）。发现旧全鼠标或详细菜单职责立即要求审阅 donor，不会自动剥掉混合业务。保留的受控单位自击分支仍是原生交互。定向门验证：`python tools/legacy-mouse-retirement/test_generator_guard.py`；生产源追加 `python scripts/tools/xfl/audit.py flashswf/arts/new/Codex终结者素材 --retired-mouse`。这两项均不替代 CS6/FP20 验收。
