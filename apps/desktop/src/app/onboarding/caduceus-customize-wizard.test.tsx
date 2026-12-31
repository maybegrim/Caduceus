import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { $caduceusAvatarPrefs, resetCaduceusAvatarPrefs } from '@/store/caduceus-avatar-prefs'
import { $caduceusBackground, resetCaduceusBackground } from '@/store/caduceus-background'
import { $caduceusIntroCompleted, $caduceusIntroOpen, CADUCEUS_INTRO_KEY, openCaduceusIntro } from '@/store/caduceus-intro'
import { $userBubbleTransparency, setUserBubbleTransparency } from '@/store/user-bubble-transparency'
import { ThemeProvider } from '@/themes/context'

import { CaduceusCustomizeWizard } from './caduceus-customize-wizard'

function renderWizard() {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <ThemeProvider>
          <CaduceusCustomizeWizard />
        </ThemeProvider>
      </QueryClientProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  window.localStorage.removeItem(CADUCEUS_INTRO_KEY)
  resetCaduceusBackground()
  resetCaduceusAvatarPrefs()
  setUserBubbleTransparency(0)
  openCaduceusIntro()
})

afterEach(() => {
  cleanup()
  resetCaduceusBackground()
  resetCaduceusAvatarPrefs()
  setUserBubbleTransparency(0)
  $caduceusIntroOpen.set(false)
})

describe('CaduceusCustomizeWizard', () => {
  it('renders split view, updates live preview on background/transparency/avatar changes, and completes', () => {
    renderWizard()

    expect(screen.getByTestId('caduceus-customize-wizard')).toBeTruthy()
    const stage = screen.getByTestId('caduceus-preview-stage')
    expect(stage.getAttribute('data-caduceus-bg')).toBe('solid')

    fireEvent.click(screen.getByRole('button', { name: /Dot Grid/i }))
    expect($caduceusBackground.get().preset).toBe('dots')
    expect(stage.getAttribute('data-caduceus-bg')).toBe('dots')

    fireEvent.click(screen.getByRole('button', { name: /Forest/i }))
    expect($caduceusBackground.get().preset).toBe('hermes-art')
    expect($caduceusBackground.get().artworkId).toBe('forest')
    expect(stage.getAttribute('data-caduceus-bg')).toBe('hermes-art')

    const windowTransparencySlider = screen.getByLabelText('Chat Window Transparency')
    fireEvent.change(windowTransparencySlider, { target: { value: '65' } })
    expect($caduceusBackground.get().chatTransparency).toBe(65)

    const transparencySlider = screen.getByLabelText('User Bubble Transparency')
    fireEvent.change(transparencySlider, { target: { value: '40' } })
    expect($userBubbleTransparency.get()).toBe(40)
    expect(stage.style.getPropertyValue('--caduceus-preview-bubble-alpha')).toBe('60%')

    fireEvent.click(screen.getByRole('tab', { name: 'Bot Avatars' }))

    fireEvent.click(screen.getByRole('button', { name: 'Circle' }))
    expect($caduceusAvatarPrefs.get().defaultShape).toBe('circle')

    fireEvent.click(screen.getByRole('button', { name: 'Blocks' }))
    expect($caduceusAvatarPrefs.get().defaultPack).toBe('blocks')

    const packGrid = document.querySelector('[data-slot="caduceus-default-pack-grid"]') as HTMLElement
    expect(within(packGrid).getAllByRole('button')).toHaveLength(12)
    expect(within(packGrid).getByRole('button', { name: 'Bauhaus' })).toBeTruthy()
    expect(within(packGrid).getByRole('button', { name: 'Orcs' })).toBeTruthy()
    expect(within(packGrid).getByRole('button', { name: 'Planets' })).toBeTruthy()
    expect(within(packGrid).getByRole('button', { name: 'Petals' })).toBeTruthy()
    expect(within(packGrid).queryByRole('button', { name: 'Bloub' })).toBeNull()
    expect(within(packGrid).queryByRole('button', { name: 'Plush' })).toBeNull()

    const preview = screen.getByTestId('caduceus-live-preview')

    for (const [label, id] of [
      ['Bauhaus', 'bauhaus'],
      ['Orcs', 'orcs'],
      ['Planets', 'planets'],
      ['Petals', 'petals']
    ] as const) {
      fireEvent.click(within(packGrid).getByRole('button', { name: label }))
      expect($caduceusAvatarPrefs.get().defaultPack).toBe(id)
      const previewAvatars = preview.querySelectorAll('[data-slot="winkfold-avatar"]')
      expect(previewAvatars[0]?.getAttribute('data-winkfold-pack')).toBe(id)
    }

    fireEvent.click(screen.getByRole('button', { name: 'Freeform' }))
    expect($caduceusAvatarPrefs.get().defaultShape).toBe('auto')
    fireEvent.click(screen.getByRole('button', { name: 'Circle' }))
    expect($caduceusAvatarPrefs.get().defaultShape).toBe('circle')

    fireEvent.click(within(packGrid).getByRole('button', { name: 'Blocks' }))
    expect($caduceusAvatarPrefs.get().defaultPack).toBe('blocks')

    const prevSalt = $caduceusAvatarPrefs.get().seedSalt
    fireEvent.click(screen.getByRole('button', { name: /Randomize Avatars/i }))
    expect($caduceusAvatarPrefs.get().seedSalt).toBe(prevSalt + 1)

    const avatars = preview.querySelectorAll('[data-slot="winkfold-avatar"]')
    expect(avatars.length).toBeGreaterThan(0)
    expect(avatars[0]?.getAttribute('data-winkfold-shape')).toBe('circle')
    expect(avatars[0]?.getAttribute('data-winkfold-pack')).toBe('blocks')

    fireEvent.click(screen.getByRole('button', { name: /Done — Start Using Caduceus/i }))
    expect($caduceusIntroOpen.get()).toBe(false)
    expect($caduceusIntroCompleted.get()).toBe(true)
    expect(window.localStorage.getItem(CADUCEUS_INTRO_KEY)).toBe('1')
    expect(screen.queryByTestId('caduceus-customize-wizard')).toBeNull()
  })

  it('switches active preview bot when clicking a bot in the mini sidebar', () => {
    renderWizard()

    const preview = screen.getByTestId('caduceus-live-preview')
    expect(within(preview).getByText('Message Hermes')).toBeTruthy()

    fireEvent.click(within(preview).getByRole('button', { name: /Atlas/i }))
    expect(within(preview).getByText('Message Atlas')).toBeTruthy()
  })
})
