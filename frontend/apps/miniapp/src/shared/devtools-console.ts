const SUPPRESSED_WARNINGS = new Set([
  '[worker] reportRealtimeAction:fail not support',
  '[directAdHostInvoke] WeixinJSBridge.on unavailable, stop binding retries',
])

interface WarnTarget {
  warn: (...data: unknown[]) => void
}

export function installDevtoolsWarningFilter(target: WarnTarget = console) {
  const original = target.warn
  const filtered = (...args: unknown[]) => {
    if (args.length === 1 && typeof args[0] === 'string' && SUPPRESSED_WARNINGS.has(args[0])) return
    original.apply(target, args)
  }
  target.warn = filtered
  return () => {
    if (target.warn === filtered) target.warn = original
  }
}
