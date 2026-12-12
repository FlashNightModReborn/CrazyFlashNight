"""R11 body plates and native pre-cut death artwork. No timeline edits."""
from pathlib import Path
import copy
import hashlib
import json
import shutil
import tempfile
from lxml import etree as E

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'flashswf/arts/new/Codex素材源稿/CF6大刀机器人-R11/parts'
SCRATCH = ROOT / 'tmp/cf6-art-1212/bladebot'
CLIP_SOURCE = ROOT / 'tools/cf6-soldier-assets/atlas_clip.py'
BODY = (*range(890,899),900)
FRAGMENTS = tuple(range(916,924))
# The two native effects are owned by the installed XFL. Re-importing the
# current 3XD donor would reorder edge data and change its editor frame.
EFFECTS = {
    '演出':'7ece3cf366c10300a80c16b68412bb7328e914167758ee452ec361641b3cf782',
    '5武器特效和子弹_爆炸狙击子弹_小火焰爆炸素材':'4c7ed818d1b7567776578511c250e0ed0e0516251d5b5ea13581116ad4d88a69',
}


def input_paths():
    return [Path(__file__), CLIP_SOURCE, ROOT/'tools/cf6-guard-assets/clip-vectors.ps1',
            *(SOURCE/f'{cid}.svg' for cid in BODY)]


def retain_native_effects(b, symbols):
    for leaf, digest in EFFECTS.items():
        name = b.PREFIX+'机械爆裂/'+leaf
        path = b.OWNER/'LIBRARY'/(name+'.xml')
        if not path.exists() and not (b.HERE/'native-manifest.json').exists():
            # New workspace with no installed effect. Keep the normal donor import.
            continue
        if b.sha(path) != digest:
            raise ValueError('Review edited native effect before rebuilding: '+name)
        symbols[name] = E.parse(str(path), b.PARSER).getroot()


def part_name(b, cid):
    return b.PREFIX+('分件/' if cid in BODY else '死亡碎片/')+str(cid)


def layers(root, ns):
    return root.find('x:timeline/x:DOMTimeline/x:layers',ns)


def project(b, symbols, stats):
    clip = b.module('bladebot_clip', CLIP_SOURCE)
    clip.SCRATCH = SCRATCH
    ns = b.NS
    base = b.vector.base
    gamma = b.vector.gamma
    retain_native_effects(b, symbols)
    reports = {row['id']:row for row in stats}
    for cid in BODY:
        name = part_name(b,cid)
        part = b.vector.NativePart(SOURCE/f'{cid}.svg', name, (0,0))
        converted, meta = part.build()
        if set(converted) != {name} or meta['masks'] != 0 or not meta['shapes']:
            raise ValueError('Expected a nonempty drawing without helpers: '+name)
        root = symbols[name]
        # Original symbols 895, 896, 897 and 900 are MovieClips, the other
        # leaves are Graphics. Replace the layer only, preserving the owner.
        layers(root, ns)[:] = list(layers(converted[name], ns))
        layers(root, ns)[0].set('name','R11原生矢量')
        reports[cid].update(meta)
    # Read the R2 atlas registration from each frozen source independently.
    # Composite death drawings use five differently posed crops of that atlas.
    jobs, sources, clips, output = [], [], [], {}
    registrations = {}
    for cid in FRAGMENTS:
        root = E.parse(str(b.ARCHIVE/'death-parts'/f'{cid}.svg')).getroot()
        group = root.find('.//{*}g[@id="newAtlas889_'+str(cid)+'"]')
        offsets = {}
        for cell in group:
            clip_ref = cell.find('{*}g').get('clip-path')
            part = int(clip_ref.removeprefix('url(#nativeClip').removesuffix(')'))
            offsets[part] = base.transform(cell.get('transform'))
        if set(offsets) != set(range(890,901)) or (registrations and offsets != registrations):
            raise ValueError('Atlas registration changed in '+str(cid))
        registrations = offsets

    atlas = []
    for cid in BODY:
        part = b.vector.NativePart(SOURCE/f'{cid}.svg', part_name(b,cid), (0,0))
        for item in part.contents(part.svg, matrix=registrations[cid]):
            if item.tag != b.N+'DOMShape':
                raise ValueError('Expected a native R11 drawing')
            atlas.append((item, *clip.geometry(item)))
    # The unmodified 899 drawing is wholly above these crops. Reject a later
    # source revision if that separation ceases to hold.
    blade = E.parse(str(b.ARCHIVE/'parts/899.svg')).getroot()
    _, y, _, height = map(float,blade.get('viewBox').split())
    if registrations[899][:4] != base.I[:4]:
        raise ValueError('Unexpected original blade atlas transform')
    blade_bottom = registrations[899][5]+y+height
    for cid in FRAGMENTS:
        name = part_name(b,cid)
        groups = output[cid] = []
        masks, instances = clip.contents(symbols[name])
        if masks:
            raise ValueError('Unexpected composite mask on '+name)
        before = len(clips)
        for inst in instances:
            if inst.tag == b.N+'DOMShape':
                groups.append([copy.deepcopy(inst)])
                continue
            if clip.read_matrix(inst.find('x:matrix/x:Matrix',ns)) != base.I:
                raise ValueError('Unexpected crop wrapper matrix')
            masks, refs = clip.contents(symbols[inst.get('libraryItemName')])
            if len(masks) != 1 or len(refs) != 1:
                raise ValueError('Unexpected fragment mask in '+name)
            ref = refs[0]
            if not ref.get('libraryItemName').startswith(b.PREFIX+'碎片图集/'):
                raise ValueError('Unexpected fragment reference in '+name)
            matrix = clip.read_matrix(ref.find('x:matrix/x:Matrix',ns))
            path, bounds = clip.geometry(masks[0],clip.inverse(matrix))
            if bounds[1] <= blade_bottom:
                raise ValueError('Unexpected blade overlap in '+name)
            shapes = []
            groups.append(shapes)
            clips.append([path])
            for item, paint, box in atlas:
                stroke = item.find('x:strokes/x:StrokeStyle/x:SolidStroke',ns)
                width = float(stroke.get('weight')) if stroke is not None else 0
                if clip.intersects(box,bounds,3*width):
                    jobs.append({'path':paint, 'clips':[len(clips)-1],
                                 'fill':item.find('x:fills',ns) is not None, 'weight':width,
                                 'caps':stroke.get('caps') if width else 'none',
                                 'joints':stroke.get('joints') if width else 'miter'})
                    sources.append((shapes,item,matrix))
        if len(clips)-before != 5:
            raise ValueError('Expected five crops in '+name)
    for (shapes,item,matrix), row in zip(sources,clip.run_wpf(clips,jobs)):
        for mode in ('fill','stroke'):
            if not row[mode]:
                continue
            paint = clip.native_paint(item,mode,matrix,row[mode])
            if paint is not None:
                shapes.append(paint)
    clip.geometry.cache_clear()
    for cid, groups in output.items():
        if not all(groups):
            raise ValueError('Empty fragment crop in '+str(cid))
        paints = [paint for group in groups for paint in group]
        root = symbols[part_name(b,cid)]
        layers(root,ns)[:] = [gamma.layer('R11原生预裁切',[gamma.frame(elements=paints)])]
        edges = [e.get('edges') for e in root.findall('.//x:Edge',ns)]
        reports[cid].update(shapes=len(paints),segments=sum(x.count('|')+x.count('[') for x in edges),masks=0)
    for name in list(symbols):
        if is_retired(b,name):
            clip.contents(symbols.pop(name))
    for root in symbols.values():
        for inst in root.findall('.//x:DOMSymbolInstance',ns):
            if is_retired(b,inst.get('libraryItemName')):
                raise ValueError('Reference to retired helper: '+inst.get('libraryItemName'))


def is_retired(b,name):
    return (name.startswith(b.PREFIX+'碎片图集/') or
            ('-遮罩' in name and name.partition('-遮罩')[0] in
             {part_name(b,cid) for cid in (*BODY,*FRAGMENTS)}))


def receipt():
    return {'source':SOURCE.relative_to(ROOT).as_posix(), 'body':list(BODY),
            'precutFragments':list(FRAGMENTS), 'atlasCrops':40, 'preservedEffects':EFFECTS}


def import_art(b):
    """Incremental, guarded import. A clean rebuild of unrelated assets is not required."""
    path = b.HERE/'native-manifest.json'
    before = path.read_bytes()
    manifest = json.loads(before)
    b.native.guard_overwrite_allowed(False)
    inputs = b.build_inputs()
    symbols, _, stats = b.build_symbols()
    audio = b.audio.apply(symbols,b.OWNER,b.native.make_sparse_layer)
    if audio != manifest['audio']:
        raise ValueError('Audio changes are outside the art projection')
    rows = {row['path'][8:-4]:row for row in manifest['outputs']}
    targets = {part_name(b,cid) for cid in (*BODY,*FRAGMENTS)}
    removed = set(rows) - set(symbols) - {b.ANCHOR}
    if set(symbols)-set(rows) or any(not is_retired(b,k) for k in removed):
        raise ValueError('Unrecognized change in library membership')

    def local(name):
        result = (b.OWNER/'LIBRARY'/(name+'.xml')).resolve()
        if not result.is_relative_to((b.OWNER/'LIBRARY').resolve()):
            raise ValueError('Library path escapes XFL')
        return result

    def update(item, data):
        item.update(sha256=hashlib.sha256(data).hexdigest(), bytes=len(data))

    changed = {}
    for name, symbol in symbols.items():
        target = local(name)
        data = b.native.xml_bytes(symbol)
        if target.read_bytes() == data:
            continue
        if name not in targets:
            raise ValueError('Unrelated XFL source differs: '+name)
        old = E.parse(str(target),b.PARSER).getroot()
        if (old.attrib != symbol.attrib or old.find('.//x:script', b.NS) is not None
                or symbol.find('.//x:script',b.NS) is not None):
            raise ValueError('Asset type or ownership changed: '+name)
        changed[target] = data
        update(rows[name],data)
    for name in removed:
        old = E.parse(str(local(name)),b.PARSER).getroot()
        if old.get('symbolType') != 'graphic' or old.find('.//x:script',b.NS) is not None:
            raise ValueError('Unexpected script or MovieClip helper: '+name)
    doc_path = b.OWNER/'DOMDocument.xml'
    doc = E.parse(str(doc_path),b.PARSER).getroot()
    includes = doc.find('x:symbols',b.NS)
    for entry in list(includes):
        if entry.get('href')[:-4] in removed:
            includes.remove(entry)
    if {item.get('href')[:-4] for item in includes} != set(symbols)|{b.ANCHOR}:
        raise ValueError('Incomplete library index')
    folders = doc.find('x:folders',b.NS)
    for item in list(folders):
        if item.get('name') == b.PREFIX+'碎片图集':
            folders.remove(item)
    updated = b.native.xml_bytes(doc)
    if updated != doc_path.read_bytes():
        changed[doc_path] = updated
        update(next(row for row in manifest['projectFiles'] if row['path']=='DOMDocument.xml'),updated)
    outputs = [row for name,row in rows.items() if name not in removed]
    manifest.pop('r10Art',None)
    manifest.update(outputs=outputs,nativeSymbolCount=len(outputs),parts=stats,
                    buildInputs=inputs,r11Art=receipt())
    data = (json.dumps(manifest,ensure_ascii=False,indent=2)+'\n').encode()
    if data != before:
        changed[path] = data
    if not changed and not removed:
        return

    # Both the old manifest and every touched file are recoverable, even
    # when a publish lock or a validation error interrupts the transaction.
    backup = SCRATCH/('r11-'+hashlib.sha256(before).hexdigest()[:12])
    backup.mkdir(exist_ok=True,parents=True)
    restore = {}
    for file in [*changed, *(local(key) for key in sorted(removed))]:
        saved = backup/file.relative_to(ROOT)
        saved.parent.mkdir(exist_ok=True,parents=True)
        if saved.exists() and saved.read_bytes()!=file.read_bytes():
            raise ValueError('Conflicting archived file: '+str(saved))
        if not saved.exists():
            shutil.copyfile(file,saved)
        restore[file] = saved
    with tempfile.TemporaryDirectory(dir=SCRATCH) as staging:
        for index, data in enumerate(changed.values()):
            (Path(staging)/str(index)).write_bytes(data)
        b.native.guard_overwrite_allowed(False)
        if path.read_bytes()!=before or b.build_inputs()!=inputs:
            raise ValueError('Art inputs changed during generation')
        moved = []
        try:
            for index,(file,saved) in enumerate(restore.items()):
                if file.read_bytes() != saved.read_bytes():
                    raise ValueError('Source file changed during staging: '+str(file))
                if file in changed:
                    (Path(staging)/str(index)).replace(file)
                else:
                    file.replace(Path(staging)/str(index))
                moved.append(file)
            b.check()
        except BaseException:
            for file in reversed(moved):
                shutil.copyfile(restore[file],file)
            raise
    print(json.dumps({'changed':len(changed),'retired':len(removed),'backup':str(backup)},ensure_ascii=False))
