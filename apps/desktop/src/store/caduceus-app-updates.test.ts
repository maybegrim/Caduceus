// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DesktopUpdateStatus } from '@/global'

import {
  $caduceusBackendUpdate,
  $caduceusBackendUpdateDismissedKey,
  $caduceusGatewayRestart,
  $caduceusStaleRestartDismissed,
  CADUCEUS_BACKEND_UPDATE_DISMISSED_KEY,
  checkCaduceusBackendUpdate,
  DEFAULT_CADUCEUS_APP_UPDATE,
  DEFAULT_CADUCEUS_BACKEND_UPDATE,
  DEFAULT_CADUCEUS_GATEWAY_RESTART,
  dismissCaduceusBackendUpdatePopup,
  dismissCaduceusStaleRestartPopup,
  refreshCaduceusBackendUpdateStatus,
  refreshCaduceusGatewayRestartStatus,
  resetDismissedCaduceusBackendUpdatePopup,
  resolveBackendPopupUpdate,
  restartCaduceusGateway
} from './caduceus-app-updates'

const hostWindow = window as unknown as { __HERMESBOT_FRAMELESS__?: boolean }

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status
  })
}

beforeEach(() => {
  hostWindow.__HERMESBOT_FRAMELESS__ = true
  window.localStorage.clear()
  $caduceusBackendUpdate.set(DEFAULT_CADUCEUS_BACKEND_UPDATE)
  $caduceusBackendUpdateDismissedKey.set(null)
  $caduceusGatewayRestart.set(DEFAULT_CADUCEUS_GATEWAY_RESTART)
  $caduceusStaleRestartDismissed.set(false)
})

afterEach(() => {
  delete hostWindow.__HERMESBOT_FRAMELESS__
  vi.restoreAllMocks()
})

describe('caduceus-app-updates backend state', () => {
  it('defaults app currentVersion to empty string', () => {
    expect(DEFAULT_CADUCEUS_APP_UPDATE.currentVersion).toBe('')
  })

  it('persists and resets dismissed backend update key', () => {
    dismissCaduceusBackendUpdatePopup('release:1.0.8')
    expect($caduceusBackendUpdateDismissedKey.get()).toBe('release:1.0.8')
    expect(window.localStorage.getItem(CADUCEUS_BACKEND_UPDATE_DISMISSED_KEY)).toBe('release:1.0.8')

    resetDismissedCaduceusBackendUpdatePopup()
    expect($caduceusBackendUpdateDismissedKey.get()).toBeNull()
    expect(window.localStorage.getItem(CADUCEUS_BACKEND_UPDATE_DISMISSED_KEY)).toBeNull()
  })

  it('refreshes and checks backend update status against native proxy routes', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse({
          currentVersion: '1.0.7',
          error: null,
          latestVersion: '1.0.8',
          notes: 'Fixes',
          pubDate: '2026-12-20T00:00:00Z',
          releaseUrl: 'https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.8',
          state: 'available'
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          currentVersion: '1.0.8',
          error: null,
          latestVersion: '1.0.8',
          notes: null,
          pubDate: null,
          releaseUrl: 'https://github.com/NousResearch/hermes-agent/releases',
          state: 'up-to-date'
        })
      )

    const refreshed = await refreshCaduceusBackendUpdateStatus()
    expect(refreshed?.state).toBe('available')
    expect($caduceusBackendUpdate.get().latestVersion).toBe('1.0.8')
    expect(fetchSpy).toHaveBeenNthCalledWith(1, '/__hermesbot/backend/update/status', { cache: 'no-store', method: 'GET' })

    const checked = await checkCaduceusBackendUpdate()
    expect(checked?.state).toBe('up-to-date')
    expect($caduceusBackendUpdate.get().currentVersion).toBe('1.0.8')
    expect(fetchSpy).toHaveBeenNthCalledWith(2, '/__hermesbot/backend/update/check', { cache: 'no-store', method: 'POST' })
  })
})

describe('resolveBackendPopupUpdate', () => {
  it('prefers native update with canApply true when available', () => {
    const nativeStatus: DesktopUpdateStatus = {
      behind: 4,
      currentVersion: '1.0.7',
      latestTag: 'v1.0.9',
      supported: true,
      updateAvailable: true
    }
    const releaseStatus = {
      ...DEFAULT_CADUCEUS_BACKEND_UPDATE,
      currentVersion: '1.0.7',
      latestVersion: '1.0.8',
      notes: 'Release notes',
      releaseUrl: 'https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.8',
      state: 'available' as const
    }

    expect(resolveBackendPopupUpdate(nativeStatus, releaseStatus)).toEqual({
      behind: 4,
      canApply: true,
      currentVersion: '1.0.7',
      key: 'native:1.0.9',
      latestVersion: '1.0.9',
      notes: 'Release notes',
      releaseUrl: 'https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.8'
    })
  })

  it('falls back to GitHub release with canApply false when native update is unsupported', () => {
    const nativeStatus: DesktopUpdateStatus = {
      supported: false,
      updateAvailable: false
    }
    const releaseStatus = {
      ...DEFAULT_CADUCEUS_BACKEND_UPDATE,
      currentVersion: '1.0.7',
      latestVersion: '1.0.8',
      notes: 'MSIX update',
      releaseUrl: 'https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.8',
      state: 'available' as const
    }

    expect(resolveBackendPopupUpdate(nativeStatus, releaseStatus)).toEqual({
      behind: null,
      canApply: false,
      currentVersion: '1.0.7',
      key: 'release:1.0.8',
      latestVersion: '1.0.8',
      notes: 'MSIX update',
      releaseUrl: 'https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.8'
    })
  })

  it('returns null when neither native nor release update is available', () => {
    const nativeStatus: DesktopUpdateStatus = {
      behind: 0,
      supported: true,
      updateAvailable: false
    }
    const releaseStatus = {
      ...DEFAULT_CADUCEUS_BACKEND_UPDATE,
      currentVersion: '1.0.8',
      latestVersion: '1.0.8',
      state: 'up-to-date' as const
    }

    expect(resolveBackendPopupUpdate(nativeStatus, releaseStatus)).toBeNull()
  })
})

describe('caduceus stale gateway restart', () => {
  it('refreshes stale restart status and tracks dismissal', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        attempt: 1,
        detail: null,
        staleRestartDetail: '1 live session would be interrupted',
        staleRestartRequired: true,
        state: 'ready'
      })
    )

    const result = await refreshCaduceusGatewayRestartStatus()

    expect(result?.staleRestartRequired).toBe(true)
    expect(result?.staleRestartDetail).toBe('1 live session would be interrupted')
    expect($caduceusGatewayRestart.get().staleRestartRequired).toBe(true)

    dismissCaduceusStaleRestartPopup()
    expect($caduceusStaleRestartDismissed.get()).toBe(true)
  })

  it('sets forceSuggested when safe restart is refused and clears state on force restart', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse({
          attempt: 1,
          detail: null,
          staleRestartDetail: '1 live session would be interrupted',
          staleRestartRequired: true,
          state: 'ready'
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          attempt: 1,
          detail: null,
          staleRestartDetail: null,
          staleRestartRequired: false,
          state: 'ready'
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          currentVersion: '1.0.8',
          error: null,
          latestVersion: '1.0.8',
          notes: null,
          pubDate: null,
          releaseUrl: 'https://github.com/NousResearch/hermes-agent/releases',
          state: 'up-to-date'
        })
      )

    const safeAttempt = await restartCaduceusGateway(false)
    expect(safeAttempt?.staleRestartRequired).toBe(true)
    expect(safeAttempt?.forceSuggested).toBe(true)
    expect(safeAttempt?.restarting).toBe(false)
    expect(fetchSpy).toHaveBeenNthCalledWith(
      1,
      '/__hermesbot/gateway/restart',
      expect.objectContaining({ body: JSON.stringify({ force: false }), method: 'POST' })
    )

    const forcedAttempt = await restartCaduceusGateway(true)
    expect(forcedAttempt?.staleRestartRequired).toBe(false)
    expect(forcedAttempt?.forceSuggested).toBe(false)
    expect(forcedAttempt?.restarting).toBe(false)
    expect(fetchSpy).toHaveBeenNthCalledWith(
      2,
      '/__hermesbot/gateway/restart',
      expect.objectContaining({ body: JSON.stringify({ force: true }), method: 'POST' })
    )
  })
})
