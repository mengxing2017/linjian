from array import array
from collections import defaultdict
import datetime
import gzip
import json
import math


def extract_ledger(console, output):
    count = 0
    with output.open('w') as stream:
        if not console.exists():
            return 0
        with console.open() as source:
            for line in source:
                try:
                    envelope = json.loads(line)
                    if isinstance(envelope, dict):
                        line = envelope.get('msg', '')
                except json.JSONDecodeError:
                    pass
                if 'LINJIAN_LEDGER ' not in line:
                    continue
                raw = line.split('LINJIAN_LEDGER ', 1)[1].strip()
                row, _end = json.JSONDecoder().raw_decode(raw)
                stream.write(json.dumps(row)+'\n')
                count += 1
    return count


def percentile(samples, fraction):
    if not samples:
        return None
    position = (len(samples)-1)*fraction
    lower = math.floor(position)
    upper = math.ceil(position)
    return samples[lower]*(upper-position)+samples[upper]*(position-lower) if upper != lower else samples[lower]


def aggregate(output, config):
    groups = defaultdict(lambda: {'attempts': 0, 'completed': 0, 'latency': array('d'), 'success_latency': array('d'), 'statuses': defaultdict(int)})
    completion_windows = defaultdict(lambda: {'finished': 0, 'successful': 0})
    cohort_complete = True
    users = defaultdict(set)
    minute_users = defaultdict(set)
    completions_in_plateau = defaultdict(int)
    inflight_events = []
    image_events = []
    vu_min, vu_max = None, 0
    metrics_complete = True
    dropped_iterations = 0
    source = output/'metrics.json.gz'
    if not source.exists():
        raise ValueError('k6 did not produce metrics; inspect k6.log')
    with gzip.open(source, 'rt') as stream:
        while True:
            try:
                line = next(stream)
                row = json.loads(line)
            except StopIteration:
                break
            except (EOFError, json.JSONDecodeError):
                metrics_complete = False
                break
            if row.get('type') != 'Point':
                continue
            metric, data = row['metric'], row['data']
            tags, value = data.get('tags') or {}, data['value']
            if metric == 'dropped_iterations':
                dropped_iterations += value
            if tags.get('kind') and metric in ('business_attempts', 'business_e2e_ms'):
                stamp = datetime.datetime.fromisoformat(data['time'].replace('Z', '+00:00')).timestamp()
                inflight_events.append((stamp, 1 if metric == 'business_attempts' else -1))
            if metric in ('image_upload_attempts', 'image_upload_ms'):
                stamp = datetime.datetime.fromisoformat(data['time'].replace('Z', '+00:00')).timestamp()
                image_events.append((stamp, 1 if metric == 'image_upload_attempts' else -1, tags['phase']))
            if metric == 'vus':
                vu_min = value if vu_min is None else min(vu_min, value)
                vu_max = max(vu_max, value)
            if metric == 'user_seen':
                users[f'{tags["kind"]}/{tags["phase"]}'].add(tags['user_slot'])
                minute = datetime.datetime.fromisoformat(data['time'].replace('Z', '+00:00')).strftime('%Y-%m-%dT%H:%M')
                minute_users[f'{tags["kind"]}/{tags["phase"]}/{minute}'].add(tags['user_slot'])
            if metric == 'business_completed' and tags.get('completed_in_plateau') == 'true':
                completions_in_plateau[tags['kind']] += value
            if metric not in ('business_attempts', 'business_completed', 'business_e2e_ms', 'business_success_e2e_ms', 'response_status'):
                continue
            stamp = datetime.datetime.fromisoformat(data['time'].replace('Z', '+00:00')).astimezone(datetime.timezone.utc)
            minute = stamp.strftime('%Y-%m-%dT%H:%M')
            completion_key = f'{tags["kind"]}/{tags["phase"]}/{tags["operation"]}/{minute}'
            if metric == 'business_e2e_ms':
                completion_windows[completion_key]['finished'] += 1
            elif metric == 'business_completed':
                completion_windows[completion_key]['successful'] += value
            cohort = tags.get('start_minute')
            if cohort is None:
                cohort_complete = False
            elif datetime.datetime.fromisoformat(cohort).strftime('%Y-%m-%dT%H:%M') != cohort:
                raise ValueError('invalid start_minute cohort')
            for window in ('all', cohort) if cohort else ('all',):
                key = f'{tags["kind"]}/{tags["phase"]}/{tags["operation"]}/{window}'
                group = groups[key]
                if metric == 'business_attempts':
                    group['attempts'] += value
                elif metric == 'business_completed':
                    group['completed'] += value
                elif metric == 'business_e2e_ms':
                    group['latency'].append(value)
                elif metric == 'business_success_e2e_ms':
                    group['success_latency'].append(value)
                else:
                    group['statuses'][tags['status']] += value
    result = {}
    for key, group in sorted(groups.items()):
        samples = sorted(group.pop('latency'))
        successful = sorted(group.pop('success_latency'))
        count = len(samples)
        duration = config['scenario_meta'][key.split('/')[0]]['plateau_seconds']
        if group['completed'] > group['attempts']:
            metrics_complete = False
        group.update({'latency_samples': count, 'p50_ms': percentile(samples, 0.5), 'p95_ms': percentile(samples, 0.95),
                      'p99_ms': percentile(samples, 0.99), 'max_ms': max(samples) if count else None,
                      'unfinished': max(0, group['attempts'] - count),
                      'success_latency_samples': len(successful),
                      'success_p95_ms': percentile(successful, 0.95), 'success_p99_ms': percentile(successful, 0.99),
                      'success_rate': group['completed']/group['attempts'] if group['attempts'] else None,
                      'successful_plateau_cohort_per_second': group['completed']/duration if '/plateau/' in key and key.endswith('/all') else None})
        result[key] = group
    outstanding, peak = 0, 0
    for _stamp, delta in sorted(inflight_events, key=lambda event: (event[0], -event[1])):
        outstanding += delta
        peak = max(peak, outstanding)
    image_outstanding, image_peak = 0, 0
    image_phase_outstanding, image_phase_peak = defaultdict(int), defaultdict(int)
    for _stamp, delta, phase in sorted(image_events, key=lambda event: (event[0], -event[1])):
        image_outstanding += delta
        image_peak = max(image_peak, image_outstanding)
        image_phase_outstanding[phase] += delta
        image_phase_peak[phase] = max(image_phase_peak[phase], image_phase_outstanding[phase])
    (output/'aggregate.json').write_text(json.dumps({'groups': result, 'distinct_users_by_phase': {key: len(value) for key, value in users.items()},
        'distinct_users_by_minute': {key: len(value) for key, value in minute_users.items()},
        'minute_cohorts_complete': cohort_complete,
        'dropped_iterations': dropped_iterations,
        'completion_windows': dict(completion_windows),
        'window_semantics': 'groups use request start cohorts; completion_windows use completion timestamps and are not success-rate denominators',
        'sampled_vus_min': vu_min, 'sampled_vus_max': vu_max, 'metrics_stream_complete': metrics_complete,
        'client_inflight_peak': peak, 'client_requests_without_completion_metric': outstanding,
        'inflight_scope': 'business workflows, not individual HTTP subrequests',
        'image_upload_inflight_peak': image_peak, 'image_uploads_without_completion_metric': image_outstanding,
        'image_upload_inflight_peak_by_phase': dict(image_phase_peak),
        'actual_plateau_success_per_second': {kind: count/config['scenario_meta'][kind]['plateau_seconds'] for kind, count in completions_in_plateau.items()},
        'capacity_verdict': 'NOT_VERIFIED'}, indent=2)+'\n')
    return result
