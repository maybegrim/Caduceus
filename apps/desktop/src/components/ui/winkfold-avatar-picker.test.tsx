import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  formatWinkfoldSpec,
  getPackCatalog,
  parseWinkfoldSpec,
  WINKFOLD_AVATAR_SWATCHES,
  WINKFOLD_CATALOG,
  WINKFOLD_PACKS
} from '@/lib/winkfold-spec'

import { WinkfoldAvatar } from './winkfold-avatar'
import { WinkfoldAvatarPicker } from './winkfold-avatar-picker'

afterEach(() => {
  cleanup()
})

describe('WinkfoldAvatarPicker', () => {
  it('renders all 24 curated swatches and emits hex while clearing palette override on click', () => {
    const onColor = vi.fn()
    const onShape = vi.fn()

    render(
      <WinkfoldAvatarPicker
        onColor={onColor}
        onShape={onShape}
        profile="scout"
        shape="winkfold:doodles:starry-grin:squircle:vivid"
        showGrid={false}
      />
    )

    expect(WINKFOLD_AVATAR_SWATCHES).toHaveLength(24)

    for (const swatch of WINKFOLD_AVATAR_SWATCHES) {
      expect(screen.getByRole('button', { name: swatch.label })).toBeTruthy()
    }

    fireEvent.click(screen.getByRole('button', { name: 'Emerald' }))

    expect(onColor).toHaveBeenCalledWith('#10B981')
    expect(onShape).toHaveBeenCalledWith('winkfold:doodles:starry-grin:squircle')
  })

  it('supports custom color picker input and direct hex input', () => {
    const onColor = vi.fn()
    const onShape = vi.fn()

    render(
      <WinkfoldAvatarPicker
        color="#8B5CF6"
        onColor={onColor}
        onShape={onShape}
        profile="scout"
        shape="winkfold:doodles:starry-grin:squircle:ocean"
        showGrid={false}
      />
    )

    const colorInput = screen.getByLabelText('Custom avatar color')
    fireEvent.change(colorInput, { target: { value: '#12ab34' } })

    expect(onColor).toHaveBeenCalledWith('#12AB34')
    expect(onShape).toHaveBeenCalledWith('winkfold:doodles:starry-grin:squircle')

    onColor.mockClear()
    onShape.mockClear()

    const hexInput = screen.getByLabelText('Custom avatar hex color')
    fireEvent.change(hexInput, { target: { value: '#456' } })
    expect(onColor).not.toHaveBeenCalled()

    fireEvent.change(hexInput, { target: { value: '#fe4321' } })
    expect(onColor).toHaveBeenCalledWith('#FE4321')
    expect(onShape).toHaveBeenCalledWith('winkfold:doodles:starry-grin:squircle')
  })

  it('colors transparent packs without injecting a solid backdrop flood', () => {
    const pixelSlug = getPackCatalog('pixels')[0]!.slug
    const pixels = render(
      <WinkfoldAvatar color="#A855F7" profile="scout" shape={`winkfold:pixels:${pixelSlug}:circle`} />
    )
    const pixelsHtml = pixels.container.innerHTML

    expect(pixelsHtml).toContain('#A855F7')
    expect(pixelsHtml).not.toContain('<circle cx="80" cy="80" r="80" fill="#A855F7"')
    expect(pixels.container.querySelector('svg > circle, svg > rect')).toBeNull()
    expect(pixels.container.querySelector('.hb-wf-avatar-frame')?.className).toContain('overflow-visible')
    pixels.unmount()

    const stampSlug = getPackCatalog('stamps')[0]!.slug
    const stamps = render(
      <WinkfoldAvatar color="#A855F7" profile="scout" shape={`winkfold:stamps:${stampSlug}:squircle`} />
    )
    const stampsHtml = stamps.container.innerHTML

    expect(stampsHtml).toContain('#A855F7')
    expect(stamps.container.querySelector('svg > rect, svg > circle')).toBeNull()
    expect(stamps.container.querySelector('.hb-wf-avatar-frame')?.className).toContain('overflow-visible')
    stamps.unmount()

    const doodles = render(<WinkfoldAvatar color="#A855F7" profile="scout" shape="winkfold:doodles:starry-grin:squircle" />)

    expect(doodles.container.innerHTML).toContain('#A855F7')
    expect(doodles.container.querySelector('.hb-wf-avatar-frame')?.className).toContain('overflow-hidden')
    doodles.unmount()
  })

  it('includes bauhaus, bloub, and plush packs with exact catalog counts and spec round-trips', () => {
    expect(WINKFOLD_PACKS).toHaveLength(10)
    expect(getPackCatalog('bauhaus')).toHaveLength(25)
    expect(getPackCatalog('bloub')).toHaveLength(14)
    expect(getPackCatalog('plush')).toHaveLength(20)
    expect(WINKFOLD_CATALOG).toHaveLength(197)

    const bauhausSlug = getPackCatalog('bauhaus')[0]!.slug
    const bauhausParsed = parseWinkfoldSpec(`winkfold:bauhaus:${bauhausSlug}:circle`)
    expect(bauhausParsed).toMatchObject({ pack: 'bauhaus', shape: 'circle', slug: bauhausSlug })
    expect(formatWinkfoldSpec(bauhausParsed!)).toBe(`winkfold:bauhaus:${bauhausSlug}:circle`)

    const bloubParsed = parseWinkfoldSpec('winkfold:bloub:ghost--curious:squircle')
    expect(bloubParsed).toEqual({
      avatarId: 'bloub/ghost',
      pack: 'bloub',
      palette: undefined,
      shape: 'squircle',
      slug: 'ghost--curious'
    })
    expect(formatWinkfoldSpec(bloubParsed!)).toBe('winkfold:bloub:ghost--curious:squircle')

    const bloubNeutral = parseWinkfoldSpec('winkfold:bloub:ghost--neutral:squircle')
    expect(bloubNeutral?.slug).toBe('ghost')
    expect(formatWinkfoldSpec(bloubNeutral!)).toBe('winkfold:bloub:ghost:squircle')

    const plushPreset = parseWinkfoldSpec('winkfold:plush:nexo--happy:squircle')
    expect(plushPreset).toEqual({
      avatarId: 'plush/nexo',
      pack: 'plush',
      palette: undefined,
      shape: 'squircle',
      slug: 'nexo--happy'
    })
    expect(formatWinkfoldSpec(plushPreset!)).toBe('winkfold:plush:nexo--happy:squircle')

    const plushShape = parseWinkfoldSpec('winkfold:plush:shape-octopus:squircle')
    expect(plushShape).toEqual({
      avatarId: 'plush/shape-octopus',
      pack: 'plush',
      palette: undefined,
      shape: 'squircle',
      slug: 'shape-octopus'
    })
    expect(formatWinkfoldSpec(plushShape!)).toBe('winkfold:plush:shape-octopus:squircle')
  })

  it('renders all 10 pack tabs and supports picking bloub shape, expression, and custom color', () => {
    const onColor = vi.fn()
    const onShape = vi.fn()

    render(
      <WinkfoldAvatarPicker
        color="#8B5CF6"
        onColor={onColor}
        onShape={onShape}
        profile="scout"
        shape="winkfold:doodles:starry-grin:squircle"
      />
    )

    for (const pack of WINKFOLD_PACKS) {
      expect(screen.getByRole('tab', { name: pack.label })).toBeTruthy()
    }

    fireEvent.click(screen.getByRole('tab', { name: 'Bloub' }))
    expect(screen.queryByRole('group', { name: 'Avatar shape' })).toBeNull()
    expect(screen.getByRole('group', { name: 'Expression' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Curious' }))
    expect(onShape).toHaveBeenLastCalledWith('winkfold:bloub:ghost--curious:squircle')

    fireEvent.click(screen.getByRole('button', { name: 'Octopus' }))
    expect(onShape).toHaveBeenLastCalledWith('winkfold:bloub:octopus--curious:squircle')

    fireEvent.change(screen.getByLabelText('Custom avatar hex color'), { target: { value: '#14b8a6' } })
    expect(onColor).toHaveBeenLastCalledWith('#14B8A6')
  })

  it('renders bauhaus, bloub, and plush avatars with expected frame clipping', () => {
    const bauhausSlug = getPackCatalog('bauhaus')[0]!.slug
    const bauhaus = render(
      <WinkfoldAvatar color="#A855F7" profile="scout" shape={`winkfold:bauhaus:${bauhausSlug}:squircle`} />
    )
    expect(bauhaus.container.querySelector('.hb-wf-avatar-frame')?.className).toContain('overflow-hidden')
    expect(bauhaus.container.querySelector('[data-winkfold-pack="bauhaus"]')).toBeTruthy()
    bauhaus.unmount()

    const bloub = render(
      <WinkfoldAvatar color="#8B5CF6" profile="scout" shape="winkfold:bloub:ghost--curious:squircle" />
    )
    expect(bloub.container.querySelector('.hb-wf-avatar-frame')?.className).toContain('overflow-visible')
    expect(bloub.container.querySelector('[data-winkfold-pack="bloub"]')).toBeTruthy()
    expect(bloub.container.querySelector('svg')).toBeTruthy()
    bloub.unmount()

    const plush = render(<WinkfoldAvatar profile="scout" shape="winkfold:plush:nexo--happy:squircle" />)
    expect(plush.container.querySelector('.hb-wf-avatar-frame')?.className).toContain('overflow-visible')
    expect(plush.container.querySelector('[data-winkfold-pack="plush"]')).toBeTruthy()
    plush.unmount()
  })
})
