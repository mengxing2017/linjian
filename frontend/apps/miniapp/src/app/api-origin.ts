export function displayApiOrigin() {
  const origin = (import.meta.env.VITE_LINJIAN_API_BASE_URL ?? '').replace(/\/+$/, '')
  return /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin) ? origin.toLowerCase() : ''
}
