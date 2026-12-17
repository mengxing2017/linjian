const DEVTOOLS_WORKER_WARNING = '[worker] reportRealtimeAction:fail not support'

interface WarnTarget {
  warn: (...data: unknown[]) => void
}

export function installDevtoolsWarningFilter(target: WarnTarget = console) {
  const original = target.warn
  const filtered = (...args: unknown[]) => {
    if (args.length === 1 && args[0] === DEVTOOLS_WORKER_WARNING) return
    original.apply(target, args)
  }
  target.warn = filtered
  return () => {
    if (target.warn === filtered) target.warn = original
  }
}
