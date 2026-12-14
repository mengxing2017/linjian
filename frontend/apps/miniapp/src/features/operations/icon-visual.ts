import type { IconVisual } from './api'
import icons from './operation-icons.json'

export const fallbackIcon = { asset: 'fallback', colors: icons.tones.slate }

export function operationIcon(namespace: 'home' | 'service', name: string, visual?: IconVisual) {
  const mapping: Record<string, string> = icons[namespace]
  const metadata: Record<string, string> = icons.metadata
  const tones: Record<string, string[]> = icons.tones
  const asset = visual ? visual.asset_key : mapping[name]
  if ((visual && visual.version !== 2) || !asset || !Object.prototype.hasOwnProperty.call(metadata, asset)) return fallbackIcon
  const tone = visual?.tone ?? metadata[asset]
  return Object.prototype.hasOwnProperty.call(tones, tone) ? { asset, colors: tones[tone] } : fallbackIcon
}
