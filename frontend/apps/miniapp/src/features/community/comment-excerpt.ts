/** Normalize controls/whitespace while retaining at most limit Unicode code points. */
export function commentExcerpt(value: string, limit = 80) {
  let result = '', count = 0, space = false
  for (const character of value) {
    if (count === limit) break
    const control = character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
    if (control || /\s/u.test(character)) { if (count) space = true; continue }
    if (space) {
      if (count === limit) break
      result += ' '; count++; space = false
    }
    if (count === limit) break
    result += character; count++
  }
  return result
}
