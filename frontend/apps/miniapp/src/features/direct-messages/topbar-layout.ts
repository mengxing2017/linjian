import { homeTopbarLayout } from '../../shared/home-topbar-layout'

export function messageTopbarLayout(
  window: Parameters<typeof homeTopbarLayout>[0] = {},
  capsule: Parameters<typeof homeTopbarLayout>[1] = {},
  hostFontSize = 16,
) {
  const base = homeTopbarLayout(window, capsule)
  const measuredWidth = window?.windowWidth
  const width = Number.isFinite(measuredWidth) && measuredWidth! >= 180 && measuredWidth! <= 10000 ? measuredWidth! : 375
  const fontScale = Number.isFinite(hostFontSize) && hostFontSize > 0 ? Math.max(1, Math.min(2, hostFontSize / 16)) : 1
  const availableWidth = width - base.rightInset - 12
  const tabsWidth = (56 * fontScale + 16) * 2 + 12
  const touchHeight = Math.ceil(44 * fontScale)
  const rowHeight = Math.max(base.rowHeight, touchHeight * (availableWidth >= tabsWidth ? 1 : 2))
  return {
    ...base, rowHeight, totalHeight: base.statusBarHeight + rowHeight, fontScale, touchHeight,
    filterInHeader: fontScale === 1 && availableWidth >= tabsWidth + 68,
  }
}

export type MessageTopbarLayout = ReturnType<typeof messageTopbarLayout>
