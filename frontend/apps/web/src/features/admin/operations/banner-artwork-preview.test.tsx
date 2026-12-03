import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { BannerArtworkPreview } from './banner-artwork-preview'
afterEach(cleanup)
it('warns about a square oversized picture without cropping or blocking its use', () => {
  render(<BannerArtworkPreview picture={{ id: 'square', url: '/square', width: 800, height: 800, size_bytes: 600 * 1024 }} />)
  expect(screen.getByText(/当前 800×800，推荐 1500×500/)).toBeTruthy()
  expect(screen.getByText(/图片尺寸偏小/)).toBeTruthy()
  expect(screen.getByText(/图片超过建议的 500 KiB/)).toBeTruthy()
  expect(screen.getByAltText('广告横幅预览').style.objectFit).toBe('contain')
})
it('retains the selected picture byte metadata and does not warn for the recommended artwork', () => {
  render(<BannerArtworkPreview picture={{ id: 'banner', url: '/banner', width: 1500, height: 500, size_bytes: 200 * 1024 }} />)
  expect(screen.getByText('实际尺寸：1500×500 px · 200 KiB')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
})
