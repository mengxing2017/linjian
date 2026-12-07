#!/usr/bin/env python3
import argparse
import hashlib
import json
import os
from pathlib import Path
import uuid
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


def mappings():
    identity = "{{jsonPath request.body '$.data.id'}}"
    capability = {'source_id': '00000000-0000-0000-0000-000000000003', 'signature_versions': [2],
                  'schema_versions': [2], 'paths': {'events': '/api/v2/source-events'},
                  'routes': [{'route_id': 'fixture-route', 'available': True}]}
    result = []
    for resource in ('source-authentications', 'source-route-checks'):
        result.append({'name': resource, 'request': {'method': 'POST', 'urlPath': '/api/v2/'+resource},
                       'response': {'status': 200, 'headers': {'Content-Type': 'application/vnd.api+json'},
                                    'jsonBody': {'data': {'type': resource, 'id': identity, 'attributes': capability}},
                                    'transformers': ['response-template']}})
    for method in ('POST', 'GET'):
        event = identity if method == 'POST' else '{{request.headers.x-request-id}}'
        result.append({'name': 'receipt-'+method, 'request': {'method': method,
                       'urlPathPattern': '/api/v2/source-events' if method == 'POST' else '/api/v2/source-receipts/[a-fA-F0-9-]+'},
                       'response': {'status': 202 if method == 'POST' else 200,
                                    'headers': {'Content-Type': 'application/vnd.api+json'},
                                    'jsonBody': {'data': {'type': 'source-receipts', 'id': event,
                                                'attributes': {'event_id': event, 'status': 'received',
                                                               'received_at': '{{now format="yyyy-MM-dd\'T\'HH:mm:ssXXX"}}'}}},
                                    'transformers': ['response-template']}})
    return result


def fault_mapping(kind, identifier):
    response = {'status': 500, 'headers': {'Content-Type': 'application/vnd.api+json'},
                'jsonBody': {'errors': [{'code': 'temporarily_unavailable'}]}}
    if kind == 'timeout':
        response['fixedDelayMilliseconds'] = 15000
    elif kind == 'disconnect':
        response = {'fault': 'EMPTY_RESPONSE'}
    elif kind != '500':
        raise ValueError('unknown mock fault')
    return {'id': str(uuid.UUID(identifier)), 'name': 'linjian-p06-'+kind, 'priority': 1,
            'request': {'method': 'POST', 'urlPath': '/api/v2/source-events'}, 'response': response}


def mock_request(base, method, path, value=None):
    parsed = urlsplit(base)
    if (parsed.scheme != 'http' or parsed.hostname not in ('127.0.0.1', '::1') or parsed.path
            or parsed.query or parsed.fragment or parsed.username or parsed.password):
        raise ValueError('mock admin must be an explicit loopback HTTP origin')
    opener = build_opener(ProxyHandler({}), NoRedirect())
    raw = None if value is None else json.dumps(value).encode()
    with opener.open(Request(base+path, data=raw, method=method, headers={'Content-Type': 'application/json'}), timeout=10) as response:
        data = response.read(16*1024*1024+1)
        if len(data) > 16*1024*1024:
            raise ValueError('mock journal too large; partition export before retry')
        return json.loads(data) if data else {}


def journal(value):
    result = []
    for entry in value['requests']:
        request = entry['request']
        if not request['url'].startswith('/api/v2/source-events'):
            continue
        body = request.get('body', '')
        event = json.loads(body)['data']
        result.append({'event_id': event['id'], 'body_sha256': hashlib.sha256(body.encode()).hexdigest(),
                       'logged_at': request.get('loggedDate'), 'matched': entry.get('wasMatched'),
                       'status': entry.get('responseDefinition', {}).get('status'),
                       'fault': entry.get('responseDefinition', {}).get('fault')})
    return {'schema_version': 1, 'events': result,
            'boundary': 'mock does not validate HMAC or persist an independent business effect; not a real receiver certification'}


def main():
    parser = argparse.ArgumentParser(description='Manual dedicated WireMock fixture/fault adapter; no business load')
    parser.add_argument('action', choices=('mappings', 'inject', 'recover', 'journal'))
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--mock-admin')
    parser.add_argument('--fault', choices=('500', 'timeout', 'disconnect'))
    parser.add_argument('--fault-id')
    args = parser.parse_args()
    if os.environ.get('LINJIAN_PERF_ENABLED') != '1':
        parser.error('explicit LINJIAN_PERF_ENABLED=1 required')
    if args.output.exists():
        parser.error('output already exists; preserve the previous evidence')
    with open(os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as stream:
        json.dump({'action': args.action, 'fault_id': args.fault_id, 'status': 'started; completion not yet confirmed'}, stream)
        stream.write('\n')
    if args.action == 'mappings':
        result = {'mappings': mappings()}
    elif args.action == 'journal':
        result = journal(mock_request(args.mock_admin or '', 'GET', '/__admin/requests'))
    else:
        if not args.fault_id:
            parser.error('--fault-id required; recovery removes only this mapping')
        identifier = str(uuid.UUID(args.fault_id))
        if args.action == 'inject':
            if not args.fault:
                parser.error('--fault required')
            rule = fault_mapping(args.fault, identifier)
            mock_request(args.mock_admin or '', 'POST', '/__admin/mappings', rule)
        else:
            mock_request(args.mock_admin or '', 'DELETE', '/__admin/mappings/'+identifier)
        result = {'action': args.action, 'fault_id': identifier, 'fault': args.fault}
    from datetime import datetime, timezone
    result['recorded_at'] = datetime.now(timezone.utc).isoformat()
    with args.output.open('w') as stream:
        json.dump(result, stream, indent=2)
        stream.write('\n')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise SystemExit(f'source mock operation stopped: {type(error).__name__}: {error}') from error
