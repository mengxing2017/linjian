#!/usr/bin/env python3
import argparse
import json
import os
from pathlib import Path
import secrets
import resource
import signal
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen

from run import ROOT, SCENARIOS


def main():
    parser = argparse.ArgumentParser(description='Disposable local diagnostic, never an 8G4C capacity acceptance')
    parser.add_argument('--scenario', choices=SCENARIOS, required=True)
    parser.add_argument('--duration-seconds', type=int, default=30)
    parser.add_argument('--arrival-rate', type=int)
    parser.add_argument('--read-vus', type=int, default=5000)
    parser.add_argument('--write-vus', type=int, default=300)
    parser.add_argument('--image-vus', type=int, default=100)
    parser.add_argument('--image-count', type=int, choices=(1, 3, 9), default=1)
    parser.add_argument('--image-sample', choices=('small', 'medium', 'large'), default='small')
    parser.add_argument('--users', type=int, default=5300)
    parser.add_argument('--posts', type=int, default=2000)
    parser.add_argument('--comments', type=int, default=10000)
    parser.add_argument('--port', type=int, default=18091)
    parser.add_argument('--nofile', type=int)
    parser.add_argument('--admission-mode', choices=('bounded', 'immediate', 'legacy'), default='bounded')
    parser.add_argument('--admission-trace', action='store_true')
    parser.add_argument('--post-cache-mode', choices=('off', 'memory', 'hybrid'), default='off')
    parser.add_argument('--post-cache-detail', action='store_true')
    parser.add_argument('--write-active', type=int, default=16)
    parser.add_argument('--write-queue-capacity', type=int, default=284)
    parser.add_argument('--write-queue-wait-ms', type=int, default=1500)
    parser.add_argument('--database-max-connections', type=int, choices=range(1, 31), default=10)
    parser.add_argument('--database-acquire-timeout-ms', type=int, default=1000)
    parser.add_argument('--metrics-port', type=int)
    parser.add_argument('--school-distribution', choices=('hotspot', 'balanced', 'single'), default='hotspot')
    parser.add_argument('--k6', default='k6')
    parser.add_argument('--helper', type=Path, default=ROOT/'backend/target/release/examples/performance_fixture')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    if args.arrival_rate is not None and (not 1 <= args.arrival_rate <= 10000 or args.scenario in ('mixed-5300', 'soak', 'overload') or args.scenario.endswith('-burst') or args.scenario.startswith('image-')):
        parser.error('arrival-rate requires a non-burst single-kind diagnostic and 1..=10000 iterations/s')
    if not 1 <= args.write_active <= 64 or not 0 <= args.write_queue_capacity <= 8192 or not 0 <= args.write_queue_wait_ms <= 2000:
        parser.error('write admission settings exceed their bounded ranges')
    if not 100 <= args.database_acquire_timeout_ms <= 3000:
        parser.error('database acquire timeout must be 100..=3000ms')
    if args.metrics_port is not None and (not 1024 <= args.metrics_port <= 65535 or args.metrics_port == args.port):
        parser.error('metrics port must be unprivileged and distinct from API port')
    if os.environ.get('LINJIAN_PERF_ENABLED') != '1' or os.environ.get('LINJIAN_PERF_CONFIRM_TARGET') != 'linjian_perf_local':
        parser.error('explicitly set LINJIAN_PERF_ENABLED=1 and LINJIAN_PERF_CONFIRM_TARGET=linjian_perf_local')
    if args.port < 1024 or args.port > 65535:
        parser.error('use an unprivileged local port')
    if args.nofile is not None:
        _soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
        if args.nofile < 1024 or (hard != resource.RLIM_INFINITY and args.nofile > hard):
            parser.error('--nofile must be at least 1024 and no greater than the inherited hard limit')
        resource.setrlimit(resource.RLIMIT_NOFILE, (args.nofile, hard))
    with tempfile.TemporaryDirectory(prefix='linjian-perf-local-') as directory:
        temporary = Path(directory)
        fixture = temporary/'fixture'
        environment = {key: value for key, value in os.environ.items() if key in ('PATH', 'HOME', 'TMPDIR', 'LD_LIBRARY_PATH', 'SSL_CERT_FILE', 'SSL_CERT_DIR')}
        environment.update({'LINJIAN_PERF_ENABLED': '1', 'LINJIAN_PERF_CONFIRM_TARGET': 'linjian_perf_local',
                            'LINJIAN_MEDIA_ROOT': str(temporary/'media'), 'RUST_LOG': 'warn',
                            'LINJIAN_HTTP_ADMISSION_MODE': args.admission_mode,
                            'LINJIAN_PERF_SERVER_ADMISSION_MODE': args.admission_mode,
                            'LINJIAN_IDENTITY_FINGERPRINT_KEYS': secrets.token_hex(32),
                            'LINJIAN_POST_CACHE_MODE': args.post_cache_mode,
                            'LINJIAN_POST_CACHE_DETAIL': str(args.post_cache_detail).lower(),
                            'LINJIAN_POST_CACHE_DIR': str(temporary/'post-cache'),
                            'LINJIAN_POST_CACHE_NAMESPACE': 'linjian-perf-local'})
        if args.admission_trace:
            environment['RUST_LOG'] = 'warn,linjian_api::http::admission=debug'
        settings = {'write_active': args.write_active, 'write_queue_capacity': args.write_queue_capacity,
                    'write_queue_wait_ms': args.write_queue_wait_ms, 'database_max_connections': args.database_max_connections,
                    'database_acquire_timeout_ms': args.database_acquire_timeout_ms,
                    'post_cache_mode': args.post_cache_mode, 'post_cache_detail': args.post_cache_detail}
        for suffix, value in [('ACTIVE', args.write_active), ('QUEUE_CAPACITY', args.write_queue_capacity), ('QUEUE_WAIT_MS', args.write_queue_wait_ms)]:
            environment[f'LINJIAN_HTTP_WRITE_{suffix}'] = str(value)
        environment['LINJIAN_PERF_SERVER_SETTINGS'] = json.dumps(settings)
        if args.metrics_port is not None:
            environment['LINJIAN_METRICS_BIND_ADDR'] = f'127.0.0.1:{args.metrics_port}'
            environment['LINJIAN_PERF_METRICS_URL'] = f'http://127.0.0.1:{args.metrics_port}/metrics'
        command = [str(args.helper.resolve()), 'local', '--output', str(fixture), '--bind', f'127.0.0.1:{args.port}',
                   '--users', str(args.users), '--posts', str(args.posts), '--comments', str(args.comments),
                   '--school-distribution', args.school_distribution,
                   '--database-max-connections', str(args.database_max_connections),
                   '--database-acquire-timeout-ms', str(args.database_acquire_timeout_ms)]
        args.output.mkdir(parents=True, exist_ok=True, mode=0o700)
        log_path = args.output/f'local-{time.time_ns()}.log'
        with log_path.open('w') as log:
            server = subprocess.Popen(command, env=environment, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
            try:
                deadline = time.monotonic()+900
                ready = False
                while server.poll() is None and time.monotonic() < deadline:
                    if (fixture/'connection.json').is_file():
                        try:
                            with urlopen(f'http://127.0.0.1:{args.port}/readyz', timeout=1) as response:
                                ready = response.status == 200
                        except OSError:
                            pass
                    if ready:
                        break
                    time.sleep(0.25)
                if not ready:
                    raise RuntimeError(f'local fixture not ready; inspect protected log: {log_path}')
                environment.update(json.loads((fixture/'connection.json').read_text()))
                environment['LINJIAN_PERF_BASE_URL'] = f'http://127.0.0.1:{args.port}'
                arrival_arguments = ['--arrival-rate', str(args.arrival_rate)] if args.arrival_rate is not None else []
                result = subprocess.run([sys.executable, str(ROOT/'tools/performance/run.py'), '--scenario', args.scenario,
                    '--mode', 'diagnostic', '--duration-seconds', str(args.duration_seconds), '--read-vus', str(args.read_vus),
                    '--write-vus', str(args.write_vus), '--image-vus', str(args.image_vus), '--image-count', str(args.image_count),
                    '--image-sample', args.image_sample, '--target-file', str(fixture/'target.json'), '--credentials-file', str(fixture/'credentials.json'),
                    '--helper', str(args.helper.resolve()), '--k6', args.k6, '--output', str(args.output.resolve()),
                    '--server-pid', str(server.pid), *arrival_arguments], env=environment)
                return result.returncode
            finally:
                if server.poll() is None:
                    server.send_signal(signal.SIGINT)
                    try:
                        server.wait(timeout=45)
                    except subprocess.TimeoutExpired:
                        os.killpg(server.pid, signal.SIGTERM)
                        server.wait(timeout=15)


if __name__ == '__main__':
    raise SystemExit(main())
