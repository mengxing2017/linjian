import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const MAX_MEDIA_BYTES = 200 * 1024
const mediaExtensions = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.tif', '.tiff', '.svg',
  '.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus', '.amr', '.wma',
])

async function listMedia(directory) {
  const root = path.resolve(directory)
  const rootStat = await stat(root)
  if (!rootStat.isDirectory()) throw new Error(`资源目录不是文件夹：${root}`)

  const media = []
  async function visit(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name)
      if (entry.isDirectory()) {
        await visit(file)
      } else if (entry.isFile() && mediaExtensions.has(path.extname(entry.name).toLowerCase())) {
        media.push({ file: path.relative(root, file).split(path.sep).join('/'), bytes: (await stat(file)).size })
      }
    }
  }
  await visit(root)
  return media
}

export async function checkMediaDirectory(directory) {
  const media = await listMedia(directory)
  const oversized = media.filter(asset => asset.bytes > MAX_MEDIA_BYTES)
  if (oversized.length) {
    const details = oversized.map(asset => `${asset.file} (${asset.bytes} 字节)`).join('、')
    throw new Error(`图片和音频必须不超过 ${MAX_MEDIA_BYTES} 字节：${details}`)
  }
  return media
}

export async function checkMiniappMedia(sourceDirectory, buildDirectory) {
  const sources = await checkMediaDirectory(sourceDirectory)
  const build = buildDirectory ? await checkMediaDirectory(buildDirectory) : undefined
  return { sources, build }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const sourceDirectory = process.argv[2]
  const buildDirectory = process.argv[3]
  if (!sourceDirectory) throw new Error('请传入小程序源码目录和可选的微信构建目录')
  const result = await checkMiniappMedia(sourceDirectory, buildDirectory)
  const buildLabel = buildDirectory ? `，构建产物 ${result.build.length} 个` : ''
  console.log(`小程序图片/音频体积检查通过：源码 ${result.sources.length} 个${buildLabel}，上限 ${MAX_MEDIA_BYTES} 字节。`)
}
