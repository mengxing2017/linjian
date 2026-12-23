import type { IconVisual } from './api'
import icons from './operation-icons.json'

export const fallbackIcon = { asset: 'fallback', colors: icons.tones.slate }

export function operationIcon(visual?: IconVisual) {
  const metadata: Record<string, string> = icons.metadata
  const tones: Record<string, string[]> = icons.tones
  const asset = visual?.asset_key
  if ((visual && visual.version !== 2) || !asset || !Object.prototype.hasOwnProperty.call(metadata, asset)) return fallbackIcon
  const tone = visual?.tone ?? metadata[asset]
  return Object.prototype.hasOwnProperty.call(tones, tone) ? { asset, colors: tones[tone] } : fallbackIcon
}
