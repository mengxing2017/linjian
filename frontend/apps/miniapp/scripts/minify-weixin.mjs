import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { transformWithEsbuild } from 'vite'

// uni-app directly copies native components/static files, bypassing Vite's JS minifier.
// Run after uni build so every shipped script, including those copied files, is covered.
export async function minifyWeixinBuild(root) {
  const config = JSON.parse(await readFile(path.join(root, 'project.config.json'), 'utf8'))
  if (config.compileType !== 'miniprogram' || config.setting?.minified !== true) {
    throw new Error('微信发布构建必须开启 setting.minified，请检查 manifest.json 的 mp-weixin.setting')
  }
  let files = 0, before = 0, after = 0
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        await visit(file)
      } else if (entry.isFile() && entry.name.endsWith('.js')) {
        const source = await readFile(file, 'utf8')
        // Keep uni-app's syntax target; WeChat's es6 compiler handles compatibility.
        const { code } = await transformWithEsbuild(source, file, {
          loader: 'js', target: 'esnext', charset: 'utf8', minify: true, sourcemap: false, legalComments: 'inline',
        })
        // Re-minifying Vite chunks can increase identifier lengths; never enlarge them.
        const output = Buffer.byteLength(code) < Buffer.byteLength(source) ? code : source
        if (output !== source) await writeFile(file, output)
        files++
        before += Buffer.byteLength(source)
        after += Buffer.byteLength(output)
      }
    }
  }
  await visit(root)
  if (!files) throw new Error('微信构建目录没有 JS 文件，不能作为发布产物')
  return { files, before, after }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.argv[2]
  if (!root) throw new Error('请传入微信小程序发布构建目录')
  const { files, before, after } = await minifyWeixinBuild(root)
  console.log(`微信发布 JS 压缩完成：${files} 个文件，${before} → ${after} 字节（含原生组件）。`)
}
