"""Check or synchronize the generated *private* copies of common art. No reverse writes."""
import argparse
import json
import os
from pathlib import Path
import tempfile

from .layout import BASE, MODULES, ROOT, checked
from .references import original
from .xfl import projected, semantic, sha, uid, parse


def recipe(root):
    return root / 'tools/things0/actions.json' if root == ROOT else root / 'actions.json'


def load_plan(root):
    path = recipe(root)
    plan = json.loads(path.read_text(encoding='utf-8'))
    if plan['schema'] != 1 or not plan['modules'] or plan['modules'].keys() - MODULES.keys():
        raise ValueError('Bad action manifest')
    if root == ROOT and plan['modules'].keys() != MODULES.keys():
        raise ValueError("Incomplete production manifest")
    return plan


def atomic(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as stream:
        temp=Path(stream.name)
        stream.write(data)
    try:
        os.replace(temp,path)
    finally:
        temp.unlink(missing_ok=True)


def projection(key, rel, src):
    if rel.startswith('LIBRARY/') and rel.endswith('.xml'):
        name = rel[len('LIBRARY/'):-4]
        root = parse(src)
        source_name = original(key,rel)[8:-4]
        if root.get('name') != source_name or root.get('linkageImportForRS') == 'true':
            raise ValueError('Not a local reference: '+name)
        data = projected(src, uid(key+'/copy/'+name))
        if name != source_name:
            if root.get('symbolType') != 'graphic' or root.find('.//{*}script') is not None:
                raise ValueError('Compilation reference must remain a simple drawing: '+source_name)
            # CS6 writes the timeline's short name back on save. The aliases
            # have a different basename from the drawing they are projected from.
            short = source_name.rsplit('/',1)[-1]
            timeline = root.find('./{*}timeline/{*}DOMTimeline')
            if timeline is None or timeline.get('name') != short:
                raise ValueError('Unexpected compilation reference timeline: '+source_name)
            data = data.replace(('name="'+source_name+'"').encode(),('name="'+name+'"').encode(),1)
            old = ('name="'+short+'"').encode()
            if data.count(old) != 1:
                raise ValueError('Ambiguous reference timeline: '+source_name)
            data = data.replace(old,('name="'+name.rsplit('/',1)[-1]+'"').encode(),1)
        return data, semantic
    if not rel.startswith(('bin/','LIBRARY/')) or Path(rel).suffix.lower() not in ('.dat','.png','.jpg','.jpeg','.mp3','.wav'):
        raise ValueError('Unknown projection '+rel)
    return src,sha


def sync(root=ROOT, module=None, write=False):
    path = recipe(root)
    previous = path.read_bytes()
    plan = load_plan(root)
    if module and module not in plan['modules']:
        raise ValueError('Unregistered module: '+module)
    base = root/BASE
    changes = []
    errors = []
    read = {}
    for key,spec in plan['modules'].items():
        if module and key != module:
            continue
        folder = root/MODULES[key]['path']
        for rel, old in spec['mirrors'].items():
            origin = base/checked(original(key,checked(rel)))
            target = folder/rel
            if origin.resolve() != origin or target.resolve() != target:
                raise ValueError('Mirror path escapes its library: '+rel)
            if origin not in read:
                read[origin]=origin.read_bytes()
            updated,digest = projection(key,rel,read[origin])
            incoming = digest(updated)
            before = target.read_bytes() if target.is_file() else None
            here = incoming if before == updated else digest(before) if before is not None else None
            if here == incoming == old:
                continue
            if here not in (old, incoming, None):
                errors.append(f'{key}: local change in {rel}')
            else:
                changes.append((key,rel,target,before,updated if here != incoming else None))
                spec['mirrors'][rel]=incoming
    if errors:
        raise ValueError('Private copy diverged. Preserve local edits and reconcile with things0 first.\n'+'\n'.join(errors[:15]))
    dirty=sorted({key for key,*_ in changes})
    if changes and not write:
        raise ValueError(f"{len(changes)} stale mirrors in {dirty}: {changes[0][1]}. Run python -m tools.things0.sync --write.")
    if changes:
        written = []
        try:
            for key,rel,dest,before,updated in changes:
                if path.read_bytes() != previous:
                    raise ValueError('Concurrent recipe edit')
                origin = base/original(key,rel)
                if (dest.read_bytes() if dest.is_file() else None) != before or origin.read_bytes() != read[origin]:
                    raise ValueError('Concurrent edit: '+str(dest))
                if updated is not None:
                    if not dest.parent.is_dir():
                        raise ValueError('Missing library directory: '+str(dest.parent))
                    atomic(dest,updated)
                    written.append((dest,before,updated))
            if path.read_bytes() != previous:
                raise ValueError('Concurrent recipe edit')
            atomic(path,(json.dumps(plan,ensure_ascii=False,indent=2)+'\n').encode('utf-8'))
        except BaseException:
            # Preserve subsequent author edits even if an earlier copy is rolled back.
            for dest,before,updated in reversed(written):
                if dest.is_file() and dest.read_bytes() == updated:
                    if before is None:
                        dest.unlink()
                    else:
                        atomic(dest,before)
            raise
    return dict(commonInputs=len(read),updated=len(changes),republish=dirty)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--module',choices=tuple(MODULES))
    p.add_argument('--write',action='store_true',help='Only refresh private copies with unmodified target or missing file')
    p.add_argument('--stage',type=Path,default=ROOT)
    args=p.parse_args()
    print(json.dumps(sync(args.stage.resolve(),args.module,args.write),ensure_ascii=False))
