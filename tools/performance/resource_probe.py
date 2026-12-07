#!/usr/bin/env python3
import argparse
import datetime
from functools import lru_cache
import hashlib
import json
import math
import os
from pathlib import Path
import re
import signal
import threading

from fd_probe import latest_snapshot, service_roots, validate_snapshot

GIB = 1024**3
SCHEMA = 1


@lru_cache(maxsize=128)
def executable_digest(pid, start_ticks):
    hashed = hashlib.sha256()
    with Path(f'/proc/{pid}/exe').open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024*1024), b''):
            hashed.update(chunk)
    return hashed.hexdigest()


def timestamp(value):
    parsed = datetime.datetime.fromisoformat(value.replace('Z', '+00:00'))
    if parsed.tzinfo is None:
        raise ValueError('timezone required')
    return parsed.timestamp()


def require_run_id(value):
    if not isinstance(value, str) or not re.fullmatch(r'[a-zA-Z0-9-]{1,100}', value):
        raise ValueError('run ID must contain 1..100 ASCII letters, numbers or hyphens')
    return value


def cpu_count(value):
    found = set()
    for part in value.strip().split(','):
        bounds = list(map(int, part.split('-')))
        if len(bounds) not in (1, 2) or bounds[0] < 0 or bounds[-1] < bounds[0]:
            raise ValueError('invalid CPU set')
        found.update(range(bounds[0], bounds[-1]+1))
    if not found:
        raise ValueError('empty CPU set')
    return len(found)


def counters(text):
    return {parts[0]: int(parts[1]) for line in text.splitlines() if len(parts := line.split()) == 2}


def cgroup_path(pid):
    lines = Path(f'/proc/{pid}/cgroup').read_text().splitlines()
    return next(line[3:] for line in lines if line.startswith('0::'))


def ancestors(path):
    selected = Path('/sys/fs/cgroup') / path.lstrip('/')
    if '..' in Path(path).parts or not path.startswith('/'):
        raise ValueError('absolute cgroup path required')
    return [selected, *list(selected.parents)[:len(selected.parts)-len(Path('/sys/fs/cgroup').parts)]]


def hierarchy(path):
    names = ('cpu.max', 'cpu.stat', 'cpuset.cpus.effective', 'memory.max', 'memory.current',
             'memory.events', 'memory.swap.max', 'memory.swap.current', 'memory.stat',
             'cpu.pressure', 'memory.pressure', 'io.pressure')
    return [{ 'path': str(directory.relative_to('/sys/fs/cgroup')),
              **{name: (directory/name).read_text().strip() for name in names if (directory/name).exists()} }
            for directory in ancestors(path)]


def effective_limits(chain, host_cpus, host_memory):
    cpus, memory = float(host_cpus), host_memory
    for node in chain:
        if 'cpu.max' in node:
            quota, period = node['cpu.max'].split()
            if quota != 'max':
                cpus = min(cpus, int(quota)/int(period))
        if node.get('cpuset.cpus.effective'):
            cpus = min(cpus, cpu_count(node['cpuset.cpus.effective']))
        if node.get('memory.max', 'max') != 'max':
            memory = min(memory, int(node['memory.max']))
    return cpus, memory


def collect(run_id, identity, sequence, fd=None, scope='/', data_path=Path('/')):
    host_memory = counters(Path('/proc/meminfo').read_text().replace(' kB', ''))
    total_memory = host_memory['MemTotal:']*1024
    online = cpu_count(Path('/sys/devices/system/cpu/online').read_text())
    chain = hierarchy(scope)
    cpus, memory = effective_limits(chain, online, total_memory)
    process_affinity = sorted(os.sched_getaffinity(0)) if fd is None else None
    if process_affinity:
        cpus = min(cpus, len(process_affinity))
    stat = Path('/proc/stat').read_text().splitlines()[0].split()[1:]
    vmstat = counters(Path('/proc/vmstat').read_text())
    usage = os.statvfs(data_path)
    services, exited, service_hierarchies = [], [], {}
    if fd:
        for service in fd['services']:
            for process in service['processes']:
                pid = process['pid']
                try:
                    actual = Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()
                    group = cgroup_path(pid)
                    affinity = sorted(os.sched_getaffinity(pid))
                except (FileNotFoundError, ProcessLookupError):
                    if pid == service['root_pid']:
                        raise
                    exited.append([service['role'], pid, process['start_ticks']])
                    continue
                if int(actual[19]) != process['start_ticks']:
                    raise ValueError('service PID changed while collecting resources')
                if group not in service_hierarchies:
                    service_hierarchies[group] = hierarchy(group)
                services.append({'role': service['role'], 'pid': pid, 'start_ticks': int(actual[19]), 'cgroup': group})
                services[-1]['cpu_affinity'] = affinity
                if pid == service['root_pid']:
                    services[-1]['executable_sha256'] = executable_digest(pid, int(actual[19]))
    return {'schema_version': SCHEMA, 'run_id': require_run_id(run_id), 'server_identity': identity,
            'sequence': sequence, 'sampled_at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
            'host_id': hashlib.sha256(Path('/etc/machine-id').read_bytes()).hexdigest(),
            'host_boot_id': Path('/proc/sys/kernel/random/boot_id').read_text().strip(),
            'kernel': os.uname().release, 'host_cpu_count': online, 'host_memory_bytes': total_memory,
            'cpu_model': next(line.split(':', 1)[1].strip() for line in Path('/proc/cpuinfo').read_text().splitlines()
                              if line.startswith(('model name', 'Hardware', 'Processor'))),
            'scope': scope, 'ancestors': chain, 'effective_cpus': cpus, 'effective_memory_bytes': memory,
            'process_cpu_affinity': process_affinity,
            'cpu_ticks': list(map(int, stat[:8])), 'memory_available_bytes': host_memory['MemAvailable:']*1024,
            'swap_in_pages': vmstat['pswpin'], 'swap_out_pages': vmstat['pswpout'],
            'disk_available_ratio': usage.f_bavail/max(usage.f_blocks, 1),
            'data_path': str(data_path.resolve()), 'diskstats': Path('/proc/diskstats').read_text(),
            'network': Path('/proc/net/dev').read_text(),
            'pressure': {name: Path('/proc/pressure', name).read_text() for name in ('cpu', 'memory', 'io')},
            'services': services, 'service_hierarchies': service_hierarchies, 'exited_processes': exited,
            'fd_roots': [list(root) for root in service_roots(fd)] if fd else [], 'sample_errors': []}


def validate(sample, run_id, identity, now=None, fd=None, target=False):
    if sample.get('schema_version') != SCHEMA or sample.get('sample_errors') != []:
        raise ValueError('resource schema unsupported or sampling incomplete')
    if sample.get('run_id') != run_id or sample.get('server_identity') != identity:
        raise ValueError('resource run or server identity mismatch')
    age = (now if now is not None else datetime.datetime.now(datetime.timezone.utc).timestamp()) - timestamp(sample['sampled_at'])
    if not -5 <= age <= 15:
        raise ValueError('resource sample stale or future dated')
    if type(sample.get('sequence')) is not int or sample['sequence'] < 0:
        raise ValueError('invalid resource sequence')
    if not sample.get('host_id') or not sample.get('host_boot_id'):
        raise ValueError('missing host identity')
    cpus, memory = effective_limits(sample['ancestors'], sample['host_cpu_count'], sample['host_memory_bytes'])
    affinity = sample.get('process_cpu_affinity')
    if affinity is not None:
        if not affinity or any(type(cpu) is not int or cpu < 0 for cpu in affinity) or len(set(affinity)) != len(affinity):
            raise ValueError('invalid process CPU affinity')
        cpus = min(cpus, len(affinity))
    if (not math.isfinite(cpus) or cpus <= 0 or cpus != sample['effective_cpus']
            or memory != sample['effective_memory_bytes']):
        raise ValueError('declared limits do not match raw resource evidence')
    if not 0 <= sample['disk_available_ratio'] <= 1 or sample['disk_available_ratio'] < 0.2:
        raise ValueError('data disk has less than 20 percent free')
    if len(sample['cpu_ticks']) != 8 or any(type(value) is not int or value < 0 for value in sample['cpu_ticks']):
        raise ValueError('invalid CPU counters')
    if target:
        if cpus != 4 or not 7.6*GIB <= memory <= 8*GIB:
            raise ValueError('aggregate target must be 4 CPUs and 8 GiB (kernel reservation allowed)')
        if not fd or fd['host_boot_id'] != sample['host_boot_id'] or sample['fd_roots'] != [list(root) for root in service_roots(fd)]:
            raise ValueError('resource sample does not match FD host and service roots')
        wanted = {(service['role'], process['pid'], process['start_ticks'])
                  for service in fd['services'] for process in service['processes']}
        actual = {(service['role'], service['pid'], service['start_ticks']) for service in sample['services']}
        exited = {tuple(process) for process in sample.get('exited_processes', [])}
        roots = {(root[0], root[2], root[3]) for root in sample['fd_roots']}
        if wanted != actual | exited or actual & exited or roots & exited or not wanted:
            raise ValueError('resource evidence does not cover every service process')
        scope = sample['scope'].rstrip('/')
        if any(scope and service['cgroup'] != scope and not service['cgroup'].startswith(scope+'/')
               for service in sample['services']):
            raise ValueError('service escaped aggregate cgroup')
        if any(not sample['service_hierarchies'].get(service['cgroup']) for service in sample['services']):
            raise ValueError('service cgroup hierarchy missing')
        if scope and not any(node.get('memory.max') == str(8*GIB) for node in sample['ancestors']):
            raise ValueError('bounded parent cgroup memory limit required on a larger host')
    return sample


class Continuity:
    def __init__(self):
        self.previous = None
        self.busy_since = None

    def update(self, sample, generator=False):
        previous, self.previous = self.previous, sample
        if previous is None:
            return
        elapsed = timestamp(sample['sampled_at'])-timestamp(previous['sampled_at'])
        if (not 0 < elapsed <= 15 or sample['sequence'] <= previous['sequence']
                or any(sample[key] != previous[key] for key in ('host_id', 'host_boot_id', 'scope', 'fd_roots'))):
            raise ValueError('resource stream repeated, missing, reordered or restarted')
        for key in ('swap_in_pages', 'swap_out_pages'):
            if sample[key] != previous[key]:
                raise ValueError('swap activity or counter reset during run')
        delta = [after-before for after, before in zip(sample['cpu_ticks'], previous['cpu_ticks'])]
        if min(delta) < 0 or sum(delta) <= 0:
            raise ValueError('CPU counter reset or missing measurement')
        busy = 1-(delta[3]+delta[4])/sum(delta)
        memory_ratio = 1-sample['memory_available_bytes']/sample['host_memory_bytes']
        before_node, node = previous['ancestors'][0], sample['ancestors'][0]
        if 'usage_usec' in counters(node.get('cpu.stat', '')):
            usage = counters(node['cpu.stat'])['usage_usec']-counters(before_node['cpu.stat'])['usage_usec']
            busy = max(busy, usage/(elapsed*1_000_000*sample['effective_cpus']))
        if 'memory.current' in node:
            memory_ratio = max(memory_ratio, int(node['memory.current'])/sample['effective_memory_bytes'])
        roots = {root[2] for root in sample['fd_roots']}
        identity = lambda row: sorted((service['role'], service['pid'], service['cgroup'], service.get('executable_sha256'))
                                       for service in row['services'] if service['pid'] in roots)
        if identity(sample) != identity(previous):
            raise ValueError('service root cgroup or executable identity changed')
        current_nodes = {node.get('path'): node for node in sample['ancestors']+[node for chain in sample.get('service_hierarchies', {}).values() for node in chain]}
        previous_nodes = {node.get('path'): node for node in previous['ancestors']+[node for chain in previous.get('service_hierarchies', {}).values() for node in chain]}
        for path in current_nodes.keys() & previous_nodes.keys():
            current, old = current_nodes[path], previous_nodes[path]
            if any(current.get(key) != old.get(key) for key in ('path', 'cpu.max', 'memory.max', 'cpuset.cpus.effective', 'memory.swap.max')):
                raise ValueError('resource limits changed during run')
            for event in ('oom', 'oom_kill'):
                if counters(current.get('memory.events', '')).get(event, 0) != counters(old.get('memory.events', '')).get(event, 0):
                    raise ValueError('memory OOM event changed')
        if generator and (busy > 0.8 or memory_ratio > 0.8):
            self.busy_since = self.busy_since or timestamp(previous['sampled_at'])
            if timestamp(sample['sampled_at'])-self.busy_since >= 30:
                raise ValueError('generator CPU or memory above 80 percent for 30 seconds')
        else:
            self.busy_since = None


def main():
    parser = argparse.ArgumentParser(description='Manual read-only target resource collector; no load generation')
    parser.add_argument('--run-id', required=True)
    parser.add_argument('--server-identity', required=True)
    parser.add_argument('--fd-observations', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--scope', default='/')
    parser.add_argument('--data-path', required=True, type=Path)
    parser.add_argument('--once', action='store_true')
    args = parser.parse_args()
    if os.environ.get('LINJIAN_PERF_ENABLED') != '1':
        parser.error('explicit LINJIAN_PERF_ENABLED=1 required')
    require_run_id(args.run_id)
    stopped = threading.Event()
    for number in (signal.SIGINT, signal.SIGTERM):
        signal.signal(number, lambda *_args: stopped.set())
    with open(os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as stream:
        sequence = 0
        while not stopped.is_set():
            fd = latest_snapshot(args.fd_observations)
            validate_snapshot(fd, args.server_identity, 1, max_age=15)
            sample = collect(args.run_id, args.server_identity, sequence, fd, args.scope, args.data_path)
            validate(sample, args.run_id, args.server_identity, fd=fd, target=True)
            stream.write(json.dumps(sample)+'\n')
            stream.flush()
            if args.once:
                break
            sequence += 1
            stopped.wait(2)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, StopIteration) as error:
        raise SystemExit(f'resource collection stopped: {type(error).__name__}: {error}') from error
