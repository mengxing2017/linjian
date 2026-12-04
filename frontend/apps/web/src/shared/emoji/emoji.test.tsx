import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { displaySegments, insertEmoji, platformEmoji, textExcerpt } from '@linjian/emoji-data'
import { EmojiText } from './emoji-text'
import { EmojiTextarea } from './emoji-textarea'
import { emojiApi } from '../../features/emoji/api'
afterEach(() => { cleanup(); vi.clearAllMocks() })
vi.mock('../../features/emoji/api', () => ({ emojiApi: { preview: vi.fn() } }))

it('uses controlled platform assets and English fallback on resource failure', () => {
  render(<EmojiText text="😀" />)
  const image = screen.getByRole('img', { name: ':grinning:' })
  expect(image.getAttribute('src')).toMatch(/^\/api\/v1\/emoji\/platform-v1\/[a-f0-9]{16}\/grinning.png$/)
  fireEvent.error(image)
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.getByText(':grinning:')).toBeTruthy()
})

it('keeps unsupported server shortcodes as text and never accepts arbitrary asset URLs', () => {
  render(<EmojiText text="👩‍💻" segments={[{ type: 'text', text: ':woman_technologist:' }, { type: 'emoji', id: 'https://evil.test/x', fallback: ':missing:' }]} />)
  expect(screen.queryByRole('img')).toBeNull()
  expect(document.body.textContent).toContain(':woman_technologist::missing:')
})

it('preserves complete graphemes, UTF-16 cursor offsets and scalar quotas', () => {
  expect(platformEmoji).toHaveLength(40)
  expect(insertEmoji('前😀后', '❤️', 3, 3, 10)).toEqual({ text: '前😀❤️后', cursor: 5 })
  expect(insertEmoji('a👨‍👩‍👧‍👦b', '😀', 3, 3, 20)?.text).toBe('a😀👨‍👩‍👧‍👦b')
  expect(insertEmoji('😀'.repeat(2000), '😀', 0, 0, 2000)).toBeUndefined()
  expect(textExcerpt('a👨‍👩‍👧‍👦z', 3)).toBe('a…')
  expect(displaySegments('', [{ type: 'text', text: '😀 :woman_technologist:' }])).toEqual([{ type: 'emoji', id: 'grinning', fallback: ':grinning:' }, { type: 'text', text: ' :woman_technologist:' }])
  expect(displaySegments('👩‍💻').some(item => item.type === 'emoji')).toBe(false)
})

it('inserts at the saved selection and only requests previews when opened', async () => {
  vi.mocked(emojiApi.preview).mockResolvedValue([{ type: 'text', text: ':woman_technologist:' }])
  function Editor() { const [value, setValue] = useState('前后'); return <EmojiTextarea aria-label="正文" school="school" value={value} onChange={setValue} limit={2000} /> }
  render(<Editor />)
  const input = screen.getByRole('textbox') as HTMLTextAreaElement
  input.focus(); input.setSelectionRange(1, 1); fireEvent.select(input)
  fireEvent.click(screen.getByRole('button', { name: '选择表情' }))
  fireEvent.click(await screen.findByRole('button', { name: '露齿笑' }))
  expect(input.value).toBe('前😀后')
  expect(emojiApi.preview).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: '👩‍💻' } })
  fireEvent.click(screen.getByRole('button', { name: '预览效果' }))
  await waitFor(() => expect(emojiApi.preview).toHaveBeenCalled())
  await screen.findByText(':woman_technologist:')
  expect(emojiApi.preview).toHaveBeenLastCalledWith('school', '👩‍💻', expect.any(AbortSignal))
})
