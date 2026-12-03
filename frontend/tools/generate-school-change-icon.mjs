// Original Linjian transfer symbol: deterministic RGBA raster, supersampled strokes.
import { readFileSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import path from 'node:path'
import { miniappRoot, sha256 } from './check-miniapp-icons.mjs'
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data])
  let crc = 0xffffffff
  for (const byte of body) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  const result = Buffer.alloc(data.length + 12)
  result.writeUInt32BE(data.length)
  body.copy(result, 4)
  result.writeUInt32BE((crc ^ 0xffffffff) >>> 0, result.length - 4)
  return result
}
const width = 96, height = 96, raw = Buffer.alloc(height * (width * 4 + 1))
const segments = [[20, 31, 76, 31], [63, 18, 76, 31], [63, 44, 76, 31], [20, 65, 76, 65], [20, 65, 33, 52], [20, 65, 33, 78]]
function distance(x, y, [ax, ay, bx, by]) {
  const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)))
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay))
}
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  let coverage = 0
  for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) if (segments.some(segment => distance(x + (sx + .5) / 4, y + (sy + .5) / 4, segment) <= 3)) coverage++
  const offset = y * (width * 4 + 1) + 1 + x * 4
  raw.set([107, 114, 128, Math.round(coverage * 255 / 16)], offset)
}
const header = Buffer.alloc(13)
header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header.set([8, 6], 8)
const png = level => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level })), chunk('IEND', Buffer.alloc(0))])
const original = png(0), compressed = png(9), file = 'school-change-neutral.png'
writeFileSync(path.join(miniappRoot, 'src/static/icons', file), compressed)
const manifestFile = path.join(miniappRoot, 'icon-assets.manifest.json')
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
manifest.assets = [...manifest.assets.filter(asset => asset.file !== file), { file, source_sha256: sha256(original), sha256: sha256(compressed), original_bytes: original.length, compressed_bytes: compressed.length, width, height, rgba_identical: true, filter: 'NoFilter', derivation: { tool: 'generate-school-change-icon.mjs', source: 'Linjian original transfer strokes', color: '#6b7280', antialias: '4x4 coverage' } }]
manifest.original_bytes = manifest.assets.reduce((sum, asset) => sum + asset.original_bytes, 0)
manifest.compressed_bytes = manifest.assets.reduce((sum, asset) => sum + asset.compressed_bytes, 0)
writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n')
const mappingFile = path.join(miniappRoot, 'src/shared/icon-assets.json')
const mapping = JSON.parse(readFileSync(mappingFile, 'utf8'))
mapping['school-change'] = [file, file]
writeFileSync(mappingFile, `{\n${Object.entries(mapping).map(([name, pair]) => `  ${JSON.stringify(name)}: [${pair.map(file => JSON.stringify(file)).join(', ')}]`).join(',\n')}\n}\n`)
const selectionFile = new URL('../../tools/miniapp-icons-selection.json', import.meta.url)
const selection = JSON.parse(readFileSync(selectionFile, 'utf8'))
if (!selection.files.includes(file)) selection.files.push(file)
const groups = Array.from({ length: Math.ceil(selection.files.length / 4) }, (_, index) => `    ${selection.files.slice(index * 4, index * 4 + 4).map(file => JSON.stringify(file)).join(', ')}`)
writeFileSync(selectionFile, `{\n  \"files\": [\n${groups.join(',\n')}\n  ]\n}\n`)
