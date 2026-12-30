import { useEffect, useState } from 'react'
import { Alert, Button, Image } from 'antd'
import { schoolChanges } from './api'

export function DocumentPreview({ request, document }: { request: string; document: string }) {
  const [src, setSrc] = useState('')
  const [error, setError] = useState('')
  const [decoded, setDecoded] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    let url = ''
    setSrc('')
    setError('')
    setDecoded(false)
    void schoolChanges.document(document, request, controller.signal).then(bytes => {
      if (controller.signal.aborted) return
      url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }))
      setSrc(url)
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '证件读取失败')
    })
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url) }
  }, [document, request, attempt])
  if (error) return <Alert type="error" title={error} action={<Button size="small" onClick={() => { setError(''); setSrc(''); setAttempt(value => value + 1) }}>重试预览</Button>} />
  return <>
    {!decoded && <span role="status">正在加载证明材料…</span>}
    {src && <Image src={src} width={240} preview={false} alt="本次换校的目标学校学生证明" style={{ opacity: decoded ? 1 : 0 }}
      onLoad={() => setDecoded(true)} onError={() => setError('证明材料无法显示，请重试')} />}
  </>
}
