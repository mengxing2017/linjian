import { readFileSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import path from 'node:path'
import { miniappRoot, sha256 } from './check-miniapp-icons.mjs'

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data])
  let checksum = 0xffffffff
  for (const byte of body) {
    checksum ^= byte
    for (let bit = 0; bit < 8; bit++) checksum = (checksum >>> 1) ^ ((checksum & 1) ? 0xedb88320 : 0)
  }
  const result = Buffer.alloc(data.length + 12)
  result.writeUInt32BE(data.length)
  body.copy(result, 4)
  result.writeUInt32BE((checksum ^ 0xffffffff) >>> 0, result.length - 4)
  return result
}

const width = 96, height = 96, raw = Buffer.alloc(height * (width * 4 + 1))
const segments = [
  [48, 28, 48, 10], [48, 10, 63, 10], [63, 10, 63, 19], [63, 19, 48, 19],
  [28, 43, 48, 28], [48, 28, 68, 43], [30, 42, 30, 82], [66, 42, 66, 82],
  [30, 48, 12, 48], [12, 48, 12, 82], [66, 48, 84, 48], [84, 48, 84, 82],
  [8, 82, 88, 82], [42, 82, 42, 66], [42, 66, 54, 66], [54, 66, 54, 82],
  [21, 57, 21, 61], [21, 69, 21, 73], [75, 57, 75, 61], [75, 69, 75, 73],
]
for (let step = 0; step < 64; step++) {
  const from = 2 * Math.PI * step / 64, to = 2 * Math.PI * (step + 1) / 64
  segments.push([48 + 5 * Math.cos(from), 50 + 5 * Math.sin(from), 48 + 5 * Math.cos(to), 50 + 5 * Math.sin(to)])
}
function distance(horizontal, vertical, [startX, startY, endX, endY]) {
  const position = Math.max(0, Math.min(1, ((horizontal - startX) * (endX - startX) + (vertical - startY) * (endY - startY)) / ((endX - startX) ** 2 + (endY - startY) ** 2)))
  return Math.hypot(horizontal - startX - position * (endX - startX), vertical - startY - position * (endY - startY))
}
for (let vertical = 0; vertical < height; vertical++) for (let horizontal = 0; horizontal < width; horizontal++) {
  let coverage = 0
  for (let sampleY = 0; sampleY < 4; sampleY++) for (let sampleX = 0; sampleX < 4; sampleX++) {
    if (segments.some(segment => distance(horizontal + (sampleX + .5) / 4, vertical + (sampleY + .5) / 4, segment) <= 2.8)) coverage++
  }
  raw.set([156, 163, 175, Math.round(coverage * 255 / 16)], vertical * (width * 4 + 1) + 1 + horizontal * 4)
}
const header = Buffer.alloc(13)
header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header.set([8, 6], 8)
const png = level => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level })), chunk('IEND', Buffer.alloc(0))])
const original = png(0), compressed = png(9), file = 'school-neutral.png'
writeFileSync(path.join(miniappRoot, 'src/static/icons', file), compressed)
const manifestFile = path.join(miniappRoot, 'icon-assets.manifest.json')
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
manifest.assets = [...manifest.assets.filter(asset => asset.file !== file), {
  file, source_sha256: sha256(original), sha256: sha256(compressed), original_bytes: original.length,
  compressed_bytes: compressed.length, width, height, rgba_identical: true, filter: 'NoFilter',
  derivation: { tool: 'generate-school-icon.mjs', source: 'Linjian original school building with flag outline', color: '#9ca3af', antialias: '4x4 coverage' },
}]
manifest.original_bytes = manifest.assets.reduce((sum, asset) => sum + asset.original_bytes, 0)
manifest.compressed_bytes = manifest.assets.reduce((sum, asset) => sum + asset.compressed_bytes, 0)
writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n')
const mappingFile = path.join(miniappRoot, 'src/shared/icon-assets.json')
const mapping = JSON.parse(readFileSync(mappingFile, 'utf8'))
mapping.location = ['locationfill-neutral.png', 'locationfill-neutral.png']
mapping.school = [file, file]
writeFileSync(mappingFile, `{\n${Object.entries(mapping).map(([name, pair]) => `  ${JSON.stringify(name)}: [${pair.map(filename => JSON.stringify(filename)).join(', ')}]`).join(',\n')}\n}\n`)
const selectionFile = new URL('../../tools/miniapp-icons-selection.json', import.meta.url)
const selection = JSON.parse(readFileSync(selectionFile, 'utf8'))
if (!selection.files.includes(file)) selection.files.push(file)
const groups = Array.from({ length: Math.ceil(selection.files.length / 4) }, (_, index) => `    ${selection.files.slice(index * 4, index * 4 + 4).map(filename => JSON.stringify(filename)).join(', ')}`)
writeFileSync(selectionFile, `{\n  "files": [\n${groups.join(',\n')}\n  ]\n}\n`)
