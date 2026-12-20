// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AgentOrb } from '@/components/ui/agent-orb'
import { AgentOrbPicker } from '@/components/ui/agent-orb-picker'
import { WinkfoldAvatar } from '@/components/ui/winkfold-avatar'
import { BotBadge } from '@/plugins/hermes-bots/avatar'
import { mirrorOrbAppearanceToPortal } from '@/plugins/hermes-bots/data'
import { $sessionStates, clearAllSessionStates, recordSessionEventScope } from '@/store/session-states'
import {
  bumpAvatarRandomSeed,
  resetCaduceusAvatarPrefs,
  setCaduceusAvatarPrefs
} from '@/store/caduceus-avatar-prefs'
import {
  $portalAgentAvatars,
  $portalAgentPhotos,
  DEFAULT_AGENT_AVATAR_INDEX,
  defaultAvatarIndexFor,
  dropPortalAgentAvatar,
  formatOrbShape,
  parseOrbShape,
  PORTAL_AVATAR_COUNT,
  rekeyPortalAgentAvatar,
  resolvePortalAgentAvatar,
  setPortalAgentAvatar
} from '@/store/portal-agent-avatar'
import { $profileColors, setProfileColor } from '@/store/profile'

beforeEach(() => {
  window.localStorage.clear()
  resetCaduceusAvatarPrefs()
  $portalAgentAvatars.set({})
  $portalAgentPhotos.set({})
  $profileColors.set({})
})

afterEach(() => {
  cleanup()
})

describe('portal-agent-avatar (HADESK-232/233)', () => {
  it('encodes and parses orb shape tokens cleanly', () => {
    expect(formatOrbShape(30)).toBe('orb:30')
    expect(formatOrbShape(137, true)).toBe('orb:137:inv')
    expect(parseOrbShape('orb:30')).toEqual({ index: 30, inverted: false })
    expect(parseOrbShape('orb:137:inv')).toEqual({ index: 137, inverted: true })
    expect(parseOrbShape('orb:256')).toBeNull()
    expect(parseOrbShape('blobatar')).toBeNull()
  })

  it('assigns Figma avatar-031 blue to default/hermes and deterministic 0..255 indices to named agents', () => {
    expect(defaultAvatarIndexFor('default')).toBe(DEFAULT_AGENT_AVATAR_INDEX)
    expect(defaultAvatarIndexFor('hermes')).toBe(DEFAULT_AGENT_AVATAR_INDEX)

    const idx = defaultAvatarIndexFor('ped-operations')
    expect(idx).toBeGreaterThanOrEqual(0)
    expect(idx).toBeLessThan(PORTAL_AVATAR_COUNT)
    expect(defaultAvatarIndexFor('ped-operations')).toBe(idx)

    const defaultResolved = resolvePortalAgentAvatar('default', {}, {})
    expect(defaultResolved.index).toBe(30)
    expect(defaultResolved.mask.id).toBe('blue')
  })

  it('supports default-agent mask overrides, rekeys on rename, and drops on delete', () => {
    setProfileColor('default', '#00f279')
    setPortalAgentAvatar('default', { index: 137, inverted: true })

    const resolved = resolvePortalAgentAvatar('default', $portalAgentAvatars.get(), $profileColors.get())
    expect(resolved).toMatchObject({ index: 137, inverted: true, mask: { id: 'green', solid: '#007a3d' } })

    setPortalAgentAvatar('research', { index: 90, inverted: false })
    rekeyPortalAgentAvatar('research', 'analyst')
    expect($portalAgentAvatars.get().research).toBeUndefined()
    expect($portalAgentAvatars.get().analyst).toEqual({ index: 90, inverted: false })

    dropPortalAgentAvatar('analyst')
    expect($portalAgentAvatars.get().analyst).toBeUndefined()
  })

  it('mirrors Bot Mode orb & color saves into redesign avatar and color stores', () => {
    mirrorOrbAppearanceToPortal('hiring', { color: '#6d28d9', image: null, shape: 'orb:158:inv' })

    const resolved = resolvePortalAgentAvatar('hiring', $portalAgentAvatars.get(), $profileColors.get())
    expect(resolved).toMatchObject({ image: null, index: 158, inverted: true, mask: { id: 'violet' } })
  })

  it('isolates same-named agents across local and remote gateways (HADESK-291)', () => {
    const localPhoto = 'data:image/png;base64,local-photo'

    setPortalAgentAvatar('writer', { image: localPhoto, index: 44, inverted: true, color: '#ff33aa' })
    $profileColors.set({ ...$profileColors.get(), writer: '#ff33aa' })
    setPortalAgentAvatar('writer', { index: 12, inverted: false }, 'conn-a')

    expect($portalAgentAvatars.get()['conn-a:writer']).toMatchObject({ index: 12, inverted: false })

    const localResolved = resolvePortalAgentAvatar(
      'writer',
      $portalAgentAvatars.get(),
      $profileColors.get(),
      undefined,
      'local'
    )
    expect(localResolved).toMatchObject({ image: localPhoto, index: 44, inverted: true })

    const connA = resolvePortalAgentAvatar(
      'writer',
      $portalAgentAvatars.get(),
      $profileColors.get(),
      undefined,
      'conn-a'
    )
    expect(connA).toMatchObject({ image: null, index: 12, inverted: false })

    const connB = resolvePortalAgentAvatar(
      'writer',
      $portalAgentAvatars.get(),
      $profileColors.get(),
      undefined,
      'conn-b'
    )
    expect(connB.image).toBeNull()
    expect(connB.index).toBe(defaultAvatarIndexFor('writer'))
    expect(connB.inverted).toBe(false)
  })

  it('never lets an orb default replace a custom photo', () => {
    const photo = 'data:image/jpeg;base64,custom-photo'

    setPortalAgentAvatar('writer', { image: photo }, 'conn-a')
    setPortalAgentAvatar('writer', { index: 158, inverted: true }, 'conn-a')

    const resolved = resolvePortalAgentAvatar(
      'writer',
      $portalAgentAvatars.get(),
      $profileColors.get(),
      { shape: 'orb:5' },
      'conn-a'
    )
    expect(resolved).toMatchObject({ image: photo, index: 5, inverted: false })

    const { container } = render(<AgentOrb connectionId="conn-a" profile="writer" />)
    expect(container.querySelector('.portal-agent-orb-photo')?.getAttribute('src')).toBe(photo)

    setPortalAgentAvatar('writer', { image: null }, 'conn-a')
    expect(
      resolvePortalAgentAvatar('writer', $portalAgentAvatars.get(), $profileColors.get(), undefined, 'conn-a').image
    ).toBeNull()
  })

  it('AgentOrbPicker renders Winkfold packs, shape toggles, palettes, and character choices', () => {
    const onColor = vi.fn()
    const onIndex = vi.fn()
    const onInverted = vi.fn()
    const onShape = vi.fn()

    render(
      <AgentOrbPicker
        color="#0000f2"
        index={0}
        inverted={false}
        onColor={onColor}
        onIndex={onIndex}
        onInverted={onInverted}
        onShape={onShape}
        profile="research"
      />
    )

    const packTabs = screen.getAllByRole('tab')
    expect(packTabs).toHaveLength(10)

    const paletteButtons = screen.getByRole('group', { name: 'Color palette' }).querySelectorAll('button')
    expect(paletteButtons).toHaveLength(24)

    fireEvent.click(screen.getByRole('button', { name: 'Electric Violet' }))
    expect(onColor).toHaveBeenCalledWith('#8B5CF6')

    fireEvent.click(screen.getByRole('button', { name: 'Circle' }))
    expect(onInverted).toHaveBeenCalledWith(true)
    expect(onShape).toHaveBeenCalledWith(expect.stringContaining(':circle'))

    const characterButtons = screen.getByRole('group', { name: 'Winkfold characters' }).querySelectorAll('button')
    expect(characterButtons.length).toBeGreaterThan(0)

    fireEvent.click(characterButtons[1]!)
    expect(onIndex).toHaveBeenCalled()
    expect(onShape).toHaveBeenCalledWith(expect.stringMatching(/^winkfold:/))
  })

  it('syncs Winkfold icon changes identically across sidebar, top tab, and top bot chip', () => {
    const { container } = render(
      <div>
        <div data-testid="sidebar-bot">
          <AgentOrb connectionId="local" profile="atlas" size={46} />
        </div>
        <div data-testid="top-tab-bot">
          <BotBadge color="" connectionId={undefined} name="Atlas" shape="" size={16} />
        </div>
        <div data-testid="top-chip-bot">
          <AgentOrb connectionId={null} profile="atlas" size={20} />
        </div>
      </div>
    )

    const avatarIds = () => ({
      chip: container.querySelector('[data-testid="top-chip-bot"] [data-slot="winkfold-avatar"]')?.getAttribute('data-winkfold-id'),
      sidebar: container.querySelector('[data-testid="sidebar-bot"] [data-slot="winkfold-avatar"]')?.getAttribute('data-winkfold-id'),
      tab: container.querySelector('[data-testid="top-tab-bot"] [data-slot="winkfold-avatar"]')?.getAttribute('data-winkfold-id')
    })

    const before = avatarIds()
    expect(before.sidebar).toBeTruthy()
    expect(before.tab).toBe(before.sidebar)
    expect(before.chip).toBe(before.sidebar)

    act(() => {
      mirrorOrbAppearanceToPortal('atlas', { color: '#108DFB', shape: 'winkfold:doodles:winking:circle' }, 'local')
    })

    const afterWinkfold = avatarIds()
    expect(afterWinkfold.sidebar).toBe('doodles/winking')
    expect(afterWinkfold.tab).toBe('doodles/winking')
    expect(afterWinkfold.chip).toBe('doodles/winking')

    act(() => {
      setPortalAgentAvatar('atlas', { index: 5, inverted: false }, null)
    })

    const afterIndex = avatarIds()
    expect(afterIndex.sidebar).toBeTruthy()
    expect(afterIndex.sidebar).not.toBe('doodles/winking')
    expect(afterIndex.tab).toBe(afterIndex.sidebar)
    expect(afterIndex.chip).toBe(afterIndex.sidebar)
  })

  it('animates WinkfoldAvatar with data-bot-activity="working", motion="always", and 3-dot wave pill when busy', () => {
    const runtimeId = 'rt-working-atlas'
    recordSessionEventScope({ connectionId: 'local', profile: 'atlas', session_id: runtimeId })

    try {
      const { container } = render(
        <WinkfoldAvatar
          connectionId="local"
          profile="atlas"
          shape="winkfold:doodles:starry-grin:squircle"
          showActivityDots
          size={46}
        />
      )

      const wrapper = () => container.querySelector('[data-slot="winkfold-avatar"]')
      const svg = () => container.querySelector('svg')

      expect(wrapper()?.getAttribute('data-bot-activity')).toBe('idle')
      expect(svg()?.getAttribute('data-wf-motion')).toBe('hover')
      expect(container.querySelector('[data-slot="winkfold-wave-pill"]')).toBeNull()

      act(() => {
        $sessionStates.set({
          ...$sessionStates.get(),
          [runtimeId]: { awaitingResponse: false, busy: true } as never
        })
      })

      expect(wrapper()?.getAttribute('data-bot-activity')).toBe('working')
      expect(svg()?.getAttribute('data-wf-motion')).toBe('always')
      expect(container.querySelectorAll('[data-slot="winkfold-wave-pill"] .hb-wf-wave-dot')).toHaveLength(3)
    } finally {
      clearAllSessionStates()
    }
  })

  it('propagates squircle, circle, and square shapes cleanly across picker and AgentOrb without circular clipping', () => {
    const onShape = vi.fn()
    const { rerender, container } = render(
      <div>
        <AgentOrbPicker
          color="#8B5CF6"
          index={0}
          inverted={false}
          onColor={vi.fn()}
          onIndex={vi.fn()}
          onInverted={vi.fn()}
          onShape={onShape}
          profile="atlas"
          shape="winkfold:blots:bonk:squircle"
        />
        <div data-testid="orb-host">
          <AgentOrb connectionId="local" profile="atlas" shape="winkfold:blots:bonk:squircle" size={88} />
        </div>
      </div>
    )

    expect(screen.getByRole('button', { name: 'Squircle' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Circle' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Square' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Square' }))
    expect(onShape).toHaveBeenCalledWith('winkfold:blots:bonk:square')

    const checkShape = (spec: string, expectedShape: 'circle' | 'square' | 'squircle', expectedRadius: string) => {
      rerender(
        <div data-testid="orb-host">
          <AgentOrb connectionId="local" profile="atlas" shape={spec} size={88} />
        </div>
      )

      const wrapper = container.querySelector('[data-testid="orb-host"] [data-slot="winkfold-avatar"]')
      const frame = container.querySelector<HTMLElement>('[data-testid="orb-host"] .hb-wf-avatar-frame')
      const svg = container.querySelector('[data-testid="orb-host"] svg')

      expect(wrapper?.getAttribute('data-shape')).toBe(expectedShape)
      expect(wrapper?.getAttribute('data-winkfold-shape')).toBe(expectedShape)
      expect(svg?.getAttribute('data-wf-shape')).toBe(expectedShape)
      expect(frame?.style.borderRadius).toBe(expectedRadius)
    }

    checkShape('winkfold:blots:bonk:squircle', 'squircle', '26%')
    checkShape('winkfold:blots:bonk:circle', 'circle', '50%')
    checkShape('winkfold:blots:bonk:square', 'square', '4px')
    checkShape('winkfold:blots:bonk:rounded', 'square', '4px')
  })

  it('reactively updates uncustomized WinkfoldAvatar from $caduceusAvatarPrefs while keeping explicitly customized bots untouched', () => {
    setPortalAgentAvatar('custom-bot', { shape: 'winkfold:doodles:winking:circle' })

    const { container } = render(
      <div>
        <div data-testid="auto-bot">
          <WinkfoldAvatar profile="atlas" size={36} />
        </div>
        <div data-testid="custom-bot">
          <WinkfoldAvatar profile="custom-bot" size={36} />
        </div>
      </div>
    )

    const autoEl = () => container.querySelector('[data-testid="auto-bot"] [data-slot="winkfold-avatar"]')
    const customEl = () => container.querySelector('[data-testid="custom-bot"] [data-slot="winkfold-avatar"]')

    const initialAutoId = autoEl()?.getAttribute('data-winkfold-id')
    expect(customEl()?.getAttribute('data-winkfold-id')).toBe('doodles/winking')
    expect(customEl()?.getAttribute('data-shape')).toBe('circle')

    act(() => {
      setCaduceusAvatarPrefs({ defaultPack: 'pixels', defaultPalette: 'candy', defaultShape: 'square' })
    })

    expect(autoEl()?.getAttribute('data-winkfold-pack')).toBe('pixels')
    expect(autoEl()?.getAttribute('data-shape')).toBe('square')
    expect(customEl()?.getAttribute('data-winkfold-id')).toBe('doodles/winking')
    expect(customEl()?.getAttribute('data-shape')).toBe('circle')

    const afterPackId = autoEl()?.getAttribute('data-winkfold-id')
    expect(afterPackId).not.toBe(initialAutoId)

    act(() => {
      bumpAvatarRandomSeed()
    })

    expect(autoEl()?.getAttribute('data-winkfold-pack')).toBe('pixels')
    expect(customEl()?.getAttribute('data-winkfold-id')).toBe('doodles/winking')
  })

  it('persists explicit bot color on create/edit and never lets defaultPalette override it', () => {
    setCaduceusAvatarPrefs({ defaultPack: 'doodles', defaultPalette: 'ocean', defaultShape: 'squircle' })

    mirrorOrbAppearanceToPortal(
      'freshbot',
      { color: '#FF5D8F', shape: 'winkfold:blots:bonk:squircle:ocean' },
      'local'
    )

    expect($portalAgentAvatars.get().freshbot?.color).toBe('#FF5D8F')

    const { container } = render(
      <div data-testid="freshbot">
        <WinkfoldAvatar connectionId="local" profile="freshbot" size={36} />
      </div>
    )

    const htmlAfterCreate = container.innerHTML.toUpperCase()
    expect(htmlAfterCreate).toContain('#FF5D8F')

    act(() => {
      setCaduceusAvatarPrefs({ defaultPalette: 'mono' })
    })

    expect(container.innerHTML.toUpperCase()).toContain('#FF5D8F')

    act(() => {
      mirrorOrbAppearanceToPortal('freshbot', { color: '#00B4D8' }, 'local')
    })

    expect($portalAgentAvatars.get().freshbot?.color).toBe('#00B4D8')
    expect(container.innerHTML.toUpperCase()).toContain('#00B4D8')
  })
})
