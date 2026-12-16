import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { chooseOperation, contentFor, requestFor, validDocument, utf8Size } from './model.mjs'

const school = '40000000-0000-0000-0000-000000000001'
const post = '40000000-0000-0000-0000-000000000002'
const user = { school_id: school, account_id: '40000000-0000-0000-0000-000000000003' }
const sample = { post_ids: [post], max_page: 2 }
const fixture = name => JSON.parse(fs.readFileSync(new URL(`../../api-contract/fixtures/${name}.json`, import.meta.url)))

test('weights match the plan without sleeps or media requests', () => {
  const counts = {}
  for (let sequence = 0; sequence < 100; sequence++) {
    const operation = chooseOperation('read', sequence)
    counts[operation] = (counts[operation] ?? 0) + 1
  }
  assert.deepEqual(counts, { summaries: 50, detail: 30, threads: 15, interaction: 5 })
  assert.equal(Array.from({ length: 100 }, (_, sequence) => chooseOperation('write', sequence)).filter(operation => operation === 'post').length, 70)
  assert.equal(chooseOperation('write', 0, 'comments'), 'comment')
  assert.equal(chooseOperation('write', 99, 'posts'), 'post')
})

test('pure text commands use JSON:API and stay inside current text limits', () => {
  for (const operation of ['post', 'comment']) {
    for (const sequence of [0, 75, 99]) {
      const content = contentFor('linjian-perf:test:write:1:0', operation, sequence)
      const request = requestFor(operation, user, sample, sequence, content)
      const document = JSON.parse(request.body)
      assert.equal(document.data.attributes.content, content)
      assert.equal(request.method, 'POST')
      assert.ok(Array.from(content).length <= (operation === 'post' ? 20000 : 2000))
      assert.ok(utf8Size(content) <= (operation === 'post' ? 16384 : 2048))
      assert.ok(!Object.hasOwn(document.data.attributes, 'image_asset_ids') || document.data.attributes.image_asset_ids.length === 0)
    }
  }
})

test('first page burst targets the same ten-item summary page across sequences', () => {
  for (const sequence of [0, 57, 99]) {
    const operation = chooseOperation('read', sequence, 'first-page')
    assert.equal(operation, 'summaries')
    assert.equal(requestFor(operation, user, sample, sequence, undefined, 'first-page').path,
      `/api/v1/schools/${school}/post-summaries?page[number]=1&page[size]=10`)
  }
})

test('response assertions use existing API contract fixtures and reject wrong schools/IDs/errors', () => {
  const detail = requestFor('detail', user, sample, 0)
  assert.equal(validDocument(detail, 200, fixture('post-community')), true)
  assert.equal(validDocument({ ...detail, school: 'wrong' }, 200, fixture('post-community')), false)
  assert.equal(validDocument({ ...detail, post: 'wrong' }, 200, fixture('post-community')), false)
  assert.equal(validDocument(detail, 429, fixture('post-community')), false)
  assert.equal(validDocument(detail, 200, { errors: [] }), false)
  assert.equal(validDocument(detail, 200, { data: [] }), false)
  assert.equal(validDocument(requestFor('summaries', user, sample, 0), 200, fixture('post-summaries')), true)
  assert.equal(validDocument(requestFor('interaction', user, sample, 0), 200, fixture('post-interaction-state')), true)
  assert.equal(validDocument(requestFor('threads', user, sample, 0), 200, fixture('comment-threads')), true)
  assert.equal(validDocument(requestFor('comment', user, sample, 0, '文本'), 200, fixture('comment-pending')), true)
  assert.equal(validDocument({ ...requestFor('comment', user, sample, 0, '文本'), actor: 'wrong' }, 200, fixture('comment-pending')), false)
})
