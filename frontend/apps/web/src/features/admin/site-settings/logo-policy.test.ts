import { afterEach, expect, it, vi } from 'vitest'
import { validateLogoFile } from './logo-policy'

afterEach(() => vi.unstubAllGlobals())

it('rejects unsupported files before decoding', async () => {
  for (const file of [new File(['gif'], 'logo.gif', { type: 'image/gif' }), new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'logo.png', { type: 'image/png' })])
    await expect(validateLogoFile(file)).rejects.toThrow()
})

it('validates dimensions and closes image resources even when the shape is invalid', async () => {
  const close = vi.fn()
  const decode = vi.fn().mockResolvedValue({ width: 128, height: 128, close })
  vi.stubGlobal('createImageBitmap', decode)
  const file = new File(['png'], 'logo.png', { type: 'image/png' })
  await validateLogoFile(file)
  expect(close).toHaveBeenCalledTimes(1)
  for (const shape of [{ width: 64, height: 64 }, { width: 2049, height: 128 }, { width: 256, height: 128 }]) {
    decode.mockResolvedValue({ ...shape, close })
    await expect(validateLogoFile(file)).rejects.toThrow()
  }
  expect(close).toHaveBeenCalledTimes(4)
})
