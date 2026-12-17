interface Preview { school: string; post: string; target: string; account?: string; text: string }
let preview: Preview | undefined
export function setReportPreview(value: Preview) { preview = value }
export function takeReportPreview(school: string, post: string, target: string, account?: string) {
  const value = preview
  preview = undefined
  return value && value.school === school && value.post === post && value.target === target && value.account === account ? value.text : ''
}
