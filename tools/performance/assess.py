#!/usr/bin/env python3
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import tempfile

from resource_probe import Continuity, timestamp, validate as validate_resources
from results import aggregate

REQUIRED_RUNS = {'read-5000': 3, 'write-300': 3, 'write-posts-300': 3, 'write-comments-300': 3,
                 'mixed-5300': 3, 'read-burst': 3, 'write-burst': 3,
                 'read-single-school': 3, 'write-single-school': 3, 'write-hotspot': 3,
                 'soak': 1, 'overload': 1, 'recovery': 1, 'image-100': 1}
SPECIAL_CASES = ('source_positive', 'source_negative', 'source_rollback', 'source_500', 'source_timeout',
                 'source_disconnect', 'source_response_lost', 'source_worker_restart', 'source_recovery',
                 'member_revoked_queued', 'member_revoked_executing', 'school_disabled',
                 'session_expired', 'session_revoked', 'session_refresh', 'cache_cold', 'cache_warm')


def digest(path):
    hashed = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024*1024), b''):
            hashed.update(chunk)
    return hashed.hexdigest()


def document(root, name):
    path = (root/name).resolve()
    if not path.is_relative_to(root.resolve()) or not path.is_file():
        raise ValueError(f'missing or unsafe artifact: {name}')
    return json.loads(path.read_text())


def resource_history(rows, manifest):
    if len(rows) < 2:
        raise ValueError('continuous resource evidence missing')
    target, generator = Continuity(), Continuity()
    for row in rows:
        if 'safety_stop' in row or 'database' not in row:
            raise ValueError('safety stop or database observation gap')
        sampled = row['target_resources']
        validate_resources(sampled, manifest['run_id'], sampled['server_identity'],
                           now=timestamp(row['time']), fd=row['remote_server'], target=True)
        local = row['generator_resources']
        validate_resources(local, manifest['run_id'], 'generator', now=timestamp(row['time']))
        if sampled['host_id'] == local['host_id'] or sampled['host_boot_id'] == local['host_boot_id']:
            raise ValueError('same-host generation is not acceptance')
        if sampled['server_identity'] != rows[0]['target_resources']['server_identity']:
            raise ValueError('target identity changed')
        binaries = {service['role']: service.get('executable_sha256') for service in sampled['services']
                    if service['pid'] in [root[2] for root in sampled['fd_roots']]}
        if not all(binaries.get(role) for role in ('api', 'proxy', 'database')):
            raise ValueError('runtime executable hashes missing')
        target.update(sampled)
        generator.update(local, generator=True)
    first, last = (timestamp(row['time']) for row in (rows[0], rows[-1]))
    start, end = (timestamp(manifest[key]) for key in ('load_started_at', 'load_finished_at'))
    if not 0 <= first-start <= 15 or not 0 <= end-last <= 15 or end <= start:
        raise ValueError('resource samples do not cover the load window')


def group_passed(group, read, images=False):
    limits = (25000, 30000) if images else (1000, 2000) if read else (1500, 3000)
    values = [group.get(key) for key in ('success_rate', 'p95_ms', 'p99_ms')]
    return (all(type(value) in (int, float) and math.isfinite(value) for value in values)
            and group.get('attempts', 0) > 0 and group.get('unfinished', 1) == 0
            and values[0] >= 0.999 and values[1] <= limits[0] and values[2] <= limits[1])


def validate_fixture(before):
    if before['users'] < 10000 or before['posts'] < 1000000 or before['comments'] < 5000000:
        raise ValueError('actual database rows below formal fixture scale')
    structure = before.get('structure', {})
    if (structure.get('schema_version') != 2 or structure.get('invalid_reply_edges') != 0
            or any(structure.get(key, 0) <= 0 for key in ('replies', 'nested_replies', 'cross_author_replies',
                                                         'follows', 'post_reactions', 'notifications', 'activity_events'))):
        raise ValueError('fixture v2 reply tree or historical relation coverage missing')


def verify_aggregate(root, config, summary):
    raw = (root/'metrics.json.gz').resolve()
    if not raw.is_relative_to(root.resolve()) or not raw.is_file():
        raise ValueError('raw k6 metrics missing or unsafe')
    with tempfile.TemporaryDirectory(prefix='linjian-p06-assess-') as temporary:
        directory = Path(temporary)
        (directory/'metrics.json.gz').symlink_to(raw)
        aggregate(directory, config)
        if document(directory, 'aggregate.json') != summary:
            raise ValueError('aggregate does not match raw k6 samples')


def assess_run(root):
    checks, hashes = {}, {}
    try:
        manifest = document(root, 'manifest.json')
        if manifest.get('schema_version') != 2 or manifest.get('mode') != 'acceptance':
            raise ValueError('legacy/diagnostic manifest is not P06 acceptance evidence')
        if not manifest.get('resource_evidence_valid') or not manifest.get('target_load_valid'):
            raise ValueError('load or resource evidence was not valid')
        rows = [json.loads(line) for line in (root/'observations.ndjson').read_text().splitlines()]
        resource_history(rows, manifest)
        config = document(root, 'run-config.json')
        summary = document(root, 'aggregate.json')
        verify_aggregate(root, config, summary)
        expected_vus = sum(max(stage['target'] for stage in definition['stages']) if 'stages' in definition else definition['vus']
                           for definition in config['scenarios'].values())
        if (summary.get('sampled_vus_max', 0) < expected_vus or summary.get('client_inflight_peak', 0) < 1
                or summary.get('client_requests_without_completion_metric', 1) != 0
                or summary.get('dropped_iterations', 0) > 0):
            raise ValueError('raw VU, in-flight or dropped iteration evidence is not valid')
        verification = document(root, 'verification.json')
        before = document(root, 'database-before.json')
        validate_fixture(before)
        checks['resources'] = 'PASS'
        window = timestamp(manifest['load_finished_at'])-timestamp(manifest['load_started_at'])
        minimum = max(details.get('start_offset_seconds', 0)+details['plateau_start_ms']/1000+details['plateau_seconds']
                      for details in config['scenario_meta'].values())
        if not config['burst'] and window < minimum:
            raise ValueError('actual load window is shorter than the configured acceptance phases')
        checks['fixture_size'] = ('PASS' if before['users'] >= 10000 and before['posts'] >= 1000000
                                  and before['comments'] >= 5000000 else 'FAIL')
        structure = before.get('structure', {})
        checks['fixture_shape'] = ('PASS' if structure.get('schema_version') == 2
                                   and all(structure.get(key, 0) > 0 for key in
                                           ('replies', 'nested_replies', 'follows', 'post_reactions', 'notifications'))
                                   and structure.get('invalid_reply_edges') == 0 else 'NOT_VERIFIED')
        checks['correctness'] = ('PASS' if verification.get('integrity_passed') is True
                                 and verification.get('committed_without_success_response') == 0 else 'FAIL')
        checks['thresholds'] = 'PASS' if manifest['k6_exit_code'] == 0 else 'FAIL'
        if not summary.get('metrics_stream_complete') or not summary.get('minute_cohorts_complete'):
            raise ValueError('incomplete metrics stream or cohort attribution')
        images = manifest['scenario'].startswith('image-')
        if manifest['scenario'] != 'overload':
            for kind, details in config['scenario_meta'].items():
                duration = details['plateau_seconds']
                expected = 7200 if manifest['scenario'] == 'soak' else 600 if manifest['scenario'] == 'recovery' else 1800
                if not config['burst'] and duration < expected:
                    raise ValueError('formal plateau duration shortened')
                phases = ('wave-1', 'wave-2', 'wave-3') if config['burst'] else ('plateau',)
                operations = ('summaries', 'detail', 'threads', 'interaction') if kind == 'read' else (
                    ('post',) if images else ('post',) if config['variant'] == 'posts' else
                    ('comment',) if config['variant'] == 'comments' else ('post', 'comment'))
                for phase in phases:
                    if summary['distinct_users_by_phase'].get(f'{kind}/{phase}') != details['target_vus']:
                        raise ValueError('distinct target users missing')
                    for operation in operations:
                        prefix = f'{kind}/{phase}/{operation}/'
                        groups = [group for key, group in summary['groups'].items() if key.startswith(prefix)]
                        if not groups or not all(group_passed(group, kind == 'read', images) for group in groups):
                            checks['thresholds'] = 'FAIL'
                if not config['burst']:
                    minute_users = sorted((key, value) for key, value in summary.get('distinct_users_by_minute', {}).items()
                                          if key.startswith(f'{kind}/plateau/'))
                    required_minutes = duration//60-2
                    interior = minute_users[1:-1]
                    if (len(interior) < required_minutes
                            or any(value != details['target_vus'] for _key, value in interior)
                            or any(timestamp(right[0].split('/', 2)[2]+':00+00:00')-timestamp(left[0].split('/', 2)[2]+':00+00:00') != 60
                                   for left, right in zip(minute_users, minute_users[1:]))):
                        raise ValueError('actual distinct users not sustained across full plateau minutes')
        for name in ('manifest.json', 'run-config.json', 'aggregate.json', 'verification.json',
                     'database-before.json', 'database-after.json', 'observations.ndjson',
                     'metrics.json.gz', 'k6-summary.json', 'ledger.ndjson', 'target.json'):
            path = root/name
            if not path.is_file() or path.is_symlink():
                raise ValueError(f'missing or unsafe raw artifact: {name}')
            hashes[name] = digest(path)
        status = 'FAIL' if 'FAIL' in checks.values() else 'NOT_VERIFIED' if 'NOT_VERIFIED' in checks.values() else 'PASS'
        baseline = {key: manifest.get(key) for key in ('commit', 'working_patch_sha256', 'source_sha256',
                    'helper_sha256', 'server_settings_declared')}
        baseline['runtime_sha256'] = {service['role']: service['executable_sha256']
                                     for service in rows[0]['target_resources']['services'] if 'executable_sha256' in service}
        return {'schema_version': 1, 'run_id': manifest['run_id'], 'scenario': manifest['scenario'],
                'status': status, 'checks': checks, 'sha256': hashes,
                'baseline': baseline,
                'capacity_verdict': 'NOT_VERIFIED', 'review_required': True}
    except (OSError, ValueError, KeyError, TypeError) as error:
        return {'schema_version': 1, 'status': 'INVALID', 'checks': checks, 'reason': str(error),
                'sha256': hashes, 'capacity_verdict': 'NOT_VERIFIED', 'review_required': True}


def assess_suite(root, index):
    if index.get('schema_version') != 1:
        raise ValueError('unsupported suite schema')
    paths = [(root/name).resolve() for name in index['runs']]
    if any(not path.is_relative_to(root.resolve()) for path in paths):
        raise ValueError('run path escapes suite directory')
    results = [assess_run(path) for path in paths]
    if len(set(index['runs'])) != len(index['runs']):
        raise ValueError('duplicate run directories')
    identifiers = [result.get('run_id') for result in results if result.get('run_id')]
    if len(identifiers) != len(set(identifiers)):
        raise ValueError('reused run IDs do not count as repetitions')
    baselines = {json.dumps(result['baseline'], sort_keys=True) for result in results if 'baseline' in result}
    if len(baselines) > 1:
        raise ValueError('suite mixes implementation or effective configuration baselines')
    counts = {scenario: sum(result.get('scenario') == scenario and result['status'] == 'PASS' for result in results)
              for scenario in REQUIRED_RUNS}
    missing = {key: needed-counts[key] for key, needed in REQUIRED_RUNS.items() if counts[key] < needed}
    cases = document(root, index['special_evidence']) if index.get('special_evidence') else {}
    special = {name: 'NOT_VERIFIED' for name in SPECIAL_CASES}
    if cases:
        if cases.get('schema_version') != 1:
            raise ValueError('unsupported special evidence schema')
        for name, case in cases.get('cases', {}).items():
            if name not in special:
                raise ValueError('unknown special case')
            artifacts = case.get('artifacts', {})
            if not artifacts or any(not (root/path).resolve().is_relative_to(root.resolve()) or digest((root/path).resolve()) != hashed
                                    for path, hashed in artifacts.items()):
                raise ValueError('special case artifacts missing, unsafe or changed')
            special[name] = 'REVIEW_REQUIRED'
    status = ('INVALID' if any(row['status'] == 'INVALID' for row in results) else
              'FAIL' if any(row['status'] == 'FAIL' for row in results) else 'NOT_VERIFIED')
    return {'schema_version': 1, 'status': status, 'capacity_verdict': 'NOT_VERIFIED',
            'runs': results, 'missing_runs': missing, 'special_cases': special,
            'review_required': True,
            'reason': 'special cases and deployment attestations require human review; no automatic capacity certification'}


def main():
    parser = argparse.ArgumentParser(description='Offline P06 evidence assessment; never starts services or load')
    parser.add_argument('--run', type=Path)
    parser.add_argument('--suite', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    if bool(args.run) == bool(args.suite):
        parser.error('choose exactly one of --run or --suite')
    result = assess_run(args.run.resolve()) if args.run else assess_suite(args.suite.parent.resolve(), json.loads(args.suite.read_text()))
    with open(os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as stream:
        json.dump(result, stream, indent=2)
        stream.write('\n')
    print(json.dumps({'status': result['status'], 'capacity_verdict': 'NOT_VERIFIED'}))
    return 0 if result['status'] == 'PASS' else 1


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise SystemExit(f'assessment stopped: {type(error).__name__}: {error}') from error
