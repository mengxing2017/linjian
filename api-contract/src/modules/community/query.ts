export function pageQuery(page = 1, pageSize = 20) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 100_000 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100)
    throw new Error('分页参数不合法')
  return `page[number]=${page}&page[size]=${pageSize}`
}
