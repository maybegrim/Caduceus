import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registry } from '@/contrib/registry'
import { $chatTextScale } from '@/store/chat-text-scale'
import { $activeGatewayProfile, normalizeProfileKey } from '@/store/profile'
import { $shellChoice } from '@/store/shell-variant'
import { modePref, ThemeProvider } from '@/themes/context'

import { APPEARANCE_AREAS } from './appearance-contrib'
import { AppearanceSettings } from './appearance-settings'
import { SETTING_IDS, settingElementId } from './settings-manifest'

const disposers: Array<() => void> = []
const initialChoice = $shellChoice.get()
const initialScale = $chatTextScale.get()
const profile = normalizeProfileKey($activeGatewayProfile.get())
const initialMode = modePref.resolve(profile)

beforeEach(() => {
  $shellChoice.set(true)
  $chatTextScale.set(110)
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
})

afterEach(() => {
  cleanup()
  disposers.splice(0).forEach(dispose => dispose())
  $shellChoice.set(initialChoice)
  $chatTextScale.set(initialScale)
  modePref.assign(profile, initialMode)
})

function renderPage(subpage?: string, route = '/settings?tab=appearance') {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <QueryClientProvider client={new QueryClient()}>
        <ThemeProvider>
          <AppearanceSettings subpage={subpage} />
        </ThemeProvider>
      </QueryClientProvider>
    </MemoryRouter>
  )
}

describe('AppearanceSettings extra slot', () => {
  it('mounts plugin extras on the top-level page only, not on deep-link subpages', () => {
    act(() => {
      disposers.push(
        registry.register({
          area: APPEARANCE_AREAS.extra,
          id: 'extra-controls',
          render: () => <span>Extra controls</span>,
          source: 'disk'
        })
      )
    })

    const { unmount } = renderPage('typography')

    expect(screen.queryByText('Extra controls')).toBeNull()
    unmount()

    renderPage()

    expect(screen.getByText('Extra controls')).toBeTruthy()
  })
})

describe('Appearance overview', () => {
  it('applies color mode and chat text size through existing stores', () => {
    const { container } = renderPage('general')

    for (const name of ['Dark', 'Light']) {
      const radio = screen.getByRole('radio', { name }) as HTMLInputElement
      fireEvent.click(radio)
      expect(radio.checked).toBe(true)
      expect(modePref.resolve(profile)).toBe(name.toLowerCase())
    }

    const textSizeRow = container.ownerDocument.getElementById(
      settingElementId(SETTING_IDS.appearance.chatTextScale)
    )!
    for (const scale of [90, 100, 110, 125, 150, 175] as const) {
      fireEvent.click(within(textSizeRow).getByRole('button', { name: `${scale}%` }))
      expect($chatTextScale.get()).toBe(scale)
    }
  })

  it('renders clean Theme, Typography & Layout, and Chat Display sections without legacy controls', () => {
    const { container } = renderPage()

    expect(screen.getByText('Typography & Layout')).toBeTruthy()
    expect(screen.getByText('Chat Display')).toBeTruthy()
    expect(within(container).queryByText(/vibe hearts/i)).toBeNull()
    expect(within(container).queryByText(/app actions/i)).toBeNull()
    expect(screen.queryByPlaceholderText(/VS Code Marketplace/)).toBeNull()
  })

  it('preserves specialized subpages', () => {
    const { container } = renderPage('typography')
    expect(container.querySelector('[data-slot="appearance-overview"]')).toBeNull()
    expect(container.querySelector('.global-settings-card')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: '175%' })[1]!)
    expect($chatTextScale.get()).toBe(175)
  })
})
