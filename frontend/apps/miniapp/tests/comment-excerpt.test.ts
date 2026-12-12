import { expect, it } from 'vitest'
import { commentExcerpt } from '../src/pages/index/features/community/comment-excerpt'
const original = (value: string) => [...[...value].map(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127 ? ' ' : character).join('').replace(/\s+/gu, ' ').trim()].slice(0, 80).join('')
it('preserves quote whitespace, control and Unicode semantics while bounding output', () => {
  for (const value of ['\n\t姓名\u007f 😀\u00a0内容 \r', '😀'.repeat(2000), ' '.repeat(2000), '字'.repeat(79) + ' \n 后续', '', 'a\u0000b']) {
    expect(commentExcerpt(value)).toBe(original(value))
  }
})
