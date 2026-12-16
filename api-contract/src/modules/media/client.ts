import type { Cancellation, Client, TransportRequest } from '../../http/client'
import { schoolPath } from '../schools/path'
import type { UploadPurpose, UploadedMedia } from './types'
import { uploadKey } from './upload-key'

export function createMediaClient(client: Client) {
  return {
    source: (school: string, asset: string) => `${schoolPath(school)}/media/${encodeURIComponent(asset)}`,
    upload: async (school: string, bytes: ArrayBuffer, purpose: UploadPurpose, key = uploadKey()) => {
      if (!bytes.byteLength || bytes.byteLength > 5 * 1024 * 1024) throw new Error('图片须为非空文件且不能超过 5 MiB')
      return client.requestResource<UploadedMedia>(
        `${schoolPath(school)}/media?purpose=${purpose}&key=${encodeURIComponent(key)}`,
        'POST',
        bytes,
      )
    },
    lease: (school: string, draft: string, asset_ids: string[]) =>
      client.requestResource<{ id: string; lease_days: number }>(
        `${schoolPath(school)}/media-draft-leases/${encodeURIComponent(draft)}`,
        'PUT',
        { asset_ids },
      ),
    download(school: string, path: string, signal?: Cancellation, variant?: 'feed', priority?: TransportRequest['priority']) {
      const entryPrefix = `${schoolPath(school)}/home-entries/`
      const popupPrefix = `${schoolPath(school)}/home-popup-images/`
      const isEntry = path.startsWith(entryPrefix)
      if (isEntry || path.startsWith(popupPrefix)) {
        const relative = path.slice((isEntry ? entryPrefix : popupPrefix).length)
        const match = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/image)?\?revision=([1-9][0-9]{0,18})$/i.exec(relative)
        const revision = match?.[3]
        if (!revision || match?.[0] !== relative || Boolean(match?.[2]) !== isEntry || (revision.length === 19 && revision > '9223372036854775807')) {
          throw new Error(isEntry ? '快捷入口图片地址无效' : '弹窗图片地址无效')
        }
        return client.requestBinary(path, signal, priority)
      }
      const pathname = path.split('?')[0]
      const prefix =
        ['media', 'operation-media', 'resource-artwork', 'customer-images']
          .map((kind) => `${schoolPath(school)}/${kind}/`)
          .find((prefix) => pathname.startsWith(prefix)) ??
        (pathname.startsWith(`${schoolPath(school)}/feedback/`)
          ? `${schoolPath(school)}/feedback/`
          : `${schoolPath(school)}/media/`)
      if (
        !pathname.startsWith(prefix) ||
        !(
          /^[0-9a-f-]{36}$/i.test(pathname.slice(prefix.length)) ||
          (prefix.endsWith('/customer-images/') &&
            /^(business|join|service)$/.test(pathname.slice(prefix.length))) ||
          new RegExp(
            `^${schoolPath(school)}/feedback/[0-9a-f-]{36}/images/[0-9a-f-]{36}$`,
            'i',
          ).test(pathname)
        )
      )
        throw new Error('图片必须属于当前学校')
      const downloadPath = variant && pathname.startsWith(`${schoolPath(school)}/media/`)
        ? `${pathname}?variant=${variant}` : path
      return client.requestBinary(downloadPath, signal, priority)
    },
  }
}
