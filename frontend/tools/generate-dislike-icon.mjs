import { readFileSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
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

function distance(horizontal, vertical, [startX, startY, endX, endY]) {
  const position = Math.max(0, Math.min(1, ((horizontal - startX) * (endX - startX) + (vertical - startY) * (endY - startY)) / ((endX - startX) ** 2 + (endY - startY) ** 2)))
  return Math.hypot(horizontal - startX - position * (endX - startX), vertical - startY - position * (endY - startY))
}

export function dislikePng() {
  const width = 96, height = 96, raw = Buffer.alloc(height * (width * 4 + 1))
  const segments = []
  const curves = [
    [[12, 21], [9, 18.2], [3, 14], [3, 8.7]],
    [[3, 8.7], [3, 4], [8.6, 2.5], [12, 6.1]],
    [[12, 6.1], [15.4, 2.5], [21, 4], [21, 8.7]],
    [[21, 8.7], [21, 14], [15, 18.2], [12, 21]],
  ]
  for (const points of curves) {
    let previous = points[0]
    for (let step = 1; step <= 32; step++) {
      const progress = step / 32, remaining = 1 - progress
      const current = [0, 1].map(axis => remaining ** 3 * points[0][axis] + 3 * remaining ** 2 * progress * points[1][axis] + 3 * remaining * progress ** 2 * points[2][axis] + progress ** 3 * points[3][axis])
      segments.push([...previous, ...current])
      previous = current
    }
  }
  const crack = [[12, 6.1], [10, 9.5], [14, 12.5], [10, 16], [12, 21]]
  for (let index = 1; index < crack.length; index++) segments.push([...crack[index - 1], ...crack[index]])
  for (let vertical = 0; vertical < height; vertical++) for (let horizontal = 0; horizontal < width; horizontal++) {
    let coverage = 0
    for (let sampleY = 0; sampleY < 4; sampleY++) for (let sampleX = 0; sampleX < 4; sampleX++) {
      if (segments.some(segment => distance((horizontal + (sampleX + .5) / 4) / 4, (vertical + (sampleY + .5) / 4) / 4, segment) <= .9)) coverage++
    }
    raw.set([115, 119, 128, Math.round(coverage * 255 / 16)], vertical * (width * 4 + 1) + 1 + horizontal * 4)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header.set([8, 6], 8)
  const png = level => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level })), chunk('IEND', Buffer.alloc(0))])
  return { original: png(0), compressed: png(9), width, height }
}

export function generateDislikeIcon(root = miniappRoot, selectionFile = fileURLToPath(new URL('../../tools/miniapp-icons-selection.json', import.meta.url))) {
  const { original, compressed, width, height } = dislikePng()
  const file = 'heart-broken-neutral.png'
  writeFileSync(path.join(root, 'src/static/icons', file), compressed)
  const manifestFile = path.join(root, 'icon-assets.manifest.json')
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  manifest.assets = [...manifest.assets.filter(asset => asset.file !== file), {
    file, source_sha256: sha256(original), sha256: sha256(compressed), original_bytes: original.length,
    compressed_bytes: compressed.length, width, height, rgba_identical: true, filter: 'NoFilter',
    derivation: { tool: 'generate-dislike-icon.mjs', source: 'Linjian original upright broken-heart outline', color: '#737780', antialias: '4x4 coverage' },
  }]
  manifest.original_bytes = manifest.assets.reduce((sum, asset) => sum + asset.original_bytes, 0)
  manifest.compressed_bytes = manifest.assets.reduce((sum, asset) => sum + asset.compressed_bytes, 0)
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n')
  const mappingFile = path.join(root, 'src/shared/icon-assets.json')
  const mapping = JSON.parse(readFileSync(mappingFile, 'utf8'))
  mapping.dislike = [file, file]
  writeFileSync(mappingFile, `{\n${Object.entries(mapping).map(([name, pair]) => `  ${JSON.stringify(name)}: [${pair.map(filename => JSON.stringify(filename)).join(', ')}]`).join(',\n')}\n}\n`)
  const selection = JSON.parse(readFileSync(selectionFile, 'utf8'))
  if (!selection.files.includes(file)) selection.files.push(file)
  const groups = Array.from({ length: Math.ceil(selection.files.length / 4) }, (_, index) => `    ${selection.files.slice(index * 4, index * 4 + 4).map(filename => JSON.stringify(filename)).join(', ')}`)
  writeFileSync(selectionFile, `{\n  "files": [\n${groups.join(',\n')}\n  ]\n}\n`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) generateDislikeIcon()
