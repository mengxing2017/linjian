import * as localFiles from '../src/shared/local-files'
import { formatBusinessDateTime } from '../src/pages/user/features/shared/business-date'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())

it('opens a fixed-size evidence thumbnail and retains its file across native preview hide', async () => {
  const unlink = vi.fn()
  const previewImage = vi.fn()
  vi.stubGlobal('uni', {
    chooseImage: vi.fn().mockResolvedValue({ tempFilePaths: ['/temporary/evidence.png'] }),
    getFileSystemManager: () => ({ unlink, readFile: ({ success }: { success: (value: { data: ArrayBuffer }) => void }) => success({ data: new ArrayBuffer(1) }) }),
    previewImage,
    showToast: vi.fn(),
  })
  const blank = defineComponent({ setup: () => () => h('view') })
  const screen = component(new URL('../src/pages/user/features/school-changes/SchoolChange.vue', import.meta.url), {
    '../shared/business-date': { formatBusinessDateTime },
    '../../shared/local-files': localFiles,
    './api': { schoolChangesApi: {
      policy: async () => ({ max_documents: 3, max_file_bytes: 1024, max_total_bytes: 3072, review_working_days: 3, notice: '告知' }),
      current: async () => null,
      upload: async () => ({ id: 'document', mime: 'image/png', available: true, size_bytes: 1 }),
    } },
    './submission': { createSubmissionKeys: () => () => 'key' },
    './document-upload': { acceptDocumentUpload: (documents: object[], document: object) => ({ documents: [...documents, document], message: '已上传' }) },
    '../identity/session': { session: { user: { bound_school_id: 'school' } }, restoreSession: async () => {}, login: vi.fn() },
    '../school-context/api': { schoolsApi: {} },
    '../school-context/school-directory-display': { schoolDirectoryDisplay: () => ({ read: () => undefined, write() {}, clear() {} }) },
    '../miniapp-users/api': { miniappUserApi: { profile: async () => ({ school_name: '学校' }) } },
    '../../app/credentials': { credentials: { revision: 1 } },
    '../../shared/use-page': { confirm: vi.fn(), usePage: () => ({ busy: ref(false), error: ref(''), run: async (action: (current: () => boolean) => Promise<void>) => action(() => true) }) },
    '../../shared/PageStatus.vue': { default: blank },
  })
  const view = mount(screen)
  try {
    await view.exposed.value.show()
    await nextTick()
    tap(findAll(view.root, target => target.type === 'button' && text(target) === '上传证明')[0])
    for (let i = 0; i < 20; i++) await Promise.resolve()
    await nextTick()
    const image = findAll(view.root, target => target.type === 'image')[0]
    expect(image.props.mode).toBe('aspectFit')
    expect(image.props.style).toMatchObject({ width: '200rpx', height: '200rpx' })
    previewImage.mockImplementation(async () => { view.exposed.value.hide() })
    tap(image)
    await nextTick()
    expect(previewImage).toHaveBeenCalledWith({ urls: ['/temporary/evidence.png'], current: '/temporary/evidence.png' })
    expect(unlink).not.toHaveBeenCalled()
    await view.exposed.value.show()
    view.exposed.value.hide()
    expect(unlink).toHaveBeenCalledWith(expect.objectContaining({ filePath: '/temporary/evidence.png' }))
  } finally { view.unmount() }
})
