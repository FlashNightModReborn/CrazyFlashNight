"""SYNTHETIC OFFLINE predicate tests. These are not AVM1/native evidence."""
from __future__ import annotations

import copy
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from micro_facts import CORE, E01_SLOT_CASES, E02_DELETE_CASES, RED, GREEN, evaluate_micro


def described(owner, parent, depth=0):
    return {'kind': 'movieclip', 'token': owner, 'depth': depth, 'parent': parent}


def snapshot(old, new, parent, *, left=0, right=GREEN):
    return {'captured_old_token': old, 'current_owner': new,
            'old_ref': described(old, parent, -16383),
            'new_ref': described(new, parent), 'slot_zero': described(new, parent),
            'by_dynamic_name': described(new, parent), 'by_name': described(new, parent),
            'independent_tokens_equal': False, 'render_sampled': True,
            'render_left_argb': left, 'render_right_argb': right,
            'old_ref_current_token': new, 'old_ref_equals_new': True}


def build_cases(ids, make_data):
    definitions, events = [], []
    for index, cid in enumerate(ids):
        definitions.append({'case_id': cid, 'experiment': cid.split('-')[0], 'required_events': list(CORE)})
        data = make_data(cid, index)
        for name, fields in data:
            frame = 0 if name in ('case_begin', 'before') else 4 if name in ('settled', 'case_end') else 1
            events.append({'case_id': cid, 'event': name, 'fields': fields,
                           'sequence': len(events) + 1, 'frame': frame,
                           'phase': 'SYNTHETIC_OFFLINE_ONLY', 'synthetic': True})
    return definitions, events


def e01_data(cid, index):
    old, new = 10 + index * 2, 11 + index * 2
    parent = '_level0.SYNTHETIC' + str(index)
    fields = snapshot(old, new, parent, left=RED if cid.startswith('E01-live-') else 0)
    before = copy.deepcopy(fields)
    before['current_owner'] = old
    return [('case_begin', {}), ('before', before), ('stimulus', {}),
            ('after', copy.deepcopy(fields)), ('settled', fields), ('case_end', {'status': 'PASS'})]


def e02_data(cid, index):
    old, new = 101 + index * 2, 102 + index * 2
    parent = '_level0.SYNTHETIC' + str(index)
    rebuilt = snapshot(old, new, parent)
    final = copy.deepcopy(rebuilt)
    data = [('case_begin', {}), ('before', snapshot(old, old, parent)), ('stimulus', {}),
            ('after_rebuild_before_late_callback', rebuilt)]
    if cid.endswith('verified_slot'):
        data.extend([('slot_guard', {'allowed': True, 'expected_token': new, 'slot_token': new}),
                     ('verified_slot_remove_requested', {'expected_token': new})])
        final.update(current_owner=None, slot_zero={'kind': 'undefined'}, render_left_argb=0, render_right_argb=0)
    elif cid.endswith('foreign_slot'):
        data.append(('slot_guard', {'allowed': False, 'expected_token': old, 'slot_token': new}))
    data.extend([('after', copy.deepcopy(final)), ('settled', final), ('case_end', {'status': 'PASS'})])
    return data



def rename_data(cid, index):
    old, new = 401 + index * 2, 402 + index * 2
    parent = '_level0.SYNTHETIC_RENAME' + str(index)
    final = snapshot(old, new, parent)
    extra = []
    if 'pose_reuse' in cid:
        final.update(captured_old_token=new, independent_tokens_equal=True,
                     render_left_argb=GREEN, render_right_argb=0)
        extra.append(('pose_reuse', {'token_same': True}))
    elif 'to_static-' in cid:
        final.update(slot_zero={'kind': 'undefined'}, old_static_slot=described(new, parent, -16383),
                     by_name=described(new, parent, -16383), render_left_argb=RED, render_right_argb=0)
    return [('case_begin', {}), ('before', snapshot(old, old, parent)), ('stimulus', {})] + extra + [
        ('after', copy.deepcopy(final)), ('settled', final), ('case_end', {'status': 'PASS'})]


def callback_data(cid, index):
    timer = '-setInterval' in cid
    count = 0 if timer else 1
    ide = 1 if not timer and cid.endswith(('goto_implicit', 'remove_parent')) else 0
    parent = 1 if not timer and cid.endswith('remove_parent') else 0
    final = {'unload_count': count, 'ide_unload_count': ide, 'parent_unload_count': parent,
             'render_sampled': True, 'render_left_argb': 0, 'render_right_argb': 0,
             'slot_zero': {'kind': 'undefined'}, 'old_static_slot': {'kind': 'undefined'},
             'physical_holder': {'kind': 'undefined'}}
    data = [('case_begin', {}), ('before', {}), ('stimulus', {}),
            ('after', {'unload_count': 0, 'ide_unload_count': 0, 'parent_unload_count': 0})]
    if '-enterFrame-' in cid:
        data.append(('between_handlers', {'actor_already_fired': True, 'unload_count': 0, 'ide_unload_count': 0}))
    for channel, value in [('class_unload', count), ('ide_unload', ide), ('parent_instance_unload', parent)]:
        if value:
            data.append((channel, {}))
    return data + [('settled', final), ('case_end', {'status': 'PASS'})]


def result(cases, events, fid):
    return {fact['id']: fact for fact in evaluate_micro(cases, events)}[fid]


def resequence(events):
    events.sort(key=lambda row: row['sequence'])
    for index, row in enumerate(events):
        row['sequence'] = index + 1


def event(events, cid, name):
    return next(e for e in events if e['case_id'] == cid and e['event'] == name)


class MicroFactsTests(unittest.TestCase):
    def test_empty_never_passes(self):
        self.assertTrue(all(f['status'] == 'INCONCLUSIVE' for f in evaluate_micro([], [])))

    def test_case_end_pass_alone_proves_nothing(self):
        cases = [{'case_id': cid} for cid in E01_SLOT_CASES]
        events = [{'case_id': cid, 'event': 'case_end', 'sequence': n + 1, 'frame': 4,
                   'fields': {'status': 'PASS'}} for n, cid in enumerate(E01_SLOT_CASES)]
        self.assertEqual(result(cases, events, 'E01.slot_identity_controls')['status'], 'INCONCLUSIVE')

    def test_complete_slot_controls(self):
        cases, events = build_cases(E01_SLOT_CASES, e01_data)
        fact = result(cases, events, 'E01.slot_identity_controls')
        self.assertEqual(fact['status'], 'PASS')
        self.assertEqual(set(fact['required_cases']), set(E01_SLOT_CASES))
        self.assertTrue(fact['evidence'])
        self.assertNotIn('native_qualified', fact)

    def test_missing_negative_control_is_inconclusive(self):
        cases, events = build_cases(E01_SLOT_CASES, e01_data)
        cases = [c for c in cases if c['case_id'] != 'E01-pending-enterFrame-different_name']
        self.assertEqual(result(cases, events, 'E01.slot_identity_controls')['status'], 'INCONCLUSIVE')

    def test_wrong_slot_token_is_counterexample(self):
        cases, events = build_cases(E01_SLOT_CASES, e01_data)
        event(events, E01_SLOT_CASES[0], 'after')['fields']['slot_zero']['token'] = 9999
        self.assertEqual(result(cases, events, 'E01.slot_identity_controls')['status'], 'FAIL')

    def test_unknown_field_is_not_false(self):
        cases, events = build_cases(E01_SLOT_CASES, e01_data)
        event(events, E01_SLOT_CASES[0], 'after')['fields']['current_owner'] = None
        self.assertEqual(result(cases, events, 'E01.slot_identity_controls')['status'], 'INCONCLUSIVE')

    def test_boolean_cannot_be_token(self):
        cases, events = build_cases(E01_SLOT_CASES, e01_data)
        event(events, E01_SLOT_CASES[0], 'after')['fields']['current_owner'] = True
        self.assertEqual(result(cases, events, 'E01.slot_identity_controls')['status'], 'INCONCLUSIVE')

    def test_duplicate_observation_not_last_wins(self):
        cases, events = build_cases(E01_SLOT_CASES, e01_data)
        events.append(copy.deepcopy(event(events, E01_SLOT_CASES[0], 'after')))
        self.assertEqual(result(cases, events, 'E01.slot_identity_controls')['status'], 'INCONCLUSIVE')

    def test_too_short_window_is_inconclusive(self):
        cases, events = build_cases(E01_SLOT_CASES, e01_data)
        event(events, E01_SLOT_CASES[0], 'settled')['frame'] = 2
        self.assertEqual(result(cases, events, 'E01.slot_identity_controls')['status'], 'INCONCLUSIVE')

    def test_deletion_controls_complete(self):
        cases, events = build_cases(E02_DELETE_CASES, e02_data)
        self.assertEqual(result(cases, events, 'E02.token_deletion_controls')['status'], 'PASS')

    def test_foreign_token_allowed_is_counterexample(self):
        cases, events = build_cases(E02_DELETE_CASES, e02_data)
        event(events, 'E02-rebuild-foreign_slot', 'slot_guard')['fields']['allowed'] = True
        self.assertEqual(result(cases, events, 'E02.token_deletion_controls')['status'], 'FAIL')

    def test_deleted_foreign_object_cannot_pass(self):
        cases, events = build_cases(E02_DELETE_CASES, e02_data)
        event(events, 'E02-rebuild-foreign_slot', 'settled')['fields']['slot_zero'] = {'kind': 'undefined'}
        self.assertNotEqual(result(cases, events, 'E02.token_deletion_controls')['status'], 'PASS')

    def test_remaining_pixels_contradict_delete_statement(self):
        cases, events = build_cases(E02_DELETE_CASES, e02_data)
        event(events, 'E02-rebuild-verified_slot', 'settled')['fields']['render_right_argb'] = GREEN
        self.assertEqual(result(cases, events, 'E02.token_deletion_controls')['status'], 'FAIL')

    def test_remove_request_is_required(self):
        cases, events = build_cases(E02_DELETE_CASES, e02_data)
        events = [e for e in events if e['event'] != 'verified_slot_remove_requested']
        self.assertEqual(result(cases, events, 'E02.token_deletion_controls')['status'], 'INCONCLUSIVE')

    def test_capture_failure_cannot_support_fact(self):
        cases, events = build_cases(E02_DELETE_CASES, e02_data)
        event(events, 'E02-rebuild-foreign_slot', 'case_end')['fields']['status'] = 'INCONCLUSIVE'
        self.assertEqual(result(cases, events, 'E02.token_deletion_controls')['status'], 'INCONCLUSIVE')

    def test_signed_argb_is_equivalent(self):
        cases, events = build_cases(E01_SLOT_CASES, e01_data)
        for e in events:
            for key in ('render_left_argb', 'render_right_argb'):
                if e['fields'].get(key, 0) >= 2**31:
                    e['fields'][key] -= 2**32
        self.assertEqual(result(cases, events, 'E01.slot_identity_controls')['status'], 'PASS')

    def test_e01_shadow_positive_and_no_witness_are_distinct(self):
        ids = ['E01-live-same_name', 'E01-live-different_name',
               'E01-pending-enterFrame-same_name', 'E01-pending-enterFrame-different_name']
        cases, events = build_cases(ids, e01_data)
        self.assertEqual(result(cases, events, 'E01.same_name_shadow_observed')['status'], 'FAIL')
        data = event(events, ids[0], 'after')['fields']
        data['by_name']['token'] = data['captured_old_token']
        self.assertEqual(result(cases, events, 'E01.same_name_shadow_observed')['status'], 'PASS')

    def test_e02_reference_redirect_requires_distinct_path_control(self):
        ids = ['E02-rebuild-same_name', 'E02-rebuild-rename_old', 'E02-rebuild-different_name']
        cases, events = build_cases(ids, e02_data)
        control = event(events, ids[-1], 'settled')['fields']
        control.update(old_ref_current_token=None, old_ref_equals_new=False)
        self.assertEqual(result(cases, events, 'E02.saved_reference_redirect_observed')['status'], 'PASS')
        control['old_ref_equals_new'] = True
        self.assertEqual(result(cases, events, 'E02.saved_reference_redirect_observed')['status'], 'INCONCLUSIVE')

    def test_e03_renamed_destinations_and_pose_controls(self):
        ids = ['E03-' + action + '-' + variant
               for action in ('static_to_dynamic', 'dynamic_to_dynamic', 'dynamic_to_static', 'static_to_static', 'pose_reuse')
               for variant in ('baseline', 'rename')]
        cases, events = build_cases(ids, rename_data)
        self.assertEqual(result(cases, events, 'E03.rename_boundary_controls')['status'], 'PASS')
        event(events, 'E03-dynamic_to_static-rename', 'settled')['fields']['render_left_argb'] = GREEN
        self.assertEqual(result(cases, events, 'E03.rename_boundary_controls')['status'], 'FAIL')

    def test_e04_bounded_absence_and_actual_timer_callback(self):
        ids = ['E04-' + phase + '-' + op for phase in ('script', 'enterFrame', 'setInterval0', 'setInterval33')
               for op in ('remove_explicit', 'goto_implicit', 'remove_parent')]
        cases, events = build_cases(ids, callback_data)
        self.assertEqual(result(cases, events, 'E04.bounded_callback_absence')['status'], 'PASS')
        cid = 'E04-setInterval0-remove_explicit'
        final = event(events, cid, 'settled')
        final['fields']['unload_count'] = 1
        injected = dict(final, event='class_unload', fields={}, frame=1, sequence=final['sequence'] - 0.5)
        events.append(injected)
        resequence(events)
        self.assertEqual(result(cases, events, 'E04.bounded_callback_absence')['status'], 'FAIL')

    def test_e04_handler_order_and_early_callback(self):
        ids = ['E04-enterFrame-' + op for op in ('remove_explicit', 'goto_implicit', 'remove_parent')]
        cases, events = build_cases(ids, callback_data)
        self.assertEqual(result(cases, events, 'E04.enterframe_deferred_callbacks')['status'], 'PASS')
        cid = ids[0]
        event(events, cid, 'class_unload')['sequence'] = event(events, cid, 'between_handlers')['sequence'] - 0.5
        resequence(events)
        self.assertEqual(result(cases, events, 'E04.enterframe_deferred_callbacks')['status'], 'FAIL')
        event(events, cid, 'between_handlers')['fields']['actor_already_fired'] = False
        self.assertEqual(result(cases, events, 'E04.enterframe_deferred_callbacks')['status'], 'INCONCLUSIVE')

    def test_e04_empty_counts_never_mean_absence(self):
        ids = ['E04-' + phase + '-' + op for phase in ('script', 'enterFrame', 'setInterval0', 'setInterval33')
               for op in ('remove_explicit', 'goto_implicit', 'remove_parent')]
        cases, events = build_cases(ids, lambda cid, index: [(name, {'status': 'PASS'} if name == 'case_end' else {}) for name in CORE])
        self.assertEqual(result(cases, events, 'E04.bounded_callback_absence')['status'], 'INCONCLUSIVE')


if __name__ == '__main__':
    unittest.main()
