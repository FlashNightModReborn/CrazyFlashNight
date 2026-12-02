"""First displayed frame of a published SWF sprite, keyed by display-list depth."""

from collections import defaultdict
import xml.etree.ElementTree as ET


class PlacementError(ValueError):
    pass


MATRIX_UPDATE_FLAGS = {"placeFlagMove", "placeFlagHasCharacter", "placeFlagHasMatrix"}


def _changes_display(tag):
    return (tag.get("type") or "").startswith(("PlaceObject", "RemoveObject"))


def _has_character(tag):
    if tag.get("type") == "PlaceObjectTag":
        return True
    flag = tag.get("placeFlagHasCharacter")
    return flag == "true" if flag is not None else bool(tag.get("characterId"))


def _other_update_flags(tag):
    return [key for key, value in tag.attrib.items()
            if key.startswith("placeFlag") and value == "true" and key not in MATRIX_UPDATE_FLAGS]


def _first_frame(tags):
    active = {}
    generations = defaultdict(int)
    for tag in tags:
        tag_type = tag.get("type")
        if tag_type == "ShowFrameTag":
            break
        if not _changes_display(tag):
            continue
        if tag_type not in ("PlaceObjectTag", "PlaceObject2Tag", "PlaceObject3Tag", "RemoveObjectTag", "RemoveObject2Tag"):
            raise PlacementError(f"unsupported first-frame display-list tag {tag_type}")
        depth = int(tag.attrib["depth"])
        previous = active.get(depth)
        if tag_type.startswith("Remove"):
            if previous is None or (tag_type == "RemoveObjectTag" and int(tag.attrib["characterId"]) != previous[0]):
                raise PlacementError(f"remove does not identify a live placement at depth {depth}")
            del active[depth]
            continue
        moving = tag.get("placeFlagMove") == "true"
        has_character = _has_character(tag)
        if moving and previous is None:
            raise PlacementError(f"move/replace at empty depth {depth}")
        if not moving and (not has_character or previous is not None):
            raise PlacementError(f"ambiguous initial placement at depth {depth}")
        if moving:
            # This finite model admits matrix-only updates. Retain the effective
            # tag (including inherited colour/filter state); refuse other changes
            # until their move/replace inheritance has its own tested contract.
            flags = _other_update_flags(tag)
            if flags:
                raise PlacementError(f"unsupported move/replace flags at depth {depth}: {', '.join(flags)}")
            prior_id, _, prior_tag = previous
            if has_character and (_other_update_flags(prior_tag) or any(node.tag != "matrix" for node in prior_tag)):
                raise PlacementError(f"unsupported inherited state on replacement at depth {depth}")
            effective = ET.Element(prior_tag.tag, dict(prior_tag.attrib))
            effective.extend(prior_tag)
            matrix = None if tag.get("placeFlagHasMatrix") == "false" else tag.find("matrix")
            if tag.get("placeFlagHasMatrix") == "true" and matrix is None:
                raise PlacementError(f"missing matrix at depth {depth}")
            if matrix is not None:
                old_matrix = effective.find("matrix")
                if old_matrix is not None:
                    effective.remove(old_matrix)
                effective.append(matrix)
                effective.set("placeFlagHasMatrix", "true")
            character = int(tag.attrib["characterId"]) if has_character else prior_id
            effective.set("characterId", str(character))
        else:
            effective = tag
            character = int(tag.attrib["characterId"])
        if has_character:
            generations[depth] += 1
        active[depth] = (character, generations[depth], effective)
    else:
        if generations:
            raise PlacementError("sprite has display-list operations without a first ShowFrame")
    return active


def parse_sprite_graph(xml_path, placement_fields, effect_roots=()):
    graph = {}
    for sprite in ET.parse(xml_path).getroot().iter("item"):
        if sprite.get("type") != "DefineSpriteTag" or not sprite.get("spriteId"):
            continue
        tags = sprite.find("subTags")
        if tags is None:
            continue
        sprite_id = int(sprite.attrib["spriteId"])
        info = {"frameCount": int(sprite.get("frameCount") or 0)}
        graph[sprite_id] = info
        if sprite_id in effect_roots:
            info["placementTags"] = list(tags)
        try:
            active = _first_frame(tags)
        except (ValueError, KeyError) as error:
            info["placementError"] = str(error)
            active = {}
        instances = []
        by_frame = defaultdict(list)
        clip_end = -1
        for depth, (character, generation, tag) in sorted(active.items()):
            instances.append({"characterId": character, "frame": 1, "depth": depth, "generation": generation,
                              "insideMask": depth <= clip_end,
                              **placement_fields(tag)})
            if tag.get("placeFlagHasClipDepth") == "true":
                clip_end = max(clip_end, int(tag.attrib["clipDepth"]))
            by_frame["1"].append(character)
        # Later placements are used only to discover animated descendants.
        # Splitting any first-frame instance mutated on a later frame is refused.
        frame = 1
        later_depths = set()
        for tag in tags:
            if tag.get("type") == "ShowFrameTag":
                frame += 1
            elif frame > 1 and _changes_display(tag):
                later_depths.add(int(tag.attrib["depth"]))
                if tag.get("type", "").startswith("PlaceObject") and _has_character(tag):
                    by_frame[str(frame)].append(int(tag.attrib["characterId"]))
        info["childInstances"] = instances
        info["frame1ByDepth"] = {inst["depth"]: inst for inst in instances}
        by_character = defaultdict(list)
        for inst in instances:
            by_character[inst["characterId"]].append(inst)
        info["frame1ByCharacter"] = by_character
        info["childrenByFrame"] = {index: list(dict.fromkeys(ids)) for index, ids in by_frame.items()}
        info["children"] = list(dict.fromkeys(child for ids in by_frame.values() for child in ids))
        info["laterPlacementDepths"] = later_depths
    return graph


def checked_sprite(graph, sprite_id):
    info = graph.get(sprite_id) or {}
    if info.get("placementError"):
        raise PlacementError(f"sprite {sprite_id}: {info['placementError']}")
    return info


def frame1_instances(graph, parent_id, child_id):
    info = checked_sprite(graph, parent_id)
    if "frame1ByCharacter" in info:
        instances = info["frame1ByCharacter"].get(child_id, ())
    else:
        instances = [item for item in info.get("childInstances", ())
                     if item["frame"] == 1 and item["characterId"] == child_id]
    for item in instances:
        if item.get("insideMask"):
            raise PlacementError(f"sprite {parent_id}: mask spans extracted child {child_id} at depth {item['depth']}")
        if item.get("depth") in info.get("laterPlacementDepths", ()):
            raise PlacementError(f"sprite {parent_id}: later frames change child {child_id} at depth {item['depth']}")
    return instances


def first_frame_instance(graph, parent_id, child_id):
    instances = frame1_instances(graph, parent_id, child_id)
    if len(instances) > 1:
        raise PlacementError(f"sprite {parent_id}: ambiguous child {child_id} at multiple depths")
    return instances[0] if instances else None


def remove_direct_layer_children(xml_path, out_xml_path, removals):
    """Use the same depth and generation that selected the extracted instance."""
    tree = ET.parse(xml_path)
    by_parent = defaultdict(set)
    for parent, depth, generation, child in removals:
        by_parent[parent].add((depth, generation, child))
    removed = 0
    for sprite in tree.getroot().iter("item"):
        if sprite.get("type") != "DefineSpriteTag" or not sprite.get("spriteId"):
            continue
        selections = by_parent.pop(int(sprite.attrib["spriteId"]), ())
        if not selections:
            continue
        tags = sprite.find("subTags")
        active = _first_frame(tags)
        depths = set()
        for depth, generation, child in selections:
            current = active.get(depth)
            if current is None or current[:2] != (child, generation):
                raise PlacementError(f"stale removal selector on sprite {sprite.get('spriteId')}, depth {depth}")
            depths.add(depth)
        # Erase the selected depth's pre-ShowFrame history, so an earlier
        # generation cannot reappear when the final replacement is removed.
        for tag in list(tags):
            if tag.get("type") == "ShowFrameTag":
                break
            if _changes_display(tag) and int(tag.attrib["depth"]) in depths:
                tags.remove(tag)
        removed += len(depths)
    if by_parent:
        raise PlacementError(f"missing removal parent sprites: {sorted(by_parent)}")
    out_xml_path.parent.mkdir(parents=True, exist_ok=True)
    tree.write(out_xml_path, encoding="utf-8", xml_declaration=True)
    return removed
