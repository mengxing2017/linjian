import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const root = new URL('../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const { tones, home, service, glyphs } = JSON.parse(read('backend/assets/operation-icons-v2.json'))
const miniapp = 'frontend/apps/miniapp/src'
const artifacts = new Map()
const records = {}
const chunks = []
let offset = 0

for (const [namespace, mapping] of Object.entries({ home, service })) {
  const file = namespace === 'home' ? 'home-entry-icons.tsv' : 'service-icons-v1.tsv'
  const existing = read(`backend/assets/${file}`).trimEnd().split('\n').map((row) => row.split('\t')[0])
  if (existing.length !== Object.keys(mapping).length || existing.some((key) => !glyphs[mapping[key]])) {
    throw new Error(`Incomplete icon map for ${file}`)
  }
}

const scratch = mkdtempSync(join(tmpdir(), 'linjian-icons-'))
const source = join(scratch, 'icon.svg')
try {
  for (const [key, [tone, path, details = '']] of Object.entries(glyphs)) {
    if (!tones[tone]) throw new Error(`Unknown tone for ${key}`)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="72" height="72"><g fill="none" stroke="#fff" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round"><path d="${path}"/>${details}</g></svg>`
    writeFileSync(source, svg)
    const png = execFileSync('rsvg-convert', ['--format=png', source], {
      env: { ...process.env, RAYON_NUM_THREADS: '2' },
      timeout: 5000,
    })
    records[key] = { tone, offset, length: png.length }
    offset += png.length
    chunks.push(png)
    artifacts.set(`${miniapp}/static/operation-icons/v2/${key}.png`, png)
  }
} finally {
  rmSync(scratch, { recursive: true, force: true })
}

const metadata = Object.fromEntries(Object.entries(records).map(([key, record]) => [key, record.tone]))
const encode = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`)
artifacts.set('backend/assets/operation-icons-v2-index.json', encode({ home, service, records }))
artifacts.set('backend/assets/operation-icons-v2.bin', Buffer.concat(chunks))
artifacts.set(`${miniapp}/features/operations/operation-icons.json`, encode({ tones, home, service, metadata }))
artifacts.set('frontend/apps/web/src/features/admin/operations/operation-icon-tones.json', encode(tones))

for (const [path, bytes] of artifacts) {
  const file = new URL(path, root)
  if (process.argv.includes('--check')) {
    if (!readFileSync(file).equals(bytes)) throw new Error(`Stale generated icon resource ${path}`)
  } else {
    mkdirSync(new URL(`${dirname(path)}/`, root), { recursive: true })
    writeFileSync(file, bytes)
  }
}
