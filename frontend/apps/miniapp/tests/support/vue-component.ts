import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as Vue from 'vue'
import * as Cancellation from '../../src/shared/cancellation'
import * as ContentClock from '../../src/shared/use-content-clock'
import * as DisplaySnapshots from '../../src/shared/display-snapshots'
import * as MaterialCache from '../../src/shared/material-cache'
import * as NextPageBuffer from '../../src/features/community/next-page-buffer'
import * as EmojiData from '@linjian/emoji-data'
import { compileScript, parse } from 'vue/compiler-sfc'
import ts from 'typescript'

const srcRoot = fileURLToPath(new URL('../../src', import.meta.url))

function resolveModule(baseFile: string, specifier: string) {
  if (!specifier.startsWith('.')) return undefined
  const base = path.resolve(path.dirname(baseFile), specifier)
  return [base, `${base}.ts`, `${base}.vue`, path.join(base, 'index.ts'), path.join(base, 'index.vue')].find(candidate =>
    existsSync(candidate),
  )
}

// Feature implementations now live under the subpackage that owns them. Tests still
// stub modules using the import specifiers from the original `src/features` layout.
function originalComponent(file: string) {
  const match = file.replaceAll('\\', '/').match(/\/src\/pages\/[^/]+\/(features\/.+)$/)
  return match ? path.resolve(srcRoot, match[1]) : file
}

function sharedSuffix(left: string, right: string) {
  const parts = (specifier: string) => specifier.replace(/^\.+\//, '').replace(/\.(?:vue|ts)$/, '').split('/').filter(Boolean)
  const a = parts(left), b = parts(right)
  const count = Math.min(a.length, b.length, 2)
  if (!count) return false
  for (let index = 1; index <= count; index++) if (a[a.length - index] !== b[b.length - index]) return false
  return true
}

export interface TestNode {
  type: string
  text: string
  props: Record<string, unknown>
  children: TestNode[]
  parent: TestNode | null
  style: Record<string, string>
  addEventListener: (type: string, listener: EventListener) => void
  removeEventListener: (type: string, listener: EventListener) => void
}

function node(type: string, text = ''): TestNode {
  return {
    type, text, props: {}, children: [], parent: null, style: {},
    addEventListener(event, listener) { this.props[`on${event[0].toUpperCase()}${event.slice(1)}`] = listener },
    removeEventListener(event, listener) {
      const key = `on${event[0].toUpperCase()}${event.slice(1)}`
      if (this.props[key] === listener) delete this.props[key]
    },
  }
}

export function component(url: URL, dependencies: Record<string, unknown> = {}) {
  const filename = fileURLToPath(url)
  const isCustomElement = (tag: string) =>
    ['view', 'text', 'image', 'form', 'button', 'input', 'textarea', 'picker', 'radio', 'radio-group', 'checkbox', 'checkbox-group', 'label', 'navigator', 'scroll-view', 'swiper', 'swiper-item', 'page-container', 'movable-area', 'movable-view'].includes(
      tag,
    )
  const { descriptor } = parse(readFileSync(filename, 'utf8'), {
    filename,
    templateParseOptions: { isCustomElement },
  })
  const script = compileScript(descriptor, {
    id: filename.replaceAll('\\', '/'),
    inlineTemplate: true,
    templateOptions: {
      compilerOptions: { isCustomElement },
    },
  })
  const { outputText } = ts.transpileModule(script.content, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  })
  const exports: { default?: Vue.Component } = {}
  const require = (name: string) => {
    if (name === 'vue') return Vue
    if (name.endsWith('/use-content-clock')) return ContentClock
    if (name.endsWith('/display-snapshots')) return DisplaySnapshots
    if (name.endsWith('/material-cache')) return MaterialCache
    if (name === './next-page-buffer') return NextPageBuffer
    if (name === '@linjian/emoji-data') return EmojiData
    if (name === '../cancellation' || name.endsWith('/shared/cancellation')) return Cancellation
    if (name === './emoji-origin') return { emojiOrigin: 'https://api.example.test' }
    if (name === '../../features/emoji/api') return { emojiApi: { preview: async () => { throw new Error('preview not mocked') } } }
    if (name.endsWith('/SearchControls.vue') || name.endsWith('/SelectionTabs.vue') || name.endsWith('/VerificationBadges.vue')) return { default: component(new URL(name, url)), __esModule: true }
    if (name.endsWith('/EmojiEditor.vue') || name.endsWith('/EmojiText.vue')) return { default: component(new URL(name, url)), __esModule: true }
    const matched = (() => {
      if (name in dependencies) return dependencies[name]
      const wanted = resolveModule(filename, name)
      if (!wanted) return undefined
      const original = originalComponent(filename)
      const entries = Object.entries(dependencies).filter(([specifier]) => specifier.startsWith('.'))
      for (const [specifier, dependency] of entries) {
        if (resolveModule(filename, specifier) === wanted || resolveModule(original, specifier) === wanted) return dependency
      }
      for (const [specifier, dependency] of entries) {
        if (sharedSuffix(specifier, name)) return dependency
      }
      return undefined
    })()
    if (matched !== undefined) {
      return matched && typeof matched === 'object' && 'default' in matched
        ? { ...matched, __esModule: true }
        : matched
    }
    if (name.endsWith('/ImagePreview.vue')) return { default: component(new URL(name, url)), __esModule: true }
    throw new Error(`Missing component dependency: ${name}`)
  }
  new Function('require', 'exports', outputText)(require, exports)
  return exports.default!
}

export function mount(component: Vue.Component, props: Record<string, unknown> = {}) {
  const renderer = Vue.createRenderer<TestNode, TestNode>({
    createElement: (type) => node(type),
    createText: (text) => node('#text', text),
    createComment: (text) => node('#comment', text),
    setText: (target, text) => {
      target.text = text
    },
    setElementText: (target, text) => {
      target.text = text
      target.children = []
    },
    parentNode: (target) => target.parent,
    nextSibling: (target) => {
      const siblings = target.parent?.children ?? []
      return siblings[siblings.indexOf(target) + 1] ?? null
    },
    patchProp: (target, key, _previous, value) => {
      target.props[key] = value
    },
    insert: (target, parent, anchor) => {
      if (target.parent) {
        const previous = target.parent.children
        previous.splice(previous.indexOf(target), 1)
      }
      const index = anchor ? parent.children.indexOf(anchor) : -1
      parent.children.splice(index < 0 ? parent.children.length : index, 0, target)
      target.parent = parent
    },
    remove: (target) => {
      const siblings = target.parent?.children
      if (siblings) siblings.splice(siblings.indexOf(target), 1)
      target.parent = null
    },
  })
  const root = node('root')
  const state = Vue.reactive(props)
  const exposed = Vue.shallowRef()
  const app = renderer.createApp({ render: () => Vue.h(component, { ...state, ref: exposed }) })
  app.mount(root)
  return { root, props: state, exposed, unmount: () => app.unmount() }
}

export function findAll(root: TestNode, predicate: (target: TestNode) => boolean): TestNode[] {
  return [
    ...(predicate(root) ? [root] : []),
    ...root.children.flatMap((child) => findAll(child, predicate)),
  ]
}

export function text(root: TestNode): string {
  return root.type === '#comment' ? '' : root.text + root.children.map(text).join('')
}

export function tap(target: TestNode) {
  let stopped = false
  const event = {
    stopPropagation: () => {
      stopped = true
    },
  }
  let current: TestNode | null = target
  while (current) {
    const handler = current.props.onTap as
      | ((event: { stopPropagation: () => void }) => void)
      | undefined
    handler?.(event)
    if (stopped) break
    current = current.parent
  }
  let button: TestNode | null = target
  while (button && button.type !== 'button') button = button.parent
  if (button?.props['form-type'] !== 'submit' || button.props.disabled) return
  let form = button.parent
  while (form && form.type !== 'form') form = form.parent
  if (!form) return
  const value = Object.fromEntries(findAll(form, field => (field.type === 'textarea' || field.type === 'input') && typeof field.props.name === 'string').map(field => [field.props.name, field.props.value]))
  for (const group of findAll(form, field => field.type === 'radio-group' && typeof field.props.name === 'string')) {
    value[String(group.props.name)] = findAll(group, field => field.type === 'radio' && !!field.props.checked)[0]?.props.value ?? ''
  }
  ;(form.props.onSubmit as ((event: unknown) => void) | undefined)?.({ detail: { value } })
}
