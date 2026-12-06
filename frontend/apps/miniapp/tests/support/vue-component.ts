import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as Vue from 'vue'
import * as Cancellation from '../../src/shared/cancellation'
import * as ContentClock from '../../src/shared/use-content-clock'
import * as EmojiData from '@linjian/emoji-data'
import { compileScript, parse } from 'vue/compiler-sfc'
import ts from 'typescript'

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
    id: filename,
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
    if (name === '@linjian/emoji-data') return EmojiData
    if (name === '../cancellation') return Cancellation
    if (name === './emoji-origin') return { emojiOrigin: 'https://api.example.test' }
    if (name === '../../features/emoji/api') return { emojiApi: { preview: async () => { throw new Error('preview not mocked') } } }
    if (name.endsWith('/SearchControls.vue') || name.endsWith('/SelectionTabs.vue')) return { default: component(new URL(name, url)), __esModule: true }
    if (name.endsWith('/EmojiEditor.vue') || name.endsWith('/EmojiText.vue')) return { default: component(new URL(name, url)), __esModule: true }
    if (name in dependencies) {
      const dependency = dependencies[name]
      return dependency && typeof dependency === 'object' && 'default' in dependency
        ? { ...dependency, __esModule: true }
        : dependency
    }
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
