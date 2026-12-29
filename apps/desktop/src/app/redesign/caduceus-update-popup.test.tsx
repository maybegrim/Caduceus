import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  $caduceusAppUpdate,
  $caduceusBackendUpdate,
  $caduceusBackendUpdateDismissedKey,
  $caduceusGatewayRestart,
  $caduceusStaleRestartDismissed,
  $caduceusUpdateDismissedVersion,
  $caduceusUpdateInstallAttempted,
  DEFAULT_CADUCEUS_APP_UPDATE,
  DEFAULT_CADUCEUS_BACKEND_UPDATE,
  DEFAULT_CADUCEUS_GATEWAY_RESTART,
  resetDismissedCaduceusBackendUpdatePopup,
  resetDismissedCaduceusUpdatePopup,
  restartCaduceusGateway
} from '@/store/caduceus-app-updates'
import { $backendUpdateApply, $backendUpdateStatus, openUpdateOverlayFor } from '@/store/updates'

import { CaduceusUpdatePopup } from './caduceus-update-popup'

vi.mock('@/store/caduceus-app-updates', async importOriginal => {
  const actual = await importOriginal<typeof import('@/store/caduceus-app-updates')>()

  return {
    ...actual,
    restartCaduceusGateway: vi.fn().mockResolvedValue(null)
  }
})

vi.mock('@/store/updates', async () => {
  const { atom } = await import('nanostores')

  return {
    $backendUpdateApply: atom({
      applying: false,
      command: null,
      error: null,
      log: [],
      message: '',
      percent: null,
      stage: 'idle'
    }),
    $backendUpdateStatus: atom(null),
    openUpdateOverlayFor: vi.fn()
  }
})

function mountPopup() {
  return render(
    <MemoryRouter>
      <CaduceusUpdatePopup />
    </MemoryRouter>
  )
}

describe('CaduceusUpdatePopup', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetDismissedCaduceusUpdatePopup()
    resetDismissedCaduceusBackendUpdatePopup()
    $caduceusAppUpdate.set({ ...DEFAULT_CADUCEUS_APP_UPDATE })
    $caduceusBackendUpdate.set({ ...DEFAULT_CADUCEUS_BACKEND_UPDATE })
    $caduceusGatewayRestart.set({ ...DEFAULT_CADUCEUS_GATEWAY_RESTART })
    $caduceusStaleRestartDismissed.set(false)
    $caduceusUpdateInstallAttempted.set(false)
    $backendUpdateStatus.set(null)
    $backendUpdateApply.set({
      applying: false,
      command: null,
      error: null,
      log: [],
      message: '',
      percent: null,
      stage: 'idle'
    })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('stays hidden when neither frontend nor backend has an update', () => {
    const { container } = mountPopup()

    expect(container.querySelector('[data-slot="caduceus-update-popup"]')).toBeNull()
  })

  it('renders a frontend-only update and dismisses cleanly', () => {
    $caduceusAppUpdate.set({
      ...DEFAULT_CADUCEUS_APP_UPDATE,
      currentVersion: '0.1.7',
      latestVersion: '0.1.8',
      state: 'available'
    })
    mountPopup()

    expect(screen.getByText('Caduceus v0.1.8')).toBeTruthy()
    expect(screen.getByText('v0.1.7 → v0.1.8')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Update & Restart/i })).toBeTruthy()
    expect(screen.queryByText(/Hermes Backend/i)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss update notification' }))
    expect($caduceusUpdateDismissedVersion.get()).toBe('0.1.8')
    expect(screen.queryByText('Caduceus v0.1.8')).toBeNull()
  })

  it('renders a native backend update with Update Backend action', () => {
    $backendUpdateStatus.set({
      behind: 3,
      currentVersion: '1.0.7',
      latestTag: 'v1.0.8',
      supported: true,
      updateAvailable: true
    })
    mountPopup()

    expect(screen.getByText('Hermes Backend v1.0.8')).toBeTruthy()
    expect(screen.getByText('v1.0.7 → v1.0.8')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Update Backend/i }))
    expect(openUpdateOverlayFor).toHaveBeenCalledWith('backend')
  })

  it('renders a release-only backend update with Download Update and independent dismissal', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    $caduceusBackendUpdate.set({
      ...DEFAULT_CADUCEUS_BACKEND_UPDATE,
      currentVersion: '1.0.7',
      latestVersion: '1.0.8',
      releaseUrl: 'https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.8',
      state: 'available'
    })
    mountPopup()

    expect(screen.getByText('Hermes Backend v1.0.8')).toBeTruthy()
    expect(screen.getByText('v1.0.7 → v1.0.8')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Download Update/i }))
    expect(openSpy).toHaveBeenCalledWith(
      'https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.8',
      '_blank',
      'noopener,noreferrer'
    )

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss backend update notification' }))
    expect($caduceusBackendUpdateDismissedKey.get()).toBe('release:1.0.8')
    expect(screen.queryByText('Hermes Backend v1.0.8')).toBeNull()
  })

  it('renders both frontend and backend updates together and dismisses them independently', () => {
    $caduceusAppUpdate.set({
      ...DEFAULT_CADUCEUS_APP_UPDATE,
      currentVersion: '0.1.7',
      latestVersion: '0.1.8',
      state: 'available'
    })
    $caduceusBackendUpdate.set({
      ...DEFAULT_CADUCEUS_BACKEND_UPDATE,
      currentVersion: '1.0.7',
      latestVersion: '1.0.8',
      state: 'available'
    })
    mountPopup()

    expect(screen.getByText('Caduceus v0.1.8')).toBeTruthy()
    expect(screen.getByText('Hermes Backend v1.0.8')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss update notification' }))
    expect(screen.queryByText('Caduceus v0.1.8')).toBeNull()
    expect(screen.getByText('Hermes Backend v1.0.8')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss backend update notification' }))
    expect(screen.queryByText('Hermes Backend v1.0.8')).toBeNull()
  })

  it('renders stale restart notice, suppresses duplicate release prompt, and handles safe/force restart and dismiss', () => {
    $caduceusBackendUpdate.set({
      ...DEFAULT_CADUCEUS_BACKEND_UPDATE,
      currentVersion: '1.0.7',
      latestVersion: '1.0.8',
      state: 'available'
    })
    $caduceusGatewayRestart.set({
      ...DEFAULT_CADUCEUS_GATEWAY_RESTART,
      staleRestartDetail: '1 live session would be interrupted.',
      staleRestartRequired: true
    })
    mountPopup()

    expect(screen.getByText('Hermes Backend Restart Needed')).toBeTruthy()
    expect(screen.getByText('1 live session would be interrupted.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Download Update/i })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Restart Backend/i }))
    expect(restartCaduceusGateway).toHaveBeenCalledWith(false)

    act(() => {
      $caduceusGatewayRestart.set({
        ...DEFAULT_CADUCEUS_GATEWAY_RESTART,
        forceSuggested: true,
        staleRestartDetail: '1 live session would be interrupted.',
        staleRestartRequired: true
      })
    })

    fireEvent.click(screen.getByRole('button', { name: /Force Restart/i }))
    expect(restartCaduceusGateway).toHaveBeenCalledWith(true)

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss backend restart notification' }))
    expect($caduceusStaleRestartDismissed.get()).toBe(true)
    expect(screen.queryByText('Hermes Backend Restart Needed')).toBeNull()
  })

  it('opens Download Update via Caduceus host endpoint with token and fallback URL without calling /api', async () => {
    const win = window as unknown as {
      __HERMESBOT_FRAMELESS__?: boolean
      __HERMESBOT_SESSION_TOKEN__?: string
    }
    win.__HERMESBOT_FRAMELESS__ = true
    win.__HERMESBOT_SESSION_TOKEN__ = 'open-ext-tok'

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    )
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)

    try {
      $caduceusBackendUpdate.set({
        ...DEFAULT_CADUCEUS_BACKEND_UPDATE,
        currentVersion: '1.1.1',
        latestVersion: '1.1.2',
        releaseUrl: '',
        state: 'available'
      })
      mountPopup()

      fireEvent.click(screen.getByRole('button', { name: /Download Update/i }))

      await vi.waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(1)
      })
      expect(fetchSpy).toHaveBeenCalledWith(
        '/__hermesbot/open-external',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ url: 'https://github.com/NousResearch/hermes-agent/releases' }),
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
            'X-Hermes-Session-Token': 'open-ext-tok'
          })
        })
      )
      expect(
        fetchSpy.mock.calls.every(call => !String(call[0]).startsWith('/api/'))
      ).toBe(true)
      expect(openSpy).not.toHaveBeenCalled()
    } finally {
      delete win.__HERMESBOT_FRAMELESS__
      delete win.__HERMESBOT_SESSION_TOKEN__
    }
  })
})
