import { PermissionFixture } from '../../../test/permissions'
import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render as renderView,screen,waitFor,within} from '@testing-library/react'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import {SchoolForm,Schools} from './school-profile'
import {workspace,type School} from './api'
import {schoolDefaults} from '../../../test/school'
vi.mock('./api',()=>({workspace:{schoolProfiles:{create:vi.fn(),update:vi.fn(),detail:vi.fn(),platform:vi.fn(),branding:vi.fn(),artwork:vi.fn()}}}))
afterEach(()=>{cleanup();vi.clearAllMocks()})
const school:School={...schoolDefaults,id:'school',name:'示例学校',revision:3,config:{post_audit_mode:'manual',comment_audit_mode:'manual'}}

it('retains the accepted school receipt and retries refreshing without a second update', async () => {
 const saved = vi.fn().mockRejectedValueOnce(new Error('列表读取失败')).mockResolvedValue(undefined)
 vi.mocked(workspace.schoolProfiles.update).mockResolvedValue({ ...school, revision: 4 })
 render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SchoolForm school={school} platform onSaved={saved} /></QueryClientProvider>)
 const save = screen.getByRole('button', { name: '保存资料' })
 fireEvent.click(save)
 await screen.findByText('学校资料已保存，后续刷新失败，请重试刷新')
 expect(screen.getByText('学校资料已保存')).toBeTruthy()
 expect(save).toHaveProperty('disabled', true)
 fireEvent.click(screen.getByRole('button', { name: '重试刷新' }))
 await waitFor(() => expect(saved).toHaveBeenCalledTimes(2))
 expect(workspace.schoolProfiles.update).toHaveBeenCalledTimes(1)
 expect(saved).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 4 }))
})
function mount(platform:boolean,existing?:School){render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><SchoolForm school={existing} platform={platform} onSaved={async()=>{}}/></QueryClientProvider>)}
it.each([true, false])('shows miniapp image dimensions when editing a school (platform=%s)', platform => {
 mount(platform, school)
 for (const [label, dimensions] of [['图标', '288 × 288 px（1:1）'], ['头部背景图', '2048 × 768 px（8:3）']]) {
  const field = screen.getByRole('combobox', { name: label }).closest('.school-profile-media') as HTMLElement
  expect(within(field).getByText(`小程序推荐尺寸：${dimensions}。`, { exact: false })).toBeTruthy()
  expect(within(field).getByText(/最大 5 MiB/)).toBeTruthy()
 }
})
async function selectRegion() {
 const region = screen.getByLabelText('省份 / 城市 / 区域')
 fireEvent.mouseDown(region)
 fireEvent.click(region)
 fireEvent.click(await screen.findByText('广东省'))
 fireEvent.click(await screen.findByText('广州市'))
 fireEvent.click(await screen.findByText('天河区'))
}
it('creates with basics only and keeps theme defaults in the payload',async()=>{
 mount(true)
 for(const label of ['名称','简称','省份 / 城市 / 区域','纬度','经度','状态'])expect(screen.getByLabelText(label)).toBeTruthy()
 expect(screen.queryByLabelText('主题主色')).toBeNull()
 expect(screen.queryByLabelText('图标')).toBeNull()
 expect(screen.getByText(/图标、背景图与主题色可在创建后完善/)).toBeTruthy()
 fireEvent.change(screen.getByLabelText('名称'),{target:{value:'新学校'}})
 fireEvent.change(screen.getByLabelText('纬度'),{target:{value:'0'}})
 fireEvent.change(screen.getByLabelText('经度'),{target:{value:'0'}})
 await selectRegion()
 fireEvent.click(screen.getByRole('button',{name:'创建学校'}))
 await waitFor(()=>expect(workspace.schoolProfiles.create).toHaveBeenCalledWith(expect.objectContaining({name:'新学校',status:'normal',revision:0,theme_primary:'#6A5AF9'})),{timeout:5000})
})
it('requires both coordinates and does not permit clearing them',async()=>{
 mount(true)
 fireEvent.change(screen.getByLabelText('名称'),{target:{value:'新学校'}})
 fireEvent.change(screen.getByLabelText('纬度'),{target:{value:'23.1'}})
 fireEvent.click(screen.getByRole('button',{name:'创建学校'}))
 expect(await screen.findByText('请填写经度',{}, {timeout:5000})).toBeTruthy()
 expect(workspace.schoolProfiles.create).not.toHaveBeenCalled()
})
it.each(['', 'province', 'city'])('rejects an incomplete %s region before creating a school', async level => {
 mount(true)
 fireEvent.change(screen.getByLabelText('名称'), { target: { value: '新学校' } })
 fireEvent.change(screen.getByLabelText('纬度'), { target: { value: '0' } })
 fireEvent.change(screen.getByLabelText('经度'), { target: { value: '0' } })
 if (level) {
  const region = screen.getByLabelText('省份 / 城市 / 区域')
  fireEvent.mouseDown(region)
  fireEvent.click(region)
  fireEvent.click(await screen.findByText('广东省'))
  if (level === 'city') fireEvent.click(await screen.findByText('广州市'))
 }
 fireEvent.click(screen.getByRole('button', { name: '创建学校' }))
 expect(await screen.findByText('请选择完整的省份 / 城市 / 区域')).toBeTruthy()
 expect(workspace.schoolProfiles.create).not.toHaveBeenCalled()
})
it('requires completing an existing school region before saving other changes', async () => {
 mount(true, { ...school, area: '' })
 fireEvent.change(screen.getByLabelText('简称'), { target: { value: '示校' } })
 fireEvent.click(screen.getByRole('button', { name: '保存资料' }))
 expect(await screen.findByText('请选择完整的省份 / 城市 / 区域')).toBeTruthy()
 expect(workspace.schoolProfiles.update).not.toHaveBeenCalled()
})
it('submits the selected province, city and area names',async()=>{
 mount(true)
 fireEvent.change(screen.getByLabelText('名称'),{target:{value:'新学校'}})
 fireEvent.change(screen.getByLabelText('纬度'),{target:{value:'23.1'}})
 fireEvent.change(screen.getByLabelText('经度'),{target:{value:'113.3'}})
 const region=screen.getByLabelText('省份 / 城市 / 区域')
 fireEvent.mouseDown(region)
 fireEvent.click(region)
 fireEvent.click(await screen.findByText('广东省'))
 fireEvent.click(await screen.findByText('广州市'))
 fireEvent.click(await screen.findByText('天河区'))
 fireEvent.click(screen.getByRole('button',{name:'创建学校'}))
 await waitFor(()=>expect(workspace.schoolProfiles.create).toHaveBeenCalledWith(expect.objectContaining({name:'新学校',province:'广东省',city:'广州市',area:'天河区'})),{timeout:5000})
})
it('requires coordinates before creating a school',async()=>{
 mount(true)
 fireEvent.click(screen.getByRole('button',{name:'创建学校'}))
 expect(await screen.findByText('请填写纬度',{}, {timeout:5000})).toBeTruthy()
 expect(await screen.findByText('请填写经度',{}, {timeout:5000})).toBeTruthy()
 expect(workspace.schoolProfiles.update).not.toHaveBeenCalled()
})
it('keeps the existing standard region when editing',async()=>{
 mount(true,{...school,province:'广东省',city:'广州市',area:'天河区'})
 fireEvent.click(screen.getByRole('button',{name:'保存资料'}))
 await waitFor(()=>expect(workspace.schoolProfiles.update).toHaveBeenCalledWith('school',expect.objectContaining({province:'广东省',city:'广州市',area:'天河区',revision:3})),{timeout:5000})
})
it('submits the revision and keeps school status out of a school administrator update',async()=>{
 mount(false,school)
 expect(screen.queryByLabelText('状态')).toBeNull()
 fireEvent.change(screen.getByLabelText('简称'),{target:{value:'示校'}})
 fireEvent.click(screen.getByRole('button',{name:'保存资料'}))
 await waitFor(()=>expect(workspace.schoolProfiles.update).toHaveBeenCalled(),{timeout:5000})
 const body=vi.mocked(workspace.schoolProfiles.update).mock.calls[0][1]
 expect(body).toMatchObject({short_name:'示校',revision:3});expect(body).not.toHaveProperty('status')
})
it('preserves local edits and disables overwrite after a revision conflict',async()=>{
 vi.mocked(workspace.schoolProfiles.update).mockRejectedValueOnce(Object.assign(new Error('修订冲突'),{status:409}))
 mount(true,school)
 fireEvent.change(screen.getByLabelText('名称'),{target:{value:'本地学校名称'}})
 fireEvent.click(screen.getByRole('button',{name:'保存资料'}))
 await screen.findByText('修订冲突',{}, {timeout:5000})
 expect(screen.getByLabelText('名称')).toHaveProperty('value','本地学校名称')
 expect(screen.getByRole('button',{name:'保存资料'})).toHaveProperty('disabled',true)
})
it('uses color pickers and saves normalized theme colors',async()=>{
 mount(true,school)
 const primary=screen.getByRole('group',{name:'主题主色'})
 expect(primary.querySelector('.ant-color-picker-trigger')).toBeTruthy()
 fireEvent.click(primary.querySelector('.ant-color-picker-trigger')!)
 await waitFor(()=>expect(document.querySelectorAll('.ant-color-picker-presets-color').length).toBeGreaterThan(1))
 fireEvent.click(document.querySelectorAll('.ant-color-picker-presets-color')[1])
 fireEvent.click(screen.getByRole('button',{name:'保存资料'}))
 await waitFor(()=>expect(workspace.schoolProfiles.update).toHaveBeenCalled(),{timeout:5000})
 expect(vi.mocked(workspace.schoolProfiles.update).mock.calls[0][1]).toMatchObject({theme_primary:'#1677FF'})
})
it('explains text color selection and applies a preset to the preview before saving', async () => {
 vi.mocked(workspace.schoolProfiles.update).mockResolvedValueOnce({ ...school, theme_text_color: '#1F2937', revision: 4 })
 mount(true, school)
 const textColor = within(screen.getByRole('group', { name: '主题文字色' }))
 const preview = screen.getByText('品牌头部预览').parentElement!
 expect(preview.style.color).toBe('rgb(255, 255, 255)')
 fireEvent.click(textColor.getByText('#FFFFFF'))
 const panel = (await screen.findByText('文字色预设 · 点击即选')).closest('.ant-color-picker')!
 expect(screen.getByText(/彩虹条只调色相/)).toBeTruthy()
 const preset = Array.from(panel.querySelectorAll<HTMLElement>('.ant-color-picker-presets-color .ant-color-picker-color-block-inner'))
   .find(swatch => swatch.style.backgroundColor === 'rgb(31, 41, 55)')
 expect(preset).toBeTruthy()
 fireEvent.click(preset!)
 expect(textColor.getByText('#1F2937')).toBeTruthy()
 expect(panel.querySelector('.ant-color-picker-presets-color-checked')).toBe(preset!.parentElement)
 await waitFor(() => expect(preview.style.color).toBe('rgb(31, 41, 55)'))
 expect(workspace.schoolProfiles.update).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button', { name: '保存资料' }))
 await waitFor(() => expect(workspace.schoolProfiles.update).toHaveBeenCalledWith(school.id, expect.objectContaining({
   theme_text_color: '#1F2937', theme_primary: school.theme_primary, theme_secondary: school.theme_secondary,
 })))
 await screen.findByText('学校资料已保存')
})
it('keeps the selected swatch in sync with a custom text color and clears it on preset selection', async () => {
 mount(true, school)
 const textColor = within(screen.getByRole('group', { name: '主题文字色' }))
 fireEvent.click(textColor.getByText('#FFFFFF'))
 const panel = (await screen.findByText('文字色预设 · 点击即选')).closest('.ant-color-picker')!
 const selectedSwatch = () => panel.querySelector<HTMLElement>('.ant-color-picker-presets-color-checked .ant-color-picker-color-block-inner')
 const hexInput = within(panel as HTMLElement).getByRole('textbox')

 fireEvent.change(hexInput, { target: { value: 'a1b2c3' } })
 expect(textColor.getByText('#A1B2C3')).toBeTruthy()
 expect(selectedSwatch()?.style.backgroundColor).toBe('rgb(161, 178, 195)')

 fireEvent.change(hexInput, { target: { value: '345678' } })
 expect(selectedSwatch()?.style.backgroundColor).toBe('rgb(52, 86, 120)')
 expect(panel.querySelectorAll('.ant-color-picker-presets-color')).toHaveLength(7)

 fireEvent.click(panel.querySelector('.ant-color-picker-presets-color')!)
 expect(textColor.getByText('#FFFFFF')).toBeTruthy()
 expect(selectedSwatch()?.style.backgroundColor).toBe('rgb(255, 255, 255)')
 expect(panel.querySelectorAll('.ant-color-picker-presets-color')).toHaveLength(6)
})
it('keeps the only create action with the school filters when the list fails to load', async () => {
 vi.mocked(workspace.schoolProfiles.platform).mockRejectedValueOnce(new Error('学校列表读取失败'))
 render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><Schools schools={[]} loading={false} refresh={async()=>{}} enter={()=>{}}/></QueryClientProvider>)
 const filters = within(screen.getByRole('group', { name: '学校列表筛选与操作' }))
 expect(filters.getByLabelText('搜索名称、简称或区域')).toBeTruthy()
 expect(filters.getByLabelText('筛选省份、城市或区域')).toBeTruthy()
 expect(filters.getByLabelText('状态筛选')).toBeTruthy()
 const create = filters.getByRole('button', { name: /^新\s*建$/ })
 expect(screen.getAllByRole('button', { name: /^新\s*建$/ })).toEqual([create])
 await screen.findByText('学校列表读取失败')
 fireEvent.click(create)
 const drawer = within(await screen.findByRole('dialog'))
 expect(drawer.getByText('新建学校')).toBeTruthy()
 expect(drawer.getByLabelText('名称')).toBeTruthy()
})

it('closes the create drawer and shows the created school name',async()=>{
 vi.mocked(workspace.schoolProfiles.platform).mockResolvedValue({items:[],page:{number:1,size:30,has_more:false}})
 vi.mocked(workspace.schoolProfiles.create).mockResolvedValue({...school,id:'new-school',name:'新学校',revision:1})
 render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><Schools schools={[]} loading={false} refresh={async()=>{}} enter={()=>{}}/></QueryClientProvider>)
 fireEvent.click(screen.getByRole('button',{name:/^新\s*建$/}))
 fireEvent.change(await screen.findByLabelText('名称'),{target:{value:'新学校'}})
 fireEvent.change(screen.getByLabelText('纬度'),{target:{value:'23.1'}})
 fireEvent.change(screen.getByLabelText('经度'),{target:{value:'113.3'}})
 await selectRegion()
 fireEvent.click(screen.getByRole('button',{name:/^创\s*建$/}))
 expect(await screen.findByText(/已创建「新学校」/,{}, {timeout:5000})).toBeTruthy()
 expect(screen.queryByText('资料与图片')).toBeNull()
})
it('shows regions and coordinates in merged columns',async()=>{
 const item={...school,id:'school-1',name:'示例学校',province:'广东省',city:'广州市',area:'天河区',latitude:23.129163,longitude:113.264435}
 vi.mocked(workspace.schoolProfiles.platform).mockResolvedValue({items:[item],page:{number:1,size:30,has_more:false}})
 render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><Schools schools={[]} loading={false} refresh={async()=>{}} enter={()=>{}}/></QueryClientProvider>)
 expect(await screen.findByRole('columnheader',{name:'地区'})).toBeTruthy()
 expect(screen.getByRole('columnheader',{name:'坐标'})).toBeTruthy()
 expect(screen.queryByRole('columnheader',{name:'省份'})).toBeNull()
 expect(screen.queryByRole('columnheader',{name:'纬度'})).toBeNull()
 expect(await screen.findByText('广东省 / 广州市 / 天河区')).toBeTruthy()
 expect(screen.getByText('23.129163, 113.264435')).toBeTruthy()
})
it('filters schools by the selected region',async()=>{
 vi.mocked(workspace.schoolProfiles.platform).mockResolvedValue({items:[],page:{number:1,size:30,has_more:false}})
 render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><Schools schools={[]} loading={false} refresh={async()=>{}} enter={()=>{}}/></QueryClientProvider>)
 const filter=screen.getByLabelText('筛选省份、城市或区域')
 fireEvent.mouseDown(filter)
 fireEvent.click(filter)
 fireEvent.click(await screen.findByText('广东省'))
 await waitFor(()=>expect(workspace.schoolProfiles.platform).toHaveBeenLastCalledWith(expect.objectContaining({province:'广东省',city:'',area:''}),expect.anything()),{timeout:5000})
})

function render(ui: Parameters<typeof renderView>[0]) { return renderView(<PermissionFixture>{ui}</PermissionFixture>) }
