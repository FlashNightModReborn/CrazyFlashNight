#!/usr/bin/env python
from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

from PIL import Image


def load_bake_module():
    module_path = Path(__file__).resolve().with_name("bake-icons-offline.py")
    spec = importlib.util.spec_from_file_location("bake_icons_offline", module_path)
    if spec is None or spec.loader is None:
        raise RuntimeError("cannot load bake-icons-offline.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def alpha_bbox(image: Image.Image):
    return image.convert("RGBA").getchannel("A").getbbox()


def bbox_size(bbox):
    if bbox is None:
        return 0, 0
    return bbox[2] - bbox[0], bbox[3] - bbox[1]


def make_large_ffdec_canvas() -> Image.Image:
    image = Image.new("RGBA", (1016, 615), (0, 0, 0, 0))
    icon = Image.new("RGBA", (240, 240), (255, 255, 255, 255))
    image.alpha_composite(icon, (381, 249))
    return image


def test_placement_filters(bake):
    def matrix(scale, offset):
        return {"type": "colorMatrix", "matrix": [
            scale, 0, 0, 0, offset, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]}

    def sprite(child_id, filters):
        return {"frameCount": 1, "childInstances": [
            {"characterId": child_id, "depth": 2, "frame": 1, "filters": filters}]}

    sample = Image.new("RGBA", (1, 1), (100, 3, 4, 128))
    graph = {1: sprite(2, [matrix(1, 100)]), 2: sprite(3, [matrix(0.5, 0)])}
    stages = bake.accumulated_frame1_filters(graph, [1, 2, 3])
    assert bake.apply_icon_filters(sample, stages).getpixel((0, 0)) == (150, 3, 4, 128)
    # The inner list's first stage saturates at 255 before its second stage halves it.
    graph[2] = sprite(3, [matrix(1, 200), matrix(0.5, 0)])
    stages = bake.accumulated_frame1_filters(graph, [1, 2, 3])
    assert bake.apply_icon_filters(sample, stages).getpixel((0, 0)) == (228, 3, 4, 128)
    graph[2]["childInstances"].append({"characterId": 4, "depth": 8, "frame": 1})
    allowed, failure = bake.supported_icon_filters(bake.accumulated_frame1_filters(graph, [1, 2, 3]))
    assert not allowed and failure["reason"] == "split_filtered_group" and failure["groupId"] == 2
    for rgba in ((0, 0, 0, 0), (30, 40, 50, 127), (200, 100, 20, 255)):
        original = Image.new("RGBA", (1, 1), rgba)
        assert bake.apply_icon_filters(original, [matrix(1, 0)]).tobytes() == original.tobytes()

    source = Image.new("RGBA", (7, 7))
    source.putpixel((3, 3), (0, 0, 0, 255))
    glow = {"type": "glow", "blurX": 4, "blurY": 4, "strength": 1, "passes": 1,
            "compositeSource": True, "color": {"red": 255, "green": 0, "blue": 0, "alpha": 0}}
    assert bake.apply_icon_filters(source, [glow]).tobytes() == source.tobytes()
    for alpha, expected in ((128, 4), (255, 8)):
        glow["color"]["alpha"] = alpha
        composed = bake.apply_icon_filters(source, [glow])
        assert composed.getpixel((2, 3)) == (255, 0, 0, expected)
        assert composed.getpixel((3, 3)) == source.getpixel((3, 3))
    for change in ({"innerGlow": True}, {"knockout": True}, {"passes": 2}, {"blurX": 2}):
        assert not bake.supported_icon_filters([dict(glow, **change)])[0]


def test_refused_effect_keeps_published_files(bake):
    # Mock only FFDec's process boundary. Drive the normal target lookup,
    # graph, layout selection, CLI return code, manifest writer and purge.
    def place(character, depth, effect=""):
        return (f'<item type="PlaceObject3Tag" depth="{depth}" characterId="{character}" '
                f'placeFlagHasCharacter="true">{effect}</item>')

    def sprite(character, frames, contents):
        return (f'<item type="DefineSpriteTag" spriteId="{character}" frameCount="{frames}">'
                f'<subTags>{contents}' + '<item type="ShowFrameTag"/>' * frames + '</subTags></item>')

    matrix = [1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]
    cm = '<item type="COLORMATRIXFILTER"><matrix>' + ''.join(f'<item>{x}</item>' for x in matrix) + '</matrix></item>'
    group = place(2, 1, '<surfaceFilterList>' + cm + '</surfaceFilterList>')
    glow = place(3, 1, '<surfaceFilterList><item type="GLOWFILTER" innerGlow="true"/></surfaceFilterList>')
    xml = '<root>' + sprite(1, 1, group) + sprite(2, 1, place(3, 1) + place(9, 2)) + sprite(3, 2, '') + sprite(4, 1, glow) + '</root>'

    def ffdec(args, cwd, timeout):
        if '-swf2xml' in args:
            Path(args[-1]).write_text(xml, encoding="utf-8")
        else:
            mode, out = args[args.index('-export') + 1:][:2]
            if mode == 'symbolClass':
                (Path(out) / 'symbols.csv').write_text('1;图标-group\n4;图标-glow\n', encoding='utf-8')
            elif mode == 'sprite':
                for char in ('1', '4'):
                    folder = Path(out) / ('DefineSprite_' + char)
                    folder.mkdir()
                    Image.new('RGBA', (2, 2), 'red').save(folder / '1.png')
            else:
                assert mode == 'script'
        return subprocess.CompletedProcess(args, 0, "")

    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        tool_dir, items, out = root / 'tools', root / 'data/items', root / 'published'
        for folder in (tool_dir, items, out):
            folder.mkdir(parents=True)
        for name in ('bake-icons-offline.py', 'swf_placements.py', 'asset_timeline_export.py', 'ffdec'):
            (tool_dir / name).write_text(name, encoding='utf-8')
        (root / 'fixture.swf').write_bytes(b'fixture')
        (items / 'list.xml').write_text('<list><items>two.xml</items></list>', encoding='utf-8')
        (items / 'two.xml').write_text('<items><item><icon>group</icon></item><item><icon>glow</icon></item></items>')
        (items / 'asset_source_map.xml').write_text('<assets><asset id="图标-group" swf="fixture.swf"/>'
                                                   '<asset id="图标-glow" swf="fixture.swf"/></assets>', encoding='utf-8')
        manifest = {}
        for name in ('group', 'glow'):
            uri = bake.crc32_hex(name) + '_1.png'
            Image.new('RGBA', (4, 3), 'lime').save(out / uri)
            manifest[name] = {'animated': True, 'f1': uri, 'frames': [{'uri': uri}]}
        (out / 'manifest.json').write_text(json.dumps(manifest), encoding='utf-8')
        (out / 'prior-art.bin').write_bytes(b'keep on failed purge')
        before = {p.name: p.read_bytes() for p in out.iterdir()}
        report = root / 'report.json'
        args = [str(tool_dir / 'bake-icons-offline.py'), '--ffdec', 'tools/ffdec', '--image-format', 'png',
                '--output-dir', str(out), '--report', str(report), '--force-overwrite-existing']
        for flags in (['--scope', 'items', '--name', 'glow,group', '--export-animated-frames'],
                      ['--scope', 'items', '--name', 'glow,group'],
                      ['--scope', 'all', '--export-animated-frames', '--purge', '--allow-layout-regression-risk']):
            with patch.object(bake, '__file__', args[0]), patch.object(bake, 'run_command', ffdec), patch.object(sys, 'argv', args + flags):
                assert bake.main() == 1
            assert {p.name: p.read_bytes() for p in out.iterdir()} == before
            result = json.loads(report.read_bytes())
            assert result['counts']['nested_icon_effect_refused'] == 2
            assert {i['reason'] for i in result['nestedIconCanvasUnsupported']} == {'split_filtered_group', 'unsupported_filter'}


def main() -> None:
    bake = load_bake_module()
    test_placement_filters(bake)
    test_refused_effect_keeps_published_files(bake)
    with tempfile.TemporaryDirectory() as dir_name:
        folder = Path(dir_name)
        for name in ("bake-icons-offline.py", "asset_timeline_export.py", "swf_placements.py"):
            (folder / name).write_text(name, encoding="utf-8")
        with patch.object(bake, "__file__", str(folder / "bake-icons-offline.py")):
            original = bake.static_render_recipe_digest("ffdec-hash", 10, 128)
            (folder / "swf_placements.py").write_text("changed placement semantics", encoding="utf-8")
            assert original != bake.static_render_recipe_digest("ffdec-hash", 10, 128)
    bake.ICON_SIZE = 128

    large_canvas = make_large_ffdec_canvas()

    normalized = bake.normalize_icon_image(large_canvas)
    bbox = alpha_bbox(normalized)
    width, height = bbox_size(bbox)
    assert normalized.size == (128, 128)
    assert width == 128 and height == 128, (bbox, width, height)

    # Full bakes may use the first f1 icon as a profile. That profile is only a
    # sizing hint; it must not crop a symbol whose FFDec canvas is much larger.
    profiled = bake.normalize_icon_image(large_canvas, (247, 250))
    profiled_bbox = alpha_bbox(profiled)
    profiled_width, profiled_height = bbox_size(profiled_bbox)
    assert profiled_bbox is not None
    assert profiled_bbox[0] > 0 and profiled_bbox[1] > 0, profiled_bbox
    assert profiled_bbox[2] < 128 and profiled_bbox[3] < 128, profiled_bbox
    assert profiled_width >= 120 and profiled_height >= 120, (profiled_bbox, profiled_width, profiled_height)

    preserved = bake.normalize_icon_image(large_canvas, (1016, 615), preserve_canvas=True)
    preserved_bbox = alpha_bbox(preserved)
    preserved_width, preserved_height = bbox_size(preserved_bbox)
    assert preserved_width < 40 and preserved_height < 60, preserved_bbox

    # A full-weapon semantic f2 may enlarge the raw canvas. The animated f1 must
    # retain the static 24px crop and recover the child's independent PNG origin,
    # including RGB changes over a fully opaque base (whose alpha never changes).
    with tempfile.TemporaryDirectory() as temp_dir:
        directory = Path(temp_dir)
        base = make_large_ffdec_canvas()
        eye = Image.new("RGBA", (96, 80), (0, 0, 0, 0))
        for y in range(17, 41):
            for x in range(12, 36):
                eye.putpixel((x, y), (255, 40, 10, 180))
        parent = base.copy()
        parent.alpha_composite(eye, (430, 310))
        for name, image in (("parent", parent), ("base", base), ("eye", eye)):
            image.save(directory / f"{name}.png")
        matrix = bake.Matrix(1, 0, 0, 1, 0, 0)
        viewport, origin, base_icon, reference = bake.stopped_frame1_projection(
            directory / "parent.png", directory / "base.png", directory / "eye.png",
            parent.size, matrix, [],
        )
        assert viewport == (381, 249, 621, 489), viewport
        assert origin == (430, 310), origin
        projected = bake.nested_layer_frame_icon(
            directory / "eye.png", parent.size, matrix, [], origin,
            projection_viewport=viewport,
        )
        composed = bake.composite_icon_layers(base_icon, [projected])
        assert alpha_bbox(composed) == (0, 0, 128, 128), alpha_bbox(composed)
        # Independent expected eye center: (442+12-381,327+12-249)*128/240.
        actual_pixel, expected_pixel = composed.getpixel((39, 48)), reference.getpixel((39, 48))
        assert max(abs(a - b) for a, b in zip(actual_pixel, expected_pixel)) <= 1
        assert expected_pixel == (255, 103, 82, 255)
        assert composed.getpixel((80, 80)) == (255, 255, 255, 255)
        calibrated, _, _, _ = bake.calibrate_layer_projection_offset(
            parent_reference=reference, base_image=base_icon,
            source_frame=directory / "eye.png", parent_profile_size=parent.size,
            matrix=matrix, filters=[], search_radius=2,
            initial_offset=(429, 309), projection_viewport=viewport,
        )
        assert calibrated == (430, 310), calibrated
        try:
            bake.stopped_frame1_projection(
                directory / "base.png", directory / "base.png", directory / "eye.png",
                base.size, matrix, [],
            )
        except ValueError as exc:
            assert str(exc) == "frame1_projection_no_visible_layer_difference"
        else:
            raise AssertionError("A static layer must not receive a guessed origin")

    transparent = bake.normalize_icon_image(Image.new("RGBA", (100, 100), (0, 0, 0, 0)))
    assert transparent.size == (128, 128)
    assert alpha_bbox(transparent) is None

    # Layout protection may auto-refresh only across a trusted, identical render recipe
    # when both the source artifact and exact normalized pixels changed. Timestamps are
    # audit metadata, never the authority by themselves.
    previous = {
        "schema": bake.STATIC_BAKE_PROVENANCE_SCHEMA,
        "mode": "ffdec-static-f1",
        "sourceSwf": "flashswf/arts/things.swf",
        "linkageId": "图标-测试",
        "characterId": 42,
        "sourceArtifactSha256": "source-old",
        "sourceArtifactMtimeNs": 100,
        "renderRecipeSha256": "recipe-a",
        "renderRgbaSha256": "render-old",
    }
    current = dict(previous)
    current.update({
        "sourceArtifactSha256": "source-new",
        "sourceArtifactMtimeNs": 200,
        "renderRgbaSha256": "render-new",
    })
    allowed, reason = bake.source_aware_layout_refresh_decision(previous, current, "render-old")
    assert allowed and reason == "source_and_render_changed"

    recipe_changed = dict(current, renderRecipeSha256="recipe-b")
    assert bake.source_aware_layout_refresh_decision(previous, recipe_changed, "render-old") == (
        False, "render_recipe_changed"
    )
    assert bake.source_aware_layout_refresh_decision(previous, current, "manual-output") == (
        False, "output_drifted_from_provenance"
    )
    source_unchanged = dict(current, sourceArtifactSha256="source-old")
    assert bake.source_aware_layout_refresh_decision(previous, source_unchanged, "render-old") == (
        False, "source_artifact_unchanged"
    )
    assert bake.source_aware_layout_refresh_decision(None, current, "render-old") == (
        False, "provenance_missing"
    )

    transparent_rgb_a = Image.new("RGBA", (1, 1), (255, 80, 20, 0))
    transparent_rgb_b = Image.new("RGBA", (1, 1), (0, 0, 0, 0))
    assert bake.rgba_render_digest(transparent_rgb_a) == bake.rgba_render_digest(transparent_rgb_b)
    transparent_rgb_a.putpixel((0, 0), (255, 80, 20, 1))
    assert bake.rgba_render_digest(transparent_rgb_a) != bake.rgba_render_digest(transparent_rgb_b)

    transparent_canvas_a = Image.new("RGBA", (128, 128), (255, 80, 20, 0))
    transparent_canvas_b = Image.new("RGBA", (128, 128), (0, 0, 0, 0))
    close, stats = bake.image_diff_images(transparent_canvas_a, transparent_canvas_b)
    assert close and stats.exact and not stats.micro and stats.changed_pixels == 0
    close, stats = bake.full_image_diff_images(transparent_canvas_a, transparent_canvas_b)
    assert close and stats.exact and not stats.micro and stats.changed_pixels == 0

    # A normal bake may ignore a tiny pixel delta to preserve established layout,
    # but an explicit/source-authorized refresh must write it exactly so the result
    # can become a trustworthy provenance root.
    with tempfile.TemporaryDirectory() as temp_dir:
        output_dir = Path(temp_dir)
        filename = "micro.webp"
        existing = Image.new("RGBA", (128, 128), (20, 30, 40, 255))
        candidate = existing.copy()
        candidate.putpixel((64, 64), (21, 30, 40, 255))
        bake.save_static_icon(existing, output_dir / filename)

        action, stats = bake.write_icon_if_needed(
            output_dir,
            filename,
            candidate,
            dry_run=False,
            protect_existing_layout=True,
        )
        assert action == "unchanged" and stats.micro
        assert bake.decoded_icon_digest(output_dir / filename) == bake.rgba_render_digest(existing)

        action, stats = bake.write_icon_if_needed(
            output_dir,
            filename,
            candidate,
            dry_run=False,
            protect_existing_layout=False,
        )
        assert action == "updated" and stats.micro
        assert bake.decoded_icon_digest(output_dir / filename) == bake.rgba_render_digest(candidate)


if __name__ == "__main__":
    main()
