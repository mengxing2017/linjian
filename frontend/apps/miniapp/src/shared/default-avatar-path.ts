const pattern = /^\/api\/v1\/miniapp\/default-avatar-assets\/(student-v1-(?:0[1-9]|[12][0-9]|30))$/

export function defaultAvatarKey(source: string) {
  const match = pattern.exec(source)
  if (match?.[0] === source) return match[1]
}
