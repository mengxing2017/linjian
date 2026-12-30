import { expect, it } from 'vitest'
import { documentIcon, iconNames, iconPath } from '../src/shared/icons'

it('maps normal and selected icons without changing the navigation meaning', () => {
  expect(iconPath('home')).toBe('/static/icons/home-neutral.png')
  expect(iconPath('home', true)).toBe('/static/icons/home-primary.png')
  expect(iconPath('messages', true)).toBe('/static/icons/notice-primary.png')
  expect(iconPath('like', true)).toBe('/static/icons/appreciate-danger.png')
  expect(iconPath('like')).toBe('/static/icons/appreciate-neutral.png')
  expect(iconPath('share')).toBe('/static/icons/share-neutral.png')
  expect(iconPath('dislike')).toBe('/static/icons/heart-broken-neutral.png')
  expect(iconPath('dislike', true)).toBe(iconPath('dislike'))
  expect(iconPath('publish')).toBe(iconPath('publish', true))
  expect(iconPath('collection')).toBe(iconPath('collection', true))
})

it('unknown names and prototype keys resolve to a local document icon', () => {
  for (const name of ['unknown', '../secret', 'https://example.com/icon.png', '__proto__', 'toString', 'constructor']) {
    expect(iconPath(name)).toBe('/static/icons/form-neutral.png')
  }
  for (const name of iconNames) expect(iconPath(name)).toMatch(/^\/static\/icons\/[a-z-]+\.png$/)
})

it('gives school groups a dedicated icon without changing the franchise entry', () => {
  expect(iconPath('school-group')).toBe('/static/icons/school-group-neutral.png')
  expect(iconPath('school-group', true)).toBe(iconPath('school-group'))
  expect(iconPath('join')).toBe('/static/icons/group-neutral.png')
  expect(iconPath('school-group')).not.toBe(iconPath('join'))
})

it('gives legal documents distinct assets without reusing account or verification icons', () => {
  expect(iconPath(documentIcon('user_agreement'))).toBe('/static/icons/agreement-neutral.png')
  expect(iconPath(documentIcon('privacy_policy'))).toBe('/static/icons/privacy-policy-neutral.png')
  expect(iconPath('privacy')).toBe('/static/icons/shield-neutral.png')
  expect(iconPath('application')).toBe('/static/icons/form-neutral.png')
  expect(documentIcon('unknown')).toBe('application')
})

it('uses a school building rather than a location pin for my school', () => {
  expect(iconPath('school')).toBe('/static/icons/school-neutral.png')
  expect(iconPath('school', true)).toBe(iconPath('school'))
  expect(iconPath('location')).toBe('/static/icons/locationfill-neutral.png')
  expect(iconPath('school')).not.toBe(iconPath('location'))
})
