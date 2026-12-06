import copy
import datetime
import json
import os
from pathlib import Path
import resource
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from fd_probe import (collect_snapshot, descendant_pids, fd_pressure, latest_snapshot, limit_value,
                      process_snapshot, resolve_service, service_roots, utc_now, validate_snapshot)
from observe import collect_observation, observe
from run import make_config, validate_acceptance_environment


def snapshot_fixture():
    return {'schema_version': 1, 'server_identity': 'isolated-server', 'host_boot_id': 'boot-1',
            'sampled_at': utc_now().isoformat(), 'sample_errors': [],
            'host_file_limits': {'nr_open': '1048576', 'file-max': '1000000', 'file-nr': '100 0 1000000'},
            'services': [{'role': role, 'service_identity': 'container:'+role, 'root_pid': pid, 'sample_errors': [],
                          'processes': [{'pid': pid, 'start_ticks': 12345, 'open_fds': 20, 'sample_errors': [],
                                         'nofile_soft': 1024 if role == 'database' else 65536,
                                         'nofile_hard': 1024 if role == 'database' else 65536}]}
                         for role, pid in (('api', 100), ('proxy', 200), ('database', 300))]}


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        self.snapshot = snapshot_fixture()
        self.evidence = {'server_vcpu': 4, 'server_ram_gib': 8, 'dedicated_server': True, 'separate_generator': True,
                         'server_identity': 'isolated-server', 'server_nofile_soft': 65536}

    def validate(self, snapshot=None):
        return validate_snapshot(self.snapshot if snapshot is None else snapshot, 'isolated-server', 11624)

    def test_all_service_processes_are_required_but_database_uses_its_own_default_limit(self):
        self.validate()
        for role in ('api', 'proxy', 'database'):
            sample = copy.deepcopy(self.snapshot)
            sample['services'] = [service for service in sample['services'] if service['role'] != role]
            with self.subTest(role=role), self.assertRaises(ValueError):
                self.validate(sample)

    def test_insufficient_api_or_proxy_limit_is_rejected(self):
        for index in (0, 1):
            sample = copy.deepcopy(self.snapshot)
            sample['services'][index]['processes'][0]['nofile_soft'] = 1024
            with self.subTest(index=index), self.assertRaises(ValueError):
                self.validate(sample)

    def test_missing_counts_start_identity_sampling_errors_and_inconsistent_hard_limit(self):
        for field, value in (('open_fds', None), ('start_ticks', 0), ('sample_errors', ['PermissionError']),
                             ('nofile_hard', 1024), ('pid', True)):
            sample = copy.deepcopy(self.snapshot)
            sample['services'][0]['processes'][0][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.validate(sample)

    def test_identity_and_timestamp_must_be_real_and_fresh(self):
        for field, value in (('server_identity', 'other-host'), ('host_boot_id', ''),
                             ('sampled_at', (utc_now()-datetime.timedelta(seconds=61)).isoformat()),
                             ('sampled_at', (utc_now()+datetime.timedelta(seconds=30)).isoformat()),
                             ('sampled_at', '2026-12-06T00:00:00')):
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                self.validate({**self.snapshot, field: value})

    def test_duplicated_pid_cannot_impersonate_multiple_service_roles(self):
        self.snapshot['services'][1]['root_pid'] = 100
        self.snapshot['services'][1]['processes'][0]['pid'] = 100
        with self.assertRaises(ValueError):
            self.validate()

    def test_external_proxies_cannot_be_omitted_if_declared(self):
        with self.assertRaises(ValueError):
            validate_snapshot(self.snapshot, 'isolated-server', 11624, ['edge-proxy'])

    def test_unlimited_values_and_invalid_limits(self):
        for value in (-1, 'unlimited'):
            self.assertEqual(limit_value(value), -1)
        for value in (0, True, 'not-sampled', None):
            with self.subTest(value=value), self.assertRaises(ValueError):
                limit_value(value)
        process = self.snapshot['services'][0]['processes'][0]
        process.update({'nofile_soft': -1, 'nofile_hard': -1})
        self.validate()
        self.assertEqual(fd_pressure([process]), ([], []))

    def test_fd_thresholds_are_separate_warning_and_stop(self):
        process = {'pid': 100, 'start_ticks': 1, 'nofile_soft': 1000, 'sample_errors': []}
        for count, warn, stop in ((699, False, False), (700, True, False), (849, True, False), (850, True, True)):
            warnings, stops = fd_pressure([{**process, 'open_fds': count}])
            self.assertEqual((bool(warnings), bool(stops)), (warn, stop))

    def test_acceptance_needs_actual_evidence_not_only_declared_limit(self):
        config = make_config('mixed-5300', 'acceptance', 30, 5000, 300)
        self.assertEqual(validate_acceptance_environment(self.evidence, config, self.snapshot, self.snapshot, 65536), 11624)
        for sample, soft, evidence in (({}, 65536, self.evidence), (self.snapshot, 1024, self.evidence),
                                       (self.snapshot, 65536, {**self.evidence, 'server_nofile_soft': 1000000})):
            with self.subTest(soft=soft), self.assertRaises(ValueError):
                validate_acceptance_environment(evidence, config, sample, self.snapshot, soft)

    def test_acceptance_overload_budget_uses_actual_largest_stage(self):
        config = make_config('overload', 'acceptance', 30, 5000, 300)
        required = sum(max(stage['target'] for stage in scenario['stages']) for scenario in config['scenarios'].values())
        self.assertEqual(validate_acceptance_environment(self.evidence, config, self.snapshot, self.snapshot, 65536), required*2+1024)
        self.assertGreater(required, 5300)

    def test_reboot_and_root_restart_are_rejected(self):
        config = make_config('read-5000', 'acceptance', 30, 5000, 300)
        for changed in ('boot', 'ticks'):
            sample = copy.deepcopy(self.snapshot)
            if changed == 'boot':
                sample['host_boot_id'] = 'boot-2'
            else:
                sample['services'][0]['processes'][0]['start_ticks'] += 1
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                validate_acceptance_environment(self.evidence, config, self.snapshot, sample, 65536)

    def test_tail_ignores_only_unfinished_last_line(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)/'observations.ndjson'
            path.write_text(json.dumps(self.snapshot)+'\n'+ '{"partial":')
            self.assertEqual(latest_snapshot(path), self.snapshot)
            path.write_text('{}\ninvalid\n')
            with self.assertRaises(ValueError):
                latest_snapshot(path)


class CollectorTests(unittest.TestCase):
    def test_samples_current_pid_without_changing_its_limits(self):
        before = resource.getrlimit(resource.RLIMIT_NOFILE)
        sample = process_snapshot(os.getpid())
        self.assertFalse(sample['sample_errors'])
        self.assertGreater(sample['open_fds'], 0)
        self.assertGreater(sample['start_ticks'], 0)
        self.assertEqual(before, resource.getrlimit(resource.RLIMIT_NOFILE))
        self.assertNotIn('targets', sample)

    def test_missing_pid_is_not_reported_as_zero_open_fds(self):
        with tempfile.TemporaryDirectory() as directory:
            sample = process_snapshot(123, Path(directory))
            self.assertTrue(sample['sample_errors'])
            self.assertNotIn('open_fds', sample)

    def test_read_permission_error_is_explicit(self):
        with patch('fd_probe.Path.read_text', side_effect=PermissionError):
            self.assertEqual(process_snapshot(123)['sample_errors'], ['PermissionError'])

    def test_pid_file_is_resolved_again_after_service_restart(self):
        with tempfile.TemporaryDirectory() as directory:
            pid_file = Path(directory)/'service.pid'
            with patch('fd_probe.descendant_pids', side_effect=lambda root: [root]), patch('fd_probe.process_snapshot', side_effect=lambda pid: {'pid': pid}):
                pid_file.write_text('100')
                self.assertEqual(resolve_service('api', 'pid-file', str(pid_file))['root_pid'], 100)
                pid_file.write_text('200')
                self.assertEqual(resolve_service('api', 'pid-file', str(pid_file))['root_pid'], 200)

    def test_container_is_rediscovered_without_reading_its_environment(self):
        responses = [json.dumps({'id': 'container-'+str(pid), 'pid': pid, 'image': 'fixture', 'ulimits': []}) for pid in (100, 200)]
        with patch('fd_probe.subprocess.check_output', side_effect=responses) as command, \
                patch('fd_probe.descendant_pids', side_effect=lambda root: [root]), patch('fd_probe.process_snapshot', side_effect=lambda pid: {'pid': pid}):
            self.assertEqual(resolve_service('api', 'container', 'api-test')['root_pid'], 100)
            self.assertEqual(resolve_service('api', 'container', 'api-test')['root_pid'], 200)
            self.assertNotIn('Env', str(command.call_args))

    def test_invalid_host_limits_and_service_records_fail_closed(self):
        for field, value in (('host_file_limits', {}), ('services', [None]), ('services', None),
                             ('sample_errors', ['PermissionError'])):
            sample = snapshot_fixture()
            sample[field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                validate_snapshot(sample, 'isolated-server', 11624)

    def test_descendants_and_container_errors(self):
        with patch('fd_probe.subprocess.check_output', return_value='100 1\n101 100\n102 101\n200 1\n'):
            self.assertEqual(descendant_pids(100), [100, 101, 102])
        with patch('fd_probe.resolve_service', side_effect=ValueError('not running')):
            snapshot = collect_snapshot('test', [('api', 'container', 'stopped')])
            self.assertTrue(snapshot['services'][0]['sample_errors'])
            self.assertEqual(snapshot['services'][0]['processes'], [])

    def test_collector_is_opt_in(self):
        environment = {key: value for key, value in os.environ.items() if key != 'LINJIAN_PERF_ENABLED'}
        result = subprocess.run([os.sys.executable, str(Path(__file__).with_name('fd_probe.py')),
                                 '--server-identity', 'test', '--output', '/tmp/linjian-p07-must-not-create',
                                 '--process', 'api=1', '--process', 'proxy=2', '--process', 'database=3'],
                                env=environment, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('LINJIAN_PERF_ENABLED', result.stderr)

    def test_cli_collects_real_processes_and_writes_private_files(self):
        children = [subprocess.Popen(['sleep', '30']) for _index in range(3)]
        try:
            with tempfile.TemporaryDirectory() as directory:
                output = Path(directory)/'evidence'
                command = [os.sys.executable, str(Path(__file__).with_name('fd_probe.py')), '--once',
                           '--server-identity', 'local-smoke', '--output', str(output)]
                for role, child in zip(('api', 'proxy', 'database'), children):
                    command.extend(['--process', f'{role}={child.pid}'])
                result = subprocess.run(command, env={**os.environ, 'LINJIAN_PERF_ENABLED': '1'}, capture_output=True, text=True, timeout=15)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(output.stat().st_mode & 0o777, 0o700)
                for name in ('snapshot.json', 'observations.ndjson'):
                    self.assertEqual((output/name).stat().st_mode & 0o777, 0o600)
                snapshot = json.loads((output/'snapshot.json').read_text())
                validate_snapshot(snapshot, 'local-smoke', 1)
                self.assertEqual({service['root_pid'] for service in snapshot['services']}, {child.pid for child in children})
        finally:
            for child in children:
                child.terminate()
                child.wait(timeout=5)


class MonitorTests(unittest.TestCase):
    def setUp(self):
        self.sample = snapshot_fixture()
        self.process = {'pid': 10, 'start_ticks': 1, 'open_fds': 10, 'nofile_soft': 65536,
                        'rss_kib': 10, 'sample_errors': []}

    def collect(self, remote=None):
        with patch('observe.process_tree', side_effect=[[self.process], []]), \
                patch('observe.subprocess.run', return_value=subprocess.CompletedProcess([], 0, '{}')), \
                patch('observe.Path.read_text', return_value='MemAvailable: 8388608 kB\n'):
            return collect_observation(10, None, [], {}, remote)

    def test_remote_missing_or_stale_samples_stop_load(self):
        remote = {'path': Path('/missing'), 'server_identity': 'isolated-server', 'host_boot_id': 'boot-1',
                  'service_roots': service_roots(self.sample), 'budget': 11624, 'required_roles': []}
        with patch('observe.latest_snapshot', side_effect=FileNotFoundError):
            self.assertIn('safety_stop', self.collect(remote))
        self.sample['sampled_at'] = (utc_now()-datetime.timedelta(seconds=16)).isoformat()
        with patch('observe.latest_snapshot', return_value=self.sample):
            self.assertIn('safety_stop', self.collect(remote))

    def test_healthy_remote_then_restarted_or_exhausted_service(self):
        remote = {'path': Path('/unused'), 'server_identity': 'isolated-server', 'host_boot_id': 'boot-1',
                  'service_roots': service_roots(self.sample), 'budget': 11624, 'required_roles': []}
        with patch('observe.latest_snapshot', return_value=self.sample):
            row = self.collect(remote)
            self.assertNotIn('safety_stop', row)
            self.assertIn('remote_server', row)
            process = self.sample['services'][0]['processes'][0]
            process['open_fds'] = 60000
            self.assertIn('safety_stop', self.collect(remote))
            process['open_fds'] = 20
            process['start_ticks'] += 1
            self.assertIn('safety_stop', self.collect(remote))

    def test_fd_exhaustion_and_sampling_failure_stop_load(self):
        self.process.update({'nofile_soft': 1000, 'open_fds': 850})
        self.assertIn('safety_stop', self.collect())
        self.process.update({'open_fds': None, 'sample_errors': ['PermissionError']})
        self.assertIn('safety_stop', self.collect())

    def test_monitoring_failure_signals_generator_and_keeps_evidence_private(self):
        import threading
        stop = threading.Event()
        def end_wait(_seconds):
            stop.set()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)/'observations.ndjson'
            with patch('observe.collect_observation', side_effect=OSError), patch('observe.os.kill') as kill, patch.object(stop, 'wait', side_effect=end_wait):
                observe(stop, path, 10, None, [], {})
            kill.assert_called_once()
            self.assertIn('monitor_error', json.loads(path.read_text()))
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)


if __name__ == '__main__':
    unittest.main()
