import datetime
import copy
import gzip
import os
import json
from pathlib import Path
import tempfile
import subprocess
import sys
import unittest

from assess import assess_run, assess_suite, group_passed, validate_fixture
from resource_probe import Continuity, GIB, ancestors, cpu_count, effective_limits, validate
from special import source_check
from source_mock import fault_mapping, journal, mappings, mock_request
from special_regression import command_for, result_passed, validate_environment
from results import aggregate
from run import make_config


def sample(sequence=0):
    stamp = datetime.datetime(2026, 12, 8, tzinfo=datetime.timezone.utc)+datetime.timedelta(seconds=sequence*5)
    return {'schema_version': 1, 'run_id': 'test-run', 'server_identity': 'target',
            'sequence': sequence, 'sampled_at': stamp.isoformat(), 'sample_errors': [],
            'host_id': 'target-machine', 'host_boot_id': 'boot', 'scope': '/', 'services': [
                {'role': 'api', 'pid': 11, 'start_ticks': 101, 'cgroup': '/service/api'}],
            'fd_roots': [['api', 'pid:11', 11, 101]], 'service_hierarchies': {'/service/api': [{'path': 'service/api'}]},
            'ancestors': [{'path': '.', 'cpu.stat': f'usage_usec {sequence*100000}',
                           'memory.events': 'oom 0\noom_kill 0'}],
            'host_cpu_count': 4, 'host_memory_bytes': 8*GIB, 'effective_cpus': 4,
            'effective_memory_bytes': 8*GIB, 'disk_available_ratio': 0.9,
            'memory_available_bytes': 7*GIB, 'swap_in_pages': 0, 'swap_out_pages': 0,
            'cpu_ticks': [sequence*10, 0, 0, sequence*90, 0, 0, 0, 0]}


def fd_sample():
    return {'host_boot_id': 'boot', 'services': [{'role': 'api', 'service_identity': 'pid:11', 'root_pid': 11,
                                                'processes': [{'pid': 11, 'start_ticks': 101}]}]}


class ResourceTests(unittest.TestCase):
    def checked(self, row, **extra):
        return validate(row, 'test-run', 'target', now=datetime.datetime.fromisoformat(row['sampled_at']).timestamp(),
                        fd=fd_sample(), target=True, **extra)

    def test_effective_limits_include_all_ancestors_and_affinity(self):
        self.assertEqual(cpu_count('0-3,6,8-9'), 7)
        self.assertEqual(effective_limits([{'cpu.max': '400000 100000', 'memory.max': str(8*GIB)},
                                           {'cpuset.cpus.effective': '0-1', 'memory.max': str(4*GIB)}], 32, 64*GIB), (2, 4*GIB))
        self.assertEqual(ancestors('/system.slice/api')[-1], Path('/sys/fs/cgroup'))
        with self.assertRaises(ValueError):
            ancestors('/../other')

    def test_target_requires_actual_aggregate_capacity_not_declared_fields(self):
        self.checked(sample())
        for changes in ({'host_cpu_count': 16, 'effective_cpus': 16}, {'effective_cpus': 4, 'host_cpu_count': 8},
                        {'effective_memory_bytes': 16*GIB, 'host_memory_bytes': 16*GIB},
                        {'disk_available_ratio': 0.19}, {'schema_version': 0}, {'sample_errors': ['denied']},
                        {'run_id': 'other'}, {'sequence': True}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.checked(sample() | changes)

    def test_parent_cgroup_must_cover_all_services_and_enforce_memory(self):
        row = sample() | {'scope': '/load', 'host_cpu_count': 32, 'host_memory_bytes': 64*GIB,
                          'ancestors': [{'cpu.max': '400000 100000', 'memory.max': str(8*GIB)}]}
        with self.assertRaises(ValueError):
            self.checked(row)
        row['services'][0]['cgroup'] = '/load/api'
        row['service_hierarchies'] = {'/load/api': [{'path': 'load/api'}]}
        self.checked(row)

    def test_target_pid_and_host_must_match_fd_evidence(self):
        for changes in ({'host_boot_id': 'other'}, {'services': []}, {'fd_roots': []}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.checked(sample() | changes)

    def test_stale_and_future_samples_rejected(self):
        row = sample()
        now = datetime.datetime.fromisoformat(row['sampled_at']).timestamp()
        for offset in (16, -6):
            with self.assertRaises(ValueError):
                validate(row, 'test-run', 'target', now=now+offset)

    def test_generator_affinity_is_part_of_effective_cpu_budget(self):
        row = sample() | {'process_cpu_affinity': [0, 1], 'effective_cpus': 2}
        now = datetime.datetime.fromisoformat(row['sampled_at']).timestamp()
        validate(row, 'test-run', 'target', now=now)
        row['effective_cpus'] = 4
        with self.assertRaises(ValueError):
            validate(row, 'test-run', 'target', now=now)

    def test_stream_replay_gap_restart_swap_and_oom_rejected(self):
        for change in ('replay', 'gap', 'restart', 'swap', 'oom'):
            tracker, row = Continuity(), sample(1)
            tracker.update(sample())
            if change == 'replay':
                row = sample()
            elif change == 'gap':
                row = sample(4)
            elif change == 'restart':
                row['host_boot_id'] = 'new'
            elif change == 'swap':
                row['swap_in_pages'] = 1
            else:
                row['ancestors'][0]['memory.events'] = 'oom 1\noom_kill 1'
            with self.subTest(change=change), self.assertRaises(ValueError):
                tracker.update(row)

    def test_saturated_generator_cannot_hide_behind_host_idle_cpu(self):
        tracker = Continuity()
        for sequence in range(7):
            row = sample(sequence)
            row['ancestors'][0]['cpu.stat'] = f'usage_usec {sequence*20_000_000}'
            if sequence < 6:
                tracker.update(row, generator=True)
            else:
                with self.assertRaises(ValueError):
                    tracker.update(row, generator=True)


class AssessmentTests(unittest.TestCase):
    def run_evidence(self, root):
        config = make_config('recovery', 'acceptance', 30, 5000, 300)
        manifest = {'schema_version': 2, 'mode': 'acceptance', 'resource_evidence_valid': True,
                    'target_load_valid': True, 'run_id': 'test-run', 'scenario': 'recovery', 'k6_exit_code': 0,
                    'load_started_at': '2026-12-08T00:00:00Z', 'load_finished_at': '2026-12-08T00:10:15Z'}
        structure = dict.fromkeys(('replies', 'nested_replies', 'cross_author_replies', 'follows', 'post_reactions', 'notifications', 'activity_events'), 1)
        structure.update({'schema_version': 2, 'invalid_reply_edges': 0})
        documents = {'manifest.json': manifest, 'run-config.json': config,
                     'verification.json': {'integrity_passed': True, 'committed_without_success_response': 0},
                     'database-before.json': {'users': 10000, 'posts': 1000000, 'comments': 5000000, 'structure': structure},
                     'database-after.json': {}, 'k6-summary.json': {}, 'target.json': {}}
        for name, value in documents.items():
            (root/name).write_text(json.dumps(value))
        (root/'ledger.ndjson').write_text('')
        rows = []
        for sequence in range(124):
            target = sample(sequence)
            fd = fd_sample()
            for role, pid in (('proxy', 12), ('database', 13)):
                service = copy.deepcopy(fd['services'][0])
                service.update({'role': role, 'service_identity': f'pid:{pid}', 'root_pid': pid,
                                'processes': [{'pid': pid, 'start_ticks': 101}]})
                fd['services'].append(service)
                target['services'].append({'role': role, 'pid': pid, 'start_ticks': 101, 'cgroup': '/service/api'})
                target['fd_roots'].append([role, f'pid:{pid}', pid, 101])
            target['fd_roots'].sort()
            for service in target['services']:
                service['executable_sha256'] = 'a'*64
            generator = sample(sequence) | {'server_identity': 'generator', 'host_id': 'other-machine',
                                           'host_boot_id': 'other-boot', 'services': [], 'fd_roots': []}
            rows.append({'time': target['sampled_at'], 'remote_server': fd, 'target_resources': target,
                         'generator_resources': generator, 'database': {}})
        (root/'observations.ndjson').write_text(''.join(json.dumps(row)+'\n' for row in rows))
        with gzip.open(root/'metrics.json.gz', 'wt') as stream:
            def point(metric, value, stamp, tags):
                stream.write(json.dumps({'type': 'Point', 'metric': metric, 'data': {'value': value, 'time': stamp, 'tags': tags}})+'\n')
            for minute in range(10):
                stamp = f'2026-12-08T00:{minute:02d}:30Z'
                point('vus', 500, stamp, {})
                for user in range(500):
                    point('user_seen', 1, stamp, {'kind': 'read', 'phase': 'plateau', 'user_slot': str(user)})
                for operation in ('summaries', 'detail', 'threads', 'interaction'):
                    tags = {'kind': 'read', 'phase': 'plateau', 'operation': operation, 'status': '200', 'start_minute': stamp[:16]}
                    for metric in ('business_attempts', 'business_completed', 'business_e2e_ms', 'response_status'):
                        point(metric, 1, stamp, tags)
        aggregate(root, config)

    def test_complete_single_run_is_only_a_checked_run_not_capacity_certification(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self.run_evidence(root)
            result = assess_run(root)
            self.assertEqual(result['status'], 'PASS', result)
            self.assertEqual(result['capacity_verdict'], 'NOT_VERIFIED')

    def test_edited_aggregate_or_missing_raw_data_cannot_pass(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self.run_evidence(root)
            summary = json.loads((root/'aggregate.json').read_text())
            summary['sampled_vus_max'] = 9999
            (root/'aggregate.json').write_text(json.dumps(summary))
            self.assertEqual(assess_run(root)['status'], 'INVALID')
            (root/'metrics.json.gz').unlink()
            self.assertEqual(assess_run(root)['status'], 'INVALID')

    def test_resource_gap_and_unacknowledged_commits_are_not_hidden(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self.run_evidence(root)
            proof = root/'verification.json'
            proof.write_text(json.dumps({'integrity_passed': True, 'committed_without_success_response': 1}))
            self.assertEqual(assess_run(root)['status'], 'FAIL')
            rows = (root/'observations.ndjson').read_text().splitlines()
            (root/'observations.ndjson').write_text('\n'.join([rows[0], *rows[5:]])+'\n')
            self.assertEqual(assess_run(root)['status'], 'INVALID')

    def test_row_counts_do_not_substitute_for_fixture_shape(self):
        before = {'users': 10000, 'posts': 1000000, 'comments': 5000000}
        with self.assertRaises(ValueError):
            validate_fixture(before)
        before['structure'] = dict.fromkeys(('replies', 'nested_replies', 'cross_author_replies', 'follows', 'post_reactions', 'notifications', 'activity_events'), 1)
        before['structure'].update({'schema_version': 2, 'invalid_reply_edges': 0})
        validate_fixture(before)
        before['structure']['invalid_reply_edges'] = 1
        with self.assertRaises(ValueError):
            validate_fixture(before)
    def test_empty_or_legacy_runs_never_pass(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self.assertEqual(assess_run(root)['status'], 'INVALID')
            (root/'manifest.json').write_text(json.dumps({'mode': 'diagnostic', 'capacity_verdict': 'PASS'}))
            result = assess_run(root)
            self.assertEqual(result['status'], 'INVALID')
            self.assertEqual(result['capacity_verdict'], 'NOT_VERIFIED')

    def test_latency_and_rejections_include_failures(self):
        group = {'success_rate': 1, 'attempts': 1000, 'unfinished': 0, 'p95_ms': 900, 'p99_ms': 1500}
        self.assertTrue(group_passed(group, read=True))
        for change in ({'success_rate': 0.05}, {'p99_ms': 2001}, {'p95_ms': float('nan')},
                       {'unfinished': 1}, {'attempts': 0}, {'success_rate': None}):
            self.assertFalse(group_passed(group | change, read=True))

    def test_missing_repetitions_and_special_cases_stay_unverified(self):
        with tempfile.TemporaryDirectory() as temporary:
            result = assess_suite(Path(temporary), {'schema_version': 1, 'runs': []})
            self.assertEqual(result['capacity_verdict'], 'NOT_VERIFIED')
            self.assertEqual(result['missing_runs']['mixed-5300'], 3)
            self.assertEqual(result['special_cases']['source_positive'], 'NOT_VERIFIED')

    def test_suite_rejects_old_schema_duplicate_paths_and_traversal(self):
        with tempfile.TemporaryDirectory() as temporary:
            for index in ({'runs': []}, {'schema_version': 1, 'runs': ['../other']},
                          {'schema_version': 1, 'runs': ['same', 'same']}):
                with self.assertRaises(ValueError):
                    assess_suite(Path(temporary), index)

    def test_plain_special_pass_boolean_is_not_accepted_as_evidence(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root/'special.json').write_text(json.dumps({'schema_version': 1, 'cases': {'source_positive': {'status': 'PASS'}}}))
            with self.assertRaises(ValueError):
                    assess_suite(root, {'schema_version': 1, 'runs': [], 'special_evidence': 'special.json'})


class SourceTests(unittest.TestCase):
    def snapshots(self):
        before = {'fixture_id': 'fixture', 'post_id': 'post', 'school_id': 'school', 'sampled_at': '2026-12-08T00:00:00Z',
                  'bindings': 1, 'snapshot_id': 'snapshot', 'revision': 2, 'content_revision': 1, 'events': []}
        return before, before | {'sampled_at': '2026-12-08T00:01:00Z', 'events': []}

    def test_zero_outbox_without_binding_cannot_pass_positive(self):
        before, after = self.snapshots()
        self.assertEqual(source_check(before, after, 'positive')['status'], 'FAIL')
        before['bindings'], after['bindings'] = 0, 0
        self.assertEqual(source_check(before, after, 'positive')['status'], 'FAIL')

    def test_positive_requires_event_snapshot_correspondence(self):
        before, after = self.snapshots()
        after['events'] = [{'event_id': 'event', 'snapshot_id': 'snapshot'}]
        result = source_check(before, after, 'positive')
        self.assertEqual(result['status'], 'PASS')
        self.assertEqual(result['source_atomicity'], 'REVIEW_REQUIRED')
        after['events'][0]['snapshot_id'] = 'foreign'
        self.assertEqual(source_check(before, after, 'positive')['status'], 'FAIL')

    def test_rollback_does_not_only_check_event_count(self):
        before, after = self.snapshots()
        self.assertEqual(source_check(before, after, 'rollback')['status'], 'PASS')
        after['revision'] = 3
        self.assertEqual(source_check(before, after, 'rollback')['status'], 'FAIL')

    def test_recovery_requires_pending_event_and_matching_receipt(self):
        before, after = self.snapshots()
        self.assertEqual(source_check(before, after, 'recovery')['status'], 'FAIL')
        before['events'] = [{'event_id': 'event', 'state': 'retry_wait'}]
        after['events'] = [{'event_id': 'event', 'state': 'accepted', 'receipt_status': 'received',
                            'receipt_id': 'receipt', 'body_sha256': 'digest'}]
        self.assertEqual(source_check(before, after, 'recovery')['status'], 'PASS')
        after['events'][0]['receipt_status'] = None
        self.assertEqual(source_check(before, after, 'recovery')['status'], 'FAIL')

    def test_lost_or_duplicate_events_are_invalid_not_success(self):
        before, after = self.snapshots()
        before['events'] = [{'event_id': 'lost'}]
        with self.assertRaises(ValueError):
            source_check(before, after, 'negative')
        before['events'] = []
        after['events'] = [{'event_id': 'duplicate'}, {'event_id': 'duplicate'}]
        with self.assertRaises(ValueError):
            source_check(before, after, 'negative')

    def test_wiremock_rules_and_faults_are_scoped(self):
        self.assertEqual(len(mappings()), 4)
        for kind in ('500', 'timeout', 'disconnect'):
            rule = fault_mapping(kind, '00000000-0000-0000-0000-000000000001')
            self.assertEqual(rule['request']['urlPath'], '/api/v2/source-events')
            self.assertEqual(rule['priority'], 1)
        for base in ('http://example.com', 'http://user@127.0.0.1', 'http://127.0.0.1/extra', 'https://127.0.0.1'):
            with self.assertRaises(ValueError):
                mock_request(base, 'DELETE', '/__admin/mappings/id')

    def test_mock_journal_removes_headers_and_content(self):
        result = journal({'requests': [{'request': {'url': '/api/v2/source-events', 'body': '{"data":{"id":"event","content":"private"}}',
                                                    'headers': {'Authorization': 'secret'}, 'loggedDate': 123},
                                       'wasMatched': True, 'responseDefinition': {'status': 202}}]})
        self.assertEqual(result['events'][0]['event_id'], 'event')
        self.assertNotIn('private', json.dumps(result))
        self.assertNotIn('secret', json.dumps(result))


class SpecialRegressionTests(unittest.TestCase):
    def test_regression_has_no_production_database_fallback(self):
        for environment in ({}, {'LINJIAN_PERF_ENABLED': '1', 'LINJIAN_TEST_DATABASE_URL': 'postgresql://localhost/production'}):
            with self.assertRaises(ValueError):
                validate_environment(environment)
        validate_environment({'LINJIAN_PERF_ENABLED': '1', 'LINJIAN_TEST_DATABASE_URL': 'postgresql://localhost/linjian_perf_p06',
                              'LINJIAN_PERF_CONFIRM_TARGET': 'linjian_perf_p06'})

    def test_regression_uses_exact_filter_and_rejects_zero_or_skipped_tests(self):
        self.assertIn('--exact', command_for('session_expired'))
        self.assertIn('--ignored', command_for('session_expired'))
        self.assertNotIn('--ignored', command_for('member_revoked_queued'))
        self.assertTrue(result_passed(0, 'test result: ok. 1 passed; 0 failed; 0 ignored; 200 filtered out;'))
        self.assertFalse(result_passed(0, 'test result: ok. 0 passed; 0 failed; 1 ignored;'))
        self.assertFalse(result_passed(1, 'test result: ok. 1 passed; 0 failed; 0 ignored;'))


class CommandTests(unittest.TestCase):
    def test_mock_mapping_command_is_opt_in_private_and_never_starts_services(self):
        script = Path(__file__).with_name('source_mock.py')
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary)/'mappings.json'
            environment = os.environ.copy()
            environment.pop('LINJIAN_PERF_ENABLED', None)
            command = [sys.executable, str(script), 'mappings', '--output', str(output)]
            result = subprocess.run(command, env=environment, capture_output=True, text=True)
            self.assertEqual(result.returncode, 2)
            self.assertFalse(output.exists())
            result = subprocess.run(command, env=environment | {'LINJIAN_PERF_ENABLED': '1'}, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(output.stat().st_mode & 0o777, 0o600)
            self.assertEqual(len(json.loads(output.read_text())['mappings']), 4)
            result = subprocess.run(command, env=environment | {'LINJIAN_PERF_ENABLED': '1'}, capture_output=True, text=True)
            self.assertEqual(result.returncode, 2)

    def test_offline_assessment_of_missing_evidence_fails_closed(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            output = root/'assessment.json'
            result = subprocess.run([sys.executable, str(Path(__file__).with_name('assess.py')), '--run', str(root),
                                     '--output', str(output)], capture_output=True, text=True)
            self.assertEqual(result.returncode, 1)
            self.assertEqual(json.loads(output.read_text())['status'], 'INVALID')
            self.assertEqual(json.loads(output.read_text())['capacity_verdict'], 'NOT_VERIFIED')


if __name__ == '__main__':
    unittest.main()
