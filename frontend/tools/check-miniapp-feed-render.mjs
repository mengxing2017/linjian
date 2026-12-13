import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Check the shipped JS/WXML pair, rather than the Vue DOM used by unit tests.
export function validatePostCardRegistration(root, owner) {
  const buildRoot = path.resolve(root)
  const base = path.join(buildRoot, 'features/community', owner)
  const ownerJson = JSON.parse(readFileSync(`${base}.json`, 'utf8'))
  const template = readFileSync(`${base}.wxml`, 'utf8')
  if (!/<post-card\b/.test(template)) throw new Error(`${owner}.wxml 缺少 post-card 组件`)
  const target = ownerJson.usingComponents?.['post-card']
  if (typeof target !== 'string' || !target) throw new Error(`${owner}.json 未注册 post-card 组件`)
  const componentBase = path.resolve(path.dirname(`${base}.json`), target)
  const relative = path.relative(buildRoot, componentBase)
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error(`${owner}.json 的 post-card 注册路径无效`)
  for (const extension of ['.json', '.js', '.wxml', '.wxss']) {
    if (!existsSync(`${componentBase}${extension}`)) throw new Error(`post-card 组件产物缺失：${path.relative(root, `${componentBase}${extension}`)}`)
  }
  const component = JSON.parse(readFileSync(`${componentBase}.json`, 'utf8'))
  if (component.component !== true) throw new Error('post-card 组件产物未标记为微信自定义组件')
  const wrapper = readFileSync(`${componentBase}.js`, 'utf8')
  if (/require\(["'][^"']*index\.js["']\).*Component\$\d+/.test(wrapper)) throw new Error('post-card 包装文件依赖不稳定的共享组件序号导出')
  if (/createComponent\(\w+\.[\w$]+\)/.test(wrapper)) throw new Error('post-card 包装文件不得依赖共享入口的具名组件导出')
  if (!/wx\.createComponent\(\w+\)/.test(wrapper)) throw new Error('post-card 包装文件未直接注册组件定义')
}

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
  const cards = template.match(/<post-card\b[^>]*>/)?.[0]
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
  validatePostCardRegistration(root, 'Feed')
  validatePostCardRegistration(root, 'HotPosts')
  const project = JSON.parse(readFileSync(path.join(root, 'project.config.json'), 'utf8'))
  if (project.setting?.compileHotReLoad !== false) throw new Error('构建产物必须关闭保留旧页面数据的热重载')
  console.log('帖子列表 JS/WXML 绑定与完整重载配置检查通过。')
}
