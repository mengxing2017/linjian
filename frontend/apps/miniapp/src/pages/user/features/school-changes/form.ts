import type { SchoolChangePolicy, SchoolChangeSubmission } from './api'

export type Field = 'target' | 'relationship' | 'name' | 'number' | 'reason' | 'documents' | 'consent'
export type FieldErrors = Partial<Record<Field, string>>
export type Draft = Omit<SchoolChangeSubmission, 'student_relationship' | 'submission_key'> & {
  student_relationship: SchoolChangeSubmission['student_relationship'] | ''
}

export function materialError(sizes: number[], policy: SchoolChangePolicy) {
  if (sizes.length > policy.max_documents) return '材料数量超过上限，请移除多余材料'
  if (sizes.some(size => size > policy.max_file_bytes)) return '有材料超过单张大小限制，请重选'
  if (sizes.reduce((sum, size) => sum + size, 0) > policy.max_total_bytes) return '材料总大小超过限制，请移除或重选'
  return ''
}

export function validateDraft(draft: Draft, sizes: number[], policy: SchoolChangePolicy): FieldErrors {
  const errors: FieldErrors = {}
  if (!draft.to_school_id) errors.target = '请选择目标学校'
  if (!draft.student_relationship) errors.relationship = '请选择学生关系'
  if (!draft.declared_student_name) errors.name = '请填写姓名'
  if (policy.student_number_required && !draft.declared_student_number) errors.number = '请填写学生编号'
  if (!draft.reason) errors.reason = '请填写申请原因'
  const materials = sizes.length ? materialError(sizes, policy) : '请至少上传一张证明材料'
  if (materials) errors.documents = materials
  if (draft.consent_version !== policy.version) errors.consent = '请阅读并确认当前处理告知'
  return errors
}

export function keyboardViewport(normal: number, current: number, keyboard: number) {
  const bottom = keyboard ? Math.max(0, Math.min(current, normal - keyboard)) : current
  return { bottom, inset: current - bottom }
}
