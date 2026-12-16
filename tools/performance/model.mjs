export const readOperations = ['summaries', 'detail', 'threads', 'interaction']
export const writeOperations = ['post', 'comment']

export function chooseOperation(kind, sequence, variant = '') {
  const bucket = sequence % 100
  if (kind === 'read') {
    if (variant === 'first-page') return 'summaries'
    return bucket < 50 ? 'summaries' : bucket < 80 ? 'detail' : bucket < 95 ? 'threads' : 'interaction'
  }
  if (variant === 'posts') return 'post'
  if (variant === 'comments') return 'comment'
  return bucket < 70 ? 'post' : 'comment'
}

export function contentFor(marker, operation, sequence) {
  const bucket = sequence % 100
  const sizes = operation === 'post' ? [1024, 4096, 16384] : [512, 1024, 2048]
  const size = sizes[bucket < 70 ? 0 : bucket < 95 ? 1 : 2]
  const pattern = '校园 abc，讨论。\n'
  const prefix = `${marker}\n`
  const repeats = Math.max(0, Math.floor((size - utf8Size(prefix)) / utf8Size(pattern)))
  return (prefix + pattern.repeat(repeats)).trimEnd()
}

export function utf8Size(value) {
  return encodeURIComponent(value).replace(/%[A-F\d]{2}/gi, 'x').length
}

export function requestFor(operation, user, sample, sequence, content, variant = '') {
  const prefix = `/api/v1/schools/${user.school_id}`
  const ids = sample.post_ids
  const index = sequence % 10 < 8 ? sequence % Math.min(10, ids.length) : sequence % ids.length
  const post = ids[index]
  const page = sequence % 10 < 7 ? 1 : sequence % 2 ? Math.min(10, sample.max_page) : sample.max_page
  const request = { operation, school: user.school_id, actor: user.account_id, post, method: 'GET' }
  if (operation === 'summaries' && variant === 'first-page') return { ...request, path: `${prefix}/post-summaries?page[number]=1&page[size]=10` }
  if (operation === 'summaries') return { ...request, path: `${prefix}/post-summaries?page[number]=${page}&page[size]=20` }
  if (operation === 'detail') return { ...request, path: `${prefix}/posts/${post}` }
  if (operation === 'threads') return { ...request, path: `${prefix}/posts/${post}/comment-threads?page[number]=1&page[size]=20` }
  if (operation === 'interaction') return { ...request, path: `${prefix}/posts/${post}/interaction-state` }
  const type = operation === 'post' ? 'posts' : 'comments'
  const attributes = operation === 'post' ? { title: '性能测试纯文字', content, image_asset_ids: [], tags: [] } : { content, parent_id: null }
  return { ...request, method: 'POST', path: operation === 'post' ? `${prefix}/posts` : `${prefix}/posts/${post}/comments`,
    body: JSON.stringify({ data: { type, attributes } }) }
}

export function validDocument(request, status, document) {
  if (status !== 200 || !document || document.errors || !document.data) return false
  const collections = { summaries: 'post-summaries', threads: 'comment-threads' }
  const expectedType = collections[request.operation] || { detail: 'posts', interaction: 'post-interaction-states', post: 'posts', comment: 'comments' }[request.operation]
  const collection = Object.hasOwn(collections, request.operation)
  if (Array.isArray(document.data) !== collection) return false
  const rows = collection ? document.data : [document.data]
  if (request.operation === 'summaries' && rows.length === 0) return false
  return rows.every(row => {
    const attributes = row.attributes
    if (row.type !== expectedType || typeof row.id !== 'string' || !attributes || attributes.school_id !== request.school) return false
    if (request.operation === 'summaries' && (typeof attributes.excerpt !== 'string' || attributes.audit_status !== 'approved' || attributes.visibility !== 'visible')) return false
    if (request.operation === 'detail' && row.id !== request.post) return false
    if (request.operation === 'detail' && typeof attributes.content !== 'string') return false
    if (request.operation === 'threads' && attributes.post_id !== request.post) return false
    if (request.operation === 'interaction' && (attributes.post_id !== request.post && row.id !== request.post)) return false
    if (request.method === 'POST' && (attributes.author_id !== request.actor || typeof attributes.content !== 'string')) return false
    if (request.operation === 'comment' && attributes.post_id !== request.post) return false
    return true
  })
}
