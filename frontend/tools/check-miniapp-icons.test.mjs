import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { inflateSync } from 'node:zlib'
import { miniappRoot, pngDimensions } from './check-miniapp-icons.mjs'
import { dislikePng, generateDislikeIcon } from './generate-dislike-icon.mjs'

const manifest = JSON.parse(readFileSync(path.join(miniappRoot, 'icon-assets.manifest.json'), 'utf8'))
const mapping = JSON.parse(readFileSync(path.join(miniappRoot, 'src/shared/icon-assets.json'), 'utf8'))
const selection = { files: manifest.assets.map(asset => asset.file) }
let temporary
beforeEach(() => { temporary = mkdtempSync(path.join(os.tmpdir(), 'linjian-icon-check-')) })
afterEach(() => rmSync(temporary, { recursive: true, force: true }))

test('broken-heart raster is deterministic, lossless and registered idempotently', () => {
  const root = path.join(temporary, 'miniapp'), selectionFile = path.join(temporary, 'selection.json')
  mkdirSync(path.join(root, 'src/static/icons'), { recursive: true })
  mkdirSync(path.join(root, 'src/shared'), { recursive: true })
  writeFileSync(path.join(root, 'icon-assets.manifest.json'), JSON.stringify(manifest))
  writeFileSync(path.join(root, 'src/shared/icon-assets.json'), JSON.stringify(mapping))
  writeFileSync(selectionFile, JSON.stringify(selection))
  generateDislikeIcon(root, selectionFile)
  const files = [path.join(root, 'icon-assets.manifest.json'), path.join(root, 'src/shared/icon-assets.json'), selectionFile, path.join(root, 'src/static/icons/heart-broken-neutral.png')]
  const first = files.map(file => readFileSync(file))
  generateDislikeIcon(root, selectionFile)
  files.forEach((file, index) => assert.deepEqual(readFileSync(file), first[index]))
  const { original, compressed } = dislikePng()
  const pixels = png => {
    const chunks = []
    for (let offset = 8; offset < png.length;) {
      const length = png.readUInt32BE(offset)
      if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') chunks.push(png.subarray(offset + 8, offset + 8 + length))
      offset += length + 12
    }
    return inflateSync(Buffer.concat(chunks))
  }
  assert.deepEqual(pngDimensions(compressed), { width: 96, height: 96 })
  assert.deepEqual(pixels(original), pixels(compressed))
  assert.deepEqual(compressed, readFileSync(path.join(miniappRoot, 'src/static/icons/heart-broken-neutral.png')))
  const updated = JSON.parse(readFileSync(files[0], 'utf8'))
  assert.equal(updated.assets.filter(asset => asset.file === 'heart-broken-neutral.png').length, 1)
  assert.equal(updated.original_bytes, updated.assets.reduce((total, asset) => total + asset.original_bytes, 0))
  assert.equal(updated.compressed_bytes, updated.assets.reduce((total, asset) => total + asset.compressed_bytes, 0))
})

test('native icon errors only mark registered sources, leaving navigation available', () => {
  let component
  vm.runInNewContext(readFileSync(path.join(miniappRoot, 'src/custom-tab-bar/index.js'), 'utf8'), { Component: value => { component = value } })
  const updates = []
  const bar = { data: { items: [{ icon: '/static/icons/home-neutral.png', selectedIcon: '/static/icons/home-primary.png' }], failedSources: {} }, setData: data => updates.push(data) }
  component.methods.iconError.call(bar, { currentTarget: { dataset: { source: 'https://unknown.example/icon.png' } } })
  assert.equal(updates.length, 0)
  component.methods.iconError.call(bar, { currentTarget: { dataset: { source: '/static/icons/home-neutral.png' } } })
  assert.equal(updates[0].failedSources['/static/icons/home-neutral.png'], true)
})
