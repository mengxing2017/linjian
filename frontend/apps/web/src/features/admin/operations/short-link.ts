export function shortLinkProblem(value: string, required: boolean) {
  const link = value.trim()
  if (!link) return required ? '请粘贴微信小程序短链' : ''
  const nativeLink = /^#小程序:\/\/([\s\S]+)\/([A-Za-z0-9_-]+)$/.exec(link)
  if (Array.from(link).length > 4096 || /\p{Cc}/u.test(link) || !(/^mp:\/\/[A-Za-z0-9_-]+$/.test(link) || nativeLink?.[1].trim())) {
    return '请粘贴从微信小程序菜单复制的短链'
  }
  return ''
}
