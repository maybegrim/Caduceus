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

  it('includes bauhaus, orcs, planets, and petals with exact 11-pack catalog counts and spec round-trips', () => {
    expect(WINKFOLD_PACKS).toHaveLength(11)
    expect(getPackCatalog('bauhaus')).toHaveLength(25)
    expect(getPackCatalog('orcs')).toHaveLength(24)
    expect(getPackCatalog('planets')).toHaveLength(20)
    expect(getPackCatalog('petals')).toHaveLength(12)
    expect(WINKFOLD_CATALOG).toHaveLength(219)

    for (const pack of ['bauhaus', 'orcs', 'planets', 'petals'] as const) {
      const slug = getPackCatalog(pack)[0]!.slug
      const parsedCircle = parseWinkfoldSpec(`winkfold:${pack}:${slug}:circle`)
      expect(parsedCircle).toMatchObject({ pack, shape: 'circle', slug })
      expect(formatWinkfoldSpec(parsedCircle!)).toBe(`winkfold:${pack}:${slug}:circle`)

      const parsedAuto = parseWinkfoldSpec(`winkfold:${pack}:${slug}:auto`)
      expect(parsedAuto).toMatchObject({ pack, shape: 'auto', slug })
      expect(formatWinkfoldSpec(parsedAuto!)).toBe(`winkfold:${pack}:${slug}:auto`)
    }

    expect(parseWinkfoldSpec('winkfold:fruits:kiwi:squircle')).toBeNull()

    resetCaduceusAvatarPrefs()
    for (const pack of ['bauhaus', 'orcs', 'planets', 'petals'] as const) {
      expect(setCaduceusAvatarPrefs({ defaultPack: pack }).defaultPack).toBe(pack)
    }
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

  it('renders all 11 pack tabs and renders bauhaus cleanly with expected frame clipping', () => {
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
    expect(tabs).toHaveLength(11)

    for (const pack of WINKFOLD_PACKS) {
      expect(screen.getByRole('tab', { name: pack.label })).toBeTruthy()
    }

    fireEvent.click(screen.getByRole('tab', { name: 'Bauhaus' }))
    expect(screen.getByRole('group', { name: 'Avatar shape' }).textContent).toContain('Freeform silhouette')
    const bauhausGrid = screen.getByRole('group', { name: 'Winkfold characters' })
    const bauhausButtons = bauhausGrid.querySelectorAll('button')
    expect(bauhausButtons).toHaveLength(25)

    const firstBauhausSvg = bauhausButtons[0]!.querySelector('svg')
    expect(firstBauhausSvg?.getAttribute('data-wf-shape')).toBe('auto')
    expect(firstBauhausSvg?.querySelector('rect[width="100"][height="100"]')).toBeNull()
    expect(bauhausButtons[0]!.querySelector('span')?.className).toContain('overflow-visible')
    expect(bauhausButtons[0]!.innerHTML).toContain('#FFD531')
    expect(bauhausButtons[1]!.innerHTML).toContain('#C5DA62')
    expect(bauhausButtons[2]!.innerHTML).toContain('#F599B6')

    const onColor = vi.fn()
    cleanup()

    render(
      <WinkfoldAvatarPicker
        color="#8B5CF6"
        onColor={onColor}
        onShape={onShape}
        profile="scout"
        shape="winkfold:bauhaus:dizzy:squircle"
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Default colors' }))
    expect(onColor).toHaveBeenLastCalledWith('')
    expect(onShape).toHaveBeenLastCalledWith('winkfold:bauhaus:dizzy:squircle')

    cleanup()

    const bauhausNative = render(<WinkfoldAvatar profile="scout" shape="winkfold:bauhaus:dizzy:squircle" />)
    expect(bauhausNative.container.querySelector('.hb-wf-avatar-frame')?.className).toContain('overflow-visible')
    expect(bauhausNative.container.querySelector('.hb-wf-avatar-frame')?.getAttribute('style')).toBeNull()
    expect(bauhausNative.container.querySelector('[data-winkfold-pack="bauhaus"]')).toBeTruthy()
    expect(bauhausNative.container.querySelector('svg')?.getAttribute('data-wf-shape')).toBe('auto')
    expect(bauhausNative.container.querySelector('svg rect[width="100"][height="100"]')).toBeNull()
    expect(bauhausNative.container.innerHTML).toContain('#FFD531')
    bauhausNative.unmount()

    const bauhausRecolored = render(
      <WinkfoldAvatar color="#10B981" profile="scout" shape="winkfold:bauhaus:dizzy:squircle" />
    )
    expect(bauhausRecolored.container.querySelector('svg')?.getAttribute('data-wf-shape')).toBe('auto')
    expect(bauhausRecolored.container.innerHTML).toContain('#10B981')
    bauhausRecolored.unmount()
  })

  it('preserves native Bauhaus preview when switching tabs and clears synthetic color on pick', () => {
    const onColor = vi.fn()
    const onShape = vi.fn()

    render(
      <WinkfoldAvatarPicker
        color="#64748B"
        onColor={onColor}
        onShape={onShape}
        profile="scout"
        shape="winkfold:doodles:starry-grin:squircle"
      />
    )

    fireEvent.click(screen.getByRole('tab', { name: 'Bauhaus' }))
    const dizzyButton = screen.getByRole('button', { name: 'Dizzy' })
    expect(dizzyButton.innerHTML).toContain('#FFD531')

    fireEvent.click(dizzyButton)
    expect(onColor).toHaveBeenCalledWith('')
    expect(onShape).toHaveBeenCalledWith('winkfold:bauhaus:dizzy:squircle')
  })

  it('preserves explicit custom color picked in the session on Bauhaus characters', () => {
    const onColor = vi.fn()
    const onShape = vi.fn()

    render(
      <WinkfoldAvatarPicker
        onColor={onColor}
        onShape={onShape}
        profile="scout"
        shape="winkfold:doodles:starry-grin:squircle"
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Emerald' }))
    expect(onColor).toHaveBeenLastCalledWith('#10B981')

    onColor.mockClear()
    fireEvent.click(screen.getByRole('tab', { name: 'Bauhaus' }))
    fireEvent.click(screen.getByRole('button', { name: 'Dizzy' }))
    expect(onColor).not.toHaveBeenCalled()
    expect(onShape).toHaveBeenLastCalledWith('winkfold:bauhaus:dizzy:squircle')
  })

  it('renders Orcs, Planets, and Petals packs in native colors, clears synthetic color on pick, and supports Freeform shape', () => {
    const packExpectations = [
      { count: 24, label: 'Orcs', nativeHex: '#C5DA62', pack: 'orcs' },
      { count: 20, label: 'Planets', nativeHex: '#E787AA', pack: 'planets' },
      { count: 12, label: 'Petals', nativeHex: '#F0492E', pack: 'petals' }
    ] as const

    for (const entry of packExpectations) {
      const onColor = vi.fn()
      const onShape = vi.fn()
      const firstItem = getPackCatalog(entry.pack)[0]!

      render(
        <WinkfoldAvatarPicker
          color="#64748B"
          onColor={onColor}
          onShape={onShape}
          profile="scout"
          shape="winkfold:doodles:starry-grin:squircle"
        />
      )

      fireEvent.click(screen.getByRole('tab', { name: entry.label }))
      const grid = screen.getByRole('group', { name: 'Winkfold characters' })
      const buttons = grid.querySelectorAll('button')
      expect(buttons).toHaveLength(entry.count)
      expect(buttons[0]!.innerHTML).not.toContain('#64748B')

      fireEvent.click(buttons[0]!)
      expect(onColor).toHaveBeenCalledWith('')
      expect(onShape).toHaveBeenCalledWith(`winkfold:${entry.pack}:${firstItem.slug}:squircle`)

      fireEvent.click(screen.getByRole('button', { name: 'Freeform' }))
      expect(onShape).toHaveBeenLastCalledWith('winkfold:doodles:starry-grin:auto')

      cleanup()

      const nativeView = render(
        <WinkfoldAvatar profile="scout" shape={`winkfold:${entry.pack}:${firstItem.slug}:squircle`} />
      )
      expect(nativeView.container.querySelector(`[data-winkfold-pack="${entry.pack}"]`)).toBeTruthy()
      expect(nativeView.container.querySelector('.hb-wf-avatar-frame')?.className).toContain('overflow-visible')
      expect(nativeView.container.querySelector('svg')?.getAttribute('data-wf-shape')).toBe('squircle')
      expect(nativeView.container.innerHTML).not.toContain('#64748B')
      if (entry.pack === 'orcs') {
        expect(nativeView.container.innerHTML).toContain(entry.nativeHex)
      }
      nativeView.unmount()

      const autoView = render(
        <WinkfoldAvatar profile="scout" shape={`winkfold:${entry.pack}:${firstItem.slug}:auto`} />
      )
      expect(autoView.container.querySelector('.hb-wf-avatar-frame')?.className).toContain('overflow-visible')
      expect(autoView.container.querySelector('svg')?.getAttribute('data-wf-shape')).toBe('auto')
      autoView.unmount()

      const recoloredView = render(
        <WinkfoldAvatar color="#10B981" profile="scout" shape={`winkfold:${entry.pack}:${firstItem.slug}:circle`} />
      )
      expect(recoloredView.container.querySelector('svg')?.getAttribute('data-wf-shape')).toBe('circle')
      if (entry.pack === 'orcs') {
        expect(recoloredView.container.innerHTML).toContain('#10B981')
      }
      recoloredView.unmount()
    }
  })
})
