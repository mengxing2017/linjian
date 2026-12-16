#!/usr/bin/env python3
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import resource
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from urllib.parse import urlsplit
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from results import aggregate, extract_ledger
from observe import observe
from fd_probe import latest_snapshot, limit_value, service_roots, validate_snapshot
from resource_probe import Continuity, require_run_id, validate as validate_resources
from assess import validate_fixture

ROOT = Path(__file__).resolve().parents[2]
SCENARIOS = ('read-5000', 'write-300', 'write-posts-300', 'write-comments-300',
             'mixed-5300', 'read-burst', 'read-first-page-burst', 'write-burst', 'read-single-school',
             'write-single-school', 'write-hotspot', 'soak', 'overload', 'recovery',
             'image-100', 'image-single-school')


def private_json(path, value):
    with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as output:
        json.dump(value, output, indent=2)
        output.write('\n')


def validate_target(target, credentials, environment, mode):
    if environment.get('LINJIAN_PERF_ENABLED') != '1':
        raise ValueError('set LINJIAN_PERF_ENABLED=1 explicitly')
    base = environment.get('LINJIAN_PERF_BASE_URL', '')
    parsed = urlsplit(base)
    if (parsed.scheme not in ('https', 'http') or not parsed.hostname or parsed.username
            or parsed.password or parsed.path or parsed.query or parsed.fragment):
        raise ValueError('LINJIAN_PERF_BASE_URL must be a canonical HTTP(S) origin without trailing slash')
    if base != target.get('approved_base_url'):
        raise ValueError('target origin is not explicitly approved by the fixture manifest')
    if mode == 'acceptance' and parsed.scheme != 'https':
        raise ValueError('acceptance requires the actual HTTPS API ingress')
    database = environment.get('LINJIAN_PERF_CONFIRM_TARGET', '')
    database_url = urlsplit(environment.get('LINJIAN_TEST_DATABASE_URL', ''))
    if (not re.fullmatch(r'linjian_perf_[a-zA-Z0-9_]+', database)
            or database != target.get('database_name') or database_url.path != '/' + database
            or database_url.scheme not in ('postgres', 'postgresql')):
        raise ValueError('explicit isolated database URL and exact confirmation are required')
    if target.get('fixture_id') != credentials.get('fixture_id'):
        raise ValueError('credential/target fixture mismatch')
    users = credentials.get('users', [])
    if len({user['account_id'] for user in users}) != len(users) or len({user['token'] for user in users}) != len(users):
        raise ValueError('each VU requires a distinct account and token')
    for user in users:
        sample = target.get('samples', {}).get(user['school_id'], {})
        if not sample.get('post_ids') or sample.get('max_page', 0) < 1:
            raise ValueError('each user requires valid visible post samples')
        if not re.fullmatch('[a-fA-F0-9]{64}', user.get('token', '')):
            raise ValueError('invalid miniapp access token')
        if not re.fullmatch('[a-fA-F0-9]{64}', user.get('refresh_token', '')):
            raise ValueError('refresh credential required for long runs')
        expires = datetime.datetime.fromisoformat(user['access_expires_at'].replace('Z', '+00:00'))
        if expires.timestamp() < time.time() + 15 * 60:
            raise ValueError('session is too close to expiry; prepare fresh credentials')
    return base


def scenario_vus(definition):
    return max(stage['target'] for stage in definition['stages']) if 'stages' in definition else definition.get('vus', definition.get('maxVUs', 0))


def configure_arrival_rate(config, rate):
    if rate <= 0 or rate > 10000 or config['burst'] or len(config['scenarios']) != 1:
        raise ValueError('arrival rate requires a non-burst single-kind diagnostic and 1..=10000 iterations/s')
    for kind, definition in config['scenarios'].items():
        maximum = scenario_vus(definition)
        duration = config['scenario_meta'][kind]['plateau_seconds']
        config['scenarios'][kind] = {'executor': 'constant-arrival-rate', 'rate': rate, 'timeUnit': '1s',
            'duration': f'{duration}s', 'preAllocatedVUs': maximum, 'maxVUs': maximum,
            'gracefulStop': '20s', 'exec': kind}
    config['arrival_rate'] = rate
    config['load_model'] = 'open-arrival-rate; VUs are a generator capacity ceiling, not the closed-VU acceptance target'
    config['thresholds']['dropped_iterations'] = ['count==0']


def make_config(scenario, mode, duration, read_vus, write_vus):
    if scenario.startswith('image-'):
        phases = ['wave-1', 'wave-2', 'wave-3']
        thresholds = {}
        for phase in phases:
            thresholds[f'business_success{{kind:write,phase:{phase}}}'] = ['rate>=0.999']
            thresholds[f'business_e2e_ms{{kind:write,phase:{phase}}}'] = ['p(95)<=25000', 'p(99)<=30000']
            thresholds[f'burst_dispatch_ms{{kind:write,phase:{phase}}}'] = ['max<=1000']
        thresholds.update({'image_upload_success': ['rate>=0.999'],
                           'image_upload_ms': ['p(95)<=15000', 'p(99)<=20000'],
                           'image_retry_success': ['rate>=0.999'],
                           'image_lease_success': ['rate>=0.999'],
                           'image_download_success': ['rate>=0.999']})
        return {'scenarios': {'write': {'executor': 'per-vu-iterations', 'vus': write_vus,
                                      'iterations': 3, 'maxDuration': '5m', 'exec': 'write'}},
                'scenario_meta': {'write': {'plateau_start_ms': 0, 'plateau_seconds': 300, 'target_vus': write_vus}},
                'thresholds': thresholds, 'variant': 'images', 'burst': True,
                'wave_seconds': 60, 'barrier_seconds': 20, 'seed': 20261206}
    burst = scenario.endswith('-burst')
    kinds = ['read', 'write'] if scenario in ('mixed-5300', 'soak', 'overload') else ['read' if scenario.startswith('read') or scenario == 'recovery' else 'write']
    scenarios = {}
    metadata = {}
    thresholds = {}
    variant = {
        'read-first-page-burst': 'first-page',
        'write-posts-300': 'posts',
        'write-comments-300': 'comments',
        'write-hotspot': 'comments',
    }.get(scenario, '')
    for kind in kinds:
        vus = read_vus if kind == 'read' else write_vus
        plateau_start = 0
        plateau_seconds = duration
        if burst:
            definition = {'executor': 'per-vu-iterations', 'vus': vus, 'iterations': 3, 'maxDuration': '5m'}
        elif mode == 'diagnostic':
            definition = {'executor': 'constant-vus', 'vus': vus, 'duration': f'{duration}s', 'gracefulStop': '20s'}
        else:
            targets = [500, 1000, 2000, 3500, 5000] if kind == 'read' else [30, 100, 200, 300]
            plateau_seconds = 7200 if scenario == 'soak' else 1800
            if scenario == 'recovery':
                targets = [500 if kind == 'read' else 1]
                plateau_seconds = 600
            stages = []
            for index, target in enumerate(targets):
                stages.extend([{'duration': '15s', 'target': target},
                               {'duration': f'{plateau_seconds if index == len(targets)-1 else 180}s', 'target': target}])
            plateau_start = (len(targets)-1)*195+15
            if scenario == 'overload':
                for step in range(1, 6):
                    stages.append({'duration': '180s', 'target': int(vus*(1+step/10))})
            definition = {'executor': 'ramping-vus', 'startVUs': 0, 'stages': stages, 'gracefulRampDown': '20s', 'gracefulStop': '20s'}
        scenarios[kind] = {**definition, 'exec': kind}
        metadata[kind] = {'plateau_start_ms': plateau_start*1000, 'plateau_seconds': plateau_seconds,
                          'target_vus': 500 if scenario == 'recovery' and mode == 'acceptance' else vus}
        p95, p99 = (1000, 2000) if kind == 'read' else (1500, 3000)
        operations = ['summaries'] if variant == 'first-page' else ['summaries', 'detail', 'threads', 'interaction'] if kind == 'read' else ['post'] if variant == 'posts' else ['comment'] if variant == 'comments' else ['post', 'comment']
        phases = ['wave-1', 'wave-2', 'wave-3'] if burst else ['plateau']
        for phase in phases:
            selectors = [f'kind:{kind},phase:{phase}'] + [f'operation:{operation},phase:{phase}' for operation in operations]
            for selector in selectors:
                thresholds[f'business_success{{{selector}}}'] = ['rate>=0.999']
                thresholds[f'business_e2e_ms{{{selector}}}'] = [f'p(95)<={p95}', f'p(99)<={p99}']
            if burst:
                thresholds[f'burst_dispatch_ms{{kind:{kind},phase:{phase}}}'] = ['max<=1000']
                thresholds[f'burst_completion_ms{{kind:{kind},phase:{phase}}}'] = [f'p(95)<={p95}', f'p(99)<={p99}']
    if mode == 'acceptance' and len(kinds) > 1:
        common_start = max(item['plateau_start_ms'] for item in metadata.values())
        for kind in kinds:
            offset = (common_start - metadata[kind]['plateau_start_ms']) // 1000
            scenarios[kind]['startTime'] = f'{offset}s'
            metadata[kind]['start_offset_seconds'] = offset
    return {'scenarios': scenarios, 'scenario_meta': metadata, 'thresholds': thresholds,
            'variant': variant, 'burst': burst, 'wave_seconds': 40, 'barrier_seconds': 20,
            'hotspot': scenario == 'write-hotspot', 'seed': 20261206}


def helper_command(helper, fixture_id, command, *extra):
    return [str(helper), command, '--fixture-id', fixture_id, *extra]


def helper_json(command, environment, allow_verification_failure=False):
    result = subprocess.run(command, env=environment, text=True, capture_output=True, check=False)
    if result.returncode and not (allow_verification_failure and result.stdout.strip()):
        raise subprocess.CalledProcessError(result.returncode, command)
    return json.loads(result.stdout)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


def api_preflight(base, users, samples):
    opener = build_opener(NoRedirect())
    user = users[0]

    def request(path, token):
        try:
            with opener.open(Request(base+path, headers={'Authorization': 'Bearer '+token, 'Accept': 'application/vnd.api+json'}), timeout=15) as response:
                return response.status, json.load(response)
        except HTTPError as error:
            return error.code, None

    status, document = request('/api/v1/auth/session', user['token'])
    actor = document['data']['attributes']['user'] if status == 200 and document else {}
    if actor.get('id') != user['account_id'] or actor.get('bound_school_id') != user['school_id'] or actor.get('platform_admin') is not False:
        raise ValueError('API does not authenticate the expected ordinary miniapp fixture user; refusing load')
    invalid_status, _document = request('/api/v1/auth/session', '0'*64)
    if invalid_status != 401:
        raise ValueError('invalid miniapp token was not rejected as unauthorized')
    other_school = next((school for school in samples if school != user['school_id']), None)
    cross_status = None
    if other_school:
        cross_status, _document = request(f'/api/v1/schools/{other_school}/posts/{samples[other_school]["post_ids"][0]}', user['token'])
        if cross_status not in (403, 404):
            raise ValueError('cross-school access was not denied')
    return {'ordinary_user_identity': True, 'invalid_token_status': invalid_status, 'cross_school_status': cross_status}


def validate_acceptance_environment(evidence, config, snapshot, live_sample, generator_soft):
    if (evidence.get('server_vcpu') != 4 or evidence.get('server_ram_gib') != 8
            or evidence.get('dedicated_server') is not True or evidence.get('separate_generator') is not True):
        raise ValueError('acceptance requires a dedicated 8G4C server plus separate generator')
    required = sum(scenario_vus(value)
                   for value in config['scenarios'].values())
    budget = required*2+1024
    if generator_soft != resource.RLIM_INFINITY and generator_soft < budget:
        raise ValueError(f'generator nofile soft limit must be >= {budget}')
    extra_roles = evidence.get('fd_extra_roles', [])
    if not isinstance(extra_roles, list) or any(not isinstance(role, str) for role in extra_roles):
        raise ValueError('fd_extra_roles must list all external proxy/service roles')
    for sample, max_age in ((snapshot, 60), (live_sample, 15)):
        validate_snapshot(sample, evidence.get('server_identity'), budget, extra_roles, max_age=max_age)
    if snapshot['host_boot_id'] != live_sample['host_boot_id']:
        raise ValueError('server rebooted since the FD snapshot')
    if service_roots(snapshot) != service_roots(live_sample):
        raise ValueError('server service roots changed since the FD snapshot')
    api_limits = [limit_value(process['nofile_soft']) for service in snapshot['services'] if service['role'] == 'api'
                  for process in service['processes'] if process['pid'] == service['root_pid']]
    actual = min((value for value in api_limits if value != -1), default=-1)
    if limit_value(evidence.get('server_nofile_soft')) != actual:
        raise ValueError('server_nofile_soft must match actual API root process evidence')
    return budget


def main():
    parser = argparse.ArgumentParser(description='Explicit-only Linjian miniapp HTTP performance runner')
    parser.add_argument('--scenario', choices=SCENARIOS, required=True)
    parser.add_argument('--target-file', type=Path, required=True)
    parser.add_argument('--credentials-file', type=Path, required=True)
    parser.add_argument('--mode', choices=('acceptance', 'diagnostic'), default='acceptance')
    parser.add_argument('--duration-seconds', type=int, default=30)
    parser.add_argument('--arrival-rate', type=int)
    parser.add_argument('--read-vus', type=int, default=5000)
    parser.add_argument('--write-vus', type=int, default=300)
    parser.add_argument('--image-vus', type=int, default=100)
    parser.add_argument('--image-count', type=int, choices=(1, 3, 9), default=1)
    parser.add_argument('--image-sample', choices=('small', 'medium', 'large'), default='small')
    parser.add_argument('--k6', default='k6')
    parser.add_argument('--helper', type=Path, default=ROOT/'backend/target/release/examples/performance_fixture')
    parser.add_argument('--output', type=Path, default=ROOT/'report/performance')
    parser.add_argument('--server-pid', type=int)
    parser.add_argument('--environment-evidence', type=Path)
    parser.add_argument('--server-fd-snapshot', type=Path)
    parser.add_argument('--server-fd-observations', type=Path)
    parser.add_argument('--server-resource-observations', type=Path)
    parser.add_argument('--run-id')
    parser.add_argument('--cache-state', choices=('cold', 'warm', 'uncontrolled'), default='uncontrolled')
    args = parser.parse_args()
    if args.arrival_rate is not None and args.mode != 'diagnostic':
        parser.error('arrival-rate is supplemental diagnostic-only and cannot replace VU acceptance')
    images = args.scenario.startswith('image-')
    if args.duration_seconds < 1 or args.read_vus < 1 or args.write_vus < 1 or args.image_vus < 1:
        parser.error('duration and VUs must be positive')
    if args.mode == 'acceptance' and (args.read_vus != 5000 or args.write_vus != 300 or args.duration_seconds != 30 or args.image_vus != 100):
        parser.error('VU/duration overrides are diagnostic-only')
    if args.credentials_file.stat().st_mode & 0o077:
        parser.error('credentials file must not be accessible by group or others; use mode 0600')
    target = json.loads(args.target_file.read_text())
    credentials = json.loads(args.credentials_file.read_text())
    environment = os.environ.copy()
    run_id = require_run_id(args.run_id or datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')+'-'+uuid.uuid4().hex[:8])
    base = validate_target(target, credentials, environment, args.mode)
    config = make_config(args.scenario, args.mode, args.duration_seconds, args.read_vus, args.image_vus if images else args.write_vus)
    if args.arrival_rate is not None:
        configure_arrival_rate(config, args.arrival_rate)
    config.update({'image_count': args.image_count, 'image_sample': args.image_sample})
    if args.scenario.endswith('single-school') or args.scenario == 'read-first-page-burst':
        largest = max(target['samples'], key=lambda school: sum(user['school_id'] == school for user in credentials['users']))
        credentials['users'] = [user for user in credentials['users'] if user['school_id'] == largest]
    required = sum(scenario_vus(value) for value in config['scenarios'].values())
    if len(credentials['users']) < required:
        parser.error(f'{required} distinct users required; have {len(credentials["users"])}')
    if not args.helper.is_file() or not shutil.which(args.k6):
        parser.error('build performance_fixture and install k6 explicitly first')
    remote_fd = None
    fd_snapshot = None
    evidence = None
    if args.mode == 'acceptance' or args.server_fd_snapshot or args.server_fd_observations:
        if not all((args.environment_evidence, args.server_fd_snapshot, args.server_fd_observations)):
            parser.error('server FD validation requires --environment-evidence, --server-fd-snapshot and --server-fd-observations')
        evidence = json.loads(args.environment_evidence.read_text())
        try:
            fd_snapshot = json.loads(args.server_fd_snapshot.read_text())
            live_sample = latest_snapshot(args.server_fd_observations)
            if args.mode == 'acceptance':
                descriptor_budget = validate_acceptance_environment(evidence, config, fd_snapshot, live_sample,
                                                                     resource.getrlimit(resource.RLIMIT_NOFILE)[0])
            else:
                descriptor_budget = required*2+1024
                for sample in (fd_snapshot, live_sample):
                    validate_snapshot(sample, evidence.get('server_identity'), descriptor_budget, evidence.get('fd_extra_roles', []), max_age=15)
            remote_fd = {'path': args.server_fd_observations, 'server_identity': evidence['server_identity'],
                         'host_boot_id': fd_snapshot['host_boot_id'], 'budget': descriptor_budget,
                         'service_roots': service_roots(live_sample),
                         'required_roles': evidence.get('fd_extra_roles', [])}
        except (OSError, ValueError, TypeError) as error:
            parser.error(f'invalid server FD evidence: {error}')
    if args.mode == 'acceptance':
        if not args.run_id or not args.server_resource_observations:
            parser.error('acceptance requires --run-id and --server-resource-observations from the target host')
        try:
            validate_resources(latest_snapshot(args.server_resource_observations), run_id,
                               evidence['server_identity'], fd=live_sample, target=True)
        except (OSError, ValueError, KeyError, TypeError) as error:
            parser.error(f'invalid target resource evidence: {error}')
        if target['users'] < 10000 or target['posts'] < 1000000 or target['comments'] < 5000000:
            parser.error('acceptance requires the baseline data scale from the performance plan')
    before = helper_json(helper_command(args.helper, target['fixture_id'], 'inspect'), environment)
    if args.mode == 'acceptance':
        validate_fixture(before)
    preflight = api_preflight(base, credentials['users'], target['samples'])
    output = args.output.resolve()/run_id
    output.mkdir(parents=True, mode=0o700)
    output.chmod(0o700)
    private_json(output/'database-before.json', before)
    private_json(output/'preflight.json', preflight)
    private_json(output/'target.json', target)
    if args.environment_evidence:
        private_json(output/'environment-evidence.json', json.loads(args.environment_evidence.read_text()))
    if fd_snapshot:
        private_json(output/'server-fd-snapshot.json', fd_snapshot)
    metadata = {'schema_version': 2, 'run_id': run_id, 'scenario': args.scenario, 'mode': args.mode, 'base_url': base,
                'fixture_id': target['fixture_id'], 'data': {key: target[key] for key in ('users', 'posts', 'comments', 'limitations')},
                'commit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
                'dirty_files': subprocess.check_output(['git', 'status', '--short'], cwd=ROOT, text=True).splitlines(),
                'k6_version': subprocess.check_output([args.k6, 'version'], text=True).strip(),
                'runner_nofile_limits': resource.getrlimit(resource.RLIMIT_NOFILE),
                'remote_fd_monitoring': remote_fd is not None,
                'source_sha256': {str(path.relative_to(ROOT)): hashlib.sha256(path.read_bytes()).hexdigest()
                                  for folder in (ROOT/'tools/performance', ROOT/'backend/examples/performance')
                                  for path in sorted(folder.rglob('*')) if path.is_file() and path.suffix in ('.py', '.mjs', '.js', '.rs', '.sql')},
                'helper_sha256': hashlib.sha256(args.helper.read_bytes()).hexdigest(),
                'fixture_sha256': hashlib.sha256(args.target_file.read_bytes()).hexdigest(),
                'working_patch_sha256': hashlib.sha256(subprocess.check_output(['git', 'diff', '--binary', 'HEAD'], cwd=ROOT)).hexdigest(),
                'started_at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
                'capacity_verdict': 'NOT_VERIFIED', 'required_distinct_vus': required}
    metadata['server_admission_mode_declared'] = environment.get('LINJIAN_PERF_SERVER_ADMISSION_MODE', 'unverified')
    metadata['load_model'] = config.get('load_model', 'closed-vus')
    metadata['cache_state_declared'] = args.cache_state
    metadata['cache_state_verified'] = False
    metadata['required_distinct_vus_semantics'] = 'credential_capacity' if args.arrival_rate is not None else 'active_users'
    metadata['server_settings_declared'] = json.loads(environment.get('LINJIAN_PERF_SERVER_SETTINGS', 'null'))
    private_json(output/'manifest.json', metadata)
    stop = threading.Event()
    with tempfile.TemporaryDirectory(prefix='linjian-perf-run-') as temporary:
        temporary = Path(temporary)
        if images:
            subprocess.run([str(args.helper.resolve()), 'image-samples', '--output', str(temporary/'images')], env=environment, check=True)
            config['image_file'] = str(temporary/'images'/f'{args.image_sample}.bin')
            config['image_sample_metadata'] = json.loads((temporary/'images/samples.json').read_text())[args.image_sample]
        private_json(temporary/'credentials.json', credentials)
        config.update({'base_url': base, 'run_id': run_id, 'credentials_file': str(temporary/'credentials.json'),
                       'target_file': str(output/'target.json'), 'summary_file': str(output/'k6-summary.json')})
        private_json(output/'run-config.json', config)
        child_environment = {key: value for key, value in environment.items() if key in ('PATH', 'HOME', 'TMPDIR', 'SSL_CERT_FILE', 'SSL_CERT_DIR')}
        child_environment.update({'LINJIAN_PERF_RUN_CONFIG': str(output/'run-config.json'),
                                  'K6_NO_USAGE_REPORT': 'true', 'GOMEMLIMIT': '3GiB'})
        command = [args.k6, 'run', '--env', f'LINJIAN_PERF_RUN_CONFIG={output}/run-config.json',
                   '--out', f'json={output}/metrics.json.gz', '--console-output', str(output/'console.log'),
                   '--log-format', 'json', str(ROOT/'tools/performance/scenarios'/('images.js' if images else 'forum.js'))]
        with (output/'k6.log').open('w') as log:
            process = subprocess.Popen(command, cwd=ROOT, env=child_environment, stdout=log, stderr=subprocess.STDOUT)
            metadata['load_started_at'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
            resources = ({'path': args.server_resource_observations, 'identity': evidence['server_identity'],
                          'run_id': run_id, 'sequence': 0, 'target_tracker': Continuity(), 'generator_tracker': Continuity()}
                         if args.mode == 'acceptance' else None)
            monitor = threading.Thread(target=observe, args=(stop, output/'observations.ndjson', process.pid, args.server_pid,
                                       helper_command(args.helper, target['fixture_id'], 'sample'), environment, remote_fd, resources), daemon=True)
            monitor.start()
            try:
                code = process.wait()
            except KeyboardInterrupt:
                process.terminate()
                code = process.wait()
            finally:
                metadata['load_finished_at'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
                stop.set()
                monitor.join(timeout=20)
                monitor_complete = not monitor.is_alive()
    after = helper_json(helper_command(args.helper, target['fixture_id'], 'inspect', '--plans'), environment)
    private_json(output/'database-after.json', after)
    writes = extract_ledger(output/'console.log', output/'ledger.ndjson')
    verification = helper_json(helper_command(args.helper, target['fixture_id'], 'verify', '--ledger', str(output/'ledger.ndjson'), '--run-id', run_id), environment, allow_verification_failure=True)
    private_json(output/'verification.json', verification)
    aggregate(output, config)
    metrics = json.loads((output/'aggregate.json').read_text())
    phases = ['wave-1', 'wave-2', 'wave-3'] if config['burst'] else ['plateau']
    load_valid = all(metrics['distinct_users_by_phase'].get(f'{kind}/{phase}', 0) == details['target_vus']
                     for kind, details in config['scenario_meta'].items() for phase in phases)
    if args.arrival_rate is not None:
        attempts = sum(group['attempts'] for key, group in metrics['groups'].items() if key.endswith('/all'))
        load_valid = (attempts == args.arrival_rate * args.duration_seconds and metrics['dropped_iterations'] == 0)
    load_valid = load_valid and metrics['metrics_stream_complete'] and metrics['client_requests_without_completion_metric'] == 0
    if args.mode == 'acceptance':
        load_valid = load_valid and metrics['minute_cohorts_complete']
    if images:
        load_valid = (load_valid and metrics['image_uploads_without_completion_metric'] == 0
                      and all(metrics['image_upload_inflight_peak_by_phase'].get(phase, 0) >= args.image_vus
                              for phase in phases))
    observations = [json.loads(line) for line in (output/'observations.ndjson').read_text().splitlines()]
    if not observations or any('safety_stop' in row for row in observations):
        load_valid = False
    fd_evidence_valid = monitor_complete and bool(observations) and not any('safety_stop' in row for row in observations)
    if remote_fd:
        fd_evidence_valid = fd_evidence_valid and all('remote_server' in row for row in observations)
    load_valid = load_valid and fd_evidence_valid
    metadata.update({'k6_exit_code': code, 'write_ledger_entries': writes,
                     'finished_at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
                     'correctness': verification['integrity_passed'], 'target_load_valid': load_valid,
                     'fd_evidence_valid': fd_evidence_valid,
                     'monitor_complete': monitor_complete,
                     'outbox_count_delta': after['outbox']-before['outbox']})
    metadata['resource_evidence_valid'] = (args.mode == 'acceptance' and monitor_complete and bool(observations)
                                         and all('target_resources' in row and 'generator_resources' in row and 'database' in row
                                                 and 'safety_stop' not in row for row in observations))
    metadata['resource_validity_scope'] = 'sampled Linux counters; operator attestation and raw external deployment evidence still required'
    (output/'manifest.json').write_text(json.dumps(metadata, indent=2)+'\n')
    print(json.dumps({'output': str(output), 'k6_exit_code': code, 'capacity_verdict': 'NOT_VERIFIED',
                      'reason': 'diagnostic run' if args.mode == 'diagnostic' else 'manual audit of resource evidence, windows, integrity, source atomicity and repetitions required'}, ensure_ascii=False))
    return 0 if code == 0 and verification['integrity_passed'] and load_valid else 1


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (ValueError, KeyError, OSError, subprocess.SubprocessError) as error:
        raise SystemExit(f'performance run stopped: {type(error).__name__}: {error}') from None
