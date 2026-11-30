interface WindowMetrics {
  windowWidth?: number
  statusBarHeight?: number
  safeArea?: { top?: number }
}

interface CapsuleMetrics {
  top?: number
  bottom?: number
  left?: number
  right?: number
  height?: number
}

export function homeTopbarLayout(window: WindowMetrics = {}, capsule: CapsuleMetrics = {}) {
  const width = Number.isFinite(window.windowWidth) && window.windowWidth! >= 180 && window.windowWidth! <= 10000
    ? window.windowWidth! : 375
  const inset = window.statusBarHeight ?? window.safeArea?.top
  const statusBarHeight = Number.isFinite(inset) && inset! >= 0 && inset! <= 100 ? inset! : 24
  const { top, bottom, left, right, height } = capsule
  const validCapsule = [top, bottom, left, right, height].every(value => Number.isFinite(value)) &&
    top! >= statusBarHeight && top! - statusBarHeight <= 32 &&
    height! >= 16 && height! <= 64 && Math.abs(bottom! - top! - height!) <= 1 &&
    left! >= 72 && right! > left! && right! <= width && bottom! <= statusBarHeight + 100
  const rowHeight = validCapsule ? Math.max(44, bottom! - statusBarHeight + Math.min(16, top! - statusBarHeight)) : 44
  const rightInset = validCapsule ? width - left! + 8 : Math.min(112, width - 72)
  return { statusBarHeight, rowHeight, rightInset, totalHeight: statusBarHeight + rowHeight }
}
