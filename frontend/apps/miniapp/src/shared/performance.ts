export interface PerformanceSample {
  stage: 'queue_select' | 'response_parse' | 'tag_restore' | 'invalidation_select' | 'image_prepare' | 'request' | 'feed_prepare' | 'feed_load' | 'feed_switch' | 'feed_prefetch' | 'download_queue' | 'download_network' | 'download_total' | 'image_write' | 'file_cache'
  durationMs: number
  path?: string
  status?: number
  outcome?: string
  count?: number
  bytes?: number
  cacheHit?: boolean
  shared?: boolean
  priority?: string
}
const samples: PerformanceSample[] = []
export function recordPerformance(sample: PerformanceSample) {
  samples.push(sample)
  if (samples.length > 128) samples.shift()
}
export function performanceSnapshot() { return samples.map(sample => ({ ...sample })) }
export function clearPerformanceSamples() { samples.length = 0 }
