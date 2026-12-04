import { useState } from 'react'
import { displaySegments, emojiById } from '@linjian/emoji-data'
import './emoji.css'
function EmojiImage({ id, fallback }: { id: string; fallback: string }) {
  const entry = emojiById.get(id)
  const [failed, setFailed] = useState(false)
  return entry && !failed ? <img className="platform-emoji" src={entry.path} alt={fallback} title={entry.label} loading="lazy" onError={() => setFailed(true)} /> : <>{fallback}</>
}
export function EmojiText({ text, segments, prefix = '' }: { text: unknown; segments?: unknown; prefix?: string }) {
  return <span className="platform-emoji-text">{prefix}{displaySegments(text, segments).map((part, index) => part.type === 'text'
    ? part.text : <EmojiImage key={`${index}:${part.id}`} id={part.id} fallback={part.fallback} />)}</span>
}
