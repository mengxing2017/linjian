import type { Cancellation, Client } from '../../http/client'
import { decodeResource, invalidDocument, object } from '../../http/protocol'

export type Kind = 'student' | 'merchant'
export type Purpose = 'student' | 'license' | 'portrait' | 'emblem'
export type Status = 'pending' | 'approved' | 'rejected' | 'withdrawn'
export type Business = { subject: 'enterprise' | 'individual'; name: string; tax_number: string; address: string; scope: string }
export type Material = { id: string; purpose: Purpose }
export type Qualification = { id: string; kind: Kind; expires_at: string }
export type Application = {
  id: string; school_id: string; school_name: string; account_id: string; applicant: string
  kind: Kind; status: Status; revision: number; submitted_at: string; deadline: string; reason: string | null
  business: Business | null; qualification_id: string | null; expires_at: string | null; materials: Material[]
}
export type Submission = { id: string; kind: Kind; materials: string[]; student_number?: string; business?: Business }

const own = '/api/v1/miniapp/verification-applications'
const platform = '/api/v1/platform/verification-applications'
const segment = encodeURIComponent
const schoolApplications = (school: string) => `/api/v1/schools/${segment(school)}/verification-applications`
const schoolApplication = (school: string, id: string) => `${schoolApplications(school)}/${segment(id)}`

function application(value: unknown): Application {
  if (!object(value) || typeof value.id !== 'string' || typeof value.revision !== 'number' ||
    !['student', 'merchant'].includes(String(value.kind)) || !['pending', 'approved', 'rejected', 'withdrawn'].includes(String(value.status)) ||
    !Array.isArray(value.materials) || !value.materials.every(item => object(item) && typeof item.id === 'string' && ['student', 'license', 'portrait', 'emblem'].includes(String(item.purpose)))) return invalidDocument()
  return value as Application
}

export function createVerificationsClient(client: Pick<Client, 'requestResource' | 'requestDocument' | 'requestBinary'>) {
  async function list(path: string, signal?: Cancellation) {
    const document = await client.requestDocument(path, 'GET', undefined, signal)
    if (!Array.isArray(document.data)) return invalidDocument()
    const qualifications = document.meta?.qualifications ?? []
    if (!Array.isArray(qualifications) || !qualifications.every(item => object(item) && typeof item.id === 'string' && typeof item.expires_at === 'string' && ['student', 'merchant'].includes(String(item.kind)))) return invalidDocument()
    return { items: document.data.map(resource => application(decodeResource(resource))), qualifications: qualifications as Qualification[], page: document.meta?.page }
  }
  return {
    own: (page = 1) => list(`${own}?page[number]=${page}`),
    pending: async (kind: Kind) => (await list(`${own}?status=pending&kind=${segment(kind)}`)).items[0],
    list: (filters: { status: string; kind: string; school: string; page: number }) => list(`${platform}?status=${segment(filters.status)}${filters.kind ? `&kind=${segment(filters.kind)}` : ''}${filters.school ? `&school_id=${segment(filters.school)}` : ''}&page[number]=${filters.page}`),
    policy: () => client.requestResource<{ max_student_images: number; max_image_bytes: number }>('/api/v1/miniapp/verifications/policy'),
    upload: (purpose: Purpose, bytes: ArrayBuffer) => client.requestResource<Material>(`/api/v1/miniapp/verification-materials?purpose=${segment(purpose)}`, 'POST', bytes),
    submit: async (input: Submission) => application(await client.requestResource(own, 'POST', input)),
    detail: async (id: string, admin = false) => application(await client.requestResource(`${admin ? platform : own}/${segment(id)}`)),
    withdraw: (item: Application) => client.requestResource(`${own}/${segment(item.id)}/withdrawals`, 'POST', { revision: item.revision }),
    cancel: (id: string) => client.requestResource(`/api/v1/miniapp/merchant-verifications/${segment(id)}/cancellations`, 'POST'),
    decide: (item: Application, decision: 'approved' | 'rejected', reason: string) => client.requestResource(`${platform}/${segment(item.id)}/decisions`, 'POST', { revision: item.revision, decision, reason }),
    revoke: (id: string, reason: string) => client.requestResource(`/api/v1/platform/verification-qualifications/${segment(id)}/revocations`, 'POST', { reason }),
    number: (id: string) => client.requestResource<{ student_number: string }>(`${platform}/${segment(id)}/student-number`),
    preview: (id: string, admin = false, signal?: Cancellation, priority: 'interaction' | 'background' = 'interaction') => client.requestBinary(`/api/v1/${admin ? 'platform' : 'miniapp'}/verification-materials/${segment(id)}`, signal, priority),
    schoolList: (school: string, filters: { status: string; kind: string; page: number }, signal?: Cancellation) => list(`${schoolApplications(school)}?status=${segment(filters.status)}${filters.kind ? `&kind=${segment(filters.kind)}` : ''}&page[number]=${filters.page}`, signal),
    schoolDetail: async (school: string, id: string, signal?: Cancellation) => application(await client.requestResource(schoolApplication(school, id), 'GET', undefined, signal)),
    schoolDecide: async (school: string, item: Application, decision: 'approved' | 'rejected', reason: string, signal?: Cancellation) => application(await client.requestResource(`${schoolApplication(school, item.id)}/decisions`, 'POST', { revision: item.revision, decision, reason }, signal)),
    schoolNumber: (school: string, id: string, signal?: Cancellation) => client.requestResource<{ student_number: string }>(`${schoolApplication(school, id)}/student-number`, 'GET', undefined, signal),
    schoolPreview: (school: string, id: string, material: string, signal?: Cancellation) => client.requestBinary(`${schoolApplication(school, id)}/materials/${segment(material)}`, signal),
  }
}
