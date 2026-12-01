import { afterEach, expect, it, vi } from 'vitest'
import { contactQrProblem, validateContactQr } from './contact-qr-policy'

afterEach(() => vi.unstubAllGlobals())
it('checks exact byte and dimension budgets without affecting non-QR policies', () => {
  expect(contactQrProblem({ size_bytes: 524288, width: 256, height: 1600, mime_type: 'image/png' })).toBeUndefined()
  expect(contactQrProblem({ size_bytes: 524289, width: 256, height: 256, mime_type: 'image/png' })).toContain('512 KiB')
  expect(contactQrProblem({ size_bytes: 100, width: 255, height: 256, mime_type: 'image/png' })).toContain('256px')
  expect(contactQrProblem({ size_bytes: 100, width: 256, height: 1601, mime_type: 'image/png' })).toContain('1600px')
  expect(contactQrProblem({ size_bytes: 100, width: 256, height: 256, mime_type: 'image/gif' })).toContain('静态 PNG/JPEG')
  expect(contactQrProblem({ width: 256, height: 256 })).toContain('信息不足')
})
it('rejects oversized and unsupported files before reading or decoding', async () => {
  await expect(validateContactQr(new File([new Uint8Array(524289)], 'qr.png', { type: 'image/png' }))).rejects.toThrow('512 KiB')
  await expect(validateContactQr(new File(['gif'], 'qr.gif', { type: 'image/gif' }))).rejects.toThrow('静态 PNG/JPEG')
})
it('releases object URLs after successful decode and dimension rejection', async () => {
  const revoke = vi.fn()
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:qr', revokeObjectURL: revoke })
  let width = 600
  vi.stubGlobal('Image', class {
    naturalWidth = width
    naturalHeight = 600
    onload?: () => void
    set src(_value: string) { this.onload?.() }
  })
  const file = new File(['png'], 'qr.png', { type: 'image/png' })
  await validateContactQr(file)
  width = 1601
  await expect(validateContactQr(file)).rejects.toThrow('1600px')
  expect(revoke).toHaveBeenCalledTimes(2)
})
