"""Bounded micro-fixture facts, not native qualification or production permission.

PASS means the stated observation is supported by complete explicit fields and
its required controls. Missing/null/duplicate observations never become False.
case_end PASS is a necessary collection guard, never the factual predicate.
"""
from __future__ import annotations

import math

CORE = ('case_begin', 'before', 'stimulus', 'after', 'settled', 'case_end')
RED, GREEN = 0xFFC03030, 0xFF30B040
E01_SLOT_CASES = (
    *('E01-live-' + v for v in ('same_name', 'different_name', 'rename_static', 'swap_static_depth')),
    *('E01-pending-' + p + '-' + v for p in ('script', 'enterFrame')
      for v in ('same_name', 'different_name', 'rename_static', 'swap_static_depth')),
)
E02_DELETE_CASES = ('E02-rebuild-same_name', 'E02-rebuild-verified_slot', 'E02-rebuild-foreign_slot')


class Incomplete(ValueError):
    """No semantic conclusion follows from this observation set."""


def number(value, name, *, positive=False):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise Incomplete(name + ': finite number missing')
    if positive and value <= 0:
        raise Incomplete(name + ': positive identity missing')
    return value


def field(obj, key):
    if not isinstance(obj, dict) or key not in obj:
        raise Incomplete(key + ': field absent')
    return obj[key]


def boolean(obj, key):
    value = field(obj, key)
    if not isinstance(value, bool):
        raise Incomplete(key + ': Boolean absent')
    return value


def token(obj, key):
    return number(field(obj, key), key, positive=True)


def clip(obj, name):
    if not isinstance(obj, dict) or field(obj, 'kind') != 'movieclip':
        raise Incomplete(name + ': addressable MovieClip observation absent')
    number(field(obj, 'depth'), name + '.depth')
    token(obj, 'token')
    parent = field(obj, 'parent')
    if not isinstance(parent, str) or not parent or parent == 'undefined':
        raise Incomplete(name + ': parent observation absent')
    return obj


def slot_absent(obj, name):
    if not isinstance(obj, dict):
        raise Incomplete(name + ': slot observation missing')
    kind = field(obj, 'kind')
    if kind == 'undefined':
        return True
    if kind == 'movieclip':
        clip(obj, name)
        return False
    raise Incomplete(name + ': unclassified slot representation')


def pixels(data):
    if boolean(data, 'render_sampled') is not True:
        raise Incomplete('settled rendering was not sampled')
    values = []
    for key in ('render_left_argb', 'render_right_argb'):
        value = number(field(data, key), key)
        if value != int(value) or not -(2**31) <= value < 2**32:
            raise Incomplete(key + ': invalid ARGB number')
        values.append(int(value) & 0xFFFFFFFF)
    return tuple(values)


class Observations:
    def __init__(self, definitions, events, required):
        self.required = tuple(required)
        self.by = {}
        self.used = {}
        self.observed = {}
        self.definitions = {}
        for definition in definitions:
            if not isinstance(definition, dict):
                continue
            cid = definition.get('case_id')
            if cid in self.definitions:
                self.definitions[cid] = None
            else:
                self.definitions[cid] = definition
        for event in events:
            if isinstance(event, dict):
                self.by.setdefault(event.get('case_id'), []).append(event)

    def event(self, cid, name):
        matches = [e for e in self.by.get(cid, ()) if e.get('event') == name]
        if len(matches) != 1:
            raise Incomplete(cid + '/' + name + ': exactly one observation required')
        event = matches[0]
        seq = field(event, 'sequence')
        if isinstance(seq, bool) or not isinstance(seq, int) or seq <= 0:
            raise Incomplete('sequence: positive integer required')
        if not isinstance(event.get('fields'), dict):
            raise Incomplete(cid + '/' + name + ': fields must be object')
        self.used[(cid, name, event['sequence'])] = {
            'case_id': cid, 'event': name, 'sequence': event['sequence'],
        }
        return event

    def data(self, cid, name):
        return self.event(cid, name)['fields']

    def ready(self):
        missing = [cid for cid in self.required if not self.definitions.get(cid)]
        if missing:
            raise Incomplete('required case definitions missing/duplicate: ' + ', '.join(missing))
        for cid in self.required:
            core = [self.event(cid, name) for name in CORE]
            sequences = [e['sequence'] for e in core]
            if sequences != sorted(set(sequences)):
                raise Incomplete(cid + ': core observations duplicated or out of order')
            if core[-1]['fields'].get('status') != 'PASS':
                raise Incomplete(cid + ': collection not complete')
            if any(e.get('event') == 'error' for e in self.by.get(cid, ())):
                raise Incomplete(cid + ': fixture error recorded')
            if any(e.get('event') == 'fixture_check' and e.get('fields', {}).get('passed') is not True
                   for e in self.by.get(cid, ())):
                raise Incomplete(cid + ': fixture control failed/unknown')
            start_frame = number(field(core[2], 'frame'), 'stimulus.frame')
            final_frame = number(field(core[4], 'frame'), 'settled.frame')
            if final_frame - start_frame < 3:
                raise Incomplete(cid + ': bounded observation window shorter than three frames')


def evaluate_micro(cases, events):
    """Return fact dictionaries. Caller separately qualifies identity/FP20/bytes."""
    if not isinstance(cases, list):
        cases = []
    if not isinstance(events, list):
        events = []
    facts = []

    def add(fid, required, predicate, meaning):
        obs = Observations(cases, events, required)
        reason = ''
        try:
            obs.ready()
            supported = predicate(obs)
            if supported is not True and supported is not False:
                raise Incomplete('predicate produced no definite observation')
            status = 'PASS' if supported else 'FAIL'
        except (Incomplete, KeyError, TypeError, ValueError, IndexError) as error:
            status, reason = 'INCONCLUSIVE', str(error)
        facts.append({'id': fid, 'status': status, 'meaning': meaning,
                      'required_cases': list(required), 'evidence': list(obs.used.values()),
                      'observations': obs.observed, 'reason': reason,
                      'scope': 'bounded_micro_observation_not_runtime_or_production_qualification'})

    def slot_controls(obs):
        checks = []
        for cid in E01_SLOT_CASES:
            before = obs.data(cid, 'before')
            after = obs.data(cid, 'after')
            final = obs.data(cid, 'settled')
            old = token(before, 'captured_old_token')
            initial = clip(field(before, 'old_ref'), 'before.old_ref')
            new = token(after, 'current_owner')
            returned = clip(field(after, 'new_ref'), 'after.new_ref')
            slot = clip(field(after, 'slot_zero'), 'after.slot_zero')
            final_slot = clip(field(final, 'slot_zero'), 'settled.slot_zero')
            final_owner = token(final, 'current_owner')
            independent = boolean(after, 'independent_tokens_equal')
            left, right = pixels(final)
            rows = [initial['depth'] < 0, initial['token'] == old,
                    new != old, independent is False, returned['token'] == new,
                    slot['depth'] == 0, slot['token'] == new,
                    slot['parent'] == initial['parent'], returned['parent'] == slot['parent'],
                    final_owner == new, final_slot['depth'] == 0,
                    final_slot['token'] == new, final_slot['parent'] == slot['parent'], right == GREEN]
            if cid.endswith('different_name'):
                named = clip(field(after, 'by_dynamic_name'), 'after.by_dynamic_name')
                named_final = clip(field(final, 'by_dynamic_name'), 'settled.by_dynamic_name')
                rows.extend([named['token'] == new, named_final['token'] == new,
                             named['parent'] == slot['parent'], named_final['parent'] == slot['parent']])
            if cid.startswith('E01-live-'):
                rows.append(left == RED)
            checks.extend(rows)
            obs.observed[cid] = {'old_token': old, 'new_token': new,
                                 'slot_token': slot['token'], 'settled_slot_token': final_slot['token'],
                                 'render_left_argb': left, 'render_right_argb': right}
        return all(checks)

    add('E01.slot_identity_controls', E01_SLOT_CASES, slot_controls,
        'Across all authored script/enterFrame live/pending and name/depth controls, the reserved dynamic slot addressed the newly captured independent token, the distinct-name control agreed, and the dynamic rectangle remained drawn at the bounded settle sample. No global AVM1 lookup-priority claim.')

    def deletion_controls(obs):
        checks = []
        for cid in E02_DELETE_CASES:
            before = obs.data(cid, 'before')
            rebuilt = obs.data(cid, 'after_rebuild_before_late_callback')
            final = obs.data(cid, 'settled')
            old = token(before, 'captured_old_token')
            new = token(rebuilt, 'current_owner')
            slot = clip(field(rebuilt, 'slot_zero'), 'rebuilt.slot_zero')
            checks.extend([old != new, slot['depth'] == 0, slot['token'] == new,
                           boolean(rebuilt, 'independent_tokens_equal') is False])
            left, right = pixels(final)
            if cid.endswith('verified_slot'):
                guard = obs.data(cid, 'slot_guard')
                request = obs.data(cid, 'verified_slot_remove_requested')
                checks.extend([boolean(guard, 'allowed') is True,
                               token(guard, 'expected_token') == new,
                               token(guard, 'slot_token') == new,
                               token(request, 'expected_token') == new,
                               field(final, 'current_owner') is None,
                               slot_absent(field(final, 'slot_zero'), 'settled.slot_zero'),
                               left == 0, right == 0])
            else:
                living = clip(field(final, 'slot_zero'), 'settled.slot_zero')
                checks.extend([token(final, 'current_owner') == new,
                               living['depth'] == 0, living['token'] == new,
                               living['parent'] == slot['parent'], left == 0, right == GREEN])
                if cid.endswith('foreign_slot'):
                    guard = obs.data(cid, 'slot_guard')
                    checks.extend([boolean(guard, 'allowed') is False,
                                   token(guard, 'expected_token') == old,
                                   token(guard, 'slot_token') == new])
                    if any(e.get('event') == 'verified_slot_remove_requested' for e in obs.by[cid]):
                        checks.append(False)
            obs.observed[cid] = {'old_token': old, 'new_token': new,
                                 'render_left_argb': left, 'render_right_argb': right}
        return all(checks)

    add('E02.token_deletion_controls', E02_DELETE_CASES, deletion_controls,
        'The token-matched slot deletion left no addressable reserved slot and no drawn test rectangle after three frames; the foreign-token refusal and same-name rebuild controls preserved the newly captured token and rectangle. This is bounded slot/render evidence, not an unrestricted physical-delete oracle.')

    shadow_cases = ('E01-live-same_name', 'E01-live-different_name',
                    'E01-pending-enterFrame-same_name', 'E01-pending-enterFrame-different_name')

    def shadow(obs):
        witnessed = False
        for same, separate in zip(shadow_cases[::2], shadow_cases[1::2]):
            a = obs.data(same, 'after')
            b = obs.data(separate, 'after')
            new = token(a, 'current_owner')
            old = token(a, 'captured_old_token')
            slot = clip(field(a, 'slot_zero'), 'same.slot_zero')
            named = clip(field(a, 'by_name'), 'same.by_name')
            control_slot = clip(field(b, 'slot_zero'), 'separate.slot_zero')
            control_named = clip(field(b, 'by_dynamic_name'), 'separate.by_dynamic_name')
            control_new = token(b, 'current_owner')
            if (slot['token'] != new or slot['depth'] != 0 or old == new or
                    control_slot['token'] != control_new or control_named['token'] != control_new):
                raise Incomplete('slot/distinct-name control did not establish addressability')
            if named['token'] not in (old, new):
                raise Incomplete('unclassified name binding; requires new adjudication')
            is_shadowed = named['token'] == old
            witnessed = witnessed or is_shadowed
            obs.observed[same] = {'observed_name_token': named['token'], 'old_token': old,
                                  'slot_token': slot['token'], 'shadow_observed': is_shadowed}
        return witnessed

    add('E01.same_name_shadow_observed', shadow_cases, shadow,
        'At least one measured same-stack same-name case resolved man to the captured old token while depth zero resolved the new token, with distinct-name controls. FAIL means this witness was absent in these complete measured cases only.')

    redirect_cases = ('E02-rebuild-same_name', 'E02-rebuild-rename_old', 'E02-rebuild-different_name')

    def redirect(obs):
        witnessed = False
        for cid in redirect_cases:
            data = obs.data(cid, 'settled')
            old = token(data, 'captured_old_token')
            new = token(data, 'current_owner')
            referenced = field(data, 'old_ref_current_token')
            if referenced is not None:
                referenced = number(referenced, 'old_ref_current_token', positive=True)
            aliases = boolean(data, 'old_ref_equals_new')
            independent = boolean(data, 'independent_tokens_equal')
            live = clip(field(data, 'slot_zero'), 'settled.slot_zero')
            if old == new or independent or live['token'] != new or pixels(data) != (0, GREEN):
                raise Incomplete('rebuilt-object positive control failed')
            if cid.endswith('different_name'):
                if aliases or referenced == new:
                    raise Incomplete('distinct-path negative control aliases the new object')
            else:
                found = referenced == new and aliases
                witnessed = witnessed or found
                obs.observed[cid] = {'captured_old_token': old, 'new_token': new,
                                     'saved_reference_token': referenced, 'reference_redirect_observed': found}
        return witnessed

    add('E02.saved_reference_redirect_observed', redirect_cases, redirect,
        'A same-path rebuild or rename/rebuild made the saved MC reference expose the new token and compare equal to the new MC, while the captured ordinary Object identity remained different and the distinct-path negative control did not redirect. Scope is the measured three-frame window.')

    rename_cases = tuple('E03-' + action + '-' + variant
                         for action in ('static_to_dynamic', 'dynamic_to_dynamic', 'dynamic_to_static', 'static_to_static', 'pose_reuse')
                         for variant in ('baseline', 'rename'))

    def rename_boundary(obs):
        checks = []
        for cid in rename_cases:
            final = obs.data(cid, 'settled')
            owner = token(final, 'current_owner')
            pair = pixels(final)
            if 'pose_reuse' in cid:
                checks.extend([token(final, 'captured_old_token') == owner,
                               boolean(final, 'independent_tokens_equal') is True,
                               clip(field(final, 'slot_zero'), 'pose.slot_zero')['token'] == owner,
                               pair == (GREEN, 0)])
                reuse = obs.data(cid, 'pose_reuse')
                checks.append(boolean(reuse, 'token_same') is True)
            elif cid.endswith('-rename'):
                static_destination = 'to_static-' in cid
                if static_destination:
                    placed = clip(field(final, 'old_static_slot'), 'renamed.static_slot')
                    named = clip(field(final, 'by_name'), 'renamed.by_name')
                    checks.extend([placed['depth'] < 0, placed['token'] == owner,
                                   named['token'] == owner,
                                   slot_absent(field(final, 'slot_zero'), 'renamed.slot_zero'),
                                   pair == (RED, 0)])
                else:
                    dynamic = clip(field(final, 'slot_zero'), 'renamed.slot_zero')
                    named = clip(field(final, 'by_name'), 'renamed.by_name')
                    checks.extend([dynamic['depth'] == 0, dynamic['token'] == owner,
                                   named['token'] == owner, pair == (0, GREEN)])
            obs.observed[cid] = {'owner_token': owner, 'render_left_argb': pair[0],
                                 'render_right_argb': pair[1]}
        return all(checks)

    add('E03.rename_boundary_controls', rename_cases, rename_boundary,
        'The isolated renamed variants reached the expected authored destination slot and test rectangle after three frames, and both pose-only reuse controls retained token and drawing. Baseline observations are retained for comparison. This does not qualify real XFL placement, area, dressup or callback business semantics.')

    callback_ops = ('remove_explicit', 'goto_implicit', 'remove_parent')
    callback_cases = tuple('E04-' + phase + '-' + op for phase in ('script', 'enterFrame', 'setInterval0', 'setInterval33') for op in callback_ops)

    def callback_absence(obs):
        absent = True
        for cid in callback_cases:
            final = obs.data(cid, 'settled')
            count = number(field(final, 'unload_count'), 'unload_count')
            ide = number(field(final, 'ide_unload_count'), 'ide_unload_count')
            parent = number(field(final, 'parent_unload_count'), 'parent_unload_count')
            if min(count, ide, parent) < 0 or any(v != int(v) for v in (count, ide, parent)):
                raise Incomplete('invalid callback count')
            for channel, expected in (('class_unload', count), ('ide_unload', ide), ('parent_instance_unload', parent)):
                recorded = [e for e in obs.by[cid] if e.get('event') == channel]
                if len(recorded) != expected:
                    raise Incomplete('callback count differs from recorded events: ' + cid + '/' + channel)
                for callback in recorded:
                    seq = number(field(callback, 'sequence'), 'callback.sequence')
                    obs.used[(cid, channel, seq)] = {'case_id': cid, 'event': channel, 'sequence': seq}
            if pixels(final) != (0, 0):
                raise Incomplete('removal drawing control failed; no callback-loss inference')
            slot = 'physical_holder' if cid.endswith('remove_parent') else 'slot_zero' if cid.endswith('remove_explicit') else 'old_static_slot'
            if not slot_absent(field(final, slot), slot):
                raise Incomplete('removal slot control failed; no callback-loss inference')
            is_timer = '-setInterval' in cid
            if is_timer:
                absent = absent and count == 0 and ide == 0 and parent == 0
            else:
                if count <= 0 or (cid.endswith(('goto_implicit', 'remove_parent')) and ide <= 0) or (cid.endswith('remove_parent') and parent <= 0):
                    raise Incomplete('script/enterFrame callback positive control failed')
            obs.observed[cid] = {'class_unload': count, 'ide_unload': ide,
                                 'parent_instance_unload': parent, 'is_timer_case': is_timer}
        return absent

    add('E04.bounded_callback_absence', callback_cases, callback_absence,
        'All measured setInterval(0/33) deletion/goto/parent-removal cases had no recorded unload callbacks within the three-frame window despite empty reserved slots/drawings, while script and enterFrame controls emitted their expected callback channels. No claim of infinite or permanent absence.')

    phase_cases = tuple('E04-enterFrame-' + op for op in callback_ops)

    def deferred(obs):
        checks = []
        for cid in phase_cases:
            between = obs.event(cid, 'between_handlers')
            if boolean(between['fields'], 'actor_already_fired') is not True:
                raise Incomplete('handler order differs; no interleave inference')
            after = obs.data(cid, 'after')
            final = obs.data(cid, 'settled')
            late_count = number(field(final, 'unload_count'), 'final.unload_count')
            if late_count <= 0:
                raise Incomplete('unload positive control missing')
            checks.extend([number(field(after, 'unload_count'), 'after.unload_count') == 0,
                           number(field(between['fields'], 'unload_count'), 'between.unload_count') == 0,
                           number(field(between['fields'], 'ide_unload_count'), 'between.ide_unload_count') == 0])
            callbacks = [e for e in obs.by[cid] if e.get('event') in ('class_unload', 'ide_unload', 'parent_instance_unload')]
            if not callbacks:
                raise Incomplete('callback count lacks corresponding events')
            for callback in callbacks:
                seq = number(field(callback, 'sequence'), 'callback.sequence')
                checks.append(seq > between['sequence'])
                obs.used[(cid, callback['event'], seq)] = {'case_id': cid, 'event': callback['event'], 'sequence': seq}
        return all(checks)

    add('E04.enterframe_deferred_callbacks', phase_cases, deferred,
        'In the three complete enterFrame controls, handler A fired before handler B, no unload was observed by B, and recorded unload callbacks occurred later in sequence. This only establishes the measured handler window, not every VM dispatch phase.')
    return facts
