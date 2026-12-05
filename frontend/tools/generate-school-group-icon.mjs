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
const segments = [[29, 68, 29, 78], [29, 78, 67, 78], [67, 78, 67, 68], [8, 66, 8, 74], [8, 74, 20, 74], [88, 66, 88, 74], [88, 74, 76, 74]]
function arc(centerX, centerY, radiusX, radiusY, start, end) {
  for (let step = 0; step < 64; step++) {
    const from = start + (end - start) * step / 64
    const to = start + (end - start) * (step + 1) / 64
    segments.push([centerX + radiusX * Math.cos(from), centerY + radiusY * Math.sin(from), centerX + radiusX * Math.cos(to), centerY + radiusY * Math.sin(to)])
  }
}
arc(48, 29, 10, 10, 0, 2 * Math.PI)
arc(22, 38, 8, 8, 0, 2 * Math.PI)
arc(74, 38, 8, 8, 0, 2 * Math.PI)
arc(48, 68, 19, 16, Math.PI, 2 * Math.PI)
arc(22, 66, 14, 13, Math.PI, 1.65 * Math.PI)
arc(74, 66, 14, 13, 1.35 * Math.PI, 2 * Math.PI)
function distance(horizontal, vertical, [startX, startY, endX, endY]) {
  const position = Math.max(0, Math.min(1, ((horizontal - startX) * (endX - startX) + (vertical - startY) * (endY - startY)) / ((endX - startX) ** 2 + (endY - startY) ** 2)))
  return Math.hypot(horizontal - startX - position * (endX - startX), vertical - startY - position * (endY - startY))
}
for (let vertical = 0; vertical < height; vertical++) for (let horizontal = 0; horizontal < width; horizontal++) {
  let coverage = 0
  for (let sampleY = 0; sampleY < 4; sampleY++) for (let sampleX = 0; sampleX < 4; sampleX++) {
    if (segments.some(segment => distance(horizontal + (sampleX + .5) / 4, vertical + (sampleY + .5) / 4, segment) <= 3)) coverage++
  }
  raw.set([156, 163, 175, Math.round(coverage * 255 / 16)], vertical * (width * 4 + 1) + 1 + horizontal * 4)
}
const header = Buffer.alloc(13)
header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header.set([8, 6], 8)
const png = level => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level })), chunk('IEND', Buffer.alloc(0))])
const original = png(0), compressed = png(9), file = 'school-group-neutral.png'
writeFileSync(path.join(miniappRoot, 'src/static/icons', file), compressed)
const manifestFile = path.join(miniappRoot, 'icon-assets.manifest.json')
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
manifest.assets = [...manifest.assets.filter(asset => asset.file !== file), {
  file, source_sha256: sha256(original), sha256: sha256(compressed), original_bytes: original.length,
  compressed_bytes: compressed.length, width, height, rgba_identical: true, filter: 'NoFilter',
  derivation: { tool: 'generate-school-group-icon.mjs', source: 'Linjian original three-person group outline', color: '#9ca3af', antialias: '4x4 coverage' },
}]
manifest.original_bytes = manifest.assets.reduce((sum, asset) => sum + asset.original_bytes, 0)
manifest.compressed_bytes = manifest.assets.reduce((sum, asset) => sum + asset.compressed_bytes, 0)
writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n')
const mappingFile = path.join(miniappRoot, 'src/shared/icon-assets.json')
const mapping = JSON.parse(readFileSync(mappingFile, 'utf8'))
mapping['school-group'] = [file, file]
writeFileSync(mappingFile, `{\n${Object.entries(mapping).map(([name, pair]) => `  ${JSON.stringify(name)}: [${pair.map(filename => JSON.stringify(filename)).join(', ')}]`).join(',\n')}\n}\n`)
const selectionFile = new URL('../../tools/miniapp-icons-selection.json', import.meta.url)
const selection = JSON.parse(readFileSync(selectionFile, 'utf8'))
if (!selection.files.includes(file)) selection.files.push(file)
const groups = Array.from({ length: Math.ceil(selection.files.length / 4) }, (_, index) => `    ${selection.files.slice(index * 4, index * 4 + 4).map(filename => JSON.stringify(filename)).join(', ')}`)
writeFileSync(selectionFile, `{\n  "files": [\n${groups.join(',\n')}\n  ]\n}\n`)
