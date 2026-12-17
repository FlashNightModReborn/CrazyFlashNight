# Issue #399 weapon artwork

`assembly.json` pins the six original SVG byte hashes, visible contour bounds, grip and muzzle points, dressup scales, icon crops, and exported linkages. Contours were measured from a 3× raster at an alpha threshold of 32. The mounted art is registered to the right-hand grip. The SBC grip uses the lower rear carry point and the XL2 marker uses the forward upper barrel.

## Offline build

Run from the repository root with Python 3.13, `fontTools`, and `lxml`.

```powershell
python -B -X utf8 tools/sam4-weapons-assets/build.py
python -B -X utf8 tools/sam4-weapons-assets/build.py --check
python -B -X utf8 scripts/tools/xfl/audit.py flashswf/arts/new/Antigravity专用素材
```

The build owns `Antigravity/英雄萨姆4` in the Antigravity library. It keeps source parts in `分件`, SVG clips in native `遮罩` layers, and shared effects and wrappers in `组件`. The 18 exported MovieClips live immediately under `英雄萨姆4`. Frame 1 of each weapon icon places its shadow and masked close-up directly under the icon root. Frame 2 uses the complete idle weapon at the dressup scale × 0.45.

The SVG converter reuses the Tesla writer's affine and quadratic edge routines. Devastator arcs go through fontTools. User-space gradient transforms, XL2 stop opacity, CannonBall's object-bounding-box radial gradient, and even-odd mask holes are preserved as editable XFL. Eight clip groups have empty detail layers in the masters. Their native mask layers preserve the source structure. The XPML21 guidance upgrade is the small badge in the supplied `upgrade` layer.

The two rocket vanish actions come from `重型火箭弹.xml`. The A-24 and SBC variants keep the same locked shooter attributes and set the specified splash power and depth. SBC's first frame selects the authored charge flame and records its SVG-derived ball radius. Its formal `Sam4SbcProjectile` lifecycle also synchronizes that pose after attachment and rotates the ball by distance travelled; the flame has no separate frame driver. SBC's disappearance frame owns one full-power `高压爆炸` with a 240-pixel Z band. See `docs/issue-462/sbc.md` for the explicit behavior differences and native acceptance requirements.

The manifest preserves the author's later normal-XPML21 animation-only scale of `0.4` and its `XPML21火箭爆炸` map-hit effect. These source edits predated #462 and are now reproducible by the generator without changing the existing muzzle, icon or guided-variant calibration.

## Phase 3 native save

Prepare a fresh isolated CS6 project under `tmp/sam4-weapons`.

```powershell
python -B -X utf8 tools/sam4-weapons-assets/prepare_native.py --run phase3
```

With the Phase 3 CS6 lock held, use **Commands → Run Command** to run `tmp/sam4-weapons/phase3/native_check.jsfl`. The command opens `NativeInput/NativeInput.xfl`, checks the library paths, symbol types, linkage IDs, frame labels, named instances and masks, and native-saves that isolated project. Read `native-report.txt` for the run identifier and `COMPLETE`.

Close any open owner XFL before applying the native XMLs. The apply step checks the matching report, physical paths, includes and symbol semantics before updating the owned closures.

```powershell
python -B -X utf8 tools/sam4-weapons-assets/prepare_native.py --run phase3 --apply
python -B -X utf8 tools/sam4-weapons-assets/build.py --check
python -B -X utf8 scripts/tools/xfl/audit.py flashswf/arts/new/Antigravity专用素材
```

For a publication check, Phase 3 can use the project-scoped compiler entry after the roundtrip.

```powershell
scripts/compile_test.ps1 -Target 'flashswf/arts/new/Antigravity专用素材/Antigravity专用素材.xfl' -PublishOnly -VerifySwf 'flashswf/arts/new/Antigravity专用素材.swf'
```

The native save receipt covers library structure. A fresh Compiler 0/0 result, actual SWF exports, the existing things-new loading chain, pickup and dressup placement, and the combat animations belong to Phase 3 verification.
