// Derive heat levels from the existing flame silhouette without resizing or quantizing.
// Run from any directory with: node frontend/tools/generate-hot-rank-icons.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { deflateSync, inflateSync } from 'node:zlib'
import path from 'node:path'
import { miniappRoot, pngDimensions, sha256 } from './check-miniapp-icons.mjs'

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
const directory = path.join(miniappRoot, 'src/static/icons')
const sourceName = 'hotfill-neutral.png'
const source = readFileSync(path.join(directory, sourceName))
const { width, height } = pngDimensions(source)
const data = []
for (let offset = 8; offset < source.length;) {
  const length = source.readUInt32BE(offset)
  if (source.toString('ascii', offset + 4, offset + 8) === 'IDAT') data.push(source.subarray(offset + 8, offset + 8 + length))
  offset += length + 12
}
const raw = inflateSync(Buffer.concat(data))
const stride = width * 4 + 1
for (let row = 0; row < height; row++) {
  if (raw[row * stride] !== 0) throw new Error('Expected the registered NoFilter flame asset')
}
const manifestFile = path.join(miniappRoot, 'icon-assets.manifest.json')
const mappingFile = path.join(miniappRoot, 'src/shared/icon-assets.json')
const selectionFile = new URL('../../tools/miniapp-icons-selection.json', import.meta.url)
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
const mapping = JSON.parse(readFileSync(mappingFile, 'utf8'))
const selection = JSON.parse(readFileSync(selectionFile, 'utf8'))
for (const [tier, color] of [['first', 'ef4444'], ['second', 'f97316'], ['third', 'd99a00']]) {
  const file = `hotfill-${tier}.png`
  const pixels = Buffer.from(raw)
  const rgb = Buffer.from(color, 'hex')
  for (let row = 0; row < height; row++) {
    for (let x = 0; x < width; x++) {
      const offset = row * stride + 1 + x * 4
      if (pixels[offset + 3]) rgb.copy(pixels, offset)
    }
  }
  const png = level => Buffer.concat([source.subarray(0, 8), chunk('IHDR', source.subarray(16, 29)), chunk('IDAT', deflateSync(pixels, { level })), chunk('IEND', Buffer.alloc(0))])
  const original = png(0), compressed = png(9)
  writeFileSync(path.join(directory, file), compressed)
  const asset = { file, source_sha256: sha256(original), sha256: sha256(compressed), original_bytes: original.length, compressed_bytes: compressed.length, width, height, rgba_identical: true, filter: 'NoFilter', derivation: { tool: 'generate-hot-rank-icons.mjs', source: sourceName, source_sha256: sha256(source), color: `#${color}`, alpha: 'unchanged' } }
  manifest.assets = [...manifest.assets.filter(item => item.file !== file), asset]
  mapping[`hot-${tier}`] = [file, file]
  if (!selection.files.includes(file)) selection.files.push(file)
}
manifest.original_bytes = manifest.assets.reduce((total, item) => total + item.original_bytes, 0)
manifest.compressed_bytes = manifest.assets.reduce((total, item) => total + item.compressed_bytes, 0)
writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`)
writeFileSync(mappingFile, `{\n${Object.entries(mapping).map(([name, pair]) => `  ${JSON.stringify(name)}: [${pair.map(file => JSON.stringify(file)).join(', ')}]`).join(',\n')}\n}\n`)
const groups = Array.from({ length: Math.ceil(selection.files.length / 4) }, (_, index) => `    ${selection.files.slice(index * 4, index * 4 + 4).map(file => JSON.stringify(file)).join(', ')}`)
writeFileSync(selectionFile, `{\n  "files": [\n${groups.join(',\n')}\n  ]\n}\n`)
