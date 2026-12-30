import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Avatar } from 'antd'
import { miniappUsers } from './api'

export function UserAvatar({ url }: { url: string | null }) {
  const [src, setSrc] = useState('')
  const [near, setNear] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const { data } = useQuery({ queryKey: ['linjian', 'user-management-avatar', url], enabled: !!url && near,
    queryFn: ({ signal }) => miniappUsers.avatar(url!, signal), retry: false, gcTime: 30_000 })
  useEffect(() => {
    if (!root.current || typeof IntersectionObserver !== 'function') { setNear(true); return }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setNear(true); observer.disconnect() }
    }, { rootMargin: '160px' })
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!data) { setSrc(''); return }
    const object = URL.createObjectURL(new Blob([data]))
    setSrc(object)
    return () => URL.revokeObjectURL(object)
  }, [data])
  return <span ref={root}><Avatar src={src || undefined}>用户</Avatar></span>
}
