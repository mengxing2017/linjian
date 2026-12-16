import http from 'k6/http'
import exec from 'k6/execution'
import { sleep } from 'k6'
import { SharedArray } from 'k6/data'
import { Counter, Rate, Trend } from 'k6/metrics'
import crypto from 'k6/crypto'
import { chooseOperation, contentFor, requestFor, validDocument } from '../model.mjs'

const config = JSON.parse(open(__ENV.LINJIAN_PERF_RUN_CONFIG))
const users = new SharedArray('miniapp-users', () => JSON.parse(open(config.credentials_file)).users)
const samples = new SharedArray('school-samples', () => Object.entries(JSON.parse(open(config.target_file)).samples).map(([school, sample]) => ({ school, ...sample })))
let ownSample
const attempts = new Counter('business_attempts')
const successes = new Counter('business_completed')
const successRate = new Rate('business_success')
const endToEnd = new Trend('business_e2e_ms', true)
const successfulEndToEnd = new Trend('business_success_e2e_ms', true)
const seenUsers = new Counter('user_seen')
const statuses = new Counter('response_status')
const burstDispatch = new Trend('burst_dispatch_ms', true)
const burstCompletion = new Trend('burst_completion_ms', true)
let credential
const seenPhases = new Set()
let refreshFailed = false

export const options = {
  scenarios: config.scenarios,
  thresholds: config.thresholds,
  summaryTrendStats: ['count', 'min', 'avg', 'med', 'p(95)', 'p(99)', 'max'],
  systemTags: ['status', 'method', 'name', 'scenario', 'error_code'],
  maxRedirects: 0,
  discardResponseBodies: false,
  setupTimeout: '60s',
  teardownTimeout: '30s',
}

export function setup() {
  return { epoch: Date.now() + config.barrier_seconds * 1000 }
}

function session(user) {
  if (!credential) credential = { ...user }
  if (!refreshFailed && Date.now() > Date.parse(credential.access_expires_at) - 15 * 60 * 1000) {
    const response = http.post(`${config.base_url}/api/v1/auth/miniapp/refresh`, JSON.stringify({ data: { type: 'sessions', attributes: {
      refresh_token: credential.refresh_token, request_key: requestKey(),
    } } }), { headers: { 'Content-Type': 'application/vnd.api+json', Accept: 'application/vnd.api+json' },
      tags: { name: 'miniapp-session-refresh', phase: 'session' }, timeout: '15s', redirects: 0 })
    let attributes
    try { attributes = response.json().data.attributes } catch { attributes = null }
    if (response.status !== 200 || !attributes || !attributes.access_token || !attributes.refresh_token) {
      refreshFailed = true
      exec.test.abort('miniapp session refresh failed; result invalid, no automatic retry')
    } else {
      credential = { ...credential, token: attributes.access_token, refresh_token: attributes.refresh_token, access_expires_at: attributes.access_expires_at }
    }
  }
  return credential.token
}

function perform(kind, data) {
  const slot = exec.vu.idInTest - 1
  const user = users[slot]
  if (!user) exec.test.abort('insufficient distinct users')
  const scenario = config.scenario_meta[exec.scenario.name]
  const sequence = (exec.vu.idInTest * 37 + exec.vu.iterationInScenario * 17 + config.seed) >>> 0
  const operation = chooseOperation(kind, sequence, config.variant)
  const marker = `linjian-perf:${config.run_id}:${exec.scenario.name}:${exec.vu.idInTest}:${exec.vu.iterationInScenario}`
  const content = kind === 'write' ? contentFor(marker, operation, sequence) : undefined
  if (!ownSample) {
    for (let index = 0; index < samples.length; index++) {
      if (samples[index].school === user.school_id) {
        ownSample = samples[index]
        break
      }
    }
  }
  let sample = ownSample
  if (config.hotspot) sample = { ...sample, post_ids: sample.post_ids.slice(0, 1) }
  const request = requestFor(operation, user, sample, sequence, content, config.variant)
  const token = session(user)
  let barrier
  let phase = Date.now() - exec.scenario.startTime >= scenario.plateau_start_ms ? 'plateau' : 'ramp'
  if (config.scenarios[exec.scenario.name].stages && Date.now() - exec.scenario.startTime >= scenario.plateau_start_ms + scenario.plateau_seconds * 1000) phase = 'overload'
  if (config.burst) {
    barrier = data.epoch + exec.vu.iterationInScenario * config.wave_seconds * 1000
    if (Date.now() < barrier) sleep((barrier - Date.now()) / 1000)
    phase = `wave-${exec.vu.iterationInScenario + 1}`
  }
  const tags = { operation, kind, phase }
  const userWindow = `${phase}/${Math.floor(Date.now() / 60000)}`
  if (!seenPhases.has(userWindow)) {
    seenUsers.add(1, { user_slot: String(slot), kind, phase })
    seenPhases.add(userWindow)
  }
  const started = Date.now()
  tags.start_minute = new Date(started).toISOString().slice(0, 16)
  if (barrier !== undefined) burstDispatch.add(Math.max(0, started - barrier), tags)
  attempts.add(1, tags)
  const response = http.request(request.method, `${config.base_url}${request.path}`, request.body, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.api+json', 'Content-Type': 'application/vnd.api+json' },
    tags: { ...tags, name: operation }, timeout: '15s', redirects: 0,
  })
  const finished = Date.now()
  let document
  try { document = response.json() } catch { document = null }
  const ok = validDocument(request, response.status, document)
    && (kind !== 'write' || document.data.attributes.content === content)
  endToEnd.add(finished - started, tags)
  if (ok) successfulEndToEnd.add(finished - started, tags)
  if (barrier !== undefined) burstCompletion.add(finished - barrier, tags)
  successRate.add(ok, tags)
  statuses.add(1, { ...tags, status: String(response.status) })
  if (ok) successes.add(1, { ...tags, completed_in_plateau: String(finished - exec.scenario.startTime >= scenario.plateau_start_ms
    && finished - exec.scenario.startTime < scenario.plateau_start_ms + scenario.plateau_seconds * 1000) })
  if (kind === 'write') console.log(`LINJIAN_LEDGER ${JSON.stringify({ marker, kind: operation,
    actor: user.account_id, school: user.school_id, post: request.post, digest: crypto.sha256(content, 'hex'),
    id: document && document.data && !Array.isArray(document.data) ? document.data.id : null,
    ok, status: response.status })}`)
}

function requestKey() {
  const hex = Array.from(new Uint8Array(crypto.randomBytes(16)), byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`
}

export function read(data) { perform('read', data) }
export function write(data) { perform('write', data) }

export function handleSummary(summary) {
  return { [config.summary_file]: JSON.stringify(summary, null, 2) }
}
