import { platformOperation } from '../../../../shared/platform-operation'
import type { Cancellation } from '../../../../features/school-context/api'
declare const wx: Partial<Pick<typeof uni, 'getPrivacySetting' | 'openPrivacyContract'>> | undefined
export type Coordinates = { latitude: number; longitude: number; coordinate_system: 'gcj02' }
export class LocationFailure extends Error {
  constructor(public readonly reason: 'denied' | 'failed', message: string) { super(message) }
}
export function normalizeCoordinates(latitude: number, longitude: number): Coordinates {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw new LocationFailure('failed', '定位结果无效，请重试或手动选择')
  return { latitude: Number(latitude.toFixed(6)), longitude: Number(longitude.toFixed(6)), coordinate_system: 'gcj02' }
}
export const location = {
  async privacyRequired(signal?: Cancellation) {
    const platform = typeof wx !== 'undefined' && typeof wx.getPrivacySetting === 'function' ? wx : uni
    if (typeof platform.getPrivacySetting !== 'function') throw new LocationFailure('failed', '当前微信不支持位置隐私授权，请升级微信或手动选择')
    return platformOperation<boolean>((resolve, reject) => platform.getPrivacySetting!({
      success: setting => resolve(setting.needAuthorization), fail: reject,
    }), '隐私授权状态读取超时，请重试或手动选择学校', { signal })
  },
  async openPrivacyContract() {
    const platform = typeof wx !== 'undefined' && typeof wx.openPrivacyContract === 'function' ? wx : uni
    if (typeof platform.openPrivacyContract !== 'function') throw new LocationFailure('failed', '当前微信无法打开隐私保护指引，请手动选择学校')
    return platformOperation<void>((resolve, reject) => platform.openPrivacyContract!({
      success: () => resolve(), fail: reject,
    }), '隐私保护指引打开超时，请重试')
  },
  async authorize(signal?: Cancellation) {
    const setting = await platformOperation<{ authSetting: { 'scope.userLocation'?: boolean } }>((resolve, reject) => {
      void uni.getSetting({}).then(resolve, reject)
    }, '权限状态读取超时，请重试或手动选择学校', { signal })
    if (signal?.aborted) return
    if (setting.authSetting['scope.userLocation'] === false) throw new LocationFailure('denied', '未授权位置，无法推荐学校；仍可手动搜索选择')
    if (!setting.authSetting['scope.userLocation']) {
      try { await uni.authorize({ scope: 'scope.userLocation' }) }
      catch { throw new LocationFailure('denied', '未授权位置，无法推荐学校；仍可手动搜索选择') }
    }
  },
  async locate(signal?: Cancellation): Promise<Coordinates> {
    try {
      const value = await platformOperation<{ latitude: number; longitude: number }>((resolve, reject) => {
        void uni.getLocation({ type: 'gcj02', isHighAccuracy: false }).then(resolve, reject)
      }, '定位超时，请重试或手动选择学校', { signal })
      return normalizeCoordinates(value.latitude, value.longitude)
    } catch { throw new LocationFailure('failed', '暂时无法获取位置，请检查系统和微信定位权限，或手动选择') }
  },
}
