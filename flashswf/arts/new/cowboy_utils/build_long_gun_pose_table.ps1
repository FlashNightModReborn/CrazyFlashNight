# 可复用离线打表脚本：从 长枪上身.xml 与 身体.xml 生成 CowboyLongGunPoseData.as
# 用法：powershell -ExecutionPolicy Bypass -File build_long_gun_pose_table.ps1
param(
    [string]$XflRoot = (Join-Path $PSScriptRoot "..\素材库-牛仔支线"),
    [string]$OutFile = (Join-Path $PSScriptRoot "CowboyLongGunPoseData.as"),
    [switch]$PoseOnly
)

$ErrorActionPreference = "Stop"
$libRoot = Join-Path $XflRoot "LIBRARY\主角模板牛仔"
$bodyPath = Join-Path $libRoot "牛仔素材-骨骼\身体.xml"
$srcPath  = Join-Path $libRoot "动作\长枪上身.xml"

function Get-AttrDouble($node, [string]$name, [double]$defaultVal) {
    if ($null -ne $node -and $node.HasAttribute($name)) {
        return [double]$node.GetAttribute($name)
    }
    return $defaultVal
}

function Decompose-Matrix($matNode) {
    $a  = Get-AttrDouble $matNode "a"  1.0
    $b  = Get-AttrDouble $matNode "b"  0.0
    $c  = Get-AttrDouble $matNode "c"  0.0
    $d  = Get-AttrDouble $matNode "d"  1.0
    $tx = Get-AttrDouble $matNode "tx" 0.0
    $ty = Get-AttrDouble $matNode "ty" 0.0
    $det = $a * $d - $b * $c
    $sx = [math]::Sqrt($a * $a + $b * $b)
    $sy = [math]::Sqrt($c * $c + $d * $d)
    if ($det -lt 0) { $sx = -$sx }
    # AS2 MovieClip rotation (sy > 0): M = R(rot) * S(sx, sy) => c = -sy*sin(rot), d = sy*cos(rot)
    $rotDeg = [math]::Atan2(-$c, $d) * 180.0 / [math]::PI
    return @{ a=$a; b=$b; c=$c; d=$d; tx=$tx; ty=$ty; sx=$sx; sy=$sy; rot=$rotDeg }
}

function Compose-Matrix([double]$tx, [double]$ty, [double]$rotDeg, [double]$sx, [double]$sy) {
    $rad = $rotDeg * [math]::PI / 180.0
    $cos = [math]::Cos($rad)
    $sin = [math]::Sin($rad)
    return @{
        a  = $sx * $cos
        b  = $sx * $sin
        c  = -$sy * $sin
        d  = $sy * $cos
        tx = $tx
        ty = $ty
    }
}

function Shortest-AngleDelta([double]$fromDeg, [double]$toDeg) {
    $delta = ($toDeg - $fromDeg) % 360.0
    if ($delta -gt 180.0) { $delta -= 360.0 }
    if ($delta -lt -180.0) { $delta += 360.0 }
    return $delta
}

# 1. Read EDAPT MagnetTargets from 身体.xml
[xml]$bodyDoc = Get-Content -Path $bodyPath -Encoding UTF8
$bns = New-Object System.Xml.XmlNamespaceManager($bodyDoc.NameTable)
$bns.AddNamespace("x", "http://ns.adobe.com/xfl/2008/")
$mtRight = $null
$mtLeft  = $null
foreach ($inst in $bodyDoc.SelectNodes("//x:DOMLayer[@name='MagnetTargets']//x:DOMSymbolInstance", $bns)) {
    $pd = $inst.SelectSingleNode("./x:persistentData/x:PD[@n='MT']", $bns)
    if ($null -eq $pd) { continue }
    $v = $pd.GetAttribute("v")
    $m = $inst.SelectSingleNode("./x:matrix/x:Matrix", $bns)
    $pt = @{ x = (Get-AttrDouble $m "tx" 0.0); y = (Get-AttrDouble $m "ty" 0.0) }
    if ($v -match "2024_9_5_22_0_6_969") { $mtRight = $pt }
    elseif ($v -match "2024_9_5_22_0_12_80") { $mtLeft = $pt }
}
if ($null -eq $mtRight -or $null -eq $mtLeft) {
    throw "Failed to locate right/left shoulder MagnetTargets in $bodyPath"
}

# 2. Parse 长枪上身.xml
[xml]$srcDoc = Get-Content -Path $srcPath -Encoding UTF8
$ns = New-Object System.Xml.XmlNamespaceManager($srcDoc.NameTable)
$ns.AddNamespace("x", "http://ns.adobe.com/xfl/2008/")

# Determine total frame count & label ranges
$labels = @{}
$totalFrames = 0
foreach ($f in $srcDoc.SelectNodes("//x:DOMLayer[@name='label']/x:frames/x:DOMFrame", $ns)) {
    $idx = [int]$f.GetAttribute("index")
    $dur = if ($f.HasAttribute("duration")) { [int]$f.GetAttribute("duration") } else { 1 }
    if ($idx + $dur -gt $totalFrames) { $totalFrames = $idx + $dur }
    $nm = $f.GetAttribute("name")
    if ($nm) { $labels[$nm] = @{ start = $idx; end = ($idx + $dur - 1); duration = $dur } }
}

# CS6 的图层可换位置或改名。按源元件上的实例名识别整条骨骼，排除参考层。
function Get-CowboyPartSamples([string]$partName, [int]$frameCount) {
    $track = $srcDoc.SelectNodes("//x:DOMLayer[not(@layerType='guide') and x:frames/x:DOMFrame/x:elements/x:DOMSymbolInstance[@name='$partName']]", $ns)
    if ($track.Count -ne 1) { throw "长枪上身需要一条实例名为 $partName 的动作轨，找到 $($track.Count) 条。" }
    $frames = $track[0].SelectNodes("./x:frames/x:DOMFrame", $ns)
    $samples = New-Object object[] $frameCount
    $kfList = @()
    foreach ($f in $frames) {
        $idx = [int]$f.GetAttribute("index")
        $dur = if ($f.HasAttribute("duration")) { [int]$f.GetAttribute("duration") } else { 1 }
        $tw  = $f.GetAttribute("tweenType")
        $parts = $f.SelectNodes("./x:elements/x:DOMSymbolInstance", $ns)
        if ($parts.Count -ne 1 -or $parts[0].GetAttribute("name") -cne $partName) {
            throw "长枪上身第 $($idx+1) 帧的 $partName 实例缺失或不唯一。"
        }
        $matNode = $parts[0].SelectSingleNode("./x:matrix/x:Matrix", $ns)
        $dec = Decompose-Matrix $matNode
        $kfList += @{ index=$idx; duration=$dur; tween=$tw; dec=$dec }
    }
    for ($k = 0; $k -lt $kfList.Count; $k++) {
        $cur = $kfList[$k]
        $nxt = if ($k + 1 -lt $kfList.Count) { $kfList[$k + 1] } else { $null }
        for ($off = 0; $off -lt $cur.duration; $off++) {
            $fi = $cur.index + $off
            if ($fi -ge $frameCount) { break }
            if ($cur.tween -eq "motion" -and $null -ne $nxt -and $off -gt 0) {
                $t = [double]$off / [double]$cur.duration
                $tx  = $cur.dec.tx  + ($nxt.dec.tx  - $cur.dec.tx)  * $t
                $ty  = $cur.dec.ty  + ($nxt.dec.ty  - $cur.dec.ty)  * $t
                $sx  = $cur.dec.sx  + ($nxt.dec.sx  - $cur.dec.sx)  * $t
                $sy  = $cur.dec.sy  + ($nxt.dec.sy  - $cur.dec.sy)  * $t
                $rot = $cur.dec.rot + (Shortest-AngleDelta $cur.dec.rot $nxt.dec.rot) * $t
                $m = Compose-Matrix $tx $ty $rot $sx $sy
                $samples[$fi] = @{ tx=$tx; ty=$ty; rot=$rot; sx=$sx; sy=$sy; a=$m.a; b=$m.b; c=$m.c; d=$m.d; isKf=$false }
            } else {
                $d0 = $cur.dec
                $samples[$fi] = @{ tx=$d0.tx; ty=$d0.ty; rot=$d0.rot; sx=$d0.sx; sy=$d0.sy; a=$d0.a; b=$d0.b; c=$d0.c; d=$d0.d; isKf=($off -eq 0) }
            }
        }
    }
    if ($samples -contains $null) { throw "长枪上身的 $partName 轨没有覆盖完整动作。" }
    return $samples
}

# Sample body + 7 controlled parts in canonical order:
# 0:右上臂, 1:右下臂, 2:右手, 3:枪, 4:左上臂, 5:左下臂, 6:左手
if ($totalFrames -eq 0 -or !$labels.ContainsKey("换弹匣")) { throw "请保留长枪上身的 label 层及换弹匣标签。" }
$bodySamples = Get-CowboyPartSamples "身体" $totalFrames
$partSpecs = @(
    @{ name="右上臂"; side="R" },
    @{ name="右下臂"; side="R" },
    @{ name="右手";   side="R" },
    @{ name="枪";     side="R" },
    @{ name="左上臂"; side="L" },
    @{ name="左下臂"; side="L" },
    @{ name="左手";   side="L" }
)
$partSamples = @()
foreach ($ps in $partSpecs) {
    $partSamples += ,(Get-CowboyPartSamples $ps.name $totalFrames)
}

# 3. Compute relative table & self-verify keyframe roundtrip accuracy
$rows = New-Object System.Collections.Generic.List[string]
$maxPosErr = 0.0
$maxRotErr = 0.0

for ($f = 0; $f -lt $totalFrames; $f++) {
    $bm = $bodySamples[$f]
    $prx = $bm.a * $mtRight.x + $bm.c * $mtRight.y + $bm.tx
    $pry = $bm.b * $mtRight.x + $bm.d * $mtRight.y + $bm.ty
    $plx = $bm.a * $mtLeft.x  + $bm.c * $mtLeft.y  + $bm.tx
    $ply = $bm.b * $mtLeft.x  + $bm.d * $mtLeft.y  + $bm.ty

    $vals = New-Object System.Collections.Generic.List[string]
    for ($p = 0; $p -lt 7; $p++) {
        $s = $partSamples[$p][$f]
        if ($partSpecs[$p].side -eq "R") {
            $dx = $s.tx - $prx
            $dy = $s.ty - $pry
            $px = $prx; $py = $pry
        } else {
            $dx = $s.tx - $plx
            $dy = $s.ty - $ply
            $px = $plx; $py = $ply
        }
        $rdx  = [math]::Round($dx, 2)
        $rdy  = [math]::Round($dy, 2)
        $rrot = [math]::Round($s.rot, 2)

        if ($s.isKf) {
            $errPos = [math]::Sqrt([math]::Pow(($px + $rdx) - $s.tx, 2) + [math]::Pow(($py + $rdy) - $s.ty, 2))
            $errRot = [math]::Abs((Shortest-AngleDelta $rrot $s.rot))
            if ($errPos -gt $maxPosErr) { $maxPosErr = $errPos }
            if ($errRot -gt $maxRotErr) { $maxRotErr = $errRot }
        }

        $vals.Add(($rdx.ToString("0.##", [System.Globalization.CultureInfo]::InvariantCulture)))
        $vals.Add(($rdy.ToString("0.##", [System.Globalization.CultureInfo]::InvariantCulture)))
        $vals.Add(($rrot.ToString("0.##", [System.Globalization.CultureInfo]::InvariantCulture)))
    }
    $comma = if ($f -lt $totalFrames - 1) { "," } else { "" }
    $rows.Add("    " + ($vals -join ", ") + $comma + " // f$f")
}

# 4. Emit AS2 #include file (UTF-8 with BOM)
$idleStart   = if ($labels.ContainsKey("空闲"))   { $labels["空闲"].start }   else { 1 }
$shootStart  = if ($labels.ContainsKey("射击"))   { $labels["射击"].start }   else { 6 }
$shootEnd    = if ($labels.ContainsKey("射击"))   { $labels["射击"].end }     else { 11 }
$reloadStart = if ($labels.ContainsKey("换弹匣")) { $labels["换弹匣"].start } else { 12 }
$reloadEnd   = if ($labels.ContainsKey("换弹匣")) { $labels["换弹匣"].end }   else { 37 }
$runStart    = if ($labels.ContainsKey("跑"))     { $labels["跑"].start }     else { 38 }
$runEnd      = if ($labels.ContainsKey("跑"))     { $labels["跑"].end }       else { 57 }

$sb = New-Object System.Text.StringBuilder
[void]$sb.AppendLine("// 自动生成自 长枪上身.xml 与 身体.xml（build_long_gun_pose_table.ps1），请勿手工修改数值")
[void]$sb.AppendLine("// 每帧 7 个部件 × 3 数值 = 21 个 Number：")
[void]$sb.AppendLine("// 顺序：0:右上臂, 1:右下臂, 2:右手, 3:枪（相对右肩连接点）；4:左上臂, 5:左下臂, 6:左手（相对左肩连接点）")
[void]$sb.AppendLine("// 每部件 3 数值：[dx, dy, rotationDeg]")
[void]$sb.AppendLine("")
[void]$sb.AppendLine("var COWBOY_LG_RIGHT_MT_X:Number = $($mtRight.x.ToString('0.##', [System.Globalization.CultureInfo]::InvariantCulture));")
[void]$sb.AppendLine("var COWBOY_LG_RIGHT_MT_Y:Number = $($mtRight.y.ToString('0.##', [System.Globalization.CultureInfo]::InvariantCulture));")
[void]$sb.AppendLine("var COWBOY_LG_LEFT_MT_X:Number = $($mtLeft.x.ToString('0.##', [System.Globalization.CultureInfo]::InvariantCulture));")
[void]$sb.AppendLine("var COWBOY_LG_LEFT_MT_Y:Number = $($mtLeft.y.ToString('0.##', [System.Globalization.CultureInfo]::InvariantCulture));")
[void]$sb.AppendLine("")
[void]$sb.AppendLine("var COWBOY_LG_STRIDE:Number = 21;")
[void]$sb.AppendLine("var COWBOY_LG_FRAME_COUNT:Number = $totalFrames;")
[void]$sb.AppendLine("var COWBOY_LG_IDLE_FRAME:Number = $idleStart;")
[void]$sb.AppendLine("var COWBOY_LG_SHOOT_START:Number = $shootStart;")
[void]$sb.AppendLine("var COWBOY_LG_SHOOT_END:Number = $shootEnd;")
[void]$sb.AppendLine("var COWBOY_LG_RELOAD_START:Number = $reloadStart;")
[void]$sb.AppendLine("var COWBOY_LG_RELOAD_COMMIT:Number = 33;")
[void]$sb.AppendLine("var COWBOY_LG_RELOAD_END:Number = $reloadEnd;")
[void]$sb.AppendLine("var COWBOY_LG_RUN_START:Number = $runStart;")
[void]$sb.AppendLine("var COWBOY_LG_RUN_END:Number = $runEnd;")
[void]$sb.AppendLine("")
[void]$sb.AppendLine("var COWBOY_LG_POSES:Array = [")
foreach ($row in $rows) {
    [void]$sb.AppendLine($row)
}
[void]$sb.AppendLine("];")
[void]$sb.AppendLine("")
[void]$sb.AppendLine("var COWBOY_LG_POSE_CONFIG:Object = {")
[void]$sb.AppendLine("    rightMtX: COWBOY_LG_RIGHT_MT_X,")
[void]$sb.AppendLine("    rightMtY: COWBOY_LG_RIGHT_MT_Y,")
[void]$sb.AppendLine("    leftMtX: COWBOY_LG_LEFT_MT_X,")
[void]$sb.AppendLine("    leftMtY: COWBOY_LG_LEFT_MT_Y,")
[void]$sb.AppendLine("    stride: COWBOY_LG_STRIDE,")
[void]$sb.AppendLine("    frameCount: COWBOY_LG_FRAME_COUNT,")
[void]$sb.AppendLine("    idleFrame: COWBOY_LG_IDLE_FRAME,")
[void]$sb.AppendLine("    shootStart: COWBOY_LG_SHOOT_START,")
[void]$sb.AppendLine("    shootEnd: COWBOY_LG_SHOOT_END,")
[void]$sb.AppendLine("    reloadStart: COWBOY_LG_RELOAD_START,")
[void]$sb.AppendLine("    reloadCommit: COWBOY_LG_RELOAD_COMMIT,")
[void]$sb.AppendLine("    reloadEnd: COWBOY_LG_RELOAD_END,")
[void]$sb.AppendLine("    runStart: COWBOY_LG_RUN_START,")
[void]$sb.AppendLine("    runEnd: COWBOY_LG_RUN_END,")
[void]$sb.AppendLine("    poses: COWBOY_LG_POSES")
[void]$sb.AppendLine("};")

$utf8Bom = New-Object System.Text.UTF8Encoding($true)
[System.IO.File]::WriteAllText($OutFile, $sb.ToString(), $utf8Bom)

# Verify single BOM
$bytes = [System.IO.File]::ReadAllBytes($OutFile)
if ($bytes.Length -lt 6 -or $bytes[0] -ne 0xEF -or $bytes[1] -ne 0xBB -or $bytes[2] -ne 0xBF -or ($bytes[3] -eq 0xEF -and $bytes[4] -eq 0xBB -and $bytes[5] -eq 0xBF)) {
    throw "BOM verification failed on $OutFile"
}

Write-Output ("Generated $OutFile : frames=$totalFrames, floats=$($totalFrames * 21), maxKfPosErr={0:F4}px, maxKfRotErr={1:F4}deg, BOM=OK" -f $maxPosErr, $maxRotErr)
if ($maxPosErr -gt 0.05 -or $maxRotErr -gt 0.05) {
    throw "Roundtrip accuracy exceeded tolerance!"
}

# The combined art check renders guides separately in memory.
if ($PoseOnly) { return }

# Keep native body/head tweens as untouched empty author tracks. No SWF is written.
& python -B (Join-Path $PSScriptRoot "build_long_gun_author_guides.py") --xfl-root $XflRoot
if ($LASTEXITCODE -ne 0) {
    throw "Cowboy author-guide source generation failed."
}
