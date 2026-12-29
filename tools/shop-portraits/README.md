# ShopPortraits asset closure

`launcher/web/assets/shop-portraits/manifest.json` is the only runtime authority. It is independent of DialogueView and supports exact `shopId` lookup only.

## Frozen runtime contract

- schema: `cf7-shop-portraits-v1`
- geometry: transparent `256 x 256` PNG
- entry: `{ uri, width, height, bounds, sha256 }`
- bounds: integer `{ x, y, width, height }` alpha bounds
- URI: `subjects/<lowercase-full-sha256>.png`
- lookup: exact key only; no alias, trimming, case folding, fuzzy match, or placeholder
- failure: an absent or invalid entry/file resolves to no portrait (fail-soft)

The active shop set is derived from `data/shops/list.xml`. The single explicit exclusion is `幸存老兵-暂时停用`; exact entry/subject counts and shared identities are held by the current validator and manifest, not historical bake counts.

## Sources

The baker reuses the current dialogue portrait extraction helpers but owns a narrow, deterministic ShopPortraits output:

- exact external dialogue SWFs enumerated in provenance
- 2 exact frames from the current `对话框肖像` XFL/SWF linkage (`爱国青年` and `武器大师`), including a fresh `武器大师` extraction from DefineSprite `981`, frame `257`
- `heeho君` uses the `地图-彩蛋地图` XFL/SWF chain from map `467` through outer NPC `271` to body `269`, neutral frame `1`.

The heeho pilot also requires the dedicated hat-head and sunglasses references in all four head tweens. It fails closed if the XFL/SWF placement is ambiguous and never aliases ordinary `杰克霜精`.

`provenance.json` records source and output SHA-256, byte size, dimensions/alpha bounds, selected frames/character IDs, and tool versions. `promotion-receipt.json` records the closure hashes and the subjects-first/manifest-last ordering contract.

Shared shop identities reuse the validator's explicit source portrait; they do not duplicate or alias arbitrary lookup keys.

## Build and validation

From the repository root:

```powershell
python tools/bake-shop-portraits.py --ffdec-timeout-seconds 240
python tools/test-shop-portrait-assets.py
python tools/bake-shop-portraits.py --check --ffdec-timeout-seconds 240
```

The first command builds in `tmp/` and promotes subjects before sidecars and the runtime manifest last. The fast test validates the already-promoted static closure and current source hashes without launching FFDec. The `--check` command performs a fresh source replay and exact byte-for-byte tree comparison without changing promoted output.

Temporary FFDec exports are removed by default. `--keep-work` is diagnostic-only; its output must not be committed.

For a list whose previously bound bytes used CRLF while Git now supplies canonical LF, run `python tools/refresh-shop-portrait-sources.py --allow-list-eol-normalization`. This opt-in accepts only the exact old size and SHA-256 reconstructed by expanding every current LF to CRLF. It rejects identity/count/exclusion/path/order/content/other-whitespace changes and records both byte identities. All existing rendering-source, tool, image and receipt checks still run; no portrait or runtime manifest is replaced with new bytes. Run `python tools/test-shop-portrait-source-refresh.py` for positive and mutation controls, then the fast asset test. This is not permission to rebind arbitrary source drift.

On this Windows installation, the EXE wrapper cannot discover the existing Java runtime. Use the installed Animate Java 17 on the current process `PATH` and pass `--ffdec tools/ffdec/ffdec.bat`. The selected CLI file and actual Python/Pillow versions are recorded in provenance.

The map republish in `f4a608f8a1a` changed the IDs from `468 → 270 → 268` to `467 → 271 → 269`. Matching the XFL placements and exporting all 37 body frames from both SWFs with the same renderer confirmed byte-identical PNGs. The retained portrait and its original extraction record are unchanged. Repeat this comparison before updating the exact IDs after a future republish.

When only shop document content changes (for example, adding catalog products), run `python tools/refresh-shop-portrait-sources.py`, then the fast asset test. The bound baker consumes only `shopId` from those documents. This refresh requires the same ordered shop identities, list artifact and document paths; it reuses the complete existing validator for every rendering source, recipe, tool and output image. It updates only the shop-source metadata and its receipt, records the refresh tool, and preserves all existing subject files and the runtime manifest. Changed shop identities or any rendering/input/output drift must use an explicit portrait rebuild.

For changes confined to non-shop dialogue portraits, the same refresher accepts `--dialogue-baseline-dir <saved-original-dialogue-assets> --dialogue-baker-ref <original-git-ref>`. Both originals must match the previously bound digests. Every active shop's dialogue entry and shared manifest contract must stay identical; the entire dialogue-baker AST must stay identical except for `bake_external`, which the shop baker must not call. The complete existing validator still checks all SWF/XFL inputs, tools, retained images and receipts. This mode updates only the unconsumed whole-file references and records the equivalence proof; it preserves the original image-generation environment and cannot authorize changes to a consumed rendering helper or shop portrait. Keep replay images that differ from the existing subjects in a candidate directory instead of promoting them through this metadata mode.

The 2026-10-09 shop-set extension adds the exact `调酒师` shop from its existing external SWF and default expression. The baker and validator both freeze the extended source partition. This is a complete source rebuild, not an alias to `酒保` or a metadata-only refresh. Keep the production supersample choice explicit when replaying an existing set; this extension retains `--supersample 1`. The release record retains the previous closure and the small pixel differences found in seven older subjects across extraction environments.

2026-10-15 扩展将已登记的 `Blue` 商店纳入 exact shop closure，源为现有 `flashswf/portraits/Blue.swf` 的“普通”第 1 帧。生成器 1.1.1 与 validator 同步冻结扩展后的分区，继续使用 `--supersample 1`；完整候选重建确认全部旧 entry 和 subject 字节不变，仅新增 Blue，不走 metadata-only 扩容。

2026-11-11 扩展将新增禁区商店 `弹古` 纳入 exact shop closure，源为 `flashswf/portraits/弹古.swf` 的“普通”第 1 帧；生成器 1.1.3 与 validator 同步冻结 52 登记 / 51 有效 / 39 subject 分区。
