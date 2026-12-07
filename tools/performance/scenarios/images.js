import http from 'k6/http'
import exec from 'k6/execution'
import { sleep } from 'k6'
import { SharedArray } from 'k6/data'
import { Counter, Rate, Trend } from 'k6/metrics'
import crypto from 'k6/crypto'

const config = JSON.parse(open(__ENV.LINJIAN_PERF_RUN_CONFIG))
const users = new SharedArray('image-users', () => JSON.parse(open(config.credentials_file)).users)
const image = open(config.image_file, 'b')
const inputDigest = crypto.sha256(image, 'hex')
const attempts = new Counter('business_attempts')
const completed = new Counter('business_completed')
const success = new Rate('business_success')
const latency = new Trend('business_e2e_ms', true)
const successfulLatency = new Trend('business_success_e2e_ms', true)
const seen = new Counter('user_seen')
const statuses = new Counter('response_status')
const dispatch = new Trend('burst_dispatch_ms', true)
const completion = new Trend('burst_completion_ms', true)
const uploaded = new Rate('image_upload_success')
const uploadAttempts = new Counter('image_upload_attempts')
const uploadLatency = new Trend('image_upload_ms', true)
const retried = new Rate('image_retry_success')
const leased = new Rate('image_lease_success')
const downloaded = new Rate('image_download_success')

export const options = { scenarios: config.scenarios, thresholds: config.thresholds,
  summaryTrendStats: ['count', 'min', 'avg', 'med', 'p(95)', 'p(99)', 'max'],
  systemTags: ['status', 'method', 'name', 'scenario', 'error_code'], maxRedirects: 0 }

export function setup() { return { epoch: Date.now() + config.barrier_seconds * 1000 } }

function key() {
  const hex = Array.from(new Uint8Array(crypto.randomBytes(16)), byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`
}

function document(response) { try { return response.json().data } catch { return null } }

export function write(data) {
  const slot = exec.vu.idInTest - 1
  const user = users[slot]
  if (!user) exec.test.abort('insufficient distinct image users')
  const phase = `wave-${exec.vu.iterationInScenario + 1}`
  const tags = { kind: 'write', operation: 'post', phase }
  const prefix = `${config.base_url}/api/v1/schools/${user.school_id}`
  const marker = `linjian-perf:${config.run_id}:write:${exec.vu.idInTest}:${exec.vu.iterationInScenario}`
  const content = `${marker}\n100并发图片上传与发帖验证`
  const headers = { Authorization: `Bearer ${user.token}`, Accept: 'application/vnd.api+json', 'Content-Type': 'application/octet-stream' }
  const barrier = data.epoch + exec.vu.iterationInScenario * config.wave_seconds * 1000
  if (Date.now() < barrier) sleep((barrier - Date.now()) / 1000)
  const started = Date.now()
  tags.start_minute = new Date(started).toISOString().slice(0, 16)
  dispatch.add(Math.max(0, started - barrier), tags)
  seen.add(1, { ...tags, user_slot: String(slot) })
  attempts.add(1, tags)
  const uploads = []
  let ok = true
  let lastStatus = 0
  for (let index = 0; index < config.image_count; index++) {
    const uploadKey = key()
    const url = `${prefix}/media?purpose=post_image&key=${uploadKey}`
    const before = Date.now()
    uploadAttempts.add(1, tags)
    const response = http.post(url, image, { headers, tags: { ...tags, name: 'image-upload' }, timeout: '30s' })
    const resource = document(response)
    const valid = response.status === 200 && resource?.type === 'media' && resource?.id
      && resource.attributes.purpose === 'post_image' && resource.attributes.mime_type === 'image/jpeg'
      && resource.attributes.size_bytes > 0 && resource.attributes.size_bytes <= 1024 * 1024
    uploaded.add(Boolean(valid), tags)
    uploadLatency.add(Date.now() - before, tags)
    statuses.add(1, { ...tags, operation: 'image-upload', status: String(response.status) })
    uploads.push({ key: uploadKey, id: valid ? resource.id : null, input_digest: inputDigest, ok: Boolean(valid) })
    lastStatus = response.status
    if (!valid) { ok = false; break }
    const retry = http.post(url, image, { headers, tags: { ...tags, name: 'image-idempotency' }, timeout: '30s' })
    const retryOk = retry.status === 200 && document(retry)?.id === resource.id
    retried.add(retryOk, tags)
    statuses.add(1, { ...tags, operation: 'image-idempotency', status: String(retry.status) })
    ok = ok && retryOk
    lastStatus = retry.status
    if (!ok) break
    const download = http.get(`${prefix}/media/${resource.id}`, { headers, responseType: 'binary', tags: { ...tags, name: 'image-download' }, timeout: '30s' })
    const downloadOk = download.status === 200 && download.body.byteLength === resource.attributes.size_bytes
    downloaded.add(downloadOk, tags)
    statuses.add(1, { ...tags, operation: 'image-download', status: String(download.status) })
    uploads[uploads.length - 1].output_digest = downloadOk ? crypto.sha256(download.body, 'hex') : null
    ok = ok && downloadOk
    lastStatus = download.status
    if (!ok) break
  }
  const assetIds = uploads.filter(upload => upload.ok).map(upload => upload.id)
  let post
  if (ok) {
    headers['Content-Type'] = 'application/vnd.api+json'
    const lease = http.put(`${prefix}/media-draft-leases/${key()}`, JSON.stringify({ data: { type: 'media-draft-leases', attributes: { asset_ids: assetIds } } }),
      { headers, tags: { ...tags, name: 'image-lease' }, timeout: '30s' })
    const leaseOk = lease.status === 200 && document(lease)?.type === 'media-draft-leases'
    leased.add(leaseOk, tags)
    statuses.add(1, { ...tags, operation: 'image-lease', status: String(lease.status) })
    ok = ok && leaseOk
    lastStatus = lease.status
  }
  if (ok) {
    const response = http.post(`${prefix}/posts`, JSON.stringify({ data: { type: 'posts', attributes: {
      title: '性能测试图片发帖', content, image_asset_ids: assetIds, tags: [] } } }),
    { headers, tags: { ...tags, name: 'image-post' }, timeout: '30s' })
    post = document(response)
    ok = response.status === 200 && post?.type === 'posts' && post.attributes.content === content
      && post.attributes.author_id === user.account_id && post.attributes.school_id === user.school_id
    lastStatus = response.status
    statuses.add(1, { ...tags, operation: 'image-post', status: String(response.status) })
  }
  const finished = Date.now()
  latency.add(finished - started, tags)
  if (ok) successfulLatency.add(finished - started, tags)
  completion.add(finished - barrier, tags)
  success.add(Boolean(ok), tags)
  statuses.add(1, { ...tags, status: String(lastStatus) })
  if (ok) completed.add(1, { ...tags, completed_in_plateau: 'true' })
  console.log(`LINJIAN_LEDGER ${JSON.stringify({ marker, kind: 'post', actor: user.account_id, school: user.school_id,
    digest: crypto.sha256(content, 'hex'), id: post?.id || null, ok: Boolean(ok), status: lastStatus, uploads })}`)
}

export function handleSummary(summary) { return { [config.summary_file]: JSON.stringify(summary, null, 2) } }
