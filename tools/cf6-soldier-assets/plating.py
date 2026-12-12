"""CF6 R11. Project two sets of hand-drawn parts without editing animation frames."""
from pathlib import Path
import atlas_clip
import vector

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'flashswf/arts/new/Codex素材源稿/CF6特种兵-R11'
N, NS = vector.gamma.N, vector.gamma.NS
ROLES = ('特种兵', '教官')
# R3/R4/R9 source atlas coordinates -> the original local graphic registration.
REGISTRATION = {
    485:(1,0,0,1,-28.45,-132.5),
    486:(1,0,0,1,-340.1,-27.05),
    487:(1,0,0,1,-163.1,-160.75),
    488:(1,0,0,1,-21.7,-78.35),
    490:(1,0,0,1,-255.05,-289.0),
    491:(1,0,0,1,-279.15,-154.0),
    493:(1,0,0,1,-18.3,-295.35),
    494:(1,0,0,1,-275.3,-31.7),
    495:(1,0,0,1,-343.3,-183.05),
    496:(1,0,0,1,-422.1,-244.6),
    497:(1,0,0,1,-404.65,-59.8),
    561:(0.83251953125,0,0,0.83251953125,-30.35,-47.05),
}


def input_paths():
    return [Path(__file__), Path(atlas_clip.__file__), atlas_clip.CLIPPER,
            *(SOURCE/f'{role}-{cid}.svg' for role in ROLES for cid in REGISTRATION),
            *(SOURCE/f'{role}-489.svg' for role in ROLES)]


def part_name(role, cid):
    return 'Codex/'+role+'/分件/'+('教官_' if role == '教官' else '')+str(cid)


# The 489 movie clip also owns live slots and independently hidden gear.
# Only paint inside the two existing clothing masks belongs to these SVGs.
WAIST_GROUPS = {'cloth': ('腰部衣料', 5), 'belt': ('空枪套前景', 19)}
WAIST_BOX = '-93.4 -69.55 166.9 103.0'


def waist_leaf(role, suffix):
    return part_name(role, 489)+'-'+suffix+'-遮罩1'


def replace_waist(symbols, role):
    """Project two clothing groups while keeping the original clips and rig."""
    name = part_name(role, 489)
    part = vector.NativePart(SOURCE/f'{role}-489.svg', name, (0,0))
    groups = [el for el in part.svg if vector.base.tag(el) != 'title']
    if (part.svg.get('viewBox') != WAIST_BOX
            or [el.get('id') for el in groups] != list(WAIST_GROUPS)
            or any(vector.base.tag(el) != 'g' for el in groups)):
        raise ValueError('Unexpected waist artwork layout: '+name)
    counts = {'shapes': 0, 'segments': 0}
    for group in groups:
        suffix, expected = WAIST_GROUPS[group.get('id')]
        leaf = waist_leaf(role, suffix)
        root = symbols[leaf]
        mask, old = atlas_clip.contents(root)
        layer = root.find('x:timeline/x:DOMTimeline/x:layers/x:DOMLayer[2]', NS)
        if (root.get('name') != leaf or len(mask) != 1 or len(old) != expected
                or any(el.tag != N+'DOMShape' for el in old)
                or layer is None or layer.get('parentLayerIndex') != '0'):
            raise ValueError('Unexpected waist clipping layer: '+leaf)
        art = part.contents(group)
        if not art or part.symbols or any(el.tag != N+'DOMShape' for el in art):
            raise ValueError('Expected waist drawing objects only: '+leaf)
        counts['shapes'] += len(art) - len(old)
        for sign, drawings in ((1, art), (-1, old)):
            for drawing in drawings:
                for edge in drawing.iter(N+'Edge'):
                    data = edge.get('edges')
                    counts['segments'] += sign * (data.count('|') + data.count('['))
        old[0].getparent()[:] = art
    return counts


def replace_plate(root, role, cid, matrix):
    # Keep the original symbol and itemID even for the isolated instructor.
    atlas_clip.contents(root)
    name = root.get('name')
    part = vector.NativePart(SOURCE/f'{role}-{cid}.svg', name, (0,0))
    art = part.contents(part.svg, matrix=matrix)
    if not art or part.symbols or any(el.tag != N+'DOMShape' for el in art):
        raise ValueError('Expected drawing objects only: '+name)
    root.find('x:timeline/x:DOMTimeline/x:layers',NS)[:] = [
        vector.gamma.layer('R11原生矢量', [vector.gamma.frame(elements=art)])]
    return {'shapes':len(art), 'segments':part.writer.segment_count, 'masks':0}


def replace_atlas_plates(symbols, role, sample, expected_count, slots):
    # Both the body and its torn/fragmented states must use the same paint.
    # Find the right atlas through the actual crop, not via its content hash.
    _, children = atlas_clip.contents(symbols[part_name(role, sample)])
    wrapper = children[0].get('libraryItemName')
    _, refs = atlas_clip.contents(symbols[wrapper])
    name = refs[0].get('libraryItemName')
    if not name.startswith('Codex/'+role+'/共用矢量图集/'):
        raise ValueError('Palette crossed role boundary: '+name)
    _, parts = atlas_clip.contents(symbols[name])
    if len(parts) != expected_count:
        raise ValueError('Frozen atlas structure changed: '+name)
    for position, mask, cid in slots:
        key = parts[position].get('libraryItemName')
        if key != name+'-遮罩'+str(mask):
            raise ValueError('Frozen atlas slot changed: '+key)
        replace_plate(symbols[key], role, cid, vector.base.I)


def install(symbols, stats):
    updated = {}
    waist = {}
    for role in ROLES:
        waist[role] = replace_waist(symbols, role)
        replace_atlas_plates(symbols, role, 524, 13, [
            (1,1,485), (2,3,486), (3,5,487), (4,6,488), (6,8,490), (7,10,491),
            (8,12,493), (9,14,494), (10,16,495), (11,18,496), (12,20,497)])
        replace_atlas_plates(symbols, role, 575, 1, [(0,0,561)])
        for cid, matrix in REGISTRATION.items():
            updated[part_name(role,cid)] = replace_plate(symbols[part_name(role,cid)], role, cid, matrix)
    crops = atlas_clip.precut(symbols)
    for name, count in crops.items():
        segments = sum(e.get('edges').count('|')+e.get('edges').count('[')
                       for e in symbols[name].findall('.//x:Edge',NS))
        updated[name] = {'shapes':count, 'segments':segments, 'masks':0}

    # Discard only superseded private graphic helpers. The parent graphics,
    # labels, timers, actions, equipment and the six exports keep their IDs.
    retired = {key for key in symbols if '/共用矢量图集/' in key or
               ('/分件/' in key and key.partition('-遮罩')[0] in updated and '-遮罩' in key)}
    for key in retired:
        atlas_clip.contents(symbols.pop(key))
    for root in symbols.values():
        for inst in root.findall('.//x:DOMSymbolInstance', NS):
            if inst.get('libraryItemName') in retired:
                raise ValueError('Retired helper still in use: '+inst.get('libraryItemName'))
    for row in stats:
        name = part_name('特种兵', row['id'])
        if name in updated:
            row.update(updated[name])
        elif row['id'] == 489:
            for key, delta in waist['特种兵'].items():
                row[key] += delta
