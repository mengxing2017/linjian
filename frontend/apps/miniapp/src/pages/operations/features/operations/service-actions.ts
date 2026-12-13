import type { EffectiveChannel, ActionOutcome } from '../../../../features/operations/api'

declare const wx: { navigateToMiniProgram?: (options: {
  shortLink: string
  success: () => void
  fail: (error: { errMsg?: string }) => void
}) => void }

export function executeServiceChannel(channel: EffectiveChannel, qrPath: string | undefined, done: (outcome: ActionOutcome) => void) {
  const failure = (error: { errMsg?: string }) => done(error.errMsg?.toLowerCase().includes('cancel') ? 'cancel' : 'fail')
  try { switch (channel.action.kind) {
    case 'mini_program':
      if (typeof wx === 'undefined' || !wx.navigateToMiniProgram) { done('fail'); break }
      wx.navigateToMiniProgram({ shortLink: channel.action.short_link, success: () => done('api_success'), fail: failure })
      break
    case 'copy_link':
      uni.setClipboardData({ data: channel.action.url, success: () => done('copy_success'), fail: () => done('fail') })
      break
    case 'qr_code':
      if (!qrPath) { done('fail'); return }
      uni.previewImage({ urls: [qrPath], success: () => done('qr_displayed'), fail: () => done('fail') })
      break
    default:
      done('fail')
  } } catch { done('fail') }
}
