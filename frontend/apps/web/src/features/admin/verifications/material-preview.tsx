import { Alert, Button, Image, Space } from 'antd'
import { useEffect, useState } from 'react'
import { verifications } from './api/client'

const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10]

type PreviewState =
  | { kind: 'loading' }
  | { kind: 'image'; url: string; decoded: boolean }
  | { kind: 'error'; message: string; unavailable?: boolean }

export function MaterialPreview({ materialId, name, onRefresh, busy, school, application, onPermissionError }: {
  materialId: string; name: string; onRefresh: () => void; busy: boolean
  school?: string; application: string; onPermissionError: () => void
}) {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<PreviewState>({ kind: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    let url: string | undefined

    async function load() {
      try {
        const bytes = school
          ? await verifications.schoolPreview(school, application, materialId, controller.signal)
          : await verifications.preview(materialId, true, controller.signal)
        if (controller.signal.aborted) return
        if (!bytes.byteLength) {
          setState({ kind: 'error', message: '材料图片响应为空，请重试。' })
          return
        }
        const header = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, pngSignature.length))
        if (!pngSignature.every((byte, index) => header[index] === byte)) {
          setState({ kind: 'error', message: '材料图片格式无效，请重试。' })
          return
        }
        url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }))
        setState({ kind: 'image', url, decoded: false })
      } catch (failure) {
        if (controller.signal.aborted) return
        const status = (failure as { status?: number } | null)?.status
        if (school && (status === 401 || status === 403 || status === 404)) onPermissionError()
        if (status === 404 || status === 410) {
          setState({ kind: 'error', message: '材料已不可查看，请刷新申请详情。', unavailable: true })
        } else {
          setState({ kind: 'error', message: failure instanceof Error ? failure.message : '材料读取失败，请重试。' })
        }
      }
    }

    void load()
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [materialId, attempt, school, application, onPermissionError])

  const image = state.kind === 'image' ? state : undefined
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <strong>{name}</strong>
    {(state.kind === 'loading' || (image && !image.decoded)) && <span role="status">正在加载材料…</span>}
    {state.kind === 'error' && <Alert type="error" title={state.message} action={state.unavailable
      ? <Button disabled={busy} onClick={onRefresh}>刷新详情</Button>
      : <Button disabled={busy} onClick={() => { setState({ kind: 'loading' }); setAttempt(value => value + 1) }}>重试预览</Button>} />}
    {image && <Image src={image.url} alt={name} preview={image.decoded}
      style={{ opacity: image.decoded ? 1 : 0 }}
      onLoad={() => setState(current => current.kind === 'image' && current.url === image.url ? { ...current, decoded: true } : current)}
      onError={() => setState(current => current.kind === 'image' && current.url === image.url
        ? { kind: 'error', message: '材料图片无法显示，请重试。' }
        : current)} />}
  </Space>
}
