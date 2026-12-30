"""Edit one action in CS6 without checking in its automatic redraw of unrelated symbols.

Only explicit selections leave the editing XFL. Preserve all other edits there.
Each selected private symbol is backed up before applying the first change.
"""
from __future__ import annotations
import argparse
import json
from pathlib import Path
import re
import shutil
from uuid import uuid4

from .layout import ROOT, MODULES, checked
from .sync import atomic, load_plan, sync
from .xfl import Library, semantic, sha


def location(root: Path, token: str):
    if not re.fullmatch('[0-9a-f]{12}', token):
        raise ValueError('Expected the twelve-character edit ID')
    folder = root / 'tmp/things0/edits' / token
    if folder.resolve() != folder:
        raise ValueError('Unexpected session location')
    return folder


def owner(root, action):
    found = [k for k, v in load_plan(root)['modules'].items() if action in v['exports']]
    if len(found) != 1:
        raise ValueError('Expected a migrated action linkage, found owners '+str(found))
    return found[0]


def source(root, key):
    folder = root / checked(MODULES[key]['path'])
    if folder.resolve() != folder:
        raise ValueError('Unexpected XFL path')
    return folder


def select(lib, action):
    name = lib.root_map().get(action)
    if not name or name not in lib.symbols:
        raise ValueError('Missing action in '+str(lib.path))
    symbol = lib.symbols[name]
    if symbol.imported:
        raise ValueError('Cannot edit an imported action')
    return symbol


def begin(action, root=ROOT):
    key = owner(root, action)
    sync(root, key)
    master = source(root, key)
    lib = Library(master)
    item = select(lib, action)
    token = uuid4().hex[:12]
    folder = location(root, token)
    folder.mkdir(parents=True)
    copy = folder/master.name
    shutil.copytree(master, copy)
    entry = copy / (master.name + '.xfl')
    if not entry.is_file() or (copy/'LIBRARY'/item.href).read_bytes() != item.raw:
        raise ValueError('Concurrent edit or missing XFL')
    (folder/'original.xml').write_bytes(item.raw)
    metadata = dict(schema=2, action=action, owner=key, href=item.href, sha256=sha(item.raw),
                    sources={n:sha(sym.raw) for n,sym in lib.symbols.items()})
    (folder/'edit.json').write_text(json.dumps(metadata,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    return dict(id=token, open=str(entry), symbol=item.name, original=metadata['sha256'])


def collect(token, write=False, root=ROOT, *, include=(), root_only=False):
    if include and root_only:
        raise ValueError('Choose --root-only or one or more --include symbols')
    folder = location(root, token)
    ticket = (folder/'edit.json').read_bytes()
    record = json.loads(ticket)
    action = record['action']
    key = owner(root, action)
    if record.get('schema') not in (1,2) or record['owner'] != key:
        raise ValueError('Unexpected edit receipt')
    master = source(root,key)
    copy = folder / master.name
    if copy.resolve() != copy:
        raise ValueError('Unexpected editor folder')
    sync(root, key)
    baseline = (folder/'original.xml').read_bytes()
    before, after = Library(master), Library(copy)
    dst, src = select(before, action), select(after, action)
    if (record['sha256'] != sha(baseline) or record['href'] != dst.href or
            (src.href,src.item_id) != (dst.href,dst.item_id)):
        raise ValueError('Edited symbol identity changed. Keep the session for review.')
    canon = master/'LIBRARY'/dst.href
    revised = copy/'LIBRARY'/src.href
    if canon.resolve() != canon or revised.resolve() != revised:
        raise ValueError('Unexpected symbol location')
    if src.deps - before.edges.keys():
        raise ValueError('New dependencies require deliberate registration in the source library')
    if (after.root_map() != before.root_map() or after.edges.keys() != before.edges.keys() or
            any(a.item_id != after.symbols[n].item_id for n,a in before.symbols.items())):
        raise ValueError('Registration changed. Import the symbol set together after review.')
    if dst.raw not in (baseline, src.raw):
        raise ValueError('Action changed outside this edit. Keep both and reconcile.')
    spec = load_plan(root)['modules'][key]
    shared = set(spec['mirrors'])
    original = record.get('sources', {})
    dependencies = before.close([dst.name]) | after.close([src.name])
    choices = set(include)
    review = []
    eligible = set()
    already_applied = set()
    rewritten = 0
    for name, old in sorted(before.symbols.items()):
        incoming = after.symbols[name]
        if name == dst.name:
            continue
        if old.raw == incoming.raw:
            if (name in choices and name in dependencies and not old.export and not old.imported
                    and 'LIBRARY/'+old.href not in shared and name in original
                    and original[name] != sha(old.raw)):
                saved = folder/'private-originals'/old.href
                if saved.resolve()==saved and saved.is_file() and sha(saved.read_bytes())==original[name]:
                    already_applied.add(name)
            continue
        # Ignore a different author's later change to an untouched session file.
        if original.get(name) == sha(incoming.raw):
            continue
        rewritten += 1
        if semantic(old.raw) == semantic(incoming.raw):
            continue
        relation = 'outside'
        if 'LIBRARY/'+old.href in shared:
            relation = 'mirror'
        elif old.export or old.imported or incoming.export or incoming.imported:
            relation = 'linkage'
        elif name in dependencies:
            relation = 'private'
            eligible.add(name)
        review.append(dict(symbol=name,kind=relation,selected=name in choices,
                           externallyChanged=original.get(name,sha(old.raw))!=sha(old.raw),
                           affectedExports=[]))
    choices -= already_applied
    if choices - eligible:
        raise ValueError('Only changed, local private dependencies can be selected: '+
                         ', '.join(sorted(choices-eligible)))
    if review:
        for export in sorted(spec['exports']):
            start = before.root_map().get(export)
            if start is None:
                raise ValueError('Missing action '+export)
            used = before.close([start]) | after.close([start])
            for row in review:
                if row['symbol'] in used:
                    row['affectedExports'].append(export)
    if write and eligible and not (choices or root_only):
        raise ValueError('Private edits are still in the session. Review collect without --write, '
                         'then select --include or --root-only: '+', '.join(sorted(eligible)))
    changed = semantic(src.raw) != semantic(dst.raw)
    result = dict(id=token, owner=key, action=action, target=canon.relative_to(root).as_posix(),
                  original=record['sha256'], edited=sha(src.raw), changed=changed, written=False,
                  backup=str(folder/'original.xml'), candidate=str(revised),
                  otherRewrittenSymbols=rewritten, otherSymbolChanges=review,
                  privateReview=sorted(eligible), keptInSession=sorted(eligible-choices),
                  alreadyApplied=sorted(already_applied), writtenSymbols=[])
    if not write:
        return result
    pending = []
    for name in [*sorted(choices), *([dst.name] if changed else [])]:
        old, new = before.symbols[name], after.symbols[name]
        dest = master/'LIBRARY'/old.href
        origin = copy/'LIBRARY'/new.href
        expected = record['sha256'] if name==dst.name else original.get(name)
        if not expected or sha(old.raw)!=expected:
            raise ValueError('Missing initial identity or concurrent edit: '+name)
        if (origin.resolve()!=origin or dest.resolve()!=dest or new.deps - before.edges.keys()
                or old.imported != new.imported):
            raise ValueError('Unexpected reference or location: '+name)
        if name!=dst.name:
            backup = folder/'private-originals'/old.href
            if backup.resolve()!=backup:
                raise ValueError('Unexpected backup path')
            backup.parent.mkdir(parents=True,exist_ok=True)
            if not backup.exists():
                with backup.open('xb') as f:
                    f.write(old.raw)
            if backup.read_bytes()!=old.raw:
                raise ValueError('Previous backup differs: '+name)
        pending.append((name,dest,origin,old.raw,new.raw))
    updates = []
    try:
        for name,dest,origin,prev,value in pending:
            if ((folder/'edit.json').read_bytes()!=ticket or origin.read_bytes()!=value or
                    dest.read_bytes()!=prev or revised.read_bytes()!=src.raw or
                    (name!=dst.name and canon.read_bytes()!=dst.raw)):
                raise ValueError('Concurrent edit: '+name)
            atomic(dest,value)
            updates.append((dest,prev,value))
            result['writtenSymbols'].append(name)
    except BaseException:
        for dest,prev,value in reversed(updates):
            if dest.is_file() and dest.read_bytes()==value:
                atomic(dest,prev)
        raise
    result['written'] = bool(updates)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    steps = parser.add_subparsers(dest='step',required=True)
    start = steps.add_parser('begin',help='Copy the owning XFL for one registered export')
    start.add_argument('action')
    end = steps.add_parser('collect',help='Compare one saved action and keep all other files in the session')
    end.add_argument('id')
    end.add_argument('--write',action='store_true',help='Apply the reviewed selection against the captured originals')
    group=end.add_mutually_exclusive_group()
    group.add_argument('--root-only',action='store_true',help='Explicitly keep private changes in the session')
    group.add_argument('--include',action='append',default=[],metavar='SYMBOL',
                       help='Include an edited private dependency by exact library name. May be repeated.')
    args = parser.parse_args()
    result = begin(args.action) if args.step == 'begin' else collect(args.id,args.write,include=args.include,root_only=args.root_only)
    print(json.dumps(result,ensure_ascii=False,indent=2))
