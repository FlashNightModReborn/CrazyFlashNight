"""Cross-XFL and compiled RSL contracts for the original player actions."""
from __future__ import annotations
import argparse
from collections import Counter
import json
from pathlib import Path

from tools.skill_catalog.swf import _movie, read_swf
from .layout import BASE, MODULES, PARENT, ROOT
from .mount import verify as verify_fla
from .sync import load_plan, sync
from .xfl import Library, parse, sha


def tables(raw):
    """Read the actual top-level tag tables, preserving duplicate rows and import frame."""
    _, stream = _movie(raw)
    frames = stream.number()
    exports, imports, frame = [], [], 1
    for kind, payload in stream.tags():
        if kind == 1:
            frame += 1
        elif kind in (56,57,71):
            url = payload.string().replace('\\','/') if kind != 56 else ''
            if kind == 71:
                payload.take(2)
            for _ in range(payload.number()):
                payload.number()
                name = payload.string()
                if kind == 56:
                    exports.append(name)
                else:
                    imports.append((frame,url,name))
            payload.finish("import/export record")
    if frame != frames + 1 or len(exports) != len(set(exports)):
        raise ValueError("Invalid frame count or duplicate ExportAssets")
    return exports,imports


def check_mount_frames(stage, symbol, anchor):
    """Neither the main stage nor the RSL anchor should run the action preview."""
    def first(timeline):
        frames = timeline.findall('./{*}layers/{*}DOMLayer/{*}frames/{*}DOMFrame[@index="0"]')
        scripts = [''.join((s.text or '').split()) for f in frames
                   for s in f.findall('./{*}Actionscript/{*}script')]
        if scripts != ['stop();']:
            raise ValueError('The first frame must stop: '+anchor)
        return [el for f in frames for el in f.findall('./{*}elements/*')]

    scene, = stage.findall('./{*}timelines/{*}DOMTimeline')
    item, = symbol.findall('./{*}timeline/{*}DOMTimeline')
    live = first(scene)
    if (len(live) != 1 or live[0].get('libraryItemName') != anchor
            or not live[0].tag.endswith('}DOMSymbolInstance') or first(item)):
        raise ValueError('Expected only the empty anchor on frame one: '+anchor)


def require_set(label, left, right):
    if set(left) != set(right):
        raise ValueError(f"{label}: missing {sorted(set(right)-set(left))[:12]}, unexpected {sorted(set(left)-set(right))[:12]}")


def check(root=ROOT, sources_only=False, before=None, report=None, review_placements=False):
    if review_placements and (not before or sources_only):
        raise ValueError('Placement review needs the original and new SWFs')
    plan = load_plan(root)
    modules = plan['modules']
    result = {'sync':sync(root), 'libraries':{},'exportOwners':{}}
    if root == ROOT or (root/'gaits.json').is_file():
        from .locomotion import reproduce
        result['gaits'] = reproduce(root)
    if root == ROOT:
        from .audio import preflight
        result['audioSources'] = preflight(root, ['base', *modules])
    verify_fla((root/(PARENT+'.fla')).read_bytes(),modules)
    targets = {'base':(BASE,plan['baseExports']), **{key:(MODULES[key]['path'],spec['exports'])
                         for key,spec in modules.items()}}
    canonical = {}
    binary = {}
    for key,(path,assigned) in targets.items():
        src = Library(root/path)
        exports = src.root_map()
        required = set(assigned)
        mirrors = set()
        if key != 'base':
            name = MODULES[key]['anchor']
            required.add(name)
            mirrors = set(modules[key]['mirrors'])
            if exports.get(name) != name or name not in src.scene:
                raise ValueError("Missing anchor on stage: "+key)
            anchor = src.symbols[name]
            check_mount_frames(src.doc, parse(anchor.raw), name)
            if not {exports[n] for n in assigned if n in exports} <= anchor.deps:
                raise ValueError("Anchor does not contain the migrated actions: "+key)
            for rel in mirrors:
                if rel.startswith("LIBRARY/") and rel.endswith(".xml"):
                    symbol = src.symbols[rel[8:-4]]
                    if rel.startswith('LIBRARY/图形参考'):
                        node = parse(symbol.raw).find('./{*}timeline/{*}DOMTimeline')
                        if node is None or node.get('name') != symbol.name.rsplit('/',1)[-1]:
                            raise ValueError('Invalid compilation reference timeline: '+rel)
                    if symbol.export or symbol.imported:
                        raise ValueError('Shared private copy has linkage: '+rel)
        # Treat a duplicate canonical pathname as an ownership error even for non-exported symbols.
        for n,s in src.symbols.items():
            if 'LIBRARY/'+s.href in mirrors:
                continue
            if n in canonical:
                raise ValueError(f'{key}: {n} also edited in {canonical[n]}')
            canonical[n] = key
        if required - exports.keys():
            raise ValueError(f'{key} lost public IDs: {sorted(required-exports.keys())}')
        owners = result['exportOwners']
        for name in sorted(exports):
            if name in owners:
                raise ValueError(f'{name} exported by both {key} and {owners[name]}')
            owners[name] = key
        data = {'symbols':len(src.symbols),'media':len(src.media),'exports':len(exports),'path':path}
        if not sources_only:
            f = root/(path+'.swf')
            raw = f.read_bytes()
            names,imports = tables(raw)
            require_set(key+' SWF',names,exports)
            expect = [(1,'flashswf/arts/新版人物文字信息.swf','新版人物文字信息')] if key=='base' else []
            if imports != expect:
                raise ValueError(f'{key}: unexpected RSL dependencies: {imports}')
            data.update(swfBytes=len(raw),sha256=sha(raw))
            if before:
                binary.update(read_swf(f))
        result['libraries'][key]=data
    if not sources_only:
        parent = (root/(PARENT+'.swf')).read_bytes()
        _, mounted = tables(parent)
        for k in modules:
            s = MODULES[k]
            anchor = s['anchor']
            if [(f,url,n) for f,url,n in mounted if n==anchor] != [(1,s['path']+'.swf',anchor)]:
                raise ValueError("Missing, redirected or repeated compiled import: "+anchor)
        result['aggregator']={'imports':len(mounted),'sha256':sha(parent)}
        if root==ROOT and not before:
            from .sounds import check as check_sounds
            result['sounds']={k:len(v) for k,v in check_sounds(root,targets).items()}
        if before:
            original = before/'things0.swf'
            old = read_swf(original)
            from .sounds import check as check_sounds
            sounds = check_sounds(root, targets, original)
            result['originalSounds'] = {k:len(rows) for k,rows in sounds.items()}
            old_exports = tables(original.read_bytes())[0]
            expect = set(old_exports) | {MODULES[k]['anchor'] for k in modules}
            require_set('public API',result['exportOwners'],expect)
            old_names,old_imports = tables((before/'things-new.swf').read_bytes())
            require_set('aggregator exports',tables(parent)[0],old_names)
            expected = Counter(old_imports)
            expected.update((1,MODULES[k]['path']+'.swf',MODULES[k]['anchor']) for k in modules)
            if Counter(mounted) != expected:
                raise ValueError('Unexpected change in aggregator dependencies')
            deltas = {}
            for name,was in old.items():
                now = binary[name]
                fields = [k for k in was if was[k] != now[k]]
                if fields:
                    deltas[name] = {'fields':fields,'before':was['behaviorHash'],'after':now['behaviorHash']}
            result['migration'] = dict(oldIds=len(old_exports),oldSprites=len(old),differences=deltas)
            # Only the unchanged base may be reviewed for shape re-interning.
            # Do not compensate changed actions, moved exports, timings or new scripts.
            if review_placements and deltas and all(result['exportOwners'][name]=='base' and
                    d['fields']==['behaviorHash'] for name,d in deltas.items()):
                from .placements import verify
                details = verify(original, root/(BASE+'.swf'), deltas)
                if details['changedPlacements']:
                    result['migration']['placementReview'] = details
    if report:
        report.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({k:v for k,v in result.items() if k!='exportOwners'},ensure_ascii=False,indent=2))
    migration = result.get('migration',{})
    if migration.get('differences') and not migration.get('placementReview'):
        raise ValueError("Published timeline changed. Check against a clean native recompile and inspect the affected clips.")
    return result


if __name__ == '__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--stage',type=Path,default=ROOT)
    p.add_argument('--sources-only',action='store_true')
    p.add_argument('--before',type=Path,help='Original pair of SWFs, required only for the migration proof')
    p.add_argument('--report',type=Path)
    p.add_argument('--review-placements',action='store_true',
                   help='Report and verify base-only shape placement differences during the initial migration')
    args=p.parse_args()
    check(args.stage.resolve(),args.sources_only,args.before,args.report,args.review_placements)
