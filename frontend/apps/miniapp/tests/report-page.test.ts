import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import * as reportReasons from '../src/pages/index/features/community/report-reasons'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())

async function setup(kind: 'post' | 'comment') {
  let scopeChange!: () => void
  const api = { report: vi.fn().mockResolvedValue({}), reportComment: vi.fn().mockResolvedValue({}) }
  const uni = { pageScrollTo: vi.fn(), setNavigationBarTitle: vi.fn(), navigateBack: vi.fn().mockResolvedValue(undefined), showToast: vi.fn() }
  vi.stubGlobal('uni', uni)
  vi.stubGlobal('document', { activeElement: null })
  const page = component(new URL('../src/pages/index/features/community/Report.vue', import.meta.url), {
    './report-reasons': reportReasons,
    './CommentComposer.vue': { default: defineComponent({ props: ['modelValue', 'open'], emits: ['update:modelValue', 'close', 'submit'], setup: (props, { emit }) => () => h('view', [h('textarea', { value: props.modelValue, 'onUpdate:modelValue': (value: string) => emit('update:modelValue', value) }), h('button', { onClick: () => emit('close') }, '收起')]) }) },
    '../../features/community/api': { communityApi: api },
    '../../features/identity/session': { session: { user: { id: 'user' } }, restoreSession: vi.fn() },
    '../../features/school-context/context': { onScopeChange: (fn: () => void) => { scopeChange = fn; return () => {} }, requireSchool: async () => true, scopeKey: () => 'scope' },
    '../../features/identity/return-target': { validPostTarget: () => true },
    '../../shared/use-page': { handlePageError: (e: Error) => e.message },
    './features/community/report-preview': { takeReportPreview: () => '目标摘要' },
  })
  const mounted = mount(page, { targetSchool: 'school', id: 'post', targetKind: kind, targetComment: 'reply' })
  await mounted.exposed.value.show(); await nextTick()
  const input = (value: string) => { const el = findAll(mounted.root, n => n.type === 'textarea')[0]; (el.props['onUpdate:modelValue'] as (v: string) => void)(value) }
  const select = (value: string) => { const el = findAll(mounted.root, n => n.type === 'radio-group')[0]; (el.props.onChange as (event: unknown) => void)({ detail: { value } }) }
  const submit = async () => { tap(findAll(mounted.root, n => n.type === 'button' && text(n).includes('提交举报'))[0]); await nextTick(); await nextTick() }
  return { mounted, api, uni, input, select, submit, scopeChange }
}

it('validates and submits a trimmed post report, retaining text after failure', async () => {
  const t = await setup('post')
  await t.submit(); expect(text(t.mounted.root)).toContain('请选择举报原因')
  t.select('spam'); await nextTick(); t.input('  广告  '); t.api.report.mockRejectedValueOnce(new Error('网络错误'))
  await t.submit(); expect(text(t.mounted.root)).toContain('网络错误')
  await t.submit(); expect(t.api.report).toHaveBeenLastCalledWith('school', 'post', '举报原因：垃圾信息或广告\n补充说明：广告')
  expect(t.uni.showToast).toHaveBeenCalledWith({ title: '已提交举报', icon: 'none' })
  t.mounted.unmount()
})

it('requires a comment category and a description for other, then targets the selected reply', async () => {
  const t = await setup('comment')
  await t.submit(); expect(text(t.mounted.root)).toContain('请选择举报原因')
  t.select('other'); await nextTick(); await t.submit(); expect(text(t.mounted.root)).toContain('请填写补充说明')
  t.select('spam'); await nextTick(); await t.submit()
  expect(t.api.reportComment).toHaveBeenCalledWith('school', 'reply', { reason_category: 'spam', description: '' })
  t.mounted.unmount()
})

it('ignores a response after the school or account changes', async () => {
  const t = await setup('post')
  let resolve!: () => void
  t.api.report.mockReturnValueOnce(new Promise<void>(done => { resolve = done }))
  t.select('spam'); await nextTick(); t.input('广告'); await t.submit(); t.scopeChange(); resolve(); await nextTick(); await nextTick()
  expect(t.uni.navigateBack).not.toHaveBeenCalled()
  expect(t.uni.showToast).not.toHaveBeenCalled()
  t.mounted.unmount()
})

it('enforces the complete post content limit and preserves a draft when switching reasons', async () => {
  const t = await setup('post')
  t.select('spam'); await nextTick()
  const limit = reportReasons.postDescriptionLimit('spam')
  t.input('😀'.repeat(limit)); await nextTick()
  t.select('harassment'); await nextTick()
  expect(text(t.mounted.root)).toContain('😀')
  t.select('spam'); await nextTick(); await t.submit()
  expect(Array.from(t.api.report.mock.calls[0][2] as string)).toHaveLength(500)
  t.mounted.unmount()
})

it('rejects missing other description and overlong post content', async () => {
  const t = await setup('post')
  t.select('other'); await nextTick(); await t.submit()
  expect(text(t.mounted.root)).toContain('请填写补充说明')
  t.input('字'.repeat(reportReasons.postDescriptionLimit('other') + 1)); await nextTick(); await t.submit()
  expect(text(t.mounted.root)).toContain('补充说明最多')
  expect(t.api.report).not.toHaveBeenCalled()
  t.mounted.unmount()
})
