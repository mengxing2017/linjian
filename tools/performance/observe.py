import datetime
import json
import os
from pathlib import Path
import signal
import subprocess
import time
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler

from fd_probe import fd_pressure, latest_snapshot, process_snapshot, service_roots, validate_snapshot
from resource_probe import cgroup_path, collect as collect_resources, validate as validate_resources


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


def collect_metrics(address):
    parsed = urlsplit(address)
    if parsed.scheme != 'http' or parsed.hostname not in ('127.0.0.1', '::1') or parsed.path != '/metrics' or parsed.query or parsed.fragment or parsed.username or parsed.password:
        raise ValueError('metrics sampling only accepts a direct loopback /metrics endpoint')
    with build_opener(ProxyHandler({}), NoRedirect()).open(address, timeout=2) as response:
        raw = response.read(2*1024*1024+1)
        if len(raw) > 2*1024*1024:
            raise ValueError('metrics sample too large')
        sample = raw.decode('utf-8')
        if 'linjian_database_pool_size' not in sample or 'linjian_http_admission_arrivals_total' not in sample:
            raise ValueError('metrics response does not contain Linjian pool and admission evidence')
        return sample


def process_tree(root):
    if root is None:
        return []
    parents = {root}
    found = []
    rows = subprocess.check_output(['ps', '-eo', 'pid=,ppid=,rss=,pcpu=,comm='], text=True, timeout=5).splitlines()
    pending = [row.split(None, 4) for row in rows]
    while True:
        children = [row for row in pending if int(row[0]) in parents or int(row[1]) in parents]
        if not children:
            break
        for row in children:
            pending.remove(row)
            parents.add(int(row[0]))
            process = {'pid': int(row[0]), 'parent': int(row[1]), 'rss_kib': int(row[2]), 'cpu_percent_lifetime': float(row[3]), 'command': row[4]}
            process.update(process_snapshot(int(row[0])))
            found.append(process)
    return found


def collect_observation(generator_pid, server_pid, database_command, environment, remote_fd=None, resources=None):
    row = {'time': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'generator': process_tree(generator_pid),
           'server': process_tree(server_pid), 'cpu_scope': 'local host; not a remote target',
           'host': {name: Path('/proc', name).read_text() for name in ('stat', 'meminfo', 'loadavg', 'diskstats')},
           'cgroup': {name: Path('/sys/fs/cgroup', name).read_text() for name in ('cpu.max', 'memory.max', 'memory.events') if Path('/sys/fs/cgroup', name).exists()}}
    if environment.get('LINJIAN_PERF_METRICS_URL'):
        try:
            row['prometheus'] = collect_metrics(environment['LINJIAN_PERF_METRICS_URL'])
        except (OSError, ValueError) as error:
            row['metrics_sample_error'] = type(error).__name__
            row['safety_stop'] = 'requested metrics sampling failed; INVALID RUN'
    processes = row['generator']+row['server']
    if not row['generator'] or any(process.get('sample_errors') for process in processes):
        row['safety_stop'] = 'local process FD sampling incomplete; INVALID RUN'
    if remote_fd:
        try:
            sample = validate_snapshot(latest_snapshot(remote_fd['path']), remote_fd['server_identity'],
                                       remote_fd['budget'], remote_fd['required_roles'], max_age=15)
            if sample['host_boot_id'] != remote_fd['host_boot_id']:
                raise ValueError('remote host restarted during the run')
            if service_roots(sample) != remote_fd['service_roots']:
                raise ValueError('remote service root restarted during the run')
            row['remote_server'] = sample
            processes += [process for service in sample['services'] for process in service['processes']]
        except (OSError, ValueError, TypeError) as error:
            row['remote_fd_error'] = type(error).__name__
            row['safety_stop'] = 'remote FD evidence missing, stale or invalid; INVALID RUN'
    if resources:
        try:
            sample = validate_resources(latest_snapshot(resources['path']), resources['run_id'],
                                        resources['identity'], fd=row.get('remote_server'), target=True)
            resources['target_tracker'].update(sample)
            generator = collect_resources(resources['run_id'], 'generator', resources['sequence'],
                                          scope=cgroup_path(generator_pid))
            resources['sequence'] += 1
            validate_resources(generator, resources['run_id'], 'generator')
            resources['generator_tracker'].update(generator, generator=True)
            if sample['host_id'] == generator['host_id'] or sample['host_boot_id'] == generator['host_boot_id']:
                raise ValueError('generator and target share the same host')
            row['target_resources'], row['generator_resources'] = sample, generator
        except (OSError, ValueError, KeyError, TypeError, StopIteration) as error:
            row['resource_evidence_error'] = str(error)
            row['safety_stop'] = 'target/generator resource evidence invalid; INVALID RUN'
    row['fd_warnings'], exhausted = fd_pressure(processes)
    if exhausted:
        row['safety_stop'] = 'process FD use reached 85% of soft limit; INVALID RUN'
    try:
        result = subprocess.run(database_command, env=environment, text=True, capture_output=True, timeout=4, check=True)
        row['database'] = json.loads(result.stdout)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        row['database_sample_error'] = type(error).__name__
    available = next((int(line.split()[1]) for line in row['host']['meminfo'].splitlines() if line.startswith('MemAvailable:')), 0)
    generator_rss = sum(process['rss_kib'] for process in row['generator'])
    if available < 1024*1024 or generator_rss > 4*1024*1024:
        row['safety_stop'] = 'local available RAM below 1GiB or generator RSS above 4GiB; INVALID RUN'
    return row


def observe(stop, output, generator_pid, server_pid, database_command, environment, remote_fd=None, resources=None):
    stop_requested_at = None
    with open(os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as stream:
        while not stop.is_set():
            try:
                row = collect_observation(generator_pid, server_pid, database_command, environment, remote_fd, resources)
            except (OSError, ValueError, subprocess.SubprocessError) as error:
                row = {'time': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'monitor_error': type(error).__name__,
                       'safety_stop': 'resource monitoring failed; INVALID RUN'}
            if stop.is_set():
                break
            if 'safety_stop' in row or stop_requested_at is not None:
                try:
                    if stop_requested_at is None:
                        stop_requested_at = time.monotonic()
                        os.kill(generator_pid, signal.SIGINT)
                    elif time.monotonic() - stop_requested_at > 20:
                        os.kill(generator_pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            stream.write(json.dumps(row)+'\n')
            stream.flush()
            stop.wait(5)
