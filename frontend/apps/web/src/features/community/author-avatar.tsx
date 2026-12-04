import { useEffect, useState } from 'react'
import { Avatar } from 'antd'
import fallback from '../../assets/avatar.png'
import { acquireAuthorAvatar } from './author-avatar-cache'

type Props = {
  school: string
  userId: string
  authorId: string | null
  source?: string | null
  version?: string | null
  size?: number
}

export function AuthorAvatar(props: Props) {
  const identity = JSON.stringify([props.userId, props.school, props.authorId, props.version ?? props.source])
  return <AvatarImage key={JSON.stringify([identity, props.source])} {...props} identity={identity} />
}

function AvatarImage({ identity, source, authorId, size = 36 }: Props & { identity: string }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    if (!source || !authorId) return
    let live = true
    const owner = acquireAuthorAvatar(identity, source)
    void owner.ready.then(url => { if (live) setSrc(url) }).catch(() => {})
    return () => {
      live = false
      owner.release()
    }
  }, [identity, source, authorId])
  return <Avatar className="community-author-avatar" size={size} src={<img src={src || fallback} alt="" onError={event => {
    if (event.currentTarget.getAttribute('src') !== fallback) event.currentTarget.src = fallback
  }} />} aria-hidden="true" />
}
