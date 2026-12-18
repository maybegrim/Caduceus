import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  $caduceusAppUpdate,
  $caduceusUpdateDismissedVersion,
  $caduceusUpdateInstallAttempted,
  DEFAULT_CADUCEUS_APP_UPDATE,
  resetDismissedCaduceusUpdatePopup
} from '@/store/caduceus-app-updates'

import { CaduceusUpdatePopup } from './caduceus-update-popup'

function LocationProbe() {
  const { pathname, search } = useLocation()

  return <output data-testid="location">{`${pathname}${search}`}</output>
}

function renderPopup() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <LocationProbe />
      <CaduceusUpdatePopup />
    </MemoryRouter>
  )
}

beforeEach(() => {
  vi.restoreAllMocks()
  resetDismissedCaduceusUpdatePopup()
  $caduceusUpdateInstallAttempted.set(false)
  $caduceusAppUpdate.set({ ...DEFAULT_CADUCEUS_APP_UPDATE })
})

afterEach(() => {
  cleanup()
  resetDismissedCaduceusUpdatePopup()
  $caduceusUpdateInstallAttempted.set(false)
  $caduceusAppUpdate.set({ ...DEFAULT_CADUCEUS_APP_UPDATE })
})

describe('CaduceusUpdatePopup', () => {
  it('stays hidden when idle or up-to-date', () => {
    const { rerender } = renderPopup()
    expect(document.querySelector('[data-slot="caduceus-update-popup"]')).toBeNull()

    act(() => {
      $caduceusAppUpdate.set({ ...DEFAULT_CADUCEUS_APP_UPDATE, state: 'up-to-date' })
    })
    rerender(
      <MemoryRouter initialEntries={['/']}>
        <LocationProbe />
        <CaduceusUpdatePopup />
      </MemoryRouter>
    )
    expect(document.querySelector('[data-slot="caduceus-update-popup"]')).toBeNull()
  })

  it('shows bottom-left popup when available, navigates on Details, and persists per-version dismissal', () => {
    $caduceusAppUpdate.set({
      ...DEFAULT_CADUCEUS_APP_UPDATE,
      currentVersion: '0.1.4',
      latestVersion: '0.1.5',
      state: 'available'
    })

    renderPopup()

    const popup = document.querySelector('[data-slot="caduceus-update-popup"]')
    expect(popup).not.toBeNull()
    expect(screen.getByText('Caduceus v0.1.5')).toBeTruthy()
    expect(screen.getByText('Frontend update ready')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Update & Restart/i })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(screen.getByTestId('location').textContent).toBe('/settings?tab=about')

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss update notification' }))
    expect($caduceusUpdateDismissedVersion.get()).toBe('0.1.5')
    expect(document.querySelector('[data-slot="caduceus-update-popup"]')).toBeNull()

    act(() => {
      $caduceusAppUpdate.set({
        ...DEFAULT_CADUCEUS_APP_UPDATE,
        currentVersion: '0.1.4',
        latestVersion: '0.1.6',
        state: 'available'
      })
    })

    expect(screen.getByText('Caduceus v0.1.6')).toBeTruthy()
  })

  it('triggers install on Update & Restart and displays downloading progress percentage', () => {
    $caduceusAppUpdate.set({
      ...DEFAULT_CADUCEUS_APP_UPDATE,
      currentVersion: '0.1.4',
      latestVersion: '0.1.5',
      state: 'available'
    })

    renderPopup()

    fireEvent.click(screen.getByRole('button', { name: /Update & Restart/i }))
    expect($caduceusUpdateInstallAttempted.get()).toBe(true)

    act(() => {
      $caduceusAppUpdate.set({
        ...DEFAULT_CADUCEUS_APP_UPDATE,
        currentVersion: '0.1.4',
        downloadedBytes: 650,
        latestVersion: '0.1.5',
        state: 'downloading',
        totalBytes: 1000
      })
    })

    expect(screen.getByText('Downloading v0.1.5…')).toBeTruthy()
    expect(screen.getByText('65%')).toBeTruthy()
  })

  it('hides silent background check errors and shows Retry only after an install attempt fails', () => {
    $caduceusAppUpdate.set({
      ...DEFAULT_CADUCEUS_APP_UPDATE,
      error: 'Network unreachable',
      latestVersion: '0.1.5',
      state: 'error'
    })

    renderPopup()
    expect(document.querySelector('[data-slot="caduceus-update-popup"]')).toBeNull()

    act(() => {
      $caduceusUpdateInstallAttempted.set(true)
    })
    expect(screen.getByText('Update failed')).toBeTruthy()
    expect(screen.getByText('Network unreachable')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Retry/i })).toBeTruthy()
  })
})
