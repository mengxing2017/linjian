interface DialogContent {
  width?: number
  description: string
  sourceNote: string
  note: string
  error: string
}

interface DialogMeasurements {
  windowHeight?: number
  availableHeight?: number
  headerHeight?: number
  footerHeight?: number
  contentHeight: number
  hasAction: boolean
}

function positive(value: number | undefined, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

export function contactDialogContentHeight(content: DialogContent) {
  const width = positive(content.width, 375)
  const bodyWidth = Math.max(80, width * 640 / 750 - 40)
  const textHeight = (value: string, size: number) => value.split('\n').reduce((height, line) => height + Math.max(1, Math.ceil(Array.from(line).length * size / bodyWidth)) * size * 1.6, 0)
  const imageHeight = content.error ? textHeight(content.error, 14) + 32 : width * 400 / 750
  return Math.ceil(16 + textHeight(content.description, 13) + 8 + imageHeight +
    (content.sourceNote ? 12 + textHeight(content.sourceNote, 12) : 0) +
    (content.note.trim() ? 12 + textHeight(content.note, 12) : 0))
}

export function contactDialogLayout(input: DialogMeasurements) {
  const windowHeight = positive(input.windowHeight, 640)
  const availableHeight = positive(input.availableHeight, Math.max(1, windowHeight - 64))
  const maxHeight = Math.max(1, Math.floor(Math.min(windowHeight * .84, availableHeight)))
  const headerHeight = positive(input.headerHeight, 52)
  const footerHeight = input.hasAction ? positive(input.footerHeight, 69) : 0
  const inlineAction = input.hasAction && maxHeight - headerHeight - footerHeight < 44
  const contentHeight = positive(input.contentHeight, 1)
  const bodyHeight = Math.max(1, Math.min(Math.ceil(contentHeight), Math.floor(maxHeight - headerHeight - (inlineAction ? 0 : footerHeight))))
  return { maxHeight, bodyHeight, inlineAction }
}
