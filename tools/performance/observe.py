import datetime
import json
import os
from pathlib import Path
import signal
import subprocess
import time

from fd_probe import fd_pressure, latest_snapshot, process_snapshot, service_roots, validate_snapshot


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


def collect_observation(generator_pid, server_pid, database_command, environment, remote_fd=None):
    row = {'time': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'generator': process_tree(generator_pid),
           'server': process_tree(server_pid), 'cpu_scope': 'local host; not a remote target',
           'host': {name: Path('/proc', name).read_text() for name in ('stat', 'meminfo', 'loadavg', 'diskstats')},
           'cgroup': {name: Path('/sys/fs/cgroup', name).read_text() for name in ('cpu.max', 'memory.max', 'memory.events') if Path('/sys/fs/cgroup', name).exists()}}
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


def observe(stop, output, generator_pid, server_pid, database_command, environment, remote_fd=None):
    stop_requested_at = None
    with open(os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as stream:
        while not stop.is_set():
            try:
                row = collect_observation(generator_pid, server_pid, database_command, environment, remote_fd)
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
