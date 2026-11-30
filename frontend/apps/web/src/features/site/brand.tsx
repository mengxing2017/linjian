import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { PublicSiteSettings } from './api'
import { useSiteSettings } from './provider'
import { text } from './title'
import defaultPng from '../../assets/branding/logo-256.png'
import defaultLargePng from '../../assets/branding/logo-512.png'
import defaultWebp from '../../assets/branding/logo-256.webp'
import defaultLargeWebp from '../../assets/branding/logo-512.webp'

function BrandLogo({ logo, large, name }: { logo: string; large: string; name: string }) {
  const [failed, setFailed] = useState(false)
  const showRemote = !!logo && !failed
  return (
    <picture>
      {!showRemote && <source type="image/webp" srcSet={`${defaultWebp} 1x, ${defaultLargeWebp} 2x`} />}
      <img
        className="site-brand-logo"
        src={showRemote ? logo : defaultPng}
        srcSet={showRemote ? (large ? `${logo} 1x, ${large} 2x` : undefined) : `${defaultPng} 1x, ${defaultLargePng} 2x`}
        alt={name ? `${name} 标志` : '站点标志'}
        width={64}
        height={64}
        onError={() => { if (showRemote) setFailed(true) }}
      />
    </picture>
  )
}

export function SiteBrand({
  value,
  to,
  className,
  suffix,
}: {
  value?: PublicSiteSettings
  to?: string
  className?: string
  suffix?: string
}) {
  const { settings } = useSiteSettings()
  const current = value ?? settings
  const name = text(current.site_name)
  const logo = text(current.web_logo_url) || text(current.logo_url)
  const large = text(current.web_logo_large_url)
  const label = suffix ? `${name} ${suffix}` : name
  const content = (
    <>
      <BrandLogo key={`${logo}:${large}`} logo={logo} large={large} name={name} />
      {name && <strong>{label}</strong>}
    </>
  )
  return to ? (
    <Link className={className} to={to}>
      {content}
    </Link>
  ) : (
    <span className={className}>{content}</span>
  )
}
