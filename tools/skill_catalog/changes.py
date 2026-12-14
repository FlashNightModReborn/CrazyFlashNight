"""Per-linkage invalidation, separate from selection settings and non-gameplay edits."""


def changed_keys(before, after):
    return sorted(k for k in before.keys() | after.keys() if before.get(k) != after.get(k))


def changes(before, after):
    old, new = before['containers'], after['containers']
    added = sorted(new.keys() - old.keys())
    updated, review, remeasure, publication = {}, {}, {}, []
    for name, row in sorted(new.items()):
        if row['analysis']['coverage'] != 'reviewed':
            review[name] = row['analysis']['coverage']
        if name not in old:
            remeasure[name] = ['new']
            continue
        was = old[name]
        # Reordering the shared manifest must not dirty unrelated rows.
        diffs = [k for k in changed_keys(was, row) if k != 'logic']
        if any(k not in ('dependencyIds', 'dependencies') for k in changed_keys(was['logic'], row['logic'])):
            diffs.append('logic')
        if not diffs:
            continue
        why = []
        if was['timingKey'] != row['timingKey']:
            why.append('timeline')
        if was['scriptHash'] != row['scriptHash'] and was['behaviorHash'] == row['behaviorHash']:
            publication.append(name)
        if was['logicKey'] != row['logicKey']:
            why.append('logic')
        if was.get('equipmentKey') != row.get('equipmentKey'):
            why.append('equipment')
        if why:
            remeasure[name] = why
        updated[name] = {'fields': diffs}
        if 'logic' in why:
            def local_deps(d, item):
                refs = (d['dependencies'][i] for i in item['logic']['dependencyIds'])
                return {x['key']: x['sha256'] for x in refs}
            updated[name]['affectedFunctions'] = changed_keys(local_deps(before, was), local_deps(after, row))
        if 'analysis' in diffs:
            updated[name]['analysisFields'] = changed_keys(was['analysis'], row['analysis'])
    a, b = before['profiles'], after['profiles']
    return {
        'from': before['catalogHash'], 'to': after['catalogHash'], 'added': added,
        'removed': sorted(old.keys() - new.keys()), 'updated': updated,
        'profileChanges': {k: changed_keys(a[k], b[k]) for k in
                           ('mercenary', 'player', 'tigerGround', 'metadataDifferences')},
        'orderChanged': [k for k in ('mercenaryOrder', 'tigerOrder') if a[k] != b[k]],
        'needsCalibration': remeasure, 'needsRuleReview': review, 'checkPublication': publication,
        'equipmentChanges': changed_keys(before.get('equipment', {}), after.get('equipment', {})),
    }
