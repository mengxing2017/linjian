import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, test } from 'node:test'
import { checkMediaDirectory, checkMiniappMedia, MAX_MEDIA_BYTES } from './check-miniapp-assets.mjs'

let temporary
async function createRoot() {
  temporary = await mkdtemp(path.join(os.tmpdir(), 'linjian-miniapp-assets-'))
  return temporary
}

async function put(root, relative, bytes) {
  const file = path.join(root, relative)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, Buffer.alloc(bytes))
}

afterEach(async () => {
  if (temporary) await rm(temporary, { recursive: true, force: true })
  temporary = undefined
})

test('accepts media exactly at the 200 KiB limit and ignores non-media files', async () => {
  const root = await createRoot()
  await put(root, 'static/images/cover.webp', MAX_MEDIA_BYTES)
  await put(root, 'audio/notice.mp3', MAX_MEDIA_BYTES)
  await put(root, 'scripts/large.js', MAX_MEDIA_BYTES + 1)
  await put(root, 'metadata/large.json', MAX_MEDIA_BYTES + 1)

  const result = await checkMediaDirectory(root)
  assert.deepEqual(result, [
    { file: 'audio/notice.mp3', bytes: MAX_MEDIA_BYTES },
    { file: 'static/images/cover.webp', bytes: MAX_MEDIA_BYTES },
  ])
})

test('rejects oversized image and audio assets and reports their paths and byte sizes', async () => {
  const root = await createRoot()
  await put(root, 'images/cover.jpg', MAX_MEDIA_BYTES + 1)
  await put(root, 'audio/notice.wav', MAX_MEDIA_BYTES + 20)

  await assert.rejects(checkMediaDirectory(root), error => {
    assert.match(error.message, /images\/cover\.jpg \(204801 字节\)/)
    assert.match(error.message, /audio\/notice\.wav \(204820 字节\)/)
    return true
  })
})

test('checks both source and built asset directories', async () => {
  const root = await createRoot()
  const source = path.join(root, 'src')
  const build = path.join(root, 'build')
  await put(source, 'static/images/cover.jpg', 100)
  await put(build, 'static/images/cover.jpg', MAX_MEDIA_BYTES + 1)

  await assert.rejects(checkMiniappMedia(source, build), /static\/images\/cover\.jpg/)
})

test('accepts empty media directories', async () => {
  const root = await createRoot()
  await mkdir(root, { recursive: true })
  assert.deepEqual(await checkMediaDirectory(root), [])
})
