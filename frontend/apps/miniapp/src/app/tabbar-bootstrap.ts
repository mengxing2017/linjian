export function createTabbarBootstrap(install: () => boolean) {
  let installed = false, attempts = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  function start() {
    if (installed || timer !== undefined) return
    if (install()) { installed = true; return }
    if (attempts++ < 20) timer = setTimeout(() => { timer = undefined; start() }, 50)
  }
  function stop() { clearTimeout(timer); timer = undefined }
  return { start, stop }
}
