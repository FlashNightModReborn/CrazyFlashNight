# AVM1 过场离线抽帧与回归

用于检查独立过场改稿前后的构图、遮罩、透明区域和时间轴变化。工具使用自己的 swf2es 0.1.71 精确锁与 CPU 绘制器，不替换游戏或 [过场播放器](../stage-motion/README.md) 的运行包。只在开发机对可信且获准使用的本地 SWF 运行。SWF 会执行脚本，工具没有为不可信内容提供安全沙箱。

## 准备

在游戏仓库根目录打开 PowerShell。使用 Node 22.18+，建议 Node 24。确认 `node --version` 与 npm 使用同一套 Node。

```powershell
Set-Location tools/swf2es-consumer-qualification
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

已有完整 npm 缓存时，可给 `npm ci` 加 `--offline`，使用其他缓存时再加 `--cache <缓存目录>`。安装后测试、抽帧和比较都无需联网。测试使用现有 `flashswf/movies` 下的 `movie_gk_1_1`、`movie_gk_9_4`、`movie_gk_11_4` 及过场登记表，稀疏检出须有这些输入。

## 抽帧和看差异

以下命令在工具目录执行。先用教学过场建立一份原图，再用同一文件走预编译路径验证结果。比较改稿时，第二条命令的 `--swf` 改为新版文件，去掉 `--aot` 即可保持两边相同的编译路径。

```powershell
$work = Join-Path $env:TEMP ('cf7-art-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
$movie = '../../flashswf/movies/movie_gk_1_1.swf'
$frames = '1,10,30,107,180'
node frames.mjs --swf $movie --frames $frames --out "$work/before"
node frames.mjs --swf $movie --frames $frames --out "$work/after" --against "$work/before" --aot
```

打开 `$work/after/index.html` 查看原图、当前图与品红差异图。点击图片可按实际像素查看 PNG。仓外输出目录的父目录须存在，每次使用新子目录。工具只写新目录，不覆盖原图。抽帧和对照图包含原片画面，限本地授权范围使用，不入仓、不随游戏分发。

- `--frames` 是严格递增的播放采样序号。1 表示首帧动作执行完毕，此后逐步推进。遇到 stop、跳转或循环时，以 `report.json` 的 `root` 为实际根帧。若脚本已卸载根时间轴，工具会拒绝该采样。教学片第 214 步已退出，可用 213 看退出前的画面。渲染保持原生舞台尺寸与透明背景。
- `--against` 指向此前生成的抽帧目录。基准图须包含所有指定采样，舞台尺寸和帧率须一致，PNG 摘要必须与报告匹配。允许新旧 SWF 内容不同。报告保留输入、锁文件、编译器和 PNG 摘要。
- 默认逐个比较 PNG 解码后的 RGBA 通道，包含透明度。可加 `--tolerance 2` 忽略不超过 2 的通道差值，取值 0–255。只要任一通道超过阈值即计入 `changed`，`maxDelta` 保留最大原始差值。变化包围框 `bounds` 以左上角为零点，单位为像素。根帧变化单独报告，不受阈值影响。
- 退出码 0 表示抽帧成功或对照相同，1 表示发现像素或根帧差异，2 表示输入、执行或对照无效。未生成 `report.json` 的残留目录不能作为基准。

负控可将第二条命令的影片换为 `../../flashswf/movies/movie_gk_11_4.swf` 并换新输出目录，应发现变化。改用 `movie_gk_9_4.swf` 应因舞台尺寸不同而拒绝对照。

## 适用范围与测试

只处理自包含的 AVM1 SWF。时间按播放器逻辑步推进，随机数与脚本读取的日期未固定。比较含随机内容的片段时，先重复抽取相同原版评估自然波动。工具不接游戏宿主、文件服务、音频设备或玩家存档。需要外部资源、设备字体、未支持绘制指令或发生脚本异常的采样会报错。AS3、游戏内注入参数、WebView2 透明合成、硬件呈现、真实跳过和主观视听仍由现役消费者另验。

`npm test` 用现役登记表校验片源和时间轴，以教学第 10 步解码 RGBA 的固定摘要防止两条路径同时退化。另测画面变化、坏基准、阈值边界、根缩放下的遮罩、缺字体提示、XML 与声音请求、内存 SharedObject 往返和拒读拒写。请求只到模拟的拒绝入口，不能证明解码或持久落盘。若片源或渲染器升级，先核对原画、时间轴、实际差异图与登记表，再审查是否变更参考摘要。

`--aot` 在本次 Node 进程内为单片生成 JS 模块，不写缓存。另有缺模块负控验证 Node 下回退 JIT，不代表严格 CSP 浏览器可执行字符串。运行工具不会下载语料、编译 XFL、写入发行清单或变更后端准入。
