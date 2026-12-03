import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ThumbnailGallery } from './image-thumbnail'

afterEach(cleanup)

it('keeps nine images behind one fixed thumbnail and opens the complete group', async () => {
  const sources = Array.from({ length: 9 }, (_, i) => `/image-${i}.png`)
  const view = render(<ThumbnailGallery sources={sources} label="反馈图片" width={50} showCount />)
  expect(within(view.container).getAllByRole('img')).toHaveLength(1)
  const thumbnail = screen.getByRole('button', { name: '预览反馈图片' })
  expect(thumbnail.style.height).toBe('50px')
  expect(thumbnail.style.width).toBe('50px')
  expect(within(thumbnail).getByAltText('反馈图片').style.objectFit).toBe('contain')
  const trigger = screen.getByRole('button', { name: '查看反馈图片，共 9 张' })
  trigger.focus()
  fireEvent.click(trigger)
  await screen.findByText('1 / 9')
  // Escape is handled by the real Ant Design preview, rather than an in-cell expansion.
  fireEvent.keyDown(document.activeElement!, { key: 'Escape', code: 'Escape', keyCode: 27 })
  await waitFor(() => expect(screen.queryByText('1 / 9')).toBeNull())
  expect(within(view.container).getAllByRole('img')).toHaveLength(1)
  expect(thumbnail.style.height).toBe('50px')
})

it('keeps decode failures in the same slot and allows retrying the image', async () => {
  render(<ThumbnailGallery sources={['/portrait.png']} label="长图" />)
  fireEvent.error(screen.getByAltText('长图'))
  const retry = await screen.findByRole('button', { name: '重试长图' })
  expect(retry.style.height).toBe('56px')
  fireEvent.click(retry)
  expect(screen.getByRole('button', { name: '预览长图' }).style.height).toBe('56px')
  expect(screen.getByAltText('长图').getAttribute('src')).toBe('/portrait.png')
})
