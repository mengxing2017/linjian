import { afterEach, expect, it, vi } from 'vitest'
import { executeServiceChannel } from '../src/pages/operations/features/operations/service-actions'
afterEach(()=>vi.unstubAllGlobals())
it('invokes mini-program navigation synchronously in the user gesture stack',()=>{
  const navigateToMiniProgram=vi.fn(),done=vi.fn()
  vi.stubGlobal('wx',{navigateToMiniProgram})
  executeServiceChannel({key:'mini',label:'访问服务',action:{kind:'mini_program',short_link:'#小程序://校园图书馆/FixtureToken'}},undefined,done)
  expect(navigateToMiniProgram).toHaveBeenCalledExactlyOnceWith({shortLink:'#小程序://校园图书馆/FixtureToken',success:expect.any(Function),fail:expect.any(Function)})
  navigateToMiniProgram.mock.calls[0][0].fail({errMsg:'navigateToMiniProgram:fail cancel'})
  expect(done).toHaveBeenCalledWith('cancel')
})
it('reports failure without falling back to a web link if native navigation is unavailable',()=>{
  vi.stubGlobal('wx',{})
  const navigateTo=vi.fn()
  vi.stubGlobal('uni',{navigateTo})
  const done=vi.fn()
  executeServiceChannel({key:'mini',label:'访问服务',action:{kind:'mini_program',short_link:'mp://FixtureToken'}},undefined,done)
  expect(done).toHaveBeenCalledExactlyOnceWith('fail')
  expect(navigateTo).not.toHaveBeenCalled()
})
it.each(['api_success','fail'] as const)('reports native navigation %s', outcome=>{
  const navigateToMiniProgram=vi.fn(),done=vi.fn()
  vi.stubGlobal('wx',{navigateToMiniProgram})
  executeServiceChannel({key:'mini',label:'访问服务',action:{kind:'mini_program',short_link:'mp://FixtureToken'}},undefined,done)
  const [options]=navigateToMiniProgram.mock.calls[0]
  if(outcome==='api_success') options.success()
  else options.fail({errMsg:'navigateToMiniProgram:fail invalid shortLink'})
  expect(done).toHaveBeenCalledExactlyOnceWith(outcome)
})
it('reports clipboard success rather than claiming the browser or service opened',()=>{
  const setClipboardData=vi.fn(),done=vi.fn()
  vi.stubGlobal('uni',{setClipboardData})
  executeServiceChannel({key:'copy',label:'复制链接',action:{kind:'copy_link',url:'https://service.example.com'}},undefined,done)
  setClipboardData.mock.calls[0][0].success()
  expect(done).toHaveBeenCalledWith('copy_success')
})
it('requires an authorized downloaded QR image and never claims a scan occurred',()=>{
  const previewImage=vi.fn(),done=vi.fn()
  vi.stubGlobal('uni',{previewImage})
  const channel={key:'qr',label:'二维码',action:{kind:'qr_code' as const,image_url:'/api/v1/schools/s/services/r/media?channel=qr'}}
  executeServiceChannel(channel,undefined,done)
  expect(done).toHaveBeenCalledWith('fail');expect(previewImage).not.toHaveBeenCalled()
  executeServiceChannel(channel,'local-image',done)
  previewImage.mock.calls[0][0].success()
  expect(done).toHaveBeenLastCalledWith('qr_displayed')
})
