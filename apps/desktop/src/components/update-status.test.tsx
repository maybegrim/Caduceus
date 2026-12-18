import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { DesktopUpdateStatus, DesktopVersionInfo } from '@/global'
import { I18nProvider, type Locale, TRANSLATIONS, type Translations } from '@/i18n'
import { en } from '@/i18n/en'
import type { UpdateApplyState } from '@/store/updates'
import { $backendUpdateApply, $backendUpdateStatus, $updateApply, $updateStatus } from '@/store/updates'

import { deriveUpdateStatus, UpdateStatusCard, VersionHero } from './update-status'

// VersionHero is the shared About/overlay hero. Its module imports the real
// updates store graph; mock it shallowly — these tests exercise the hero's
// own rendering, not the store.
vi.mock('@/store/updates', async () => {
  const { atom } = await import('nanostores')

  return {
    $backendUpdateApply: atom<UpdateApplyState | null>(null),
    $backendUpdateChecking: atom<boolean>(false),
    $backendUpdateStatus: atom<DesktopUpdateStatus | null>(null),
    $updateApply: atom<UpdateApplyState | null>(null),
    $updateChecking: atom<boolean>(false),
    $updateStatus: atom<DesktopUpdateStatus | null>(null),
    checkBackendUpdates: vi.fn(),
    checkUpdates: vi.fn(),
    openUpdateOverlayFor: vi.fn(),
    startActiveUpdate: vi.fn()
  }
})

const IDLE_APPLY: UpdateApplyState = {
  applying: false,
  stage: 'idle',
  message: '',
  percent: null,
  error: null,
  command: null,
  log: []
}

function derive(status: DesktopUpdateStatus | null, apply: UpdateApplyState = IDLE_APPLY, checking = false) {
  return deriveUpdateStatus({ apply, checking, status, target: 'client', u: en.updates })
}

describe('deriveUpdateStatus', () => {
  it('names the stable release track for backend updates', () => {
    const latestRelease = en.settings.about.channel.latestRelease

    const stable = {
      supported: true,
      behind: 0,
      channel: 'stable',
      sourceVersion: '0.21.6',
      targetSha: 'a'.repeat(40),
      aheadOfRelease: false
    }

    const on = deriveUpdateStatus({
      apply: IDLE_APPLY,
      checking: false,
      latestRelease,
      status: { ...stable, currentSha: 'a'.repeat(40) },
      target: 'backend',
      u: en.updates
    })

    expect(on.line).toBe('The backend is running the latest version (Stable v0.21.6).')

    const ahead = deriveUpdateStatus({
      apply: IDLE_APPLY,
      checking: false,
      latestRelease,
      status: { ...stable, targetSha: 'b'.repeat(40), currentSha: 'b'.repeat(40), aheadOfRelease: true },
      target: 'backend',
      u: en.updates
    })

    expect(ahead.line).toBe('The backend is ahead of the latest release (Stable v0.21.6).')
  })

  it('names a stable release the updater refuses as held, never an update', () => {
    const view = deriveUpdateStatus({
      apply: IDLE_APPLY,
      checking: false,
      held: en.settings.about.channel.heldBody,
      latestRelease: en.settings.about.channel.latestRelease,
      status: {
        supported: true,
        behind: 0,
        updateAvailable: false,
        held: 'downgrade',
        channel: 'stable',
        sourceVersion: '0.22.2',
        targetSha: 'd'.repeat(40),
        currentSha: 'e'.repeat(40),
        aheadOfRelease: false,
        rollback: false
      },
      target: 'client',
      u: en.updates
    })

    expect(view.updateAvailable).toBe(false)
    expect(view.tone).toBe('idle')
    expect(view.line).toBe(en.settings.about.channel.heldBody('v0.22.2'))
  })

  it('names a stable release the checkout already contains as a rollback, never a new update', () => {
    const status = {
      supported: true,
      behind: -1,
      channel: 'stable',
      sourceVersion: '0.21.7',
      updateAvailable: true,
      aheadOfRelease: false
    }

    const view = (rollback: boolean) =>
      deriveUpdateStatus({
        apply: IDLE_APPLY,
        checking: false,
        rollback: en.settings.about.channel.rollbackBody,
        status: { ...status, rollback },
        target: 'client',
        u: en.updates
      }).line

    expect(view(true)).toBe(en.settings.about.channel.rollbackBody('v0.21.7'))
    expect(view(true)).not.toBe(en.updates.updateReadyUnknown)
    expect(view(false)).toBe(en.updates.updateReadyUnknown)
  })

  it('never-checked: idle tone, invites a check', () => {
    const view = derive(null)

    expect(view.tone).toBe('idle')
    expect(view.updateAvailable).toBe(false)
    expect(view.line).toBe(en.updates.tapCheck)
  })

  it('unsupported wins over everything else and keeps the backend message', () => {
    const view = derive({ supported: false, message: 'managed install', behind: 5, updateAvailable: true })

    expect(view.tone).toBe('unsupported')
    expect(view.line).toBe('managed install')
    expect(view.supported).toBe(false)
  })

  it('check error shows one plain line and keeps the transport message with the error', () => {
    const view = derive({ supported: true, error: 'check-failed', message: 'ECONNREFUSED' })

    expect(view.tone).toBe('error')
    expect(view.line).toBe(en.updates.cantReach)
    expect(view.error).toBe('ECONNREFUSED\ncheck-failed')
  })

  it.each([undefined, ''])('keeps the error when the transport message is %s', message => {
    const view = derive({ supported: true, error: 'check-failed', message })

    expect(view.error).toBe('check-failed')
  })

  it('applying beats available so the card cannot offer a second install', () => {
    const view = derive({ supported: true, behind: 3 }, { ...IDLE_APPLY, applying: true, stage: 'update' })

    expect(view.applying).toBe(true)
    expect(view.tone).toBe('available')
    expect(view.line).toBe(en.updates.installing)
  })

  it('restart stage counts as applying even when the applying flag already dropped', () => {
    const view = derive({ supported: true }, { ...IDLE_APPLY, applying: false, stage: 'restart' })

    expect(view.applying).toBe(true)
  })

  it('behind count renders counted copy; count-free updateAvailable falls back', () => {
    expect(derive({ supported: true, behind: 4 }).line).toBe(en.updates.updateReady(4))

    // Shallow clone: exact count unknowable, flagged via updateAvailable.
    const unknown = derive({ supported: true, behind: 0, updateAvailable: true })

    expect(unknown.line).toBe(en.updates.updateReadyUnknown)
    expect(unknown.updateAvailable).toBe(true)
  })

  it('up to date: idle tone with the backend latest-version line', () => {
    const view = derive({ supported: true, behind: 0 })

    expect(view.tone).toBe('idle')
    expect(view.updateAvailable).toBe(false)
    expect(view.line).toBe(en.updates.latestBodyBackend)
  })

  it('ignores client-only prestage and bundle swap fields', () => {
    const staging = derive({
      supported: true,
      updateAvailable: true,
      prestageStatus: 'staging',
      prestageSupported: true
    })

    expect(staging.prestaging).toBe(false)
    expect(staging.readyToRestart).toBe(false)
    expect(staging.line).toBe(en.updates.updateReadyUnknown)
  })

  it('keeps backend status card visible regardless of client bundleSwapPending', () => {
    $backendUpdateApply.set(IDLE_APPLY)
    $backendUpdateStatus.set({ supported: true, error: 'backend-check-failed' })

    const { unmount } = render(
      <UpdateStatusCard target="backend" version={{ appVersion: '0.19.0', bundleSwapPending: true } as DesktopVersionInfo} />
    )

    expect(screen.getByText(en.updates.cantReach)).toBeTruthy()
    unmount()
    $backendUpdateStatus.set(null)
  })

  it('backend target says the backend is current, not "you"', () => {
    const view = deriveUpdateStatus({
      apply: IDLE_APPLY,
      checking: false,
      status: { supported: true, behind: 0 },
      target: 'backend',
      u: en.updates
    })

    expect(view.line).toBe(en.updates.latestBodyBackend)
  })

  it('shows the backend update track when up to date and falls back cleanly for older backends', () => {
    const deriveBackend = (status: DesktopUpdateStatus) =>
      deriveUpdateStatus({
        apply: IDLE_APPLY,
        checking: false,
        held: en.settings.about.channel.heldBody,
        latestRelease: en.settings.about.channel.latestRelease,
        status,
        target: 'backend',
        u: en.updates
      })

    expect(
      deriveBackend({
        supported: true,
        behind: 0,
        channel: 'stable',
        sourceVersion: '0.23.6',
        aheadOfRelease: false
      }).line
    ).toBe('The backend is running the latest version (Stable v0.23.6).')

    expect(
      deriveBackend({
        supported: true,
        behind: 0,
        channel: 'stable',
        sourceVersion: '0.23.6',
        aheadOfRelease: true
      }).line
    ).toBe('The backend is ahead of the latest release (Stable v0.23.6).')

    expect(
      deriveBackend({
        supported: true,
        behind: 0,
        channel: 'stable',
        sourceVersion: '0.23.6'
      }).line
    ).toBe('The backend is running the latest version (Stable).')

    expect(deriveBackend({ supported: true, behind: 0, branch: 'main' }).line).toBe(
      'The backend is running the latest version (main).'
    )

    expect(deriveBackend({ supported: true, behind: 0, branch: 'feat/custom-track' }).line).toBe(
      'The backend is running the latest version (feat/custom-track).'
    )

    expect(
      deriveBackend({
        supported: true,
        behind: 0,
        channel: 'canary',
        sourceVersion: '0.24.0',
        aheadOfRelease: false
      }).line
    ).toBe('The backend is running the latest version (Canary v0.24.0).')

    expect(
      deriveBackend({
        supported: true,
        behind: 0,
        channel: 'canary',
        branch: 'canary'
      }).line
    ).toBe('The backend is running the latest version (Canary).')

    expect(
      deriveBackend({
        supported: true,
        behind: 0,
        channel: 'canary',
        branch: 'release/0.24'
      }).line
    ).toBe('The backend is running the latest version (Canary, release/0.24).')

    expect(
      deriveBackend({
        supported: true,
        behind: 0,
        channel: 'pm-preview',
        sourceVersion: '0.24.0',
        aheadOfRelease: false
      }).line
    ).toBe('The backend is running the latest version (pm-preview v0.24.0).')

    expect(deriveBackend({ supported: true, behind: 0 }).line).toBe(en.updates.latestBodyBackend)
    expect(deriveBackend({ supported: true, behind: 0, channel: '   ', branch: '' }).line).toBe(
      en.updates.latestBodyBackend
    )
  })

  it.each(Object.entries(TRANSLATIONS) as [Locale, Translations][])(
    'localizes backend track and ahead-of-release copy in %s',
    (_locale: Locale, copy: Translations): void => {
      const stable = deriveUpdateStatus({
        apply: IDLE_APPLY,
        checking: false,
        status: {
          supported: true,
          behind: 0,
          channel: 'stable',
          sourceVersion: '0.23.6',
          aheadOfRelease: false
        },
        target: 'backend',
        u: copy.updates
      })

      expect(stable.line).toBe(copy.updates.latestBodyBackendTrack(`${copy.updates.channels.stable} v0.23.6`))

      const ahead = deriveUpdateStatus({
        apply: IDLE_APPLY,
        checking: false,
        status: {
          supported: true,
          behind: 0,
          channel: 'stable',
          sourceVersion: '0.23.6',
          aheadOfRelease: true
        },
        target: 'backend',
        u: copy.updates
      })

      expect(ahead.line).toBe(copy.updates.latestBodyBackendAhead(`${copy.updates.channels.stable} v0.23.6`))

      const main = deriveUpdateStatus({
        apply: IDLE_APPLY,
        checking: false,
        status: { supported: true, behind: 0, branch: 'main' },
        target: 'backend',
        u: copy.updates
      })

      expect(main.line).toBe(copy.updates.latestBodyBackendTrack('main'))
    }
  )
})

describe('VersionHero bundle banners', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  const version = (over: Partial<DesktopVersionInfo>): DesktopVersionInfo =>
    ({ appVersion: '0.19.0', ...over }) as DesktopVersionInfo

  const stubRelaunch = () => {
    const relaunchApp = vi.fn().mockResolvedValue(undefined)
    const original = window.hermesDesktop
    Object.defineProperty(window, 'hermesDesktop', {
      configurable: true,
      value: { ...original, openExternal: vi.fn(), relaunchApp }
    })

    return relaunchApp
  }

  it('shows an R2 channel name that is not a built-in translated label', (): void => {
    render(<VersionHero version={version({ channel: 'pm-preview' })} />)

    expect(screen.getByText(`${en.updates.version('0.19.0')} · pm-preview`)).toBeTruthy()
  })

  it.each(Object.entries(TRANSLATIONS) as [Locale, Translations][])(
    'localizes version channels in %s',
    (locale: Locale, copy: Translations): void => {
      for (const channel of ['stable', 'canary'] as const) {
        const label: string = copy.updates.channels[channel]

        expect(label).toBeTypeOf('string')

        const { unmount }: { unmount: () => void } = render(
          <I18nProvider configClient={null} initialLocale={locale}>
            <VersionHero version={version({ channel })} />
          </I18nProvider>
        )

        expect(screen.getByText(`${copy.updates.version('0.19.0')} · ${label}`)).toBeTruthy()
        unmount()
      }
    }
  )

  it('omits client bundle swap and out-of-sync banners', () => {
    render(<VersionHero version={version({ bundleOutOfSync: true, bundleSwapPending: true })} />)

    expect(screen.queryByText(en.updates.bundleOutOfSync)).toBeNull()
    expect(screen.queryByText(en.updates.bundleSwapPending)).toBeNull()
  })
})

it('shows a check error as a selectable log', () => {
  const failed = derive({ behind: 0, commits: [], error: 'Traceback\nyaml.ScannerError', supported: true })
  expect(failed.errorIsLog).toBe(true)
})
