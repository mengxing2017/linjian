import datetime
import json
import os
from pathlib import Path
import signal
import subprocess
import time


def process_tree(root):
    if root is None:
        return []
    parents = {root}
    found = []
    rows = subprocess.check_output(['ps', '-eo', 'pid=,ppid=,rss=,pcpu=,comm='], text=True).splitlines()
    pending = [row.split(None, 4) for row in rows]
    while True:
        children = [row for row in pending if int(row[0]) in parents or int(row[1]) in parents]
        if not children:
            break
        for row in children:
            pending.remove(row)
            parents.add(int(row[0]))
            process = {'pid': int(row[0]), 'parent': int(row[1]), 'rss_kib': int(row[2]), 'cpu_percent_lifetime': float(row[3]), 'command': row[4]}
            try:
                process['open_fds'] = len(list(Path('/proc', row[0], 'fd').iterdir()))
                limit = next(line for line in Path('/proc', row[0], 'limits').read_text().splitlines() if line.startswith('Max open files'))
                process['nofile_soft'] = limit.split()[-3]
                process['nofile_hard'] = limit.split()[-2]
            except (OSError, StopIteration):
                process['open_fds'] = None
            found.append(process)
    return found


def observe(stop, output, generator_pid, server_pid, database_command, environment):
    stop_requested_at = None
    with output.open('w') as stream:
        while not stop.is_set():
            row = {'time': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'generator': process_tree(generator_pid),
                   'server': process_tree(server_pid), 'cpu_scope': 'local host; not a remote target',
                   'host': {name: Path('/proc', name).read_text() for name in ('stat', 'meminfo', 'loadavg', 'diskstats')},
                   'cgroup': {name: Path('/sys/fs/cgroup', name).read_text() for name in ('cpu.max', 'memory.max', 'memory.events') if Path('/sys/fs/cgroup', name).exists()}}
            try:
                result = subprocess.run(database_command, env=environment, text=True, capture_output=True, timeout=4, check=True)
                row['database'] = json.loads(result.stdout)
            except (OSError, ValueError, subprocess.SubprocessError) as error:
                row['database_sample_error'] = type(error).__name__
            available = next((int(line.split()[1]) for line in row['host']['meminfo'].splitlines() if line.startswith('MemAvailable:')), 0)
            generator_rss = sum(process['rss_kib'] for process in row['generator'])
            if available < 1024*1024 or generator_rss > 4*1024*1024:
                row['safety_stop'] = 'local available RAM below 1GiB or generator RSS above 4GiB; INVALID RUN'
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
