import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { WINKFOLD_AVATAR_SWATCHES } from '@/lib/winkfold-spec'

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
})
