import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'
import { discardMaterials } from '../src/shared/material-cache'

const pending = {
  id: 'application', kind: 'student', status: 'pending',
  submitted_at: new Date().toISOString(), deadline: new Date(Date.now() + 60_000).toISOString(),
  materials: [{ id: 'proof-a', purpose: 'student' }, { id: 'proof-b', purpose: 'student' }],
}

function setup(record?: typeof pending) {
  const chooseImage = vi.fn(async () => ({ tempFilePaths: ['first.png'] }))
  const unlink = vi.fn()
  const bytes = new ArrayBuffer(8)
  const write = vi.fn(async () => {})
  const upload = vi.fn(async () => ({ id: 'uploaded', purpose: 'student' }))
  const preview = vi.fn(async () => bytes)
  const own = vi.fn(async () => ({ items: record ? [record] : [], qualifications: [] }))
  let scope = 'school-a'
  let scopeChanged: () => void
  vi.stubGlobal('uni', { chooseImage, env: { USER_DATA_PATH: '/private' }, getFileSystemManager: () => ({ unlink }) })
  const empty = defineComponent({ render: () => null })
  const contacts = defineComponent({ setup(_, { expose }) { expose({ hide() {} }); return () => null } })
  const previewComponent = defineComponent({
    props: ['source', 'title'], emits: ['close'],
    setup(props, { emit, slots }) {
      return () => h('view', { 'data-preview': props.source }, [props.title, h('button', { onTap: () => emit('close') }, '关闭预览'), slots.default?.(), slots.footer?.()])
    },
  })
  const screen = component(new URL('../src/pages/user/features/verifications/Verification.vue', import.meta.url), {
    '../../../../features/identity/session': { session: { user: { bound_school_id: 'school-a' } } },
    '../../../../features/operations/CustomerContactSession.vue': { default: contacts },
    '../../../../features/operations/ImagePreview.vue': { default: previewComponent },
    '../../../../features/school-context/context': { scopeKey: () => scope, onScopeChange: (fn: () => void) => { scopeChanged = fn; return () => {} } },
    '../../../../shared/AppIcon.vue': { default: empty },
    '../../../../shared/local-files': { readLocalFile: async () => bytes, writeLocalFile: write },
    './api/client': { verifications: { policy: async () => ({ max_student_images: 3, max_image_bytes: 100 }), own, pending: async (kind: string) => kind === record?.kind ? record : undefined, upload, preview } },
  })
  const view = mount(screen)
  const button = (label: string) => findAll(view.root, node => node.type === 'button' && (node.props['aria-label'] === label || text(node) === label))[0]
  const click = (label: string) => tap(button(label)!)
  const content = () => text(view.root)
  const source = () => findAll(view.root, node => 'data-preview' in node.props)[0]?.props['data-preview']
  const changeScope = () => { scope = 'school-b'; scopeChanged() }
  return { view, button, click, content, source, chooseImage, upload, preview, write, unlink, own, changeScope }
}

afterEach(() => { discardMaterials(); vi.unstubAllGlobals() })

it('preserves the student draft across the picker, refresh, preview and type changes', async () => {
  const app = setup()
  try {
    await app.view.exposed.value.show()
    expect(app.content()).not.toContain('学号加密保存')
    app.click('材料与隐私说明')
    await vi.waitFor(() => expect(app.content()).toContain('学号加密保存'))
    app.click('添加证明 1')
    app.view.exposed.value.hide()
    await Promise.resolve()
    expect(app.upload).not.toHaveBeenCalled()
    await app.view.exposed.value.show()
    await vi.waitFor(() => expect(app.button('预览证明 1')).toBeDefined())
    app.click('预览证明 1')
    await vi.waitFor(() => expect(app.source()).toBe('first.png'))
    app.click('关闭预览')
    app.chooseImage.mockResolvedValueOnce({ tempFilePaths: ['replacement.png'] })
    app.upload.mockRejectedValueOnce(new Error('上传失败'))
    app.click('替换证明 1')
    await vi.waitFor(() => expect(app.content()).toContain('上传失败'))
    app.click('预览证明 1')
    await vi.waitFor(() => expect(app.source()).toBe('first.png'))
    app.click('关闭预览')
    await app.view.exposed.value.refresh()
    expect(app.content()).toContain('学号加密保存')
    app.click('商家认证')
    await vi.waitFor(() => expect(app.button('添加身份证国徽面')).toBeDefined())
    expect(app.content()).not.toContain('学号加密保存')
    app.click('学生认证')
    await vi.waitFor(() => expect(app.button('预览证明 1')).toBeDefined())
    app.changeScope()
    await vi.waitFor(() => expect(app.button('添加证明 1')).toBeDefined())
    expect(app.button('预览证明 1')).toBeUndefined()
  } finally { app.view.unmount() }
})

it('lets a closed preview finish caching without reopening it or downloading again', async () => {
  const app = setup(pending)
  let finish!: (bytes: ArrayBuffer) => void
  app.preview.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  try {
    await app.view.exposed.value.show()
    app.click('查看本次材料')
    await vi.waitFor(() => expect(app.preview).toHaveBeenCalledOnce())
    app.click('关闭预览')
    expect(app.preview).toHaveBeenCalledWith('proof-a', false, expect.objectContaining({ aborted: false }))
    finish(new ArrayBuffer(8))
    await vi.waitFor(() => expect(app.write).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(app.source()).toBeUndefined())
    app.click('查看本次材料')
    await vi.waitFor(() => expect(app.source()).toMatch(/^\/private\/linjian-own-material-/))
    expect(app.preview.mock.calls.filter(call => (call as unknown[])[0] === 'proof-a')).toHaveLength(1)
  } finally { app.view.unmount() }
})

it('prefetches the next proof, reuses it on navigation and clears files when scope changes', async () => {
  const app = setup(pending)
  try {
    await app.view.exposed.value.show()
    expect(app.preview).not.toHaveBeenCalled()
    app.click('查看本次材料')
    await vi.waitFor(() => expect(app.source()).toMatch(/^\/private\/linjian-own-material-/))
    const first = app.source()
    expect(app.preview).toHaveBeenCalledWith('proof-a', false, expect.objectContaining({ aborted: false }))
    app.click('下一张')
    await vi.waitFor(() => {
      expect(app.source()).toMatch(/^\/private\/linjian-own-material-/)
      expect(app.source()).not.toBe(first)
    })
    expect(app.preview).toHaveBeenLastCalledWith('proof-b', false, expect.objectContaining({ aborted: false }), 'background')
    expect(app.preview).toHaveBeenCalledTimes(2)
    expect(app.unlink).not.toHaveBeenCalled()
    const second = app.source()
    app.changeScope()
    await vi.waitFor(() => expect(app.source()).toBeUndefined())
    expect(app.unlink).toHaveBeenCalledWith(expect.objectContaining({ filePath: second }))
    expect(app.unlink).toHaveBeenCalledWith(expect.objectContaining({ filePath: first }))
    app.preview.mockRejectedValueOnce({ status: 404 })
    app.click('查看本次材料')
    await vi.waitFor(() => expect(app.content()).toContain('材料已不可查看'))
    expect(app.source()).toBeUndefined()
    app.click('查看本次材料')
    await vi.waitFor(() => expect(app.preview).toHaveBeenLastCalledWith('proof-b', false, expect.objectContaining({ aborted: false })))
  } finally { app.view.unmount() }
})
