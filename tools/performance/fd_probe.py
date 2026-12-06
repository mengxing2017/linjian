#!/usr/bin/env python3
import argparse
from collections import Counter
import datetime
import json
import math
import os
from pathlib import Path
import re
import signal
import socket
import subprocess
import threading

REQUIRED_ROLES = {'api', 'proxy', 'database'}
TCP_STATES = {'01': 'ESTABLISHED', '02': 'SYN_SENT', '03': 'SYN_RECV', '04': 'FIN_WAIT1',
              '05': 'FIN_WAIT2', '06': 'TIME_WAIT', '07': 'CLOSE', '08': 'CLOSE_WAIT',
              '09': 'LAST_ACK', '0A': 'LISTEN', '0B': 'CLOSING'}


def utc_now():
    return datetime.datetime.now(datetime.timezone.utc)


def limit_value(value):
    if value in ('unlimited', -1) and not isinstance(value, bool):
        return -1
    if isinstance(value, bool) or not str(value).isdigit() or int(value) < 1:
        raise ValueError('invalid nofile limit')
    return int(value)


def process_snapshot(pid, proc_root=Path('/proc')):
    directory = proc_root/str(pid)
    result = {'pid': pid, 'sample_errors': []}
    try:
        before = directory.joinpath('stat').read_text().rsplit(')', 1)[1].split()
        result.update({'start_ticks': int(before[19]), 'parent': int(before[1]),
                       'command': directory.joinpath('comm').read_text().strip()})
        limits = next(line for line in directory.joinpath('limits').read_text().splitlines() if line.startswith('Max open files'))
        result['nofile_soft'], result['nofile_hard'] = map(limit_value, limits.split()[-3:-1])
        descriptors = list(directory.joinpath('fd').iterdir())
        result['open_fds'] = len(descriptors)
        types = Counter()
        sockets = set()
        for descriptor in descriptors:
            try:
                target = os.readlink(descriptor)
            except FileNotFoundError:
                continue
            if target.startswith('socket:['):
                types['socket'] += 1
                sockets.add(target[8:-1])
            elif target.startswith('pipe:['):
                types['pipe'] += 1
            elif target.startswith('anon_inode:'):
                types['anonymous'] += 1
            else:
                types['file_or_other'] += 1
        result['fd_types'] = dict(types)
        states = Counter()
        for family in ('tcp', 'tcp6'):
            network = directory/'net'/family
            try:
                for line in network.read_text().splitlines()[1:]:
                    fields = line.split()
                    if fields[9] in sockets:
                        states[TCP_STATES.get(fields[3], fields[3])] += 1
            except FileNotFoundError:
                if family != 'tcp6':
                    raise
        result['tcp_states_owned'] = dict(states)
        after = directory.joinpath('stat').read_text().rsplit(')', 1)[1].split()
        if before[19] != after[19]:
            raise ValueError('PID reused during sample')
    except (OSError, ValueError, IndexError, StopIteration) as error:
        result['sample_errors'].append(type(error).__name__)
    return result


def descendant_pids(root):
    rows = [list(map(int, line.split())) for line in subprocess.check_output(['ps', '-eo', 'pid=,ppid='], text=True, timeout=5).splitlines()]
    found = {root}
    while True:
        children = {pid for pid, parent in rows if parent in found}
        if children <= found:
            return sorted(found)
        found.update(children)


def resolve_service(role, source, value):
    service = {'role': role, 'service_identity': f'{source}:{value}', 'sample_errors': []}
    if source == 'container':
        raw = subprocess.check_output(['docker', 'inspect', '--type', 'container', '--format',
                                      '{"id":{{json .Id}},"pid":{{json .State.Pid}},"image":{{json .Config.Image}},"ulimits":{{json .HostConfig.Ulimits}}}',
                                      value], text=True, stderr=subprocess.DEVNULL, timeout=5)
        container = json.loads(raw)
        service.update({'container_id': container['id'], 'root_pid': int(container['pid']),
                        'image': container['image'], 'configured_ulimits': container['ulimits']})
    else:
        service['root_pid'] = int(Path(value).read_text().strip()) if source == 'pid-file' else int(value)
    if service['root_pid'] < 1:
        raise ValueError('service is not running')
    service['processes'] = [process_snapshot(pid) for pid in descendant_pids(service['root_pid'])]
    return service


def collect_snapshot(server_identity, sources):
    snapshot = {'schema_version': 1, 'server_identity': server_identity, 'hostname': socket.gethostname(),
                'sampled_at': utc_now().isoformat(), 'services': [], 'sample_errors': []}
    try:
        snapshot['host_boot_id'] = Path('/proc/sys/kernel/random/boot_id').read_text().strip()
        snapshot['host_file_limits'] = {name: Path('/proc/sys/fs', name).read_text().strip()
                                        for name in ('nr_open', 'file-max', 'file-nr')}
    except OSError as error:
        snapshot['sample_errors'].append(type(error).__name__)
    for role, source, value in sources:
        try:
            snapshot['services'].append(resolve_service(role, source, value))
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            snapshot['services'].append({'role': role, 'service_identity': f'{source}:{value}',
                                         'processes': [], 'sample_errors': [type(error).__name__]})
    return snapshot


def validate_snapshot(snapshot, server_identity, descriptor_budget, required_roles=(), now=None, max_age=60):
    if not isinstance(snapshot, dict) or snapshot.get('schema_version') != 1:
        raise ValueError('unsupported FD snapshot schema')
    if snapshot.get('server_identity') != server_identity or not server_identity or not snapshot.get('host_boot_id'):
        raise ValueError('FD snapshot server identity is missing or mismatched')
    try:
        sampled = datetime.datetime.fromisoformat(snapshot['sampled_at'].replace('Z', '+00:00'))
        if sampled.tzinfo is None or not -5 <= ((now or utc_now())-sampled).total_seconds() <= max_age:
            raise ValueError('FD snapshot is stale or future dated')
    except (KeyError, TypeError, AttributeError) as error:
        raise ValueError('FD snapshot timestamp is missing or invalid') from error
    if snapshot.get('sample_errors') != [] or not isinstance(snapshot.get('host_file_limits'), dict):
        raise ValueError('FD host sampling incomplete')
    try:
        limits = snapshot['host_file_limits']
        if int(limits['nr_open']) < descriptor_budget or int(limits['file-max']) < 1:
            raise ValueError('host file limit is below the descriptor budget')
        if len(str(limits['file-nr']).split()) != 3 or any(int(value) < 0 for value in str(limits['file-nr']).split()):
            raise ValueError('invalid host file table counters')
    except (KeyError, TypeError) as error:
        raise ValueError('FD host file limits are missing or invalid') from error
    services = snapshot.get('services')
    if not isinstance(services, list):
        raise ValueError('FD services are missing')
    if any(not isinstance(service, dict) or not isinstance(service.get('role'), str) for service in services):
        raise ValueError('invalid FD service record')
    if not REQUIRED_ROLES.union(required_roles) <= {service.get('role') for service in services}:
        raise ValueError('FD snapshot must cover api, proxy, database and all declared extra roles')
    seen = set()
    for service in services:
        processes = service.get('processes', [])
        if service.get('sample_errors') != [] or not service.get('service_identity') or not isinstance(processes, list) or not processes:
            raise ValueError('FD service sampling incomplete')
        if any(not isinstance(process, dict) for process in processes):
            raise ValueError('invalid FD process record')
        if type(service.get('root_pid')) is not int or service['root_pid'] not in [process.get('pid') for process in processes]:
            raise ValueError('FD service root PID was not sampled')
        for process in processes:
            if process.get('sample_errors') != [] or type(process.get('pid')) is not int or process['pid'] < 1:
                raise ValueError('FD process sampling incomplete')
            if process['pid'] in seen:
                raise ValueError('FD process appears under multiple services or roles')
            seen.add(process['pid'])
            if type(process.get('start_ticks')) is not int or process['start_ticks'] < 1:
                raise ValueError('FD process start identity is missing')
            if type(process.get('open_fds')) is not int or process['open_fds'] < 0:
                raise ValueError('FD process count is missing')
            soft, hard = limit_value(process.get('nofile_soft')), limit_value(process.get('nofile_hard'))
            required = descriptor_budget if service['role'] != 'database' else 1
            if (soft != -1 and soft < required) or (hard != -1 and (soft == -1 or hard < soft)):
                raise ValueError('FD process limit is below the budget or exceeds its hard limit')
    return snapshot


def service_roots(snapshot):
    return sorted((service['role'], service['service_identity'], service['root_pid'], process['start_ticks'])
                  for service in snapshot['services'] for process in service['processes'] if process['pid'] == service['root_pid'])


def latest_snapshot(path):
    with path.open('rb') as stream:
        stream.seek(0, os.SEEK_END)
        size = stream.tell()
        stream.seek(max(0, size-1024*1024))
        if size > 1024*1024:
            stream.readline()
        lines = stream.read().splitlines(keepends=True)
    complete = [line for line in lines if line.endswith(b'\n')]
    if not complete:
        raise ValueError('no complete remote FD sample')
    return json.loads(complete[-1])


def fd_pressure(processes):
    warnings, stops = [], []
    for process in processes:
        if process.get('sample_errors') or process.get('open_fds') is None:
            continue
        soft = limit_value(process.get('nofile_soft'))
        if soft == -1:
            continue
        ratio = process['open_fds']/soft
        if ratio >= 0.70:
            warnings.append({'pid': process['pid'], 'start_ticks': process.get('start_ticks'), 'fd_ratio': ratio})
        if ratio >= 0.85:
            stops.append(process['pid'])
    return warnings, stops


def main():
    parser = argparse.ArgumentParser(description='Explicit-only read-only server FD collector; run on the target host')
    parser.add_argument('--server-identity', required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--interval', type=float, default=5)
    parser.add_argument('--once', action='store_true')
    for source in ('process', 'pid-file', 'container'):
        parser.add_argument('--'+source, action='append', default=[], metavar='ROLE=TARGET')
    args = parser.parse_args()
    if os.environ.get('LINJIAN_PERF_ENABLED') != '1':
        parser.error('set LINJIAN_PERF_ENABLED=1 explicitly')
    if not math.isfinite(args.interval) or args.interval < 0.1 or args.interval > 30:
        parser.error('interval must be between 0.1 and 30 seconds')
    sources = []
    for source in ('process', 'pid-file', 'container'):
        for entry in getattr(args, source.replace('-', '_')):
            role, separator, value = entry.partition('=')
            if not separator or not re.fullmatch('[a-z][a-z0-9_-]*', role) or not value or value.startswith('-'):
                parser.error('expected ROLE=TARGET without option-like targets')
            sources.append((role, source, value))
    if not REQUIRED_ROLES <= {role for role, _source, _value in sources}:
        parser.error('declare api, proxy and database service roots explicitly')
    args.output.mkdir(parents=True, mode=0o700, exist_ok=False)
    stop = threading.Event()
    for signum in (signal.SIGINT, signal.SIGTERM):
        signal.signal(signum, lambda _signum, _frame: stop.set())
    with open(os.open(args.output/'observations.ndjson', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as stream:
        pinned = {}
        while not stop.is_set():
            sample = collect_snapshot(args.server_identity, sources)
            for service in sample['services']:
                identity = service['service_identity']
                if identity.startswith('process:') and service.get('processes'):
                    root = next((process for process in service['processes'] if process['pid'] == service.get('root_pid')), {})
                    ticks = root.get('start_ticks')
                    if identity in pinned and ticks is not None and pinned[identity] != ticks:
                        service['sample_errors'].append('static PID was reused; update the declared service root')
                    if ticks is not None:
                        pinned.setdefault(identity, ticks)
            temporary = args.output/'snapshot.tmp'
            with open(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as output:
                json.dump(sample, output, indent=2)
                output.write('\n')
            temporary.replace(args.output/'snapshot.json')
            stream.write(json.dumps(sample)+'\n')
            stream.flush()
            if args.once:
                try:
                    validate_snapshot(sample, args.server_identity, 1)
                except ValueError:
                    return 1
                return 0
            stop.wait(args.interval)


if __name__ == '__main__':
    raise SystemExit(main())
