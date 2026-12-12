import { expect, it } from 'vitest'
import { commentComposerLayout, type CommentComposerViewport } from '../src/pages/index/features/community/comment-composer-layout'

const viewport: CommentComposerViewport = { baselineHeight: 724, viewportHeight: 724, keyboardHeight: 300, safeBottom: 34, emojiOpen: false, hasContext: false, messageHeight: 0 }

it('moves the entire panel above an overlay keyboard without adding a second safe inset', () => {
  expect(commentComposerLayout(viewport)).toMatchObject({ bottom: 300, safePadding: 0, available: 416, inputMaxHeight: 158, cramped: false })
})

it('subtracts only keyboard overlap not already consumed by viewport resizing', () => {
  expect(commentComposerLayout({ ...viewport, viewportHeight: 424 })).toMatchObject({ bottom: 0, available: 416 })
  expect(commentComposerLayout({ ...viewport, viewportHeight: 624 })).toMatchObject({ bottom: 200, available: 416 })
})

it('uses a single safe inset and makes emoji and keyboard reservations mutually exclusive', () => {
  expect(commentComposerLayout({ ...viewport, keyboardHeight: 0 })).toMatchObject({ bottom: 0, safePadding: 34 })
  expect(commentComposerLayout({ ...viewport, emojiOpen: true })).toMatchObject({ bottom: 0, safePadding: 34, emojiHeight: 220, cramped: false })
})

it('reserves reply and error space while keeping the toolbar outside the textarea', () => {
  const layout = commentComposerLayout({ ...viewport, keyboardHeight: 390, hasContext: true, messageHeight: 88 })
  expect(layout.inputMaxHeight).toBe(62)
  expect(layout.cramped).toBe(false)
  expect(layout.bottom + layout.available).toBeLessThan(viewport.viewportHeight)
})

it('bounds invalid heights and explicitly reports insufficient room instead of using a negative input height', () => {
  expect(commentComposerLayout({ ...viewport, keyboardHeight: Number.NaN, safeBottom: -10 })).toMatchObject({ bottom: 0, safePadding: 0 })
  expect(commentComposerLayout({ ...viewport, keyboardHeight: 900 })).toMatchObject({ available: 0, inputMaxHeight: 0, cramped: true })
  expect(commentComposerLayout({ ...viewport, baselineHeight: Number.POSITIVE_INFINITY, viewportHeight: 200, keyboardHeight: 100 })).toMatchObject({ inputMaxHeight: 0, cramped: true })
})
