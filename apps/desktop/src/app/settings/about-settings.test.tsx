import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { setApiRequestConnection, setApiRequestProfile } from '@/api/client'
import type { DesktopUpdateStatus, DesktopVersionInfo, HermesConnection } from '@/global'
import { en } from '@/i18n/en'
import {
  $caduceusAppUpdate,
  $caduceusBackendUpdate,
  checkCaduceusAppUpdate,
  checkCaduceusBackendUpdate,
  DEFAULT_CADUCEUS_APP_UPDATE,
  DEFAULT_CADUCEUS_BACKEND_UPDATE,
  installCaduceusAppUpdate,
  openCaduceusExternalUrl,
  refreshCaduceusAppUpdateStatus,
  refreshCaduceusBackendUpdateStatus
} from '@/store/caduceus-app-updates'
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

vi.mock('@/store/caduceus-app-updates', async () => {
  const { atom } = await import('nanostores')
  const defaults = {
    currentVersion: '0.1.1',
    state: 'idle' as const,
    latestVersion: null,
    notes: null,
    pubDate: null,
    downloadedBytes: null,
    totalBytes: null,
    error: null,
    releaseUrl: 'https://github.com/maybegrim/Caduceus/releases'
  }
  const backendDefaults = {
    currentVersion: null,
    latestVersion: null,
    state: 'idle' as const,
    notes: null,
    pubDate: null,
    releaseUrl: 'https://github.com/NousResearch/hermes-agent/releases',
    error: null
  }

  return {
    DEFAULT_RELEASE_URL: defaults.releaseUrl,
    DEFAULT_BACKEND_RELEASE_URL: backendDefaults.releaseUrl,
    DEFAULT_CADUCEUS_APP_UPDATE: defaults,
    DEFAULT_CADUCEUS_BACKEND_UPDATE: backendDefaults,
    $caduceusAppUpdate: atom(defaults),
    $caduceusBackendUpdate: atom(backendDefaults),
    checkCaduceusAppUpdate: vi.fn().mockResolvedValue(null),
    checkCaduceusBackendUpdate: vi.fn().mockResolvedValue(null),
    installCaduceusAppUpdate: vi.fn().mockResolvedValue(null),
    openCaduceusExternalUrl: vi.fn().mockResolvedValue(true),
    refreshCaduceusAppUpdateStatus: vi.fn().mockResolvedValue(null),
    refreshCaduceusBackendUpdateStatus: vi.fn().mockResolvedValue(null)
  }
})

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

describe('AboutSettings (Caduceus Frontend + Hermes Backend updates)', (): void => {
  beforeEach((): void => {
    $shellChoice.set(true)
    vi.clearAllMocks()
    $caduceusAppUpdate.set({ ...DEFAULT_CADUCEUS_APP_UPDATE })
    $caduceusBackendUpdate.set({ ...DEFAULT_CADUCEUS_BACKEND_UPDATE })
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

  it('shows separate Caduceus Frontend and Hermes Backend sections in local mode', (): void => {
    $caduceusAppUpdate.set({
      ...DEFAULT_CADUCEUS_APP_UPDATE,
      currentVersion: '0.1.1',
      state: 'up-to-date'
    })
    render(<AboutSettings />)

    expect(screen.getByText('Caduceus Frontend')).toBeTruthy()
    expect(screen.getByText('Caduceus v0.1.1')).toBeTruthy()
    expect(screen.getByText('Caduceus is up to date.')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 3, name: 'Hermes Backend' })).toBeTruthy()
    expect(screen.getByText(en.updates.latestBodyBackend)).toBeTruthy()
    expect(refreshDesktopVersion).toHaveBeenCalledTimes(1)
    expect(refreshCaduceusAppUpdateStatus).toHaveBeenCalledTimes(1)
    expect(refreshCaduceusBackendUpdateStatus).toHaveBeenCalledTimes(1)
    expect(checkBackendUpdates).toHaveBeenCalledTimes(1)
  })

  it('shows Caduceus without dangling v when currentVersion is empty', (): void => {
    $caduceusAppUpdate.set({
      ...DEFAULT_CADUCEUS_APP_UPDATE,
      currentVersion: '',
      state: 'idle'
    })
    render(<AboutSettings />)

    expect(screen.getByText('Caduceus')).toBeTruthy()
  })

  it('shows HermesBackendReleaseNotice when native backend updates are unsupported and a release is available', (): void => {
    $backendUpdateStatus.set({ supported: false })
    $caduceusBackendUpdate.set({
      ...DEFAULT_CADUCEUS_BACKEND_UPDATE,
      currentVersion: '1.0.7',
      latestVersion: '1.0.8',
      notes: 'Reliability fixes.',
      state: 'available'
    })
    render(<AboutSettings />)

    expect(screen.getByTestId('caduceus-backend-release-card')).toBeTruthy()
    expect(screen.getByText('Hermes Agent v1.0.8 is available')).toBeTruthy()
    expect(screen.getByText('v1.0.7 → v1.0.8')).toBeTruthy()
    expect(screen.getByText('Reliability fixes.')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Download Release/i }))
    expect(openCaduceusExternalUrl).toHaveBeenCalledWith(
      'https://github.com/NousResearch/hermes-agent/releases',
      'https://github.com/NousResearch/hermes-agent/releases'
    )

    fireEvent.click(screen.getByRole('button', { name: /Check again/i }))
    expect(checkCaduceusBackendUpdate).toHaveBeenCalledTimes(1)
  })

  it('shows Update & Restart for an available Caduceus release and triggers install', (): void => {
    $caduceusAppUpdate.set({
      ...DEFAULT_CADUCEUS_APP_UPDATE,
      currentVersion: '0.1.1',
      latestVersion: '0.1.2',
      notes: 'Bug fixes and smoother avatars.',
      state: 'available'
    })
    render(<AboutSettings />)

    expect(screen.getByText('Caduceus v0.1.2 is ready')).toBeTruthy()
    expect(screen.getByText('Bug fixes and smoother avatars.')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Update & Restart/i }))
    expect(installCaduceusAppUpdate).toHaveBeenCalledTimes(1)
  })

  it('shows download progress when downloading a Caduceus update', (): void => {
    $caduceusAppUpdate.set({
      ...DEFAULT_CADUCEUS_APP_UPDATE,
      currentVersion: '0.1.1',
      downloadedBytes: 5 * 1024 * 1024,
      totalBytes: 10 * 1024 * 1024,
      state: 'downloading'
    })
    render(<AboutSettings />)

    expect(screen.getByText('Downloading update…')).toBeTruthy()
    expect(screen.getByText('50%')).toBeTruthy()
  })

  it('triggers Caduceus frontend check when clicking Check now on frontend card', (): void => {
    render(<AboutSettings />)

    const frontendCard = screen.getByTestId('caduceus-frontend-update-card')
    const checkButton = frontendCard.querySelector('button')!
    fireEvent.click(checkButton)
    expect(checkCaduceusAppUpdate).toHaveBeenCalledTimes(1)
  })

  it('hides backend updates when connected to Hermes Cloud', (): void => {
    $connection.set({ ...connection('remote'), baseUrl: 'https://lab.agents.nousresearch.com', remoteKind: 'cloud' })
    render(<AboutSettings />)

    expect(screen.queryByText(en.updates.latestBodyBackend)).toBeNull()
    expect(checkBackendUpdates).not.toHaveBeenCalled()
  })

  it('triggers backend update check and apply from the backend status card', async (): Promise<void> => {
    $backendUpdateStatus.set({ supported: true, behind: 2 })
    render(<AboutSettings />)
    vi.mocked(checkBackendUpdates).mockClear()

    const checkButtons = screen.getAllByRole('button', { name: en.updates.checkNow })
    fireEvent.click(checkButtons[checkButtons.length - 1]!)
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
