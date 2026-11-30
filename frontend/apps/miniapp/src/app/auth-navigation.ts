export const loginPath = '/pages/user/login'
let navigating: Promise<void> | undefined

export function redirectToLogin() {
  if (navigating) return navigating
  const pages = getCurrentPages()
  if (`/${pages[pages.length - 1]?.route ?? ''}` === loginPath) return Promise.resolve()
  const operation = Promise.resolve()
    .then(() => uni.reLaunch({ url: loginPath }))
    .then(() => {})
    .finally(() => {
      if (navigating === operation) navigating = undefined
    })
  navigating = operation
  return operation
}
