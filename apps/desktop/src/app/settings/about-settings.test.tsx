import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { setApiRequestConnection, setApiRequestProfile } from '@/api/client'
import type { DesktopUpdateStatus, DesktopVersionInfo, HermesConnection } from '@/global'
import { en } from '@/i18n/en'
import { $confirmRequest, settleConfirm } from '@/store/confirm'
import type * as SessionStore from '@/store/session'
import { $connection } from '@/store/session'
import { $shellChoice } from '@/store/shell-variant'
import {
  $backendUpdateStatus,
  $desktopVersion,
  checkBackendUpdates,
  refreshDesktopVersion,
  setBackendUpdateChannel,
  startActiveUpdate,
  type UpdateApplyState
} from '@/store/updates'

import { AboutSettings } from './about-settings'

vi.mock('@/store/notifications', () => ({
  notifyError: vi.fn()
}))

vi.mock('@/store/session', async (importOriginal): Promise<Record<string, unknown>> => {
  const actual = await importOriginal<typeof SessionStore>()
  const { atom } = await import('nanostores')

  return { ...actual, $connection: atom<HermesConnection | null>(null) }
})

vi.mock('@/store/updates', async (): Promise<Record<string, unknown>> => {
  const { atom } = await import('nanostores')

  const idle: UpdateApplyState = {
    applying: false,
    stage: 'idle',
    message: '',
    percent: null,
    error: null,
    command: null,
    log: []
  }

  return {
    $desktopVersion: atom<DesktopVersionInfo | null>(null),
    $prestageUpdates: atom(null),
    $backendUpdateApply: atom<UpdateApplyState>(idle),
    $backendUpdateChecking: atom<boolean>(false),
    $backendUpdateStatus: atom<DesktopUpdateStatus | null>(null),
    $backendUpdateStatusScope: atom<string | null>('window'),
    backendStatusScopeKey: () => 'window',
    $updateApply: atom<UpdateApplyState>(idle),
    $updateChecking: atom<boolean>(false),
    $updateStatus: atom<DesktopUpdateStatus | null>(null),
    checkBackendUpdates: vi.fn<() => Promise<DesktopUpdateStatus | null>>().mockResolvedValue(null),
    checkUpdates: vi.fn<() => Promise<DesktopUpdateStatus | null>>().mockResolvedValue(null),
    refreshDesktopVersion: vi.fn<() => Promise<DesktopVersionInfo | null>>().mockResolvedValue(null),
    refreshPrestagePreference: vi.fn().mockResolvedValue(null),
    setBackendUpdateChannel: vi.fn<() => Promise<DesktopUpdateStatus | null>>().mockResolvedValue(null),
    setPrestagePreference: vi.fn().mockResolvedValue(null),
    setUpdateChannel: vi.fn<() => Promise<DesktopUpdateStatus | null>>().mockResolvedValue(null),
    openUpdateOverlayFor: vi.fn(),
    openUpdatesWindow: vi.fn(),
    startActiveUpdate: vi.fn()
  }
})

function connection(mode: 'local' | 'remote'): HermesConnection {
  return {
    baseUrl: 'http://gateway:9119',
    isFullscreen: false,
    mode,
    nativeOverlayWidth: 0,
    token: 'test-token',
    wsUrl: 'ws://gateway:9119',
    logs: [],
    windowButtonPosition: null
  }
}

describe('AboutSettings (backend-only updates)', (): void => {
  beforeEach((): void => {
    $shellChoice.set(true)
    vi.clearAllMocks()
    $connection.set(connection('local'))
    $desktopVersion.set({
      appVersion: '1.2.3',
      backendVersion: '0.24.0',
      electronVersion: '40',
      nodeVersion: '26',
      platform: 'win32',
      hermesRoot: '/test/hermes',
      installId: 'test-install'
    })
    $backendUpdateStatus.set({ supported: true, behind: 0 })
  })

  afterEach((): void => {
    cleanup()
    $shellChoice.set(null)
  })

  it('shows Hermes Backend updates in local mode and never renders client prestage or uninstall', (): void => {
    render(<AboutSettings />)

    expect(screen.getByRole('heading', { name: 'Hermes Backend' })).toBeTruthy()
    expect(screen.getByText('Hermes Backend Updates')).toBeTruthy()
    expect(screen.getByText(en.updates.latestBodyBackend)).toBeTruthy()
    expect(screen.queryByRole('switch', { name: en.settings.about.prestageTitle })).toBeNull()
    expect(screen.queryByRole('button', { name: /Uninstall/i })).toBeNull()
    expect(refreshDesktopVersion).toHaveBeenCalledTimes(1)
    expect(checkBackendUpdates).toHaveBeenCalledTimes(1)
  })

  it('hides backend updates when connected to Hermes Cloud', (): void => {
    $connection.set({ ...connection('remote'), baseUrl: 'https://lab.agents.nousresearch.com', remoteKind: 'cloud' })
    render(<AboutSettings />)

    expect(screen.queryByText(en.updates.latestBodyBackend)).toBeNull()
    expect(checkBackendUpdates).not.toHaveBeenCalled()
  })

  it('triggers backend update check and apply from the status card', async (): Promise<void> => {
    $backendUpdateStatus.set({ supported: true, behind: 2 })
    render(<AboutSettings />)
    vi.mocked(checkBackendUpdates).mockClear()

    fireEvent.click(screen.getByRole('button', { name: en.updates.checkNow }))
    await waitFor((): void => {
      expect(checkBackendUpdates).toHaveBeenCalledWith({ force: true })
    })

    fireEvent.click(screen.getByRole('button', { name: en.updates.updateNow }))
    expect(startActiveUpdate).toHaveBeenCalledWith('backend')
  })

  it('switches backend update channel between Stable, Canary, and Every commit in local mode', async (): Promise<void> => {
    const about = en.settings.about.channel
    setApiRequestConnection('local')
    setApiRequestProfile('default')
    $backendUpdateStatus.set({ supported: true, behind: 0, branch: 'main', channelSelectable: true })

    try {
      render(<AboutSettings />)

      expect(screen.getByText(about.title)).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: en.updates.channels.canary }))
      await waitFor((): void => {
        expect(setBackendUpdateChannel).toHaveBeenCalledWith('canary', { connectionId: 'local', profile: 'default' })
      })

      $backendUpdateStatus.set({ supported: true, behind: 0, channel: 'canary', channelSelectable: true })
      fireEvent.click(screen.getByRole('button', { name: about.stable }))
      await waitFor((): void => {
        expect($confirmRequest.get()?.title).toBe(about.stableConfirmTitle)
      })
      settleConfirm(true)
      await waitFor((): void => {
        expect(setBackendUpdateChannel).toHaveBeenCalledWith('stable', { connectionId: 'local', profile: 'default' })
      })
    } finally {
      setApiRequestConnection(null)
      setApiRequestProfile(null)
    }
  })
})
