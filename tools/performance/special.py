#!/usr/bin/env python3
import argparse
import json
import os
from pathlib import Path

from resource_probe import timestamp


def source_check(before, after, case):
    if any(not before[key] or before[key] != after[key] for key in ('fixture_id', 'post_id', 'school_id')):
        raise ValueError('source snapshots refer to different posts or schools')
    if timestamp(after['sampled_at']) <= timestamp(before['sampled_at']):
        raise ValueError('source snapshots reordered')
    previous = {row['event_id']: row for row in before['events']}
    current = {row['event_id']: row for row in after['events']}
    if len(previous) != len(before['events']) or len(current) != len(after['events']) or not previous.keys() <= current.keys():
        raise ValueError('source events duplicated or lost')
    added = current.keys()-previous.keys()
    if case == 'positive':
        passed = (before['bindings'] > 0 and after['bindings'] > 0 and bool(added)
                  and all(current[key]['snapshot_id'] == after['snapshot_id'] for key in added))
    elif case in ('negative', 'rollback'):
        passed = not added
        if case == 'rollback':
            passed = passed and all(before[key] == after[key] for key in ('revision', 'content_revision', 'snapshot_id'))
    elif case == 'fault':
        passed = (after['bindings'] > 0 and bool(current)
                  and any(row['attempts'] > 0 and row['state'] in ('retry_wait', 'blocked') for row in current.values()))
    elif case == 'recovery':
        pending = {key for key, row in previous.items() if row['state'] not in ('accepted', 'cancelled')}
        passed = bool(pending) and all(current[key]['state'] == 'accepted' and current[key]['receipt_status'] == 'received'
                                      and current[key]['receipt_id'] and current[key]['body_sha256'] for key in pending)
    else:
        raise ValueError('unknown source check')
    return {'schema_version': 1, 'case': case, 'status': 'PASS' if passed else 'FAIL',
            'new_event_ids': sorted(added), 'observed_events': len(current),
            'source_atomicity': 'REVIEW_REQUIRED', 'source_recovery': 'REVIEW_REQUIRED',
            'capacity_verdict': 'NOT_VERIFIED',
            'boundary': 'snapshot checks only; rollback injection, receipt identity, duplicate delivery and fault timing require raw evidence review'}


def main():
    parser = argparse.ArgumentParser(description='Offline source snapshot assertions; not a fault injector or capacity certificate')
    parser.add_argument('--before', required=True, type=Path)
    parser.add_argument('--after', required=True, type=Path)
    parser.add_argument('--case', required=True, choices=('positive', 'negative', 'rollback', 'fault', 'recovery'))
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    result = source_check(json.loads(args.before.read_text()), json.loads(args.after.read_text()), args.case)
    from assess import digest
    result['artifacts'] = {str(path): digest(path) for path in (args.before, args.after)}
    with open(os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as stream:
        json.dump(result, stream, indent=2)
        stream.write('\n')
    return 0 if result['status'] == 'PASS' else 1


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (OSError, KeyError, ValueError, TypeError) as error:
        raise SystemExit(f'source evidence invalid: {type(error).__name__}: {error}') from error
