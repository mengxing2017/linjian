import datetime
import gzip
import json
from pathlib import Path
import tempfile
import unittest
import subprocess
import sys

from run import make_config, validate_target
from results import aggregate, extract_ledger, percentile


class GuardTests(unittest.TestCase):
    def test_local_admission_options_are_explicit_and_invalid_modes_fail_without_starting_services(self):
        probe = Path(__file__).with_name('local_probe.py')
        help_result = subprocess.run([sys.executable, str(probe), '--help'], capture_output=True, text=True)
        self.assertEqual(help_result.returncode, 0)
        self.assertIn('--admission-mode {bounded,immediate,legacy}', help_result.stdout)
        self.assertIn('--admission-trace', help_result.stdout)
        self.assertIn('--school-distribution {hotspot,balanced,single}', help_result.stdout)
        invalid = subprocess.run([sys.executable, str(probe), '--scenario', 'read-5000',
                                  '--output', '/tmp/linjian-invalid-admission-unused',
                                  '--admission-mode', 'unlimited'], capture_output=True, text=True)
        self.assertEqual(invalid.returncode, 2)
        self.assertIn('invalid choice', invalid.stderr)

    def test_invalid_school_distribution_fails_without_starting_services(self):
        probe = Path(__file__).with_name('local_probe.py')
        invalid = subprocess.run([sys.executable, str(probe), '--scenario', 'write-single-school',
                                  '--output', '/tmp/linjian-invalid-distribution-unused',
                                  '--school-distribution', 'unlimited'], capture_output=True, text=True)
        self.assertEqual(invalid.returncode, 2)
        self.assertIn('invalid choice', invalid.stderr)

    def test_image_baseline_uses_100_distinct_slots_and_three_synchronized_waves(self):
        for scenario in ('image-100', 'image-single-school'):
            config = make_config(scenario, 'diagnostic', 30, 5000, 100)
            self.assertEqual(config['scenarios']['write']['vus'], 100)
            self.assertEqual(config['scenarios']['write']['executor'], 'per-vu-iterations')
            self.assertEqual(config['scenarios']['write']['iterations'], 3)
            self.assertEqual(config['scenario_meta']['write']['target_vus'], 100)
            self.assertTrue(config['burst'])
            self.assertIn('image_upload_success', config['thresholds'])
            for wave in range(1, 4):
                self.assertIn(f'business_success{{kind:write,phase:wave-{wave}}}', config['thresholds'])

    def setUp(self):
        expires = (datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(hours=1)).isoformat()
        self.target = {'fixture_id': 'fixture', 'approved_base_url': 'http://127.0.0.1:18091', 'database_name': 'linjian_perf_local',
                       'samples': {'school': {'post_ids': ['post'], 'max_page': 1}}}
        self.credentials = {'fixture_id': 'fixture', 'users': [{'account_id': 'user', 'school_id': 'school', 'token': 'a'*64, 'refresh_token': 'b'*64, 'access_expires_at': expires}]}
        self.environment = {'LINJIAN_PERF_ENABLED': '1', 'LINJIAN_PERF_BASE_URL': 'http://127.0.0.1:18091',
                            'LINJIAN_PERF_CONFIRM_TARGET': 'linjian_perf_local', 'LINJIAN_TEST_DATABASE_URL': 'postgresql://localhost/linjian_perf_local'}

    def test_explicit_diagnostic_target(self):
        self.assertEqual(validate_target(self.target, self.credentials, self.environment, 'diagnostic'), self.target['approved_base_url'])

    def test_missing_opt_in_url_database_and_confirmation_are_rejected(self):
        for key in self.environment:
            with self.subTest(key=key), self.assertRaises(ValueError):
                validate_target(self.target, self.credentials, {name: value for name, value in self.environment.items() if name != key}, 'diagnostic')

    def test_no_production_fallback_and_no_reused_accounts(self):
        with self.assertRaises(ValueError):
            validate_target(self.target, self.credentials, {**self.environment, 'LINJIAN_TEST_DATABASE_URL': 'postgresql://localhost/production'}, 'diagnostic')
        self.credentials['users'] *= 2
        with self.assertRaises(ValueError):
            validate_target(self.target, self.credentials, self.environment, 'diagnostic')

    def test_acceptance_rejects_http(self):
        with self.assertRaises(ValueError):
            validate_target(self.target, self.credentials, self.environment, 'acceptance')

    def test_mixed_platforms_are_aligned_and_have_no_think_time(self):
        config = make_config('mixed-5300', 'acceptance', 30, 5000, 300)
        starts = [meta['plateau_start_ms']+meta['start_offset_seconds']*1000 for meta in config['scenario_meta'].values()]
        self.assertEqual(len(set(starts)), 1)
        self.assertEqual(config['scenarios']['read']['stages'][-1], {'duration': '1800s', 'target': 5000})
        self.assertEqual(config['scenarios']['write']['stages'][-1], {'duration': '1800s', 'target': 300})

    def test_burst_has_three_separate_wave_thresholds(self):
        config = make_config('write-burst', 'acceptance', 30, 5000, 300)
        self.assertEqual(config['scenarios']['write']['iterations'], 3)
        for wave in range(1, 4):
            self.assertIn(f'burst_dispatch_ms{{kind:write,phase:wave-{wave}}}', config['thresholds'])


class ResultTests(unittest.TestCase):
    def test_image_subrequests_do_not_finish_the_business_workflow_repeatedly(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            metrics = [('business_attempts', 1), ('image_upload_attempts', 1), ('http_req_duration', 10),
                       ('image_upload_ms', 10), ('http_req_duration', 5), ('http_req_duration', 5),
                       ('http_req_duration', 5), ('http_req_duration', 5), ('business_completed', 1), ('business_e2e_ms', 30)]
            with gzip.open(output/'metrics.json.gz', 'wt') as stream:
                for metric, value in metrics:
                    stream.write(json.dumps({'type': 'Point', 'metric': metric, 'data': {'value': value,
                        'time': '2026-12-06T00:00:00Z', 'tags': {'kind': 'write', 'operation': 'post', 'phase': 'wave-1'}}})+'\n')
            aggregate(output, make_config('image-100', 'diagnostic', 30, 5000, 100))
            result = json.loads((output/'aggregate.json').read_text())
            self.assertEqual(result['client_inflight_peak'], 1)
            self.assertEqual(result['client_requests_without_completion_metric'], 0)
            self.assertEqual(result['image_upload_inflight_peak'], 1)
            self.assertEqual(result['image_uploads_without_completion_metric'], 0)
            self.assertEqual(result['image_upload_inflight_peak_by_phase'], {'wave-1': 1})

    def test_percentiles_do_not_average_node_percentiles(self):
        self.assertEqual(percentile([1, 2, 3, 4], 0.5), 2.5)
        self.assertIsNone(percentile([], 0.99))

    def test_streamed_metrics_and_ledger(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            with gzip.open(output/'metrics.json.gz', 'wt') as stream:
                for metric, value, extra in [('business_attempts', 1, {}), ('business_completed', 1, {}),
                                             ('business_e2e_ms', 12, {}), ('http_req_duration', 12, {}), ('response_status', 1, {'status': '200'})]:
                    stream.write(json.dumps({'type': 'Point', 'metric': metric, 'data': {'value': value, 'time': '2026-12-06T00:00:00Z',
                        'tags': {'kind': 'read', 'operation': 'detail', 'phase': 'plateau', **extra}}})+'\n')
            config = make_config('read-5000', 'diagnostic', 30, 5000, 300)
            result = aggregate(output, config)
            self.assertEqual(result['read/plateau/detail/all']['success_rate'], 1)
            self.assertEqual(result['read/plateau/detail/all']['p99_ms'], 12)
            details = json.loads((output/'aggregate.json').read_text())
            self.assertEqual(details['client_inflight_peak'], 1)
            self.assertEqual(details['client_requests_without_completion_metric'], 0)
            (output/'console.log').write_text('LINJIAN_LEDGER {"ok":true}\n')
            self.assertEqual(extract_ledger(output/'console.log', output/'ledger.ndjson'), 1)

    def test_truncated_metrics_are_preserved_but_never_marked_complete(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            (output/'metrics.json.gz').write_bytes(gzip.compress(b'{"type":"Metric"}\n')[:-8])
            aggregate(output, make_config('read-5000', 'diagnostic', 30, 5000, 300))
            self.assertFalse(json.loads((output/'aggregate.json').read_text())['metrics_stream_complete'])
            (output/'console.log').write_text(json.dumps({'msg': 'LINJIAN_LEDGER {"ok":true}'})+'\n')
            self.assertEqual(extract_ledger(output/'console.log', output/'ledger.ndjson'), 1)


if __name__ == '__main__':
    unittest.main()
