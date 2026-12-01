function failed(result: unknown): boolean {
  if (Array.isArray(result)) return result.some(failed)
  return !!result && typeof result === 'object' && 'error' in result && !!result.error
}

export async function refreshAfterWrite(refresh: () => Promise<unknown>, onFailure: () => void) {
  try {
    if (failed(await refresh())) {
      onFailure()
      return false
    }
    return true
  } catch {
    onFailure()
    return false
  }
}
