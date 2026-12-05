import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Check the shipped JS/WXML pair, rather than the Vue DOM used by unit tests.
export function validateFeedRender(script, template) {
  const source = ts.createSourceFile('Feed.js', script, ts.ScriptTarget.Latest, true)
  const bindings = new Map()
  function visit(node) {
    if (ts.isPropertyAssignment(node) && ts.isCallExpression(node.initializer)) {
      const call = node.initializer.expression
      if (ts.isPropertyAccessExpression(call)) {
        const key = node.name.getText(source).replace(/^['"]|['"]$/g, '')
        const helpers = bindings.get(key) ?? new Set()
        helpers.add(call.name.text)
        bindings.set(key, helpers)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  const cards = template.match(/<post-feed-card\b[^>]*>/)?.[0]
  const list = cards?.match(/wx:for="\{\{(\w+)\}\}"/)?.[1]
  const props = cards?.match(/u-p="\{\{\w+\.(\w+)\}\}"/)?.[1]
  if (!list || !props || !bindings.get(list)?.has('f') || !bindings.get(props)?.has('p')) {
    throw new Error('帖子卡片的 WXML 列表/属性绑定与 JS 不一致')
  }
  let labels = 0
  for (const [, body] of template.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)) {
    const content = body.replace(/<[^>]*>/g, '')
    for (const [, key] of content.matchAll(/\{\{(\w+)\}\}/g)) {
      if (!bindings.get(key)?.has('t') || bindings.get(key)?.has('p')) {
        throw new Error(`按钮文字 ${key} 未绑定文本，可能泄漏组件属性索引`)
      }
      labels++
    }
  }
  if (!labels) throw new Error('缺少帖子列表动态按钮文字绑定')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.argv[2]
  if (!root) throw new Error('请传入微信小程序构建目录')
  const base = path.join(root, 'features/community/Feed')
  validateFeedRender(readFileSync(`${base}.js`, 'utf8'), readFileSync(`${base}.wxml`, 'utf8'))
  const project = JSON.parse(readFileSync(path.join(root, 'project.config.json'), 'utf8'))
  if (project.setting?.compileHotReLoad !== false) throw new Error('构建产物必须关闭保留旧页面数据的热重载')
  console.log('帖子列表 JS/WXML 绑定与完整重载配置检查通过。')
}
