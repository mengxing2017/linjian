export function postDraftKey(account: string | undefined, school: string, post?: string) {
  return `linjian:draft:v3:${account}:${school}:${post ?? 'new'}`
}
