import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { en } from '@/i18n/en'
import { $commandPaletteOpen, $commandPalettePage, $commandPaletteSeed } from '@/store/command-palette'
import { $shellChoice } from '@/store/shell-variant'
import { ThemeProvider } from '@/themes/context'

import { appearanceSearchEntries } from './appearance-search'
import { AppearanceSettings } from './appearance-settings'

const initialChoice = $shellChoice.get()

beforeEach(() => {
  $shellChoice.set(true)
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  $commandPaletteOpen.set(false)
  $commandPalettePage.set(null)
  $commandPaletteSeed.set(null)
})

afterEach(() => {
  cleanup()
  $shellChoice.set(initialChoice)
  $commandPaletteOpen.set(false)
  $commandPalettePage.set(null)
  $commandPaletteSeed.set(null)
})

function LocationProbe() {
  const { pathname, search } = useLocation()

  return <output data-testid="location">{`${pathname}${search}`}</output>
}

function renderPage(subpage: string) {
  return render(
    <MemoryRouter initialEntries={['/settings?tab=appearance']}>
      <LocationProbe />
      <QueryClientProvider client={new QueryClient()}>
        <ThemeProvider>
          <AppearanceSettings subpage={subpage} />
        </ThemeProvider>
      </QueryClientProvider>
    </MemoryRouter>
  )
}

describe('Appearance page search', () => {
  it('searches every subpage and labels a hit with the page it lives on', () => {
    renderPage('typography')

    const field = screen.getByPlaceholderText('Search appearance…')

    fireEvent.change(field, { target: { value: 'reading width' } })

    expect(screen.getByRole('heading', { name: 'Window & layout' })).toBeTruthy()
    expect(screen.getByText('Reading width')).toBeTruthy()
    expect(screen.queryByText('UI Scale')).toBeNull()
  })

  it('clearing the query restores the current subpage', () => {
    renderPage('typography')

    const field = screen.getByPlaceholderText('Search appearance…')

    fireEvent.change(field, { target: { value: 'reading width' } })
    expect(screen.getByText('Reading width')).toBeTruthy()

    fireEvent.change(field, { target: { value: '' } })

    expect(screen.queryByText('Reading width')).toBeNull()
    expect(screen.getByText('UI Scale')).toBeTruthy()
  })

  it('hands the exact query to the full settings search when nothing matches', () => {
    renderPage('typography')

    const field = screen.getByPlaceholderText('Search appearance…')

    fireEvent.change(field, { target: { value: 'zzzz' } })

    expect(screen.getByText('No settings match “zzzz”')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Search all settings/ }))

    expect($commandPaletteOpen.get()).toBe(true)
    expect($commandPalettePage.get()).toBe('settings')
    expect($commandPaletteSeed.get()).toBe('zzzz')
  })

  it('clears the query when a hit is chosen so the target page is revealed', () => {
    renderPage('typography')

    const field = screen.getByPlaceholderText('Search appearance…') as HTMLInputElement

    fireEvent.change(field, { target: { value: 'reading width' } })
    fireEvent.click(screen.getByRole('button', { name: /Reading width/ }))

    expect(field.value).toBe('')
    expect(screen.queryByRole('heading', { name: 'Window & layout' })).toBeNull()
    expect(screen.getByText('UI Scale')).toBeTruthy()
  })

  it('deep-links and flashes a hit on the overview page', async () => {
    const { container } = renderPage('general')
    const field = screen.getByPlaceholderText('Search appearance…') as HTMLInputElement

    fireEvent.change(field, { target: { value: 'reading width' } })
    fireEvent.click(screen.getByRole('button', { name: /Reading width/ }))

    const row = container.ownerDocument.getElementById('setting-field-appearance.reading-width')

    expect(field.value).toBe('')

    const destination = new URL(screen.getByTestId('location').textContent!, 'http://localhost')

    expect(destination.searchParams.get('tab')).toBe('config:appearance')
    expect(destination.searchParams.get('setting')).toBe('appearance.reading-width')

    await waitFor(() => expect(row?.classList.contains('setting-field-highlight')).toBe(true))
  })

  it('keeps reading width searchable and excludes retired controls', () => {
    const ids = appearanceSearchEntries(en, 'en', true).map(entry => entry.id)

    expect(ids).toContain('setting:appearance.reading-width')
    expect(ids).not.toContain('setting:appearance.backdrop')
    expect(ids).not.toContain('setting:appearance.tab-strip')
    expect(ids).not.toContain('setting:appearance.pet')
  })
})
