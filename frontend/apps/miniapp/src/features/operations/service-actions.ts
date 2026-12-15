import type { EffectiveChannel, ActionOutcome } from './api'

declare const wx: { navigateToMiniProgram?: (options: {
  shortLink: string
  success: () => void
  fail: (error: { errMsg?: string }) => void
}) => void }

export function executeMiniProgram(shortLink: string, done: (outcome: 'api_success' | 'cancel' | 'fail' | 'unavailable') => void) {
  if (typeof wx === 'undefined' || !wx.navigateToMiniProgram) { done('unavailable'); return }
  try {
    wx.navigateToMiniProgram({
      shortLink,
      success: () => done('api_success'),
      fail: error => done(error.errMsg?.toLowerCase().includes('cancel') ? 'cancel' : 'fail'),
    })
  } catch { done('fail') }
}

export function executeServiceChannel(channel: EffectiveChannel, qrPath: string | undefined, done: (outcome: ActionOutcome) => void) {
  try { switch (channel.action.kind) {
    case 'mini_program':
      executeMiniProgram(channel.action.short_link, outcome => done(outcome === 'unavailable' ? 'fail' : outcome))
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
