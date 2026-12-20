import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  formatWinkfoldSpec,
  getPackCatalog,
  parseWinkfoldSpec,
  resolveWinkfoldSpec,
  WINKFOLD_AVATAR_SWATCHES,
  WINKFOLD_CATALOG,
  WINKFOLD_PACKS
} from '@/lib/winkfold-spec'
import { $caduceusAvatarPrefs, resetCaduceusAvatarPrefs, setCaduceusAvatarPrefs } from '@/store/caduceus-avatar-prefs'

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

  it('includes bauhaus with exact 8-pack catalog counts and spec round-trips', () => {
    expect(WINKFOLD_PACKS).toHaveLength(8)
    expect(getPackCatalog('bauhaus')).toHaveLength(25)
    expect(WINKFOLD_CATALOG).toHaveLength(163)

    const bauhausSlug = getPackCatalog('bauhaus')[0]!.slug
    const bauhausParsed = parseWinkfoldSpec(`winkfold:bauhaus:${bauhausSlug}:circle`)
    expect(bauhausParsed).toMatchObject({ pack: 'bauhaus', shape: 'circle', slug: bauhausSlug })
    expect(formatWinkfoldSpec(bauhausParsed!)).toBe(`winkfold:bauhaus:${bauhausSlug}:circle`)

    resetCaduceusAvatarPrefs()
    expect(setCaduceusAvatarPrefs({ defaultPack: 'bauhaus' }).defaultPack).toBe('bauhaus')
    expect(setCaduceusAvatarPrefs({ defaultPack: 'bloub' as never }).defaultPack).toBe('all')
    expect($caduceusAvatarPrefs.get().defaultPack).toBe('all')
    resetCaduceusAvatarPrefs()
  })

  it('falls back cleanly for legacy removed pack specs', () => {
    for (const legacySpec of ['winkfold:bloub:ghost--curious:squircle', 'winkfold:plush:nexo:squircle']) {
      expect(parseWinkfoldSpec(legacySpec)).toBeNull()
      const resolved = resolveWinkfoldSpec('scout', legacySpec)
      expect(WINKFOLD_PACKS.some(pack => pack.id === resolved.pack)).toBe(true)
      expect(resolved.explicit).toBe(false)

      const view = render(<WinkfoldAvatar profile="scout" shape={legacySpec} />)
      expect(view.container.querySelector('[data-slot="winkfold-avatar"]')?.getAttribute('data-winkfold-pack')).toBe(
        resolved.pack
      )
      expect(view.container.querySelector('svg')).toBeTruthy()
      view.unmount()
    }

    resetCaduceusAvatarPrefs()
    expect(setCaduceusAvatarPrefs({ defaultPack: 'plush' as never }).defaultPack).toBe('all')
    resetCaduceusAvatarPrefs()
  })

  it('renders all 8 pack tabs and renders bauhaus cleanly with expected frame clipping', () => {
    const onShape = vi.fn()

    render(
      <WinkfoldAvatarPicker
        color="#8B5CF6"
        onColor={vi.fn()}
        onShape={onShape}
        profile="scout"
        shape="winkfold:doodles:starry-grin:squircle"
      />
    )

    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(8)

    for (const pack of WINKFOLD_PACKS) {
      expect(screen.getByRole('tab', { name: pack.label })).toBeTruthy()
    }

    fireEvent.click(screen.getByRole('tab', { name: 'Bauhaus' }))
    expect(screen.getByRole('group', { name: 'Avatar shape' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Winkfold characters' }).querySelectorAll('button')).toHaveLength(25)

    cleanup()

    const bauhausSlug = getPackCatalog('bauhaus')[0]!.slug
    const bauhaus = render(
      <WinkfoldAvatar color="#A855F7" profile="scout" shape={`winkfold:bauhaus:${bauhausSlug}:squircle`} />
    )
    expect(bauhaus.container.querySelector('.hb-wf-avatar-frame')?.className).toContain('overflow-hidden')
    expect(bauhaus.container.querySelector('[data-winkfold-pack="bauhaus"]')).toBeTruthy()
    bauhaus.unmount()
  })
})
