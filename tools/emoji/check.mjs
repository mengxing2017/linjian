import { readFileSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const root = new URL('../../', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('backend/assets/emoji/manifest.json', root)))
const server = readFileSync(new URL('backend/src/community/domain/emoji/catalog.json', root), 'utf8')
const client = readFileSync(new URL('frontend/packages/emoji-data/src/catalog.json', root), 'utf8')
assert.equal(server, client)
assert.equal(manifest.items.length, 40)
assert(new Set(manifest.items.map(item => item.id)).size === 40)
assert(Buffer.byteLength(client) <= 8192)
let bytes = 0
for (const item of manifest.items) {
  const url = new URL(`backend/assets/emoji/platform-v1/${item.id}.png`, root)
  const data = readFileSync(url)
  assert(data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
  assert.equal(createHash('sha256').update(data).digest('hex'), item.sha256)
  assert(item.path.includes(item.sha256.slice(0, 16)))
  assert(statSync(url).size <= 8192)
  bytes += data.length
}
assert(bytes <= 320 * 1024)
console.log(`Emoji assets verified: 40 images, ${bytes} PNG bytes (backend only), ${Buffer.byteLength(client)} catalog bytes.`)
