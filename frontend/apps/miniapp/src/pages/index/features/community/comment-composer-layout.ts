export interface CommentComposerViewport {
  baselineHeight: number
  viewportHeight: number
  keyboardHeight: number
  safeBottom: number
  emojiOpen: boolean
  hasContext: boolean
  messageHeight: number
}

const positive = (value: number) => Number.isFinite(value) ? Math.max(0, value) : 0

export function commentComposerLayout(viewport: CommentComposerViewport) {
  const height = positive(viewport.viewportHeight)
  const keyboard = viewport.emojiOpen ? 0 : positive(viewport.keyboardHeight)
  const resized = Math.min(keyboard, Math.max(0, positive(viewport.baselineHeight) - height))
  const bottom = Math.max(0, keyboard - resized)
  const safePadding = keyboard ? 0 : positive(viewport.safeBottom)
  const available = Math.max(0, height - bottom - 8)
  const reserved = 56 + 52 + 24 + safePadding + (viewport.hasContext ? 44 : 0) + positive(viewport.messageHeight)
  const emojiHeight = viewport.emojiOpen ? Math.min(220, Math.max(0, available - reserved - 80)) : 0
  const inputMaxHeight = Math.min(158, Math.max(0, available - reserved - emojiHeight))
  return { bottom, safePadding, available, emojiHeight, inputMaxHeight, cramped: inputMaxHeight < 54 }
}
