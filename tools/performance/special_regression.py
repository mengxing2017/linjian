#!/usr/bin/env python3
import argparse
import datetime
import json
import os
from pathlib import Path
import re
import subprocess
from urllib.parse import urlsplit

from assess import digest

ROOT = Path(__file__).resolve().parents[2]
CASES = {
    'source_transaction_regression': ('--test', 'forum_database', 'forum_migration_auth_and_outbox'),
    'member_revoked_executing': ('--test', 'forum_database', 'write_locking::school_sharing::identity_revocations_wait_for_content_then_reject_old_sessions'),
    'school_disabled': ('--test', 'forum_database', 'write_locking::school_sharing::school_disable_waits_for_content_guard_then_rejects_new_writes'),
    'member_revoked_queued': ('--lib', None, 'http::admission::bounded_tests::queued_request_rechecks_authorization_when_it_starts'),
    'session_expired': ('--test', 'forum_database', 'persistent_sessions_tests::lifecycle::persistent_sessions_enforce_idle_absolute_expiry_logout_bans_and_http_boundaries'),
    'session_refresh': ('--test', 'forum_database', 'persistent_sessions_tests::lifecycle::persistent_sessions_rotate_atomically_recover_and_revoke_every_generation'),
}


def validate_environment(environment):
    parsed = urlsplit(environment.get('LINJIAN_TEST_DATABASE_URL', ''))
    name = parsed.path.removeprefix('/')
    if (environment.get('LINJIAN_PERF_ENABLED') != '1' or parsed.scheme not in ('postgres', 'postgresql')
            or not re.fullmatch('linjian_perf_[a-zA-Z0-9_]+', name)
            or environment.get('LINJIAN_PERF_CONFIRM_TARGET') != name):
        raise ValueError('explicit confirmed linjian_perf_* test URL and performance opt-in required; no fallback')


def command_for(case):
    kind, target, name = CASES[case]
    command = ['devbox', 'run', '--', 'cargo', 'test', '--locked', '--manifest-path', 'backend/Cargo.toml', kind]
    if target:
        command.append(target)
    command.extend([name, '--'])
    if kind == '--test':
        command.append('--ignored')
    return [*command, '--exact', '--nocapture', '--test-threads=1']


def result_passed(code, text):
    return code == 0 and bool(re.search(r'test result: ok\. 1 passed; 0 failed; 0 ignored;', text))


def main():
    parser = argparse.ArgumentParser(description='Explicit isolated pre-load regression; never proves live-load special cases')
    parser.add_argument('--case', required=True, choices=CASES)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    validate_environment(os.environ)
    args.output.mkdir(mode=0o700, parents=False, exist_ok=False)
    started = datetime.datetime.now(datetime.timezone.utc).isoformat()
    log = args.output/'test.log'
    with open(os.open(log, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as stream:
        result = subprocess.run(command_for(args.case), cwd=ROOT, stdout=stream, stderr=subprocess.STDOUT, check=False)
    status = 'PASS' if result_passed(result.returncode, log.read_text()) else 'FAIL'
    value = {'schema_version': 1, 'case': args.case, 'status': status, 'started_at': started,
             'finished_at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
             'log_sha256': digest(log), 'capacity_verdict': 'NOT_VERIFIED',
             'boundary': 'deterministic isolated regression only; live-load timing, external source binding, fault recovery and cache evidence still require separate runs'}
    with open(os.open(args.output/'result.json', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as stream:
        json.dump(value, stream, indent=2)
        stream.write('\n')
    return 0 if status == 'PASS' else 1


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (OSError, ValueError, KeyError) as error:
        raise SystemExit(f'special regression stopped: {type(error).__name__}: {error}') from error
