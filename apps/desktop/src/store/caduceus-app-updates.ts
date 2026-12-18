import { atom } from 'nanostores'

export type CaduceusAppUpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'up-to-date'
  | 'error'

export interface CaduceusAppUpdateStatus {
  currentVersion: string
  state: CaduceusAppUpdatePhase
  latestVersion?: string | null
  notes?: string | null
  pubDate?: string | null
  downloadedBytes?: number | null
  totalBytes?: number | null
  error?: string | null
  releaseUrl: string
}

const DEFAULT_RELEASE_URL = 'https://github.com/maybegrim/Caduceus/releases'
export const CADUCEUS_UPDATE_DISMISSED_KEY = 'caduceus.dismissed-update-version.v1'
const BOOT_POLL_DELAYS_MS = [2500, 7000, 14000] as const
const PERIODIC_CHECK_INTERVAL_MS = 30 * 60 * 1000

export const DEFAULT_CADUCEUS_APP_UPDATE: CaduceusAppUpdateStatus = {
  currentVersion: '0.1.1',
  state: 'idle',
  latestVersion: null,
  notes: null,
  pubDate: null,
  downloadedBytes: null,
  totalBytes: null,
  error: null,
  releaseUrl: DEFAULT_RELEASE_URL
}

function readDismissedVersion(): string | null {
  if (typeof window === 'undefined') {
    return null
  }

  try {
    const raw = window.localStorage.getItem(CADUCEUS_UPDATE_DISMISSED_KEY)

    return raw && raw.trim() ? raw.trim() : null
  } catch {
    return null
  }
}

export const $caduceusAppUpdate = atom<CaduceusAppUpdateStatus>(DEFAULT_CADUCEUS_APP_UPDATE)
export const $caduceusUpdateDismissedVersion = atom<string | null>(readDismissedVersion())
export const $caduceusUpdateInstallAttempted = atom<boolean>(false)

export function dismissCaduceusUpdatePopup(version: string): void {
  const trimmed = version.trim()

  if (!trimmed) {
    return
  }

  try {
    window.localStorage.setItem(CADUCEUS_UPDATE_DISMISSED_KEY, trimmed)
  } catch {
  }

  $caduceusUpdateDismissedVersion.set(trimmed)
}

export function resetDismissedCaduceusUpdatePopup(): void {
  try {
    window.localStorage.removeItem(CADUCEUS_UPDATE_DISMISSED_KEY)
  } catch {
  }

  $caduceusUpdateDismissedVersion.set(null)
}

export function isCaduceusDesktopHost(): boolean {
  if (typeof window === 'undefined') {
    return false
  }

  return (window as unknown as { __HERMESBOT_FRAMELESS__?: boolean }).__HERMESBOT_FRAMELESS__ === true
}

function normalizeStatus(raw: Partial<CaduceusAppUpdateStatus> | null | undefined): CaduceusAppUpdateStatus {
  const prev = $caduceusAppUpdate.get()

  return {
    currentVersion: raw?.currentVersion || prev.currentVersion,
    state: raw?.state || prev.state,
    latestVersion: raw?.latestVersion ?? null,
    notes: raw?.notes ?? null,
    pubDate: raw?.pubDate ?? null,
    downloadedBytes: raw?.downloadedBytes ?? null,
    totalBytes: raw?.totalBytes ?? null,
    error: raw?.error ?? null,
    releaseUrl: raw?.releaseUrl || prev.releaseUrl || DEFAULT_RELEASE_URL
  }
}

export async function refreshCaduceusAppUpdateStatus(): Promise<CaduceusAppUpdateStatus | null> {
  if (!isCaduceusDesktopHost()) {
    return null
  }

  try {
    const response = await fetch('/__hermesbot/app/update/status', {
      cache: 'no-store',
      method: 'GET'
    })

    if (!response.ok) {
      return null
    }

    const data = (await response.json()) as Partial<CaduceusAppUpdateStatus>
    const next = normalizeStatus(data)
    $caduceusAppUpdate.set(next)

    return next
  } catch {
    return null
  }
}

export async function checkCaduceusAppUpdate(): Promise<CaduceusAppUpdateStatus | null> {
  if (!isCaduceusDesktopHost()) {
    return null
  }

  $caduceusAppUpdate.set({
    ...$caduceusAppUpdate.get(),
    error: null,
    state: 'checking'
  })

  try {
    const response = await fetch('/__hermesbot/app/update/check', {
      cache: 'no-store',
      method: 'POST'
    })

    if (!response.ok) {
      const next: CaduceusAppUpdateStatus = {
        ...$caduceusAppUpdate.get(),
        error: `Update check failed (${response.status})`,
        state: 'error'
      }
      $caduceusAppUpdate.set(next)

      return next
    }

    const data = (await response.json()) as Partial<CaduceusAppUpdateStatus>
    const next = normalizeStatus(data)
    $caduceusAppUpdate.set(next)

    return next
  } catch (error) {
    const next: CaduceusAppUpdateStatus = {
      ...$caduceusAppUpdate.get(),
      error: error instanceof Error ? error.message : 'Unable to check for updates.',
      state: 'error'
    }
    $caduceusAppUpdate.set(next)

    return next
  }
}

let installPollTimer: ReturnType<typeof setInterval> | null = null

function stopInstallPoll(): void {
  if (installPollTimer !== null) {
    clearInterval(installPollTimer)
    installPollTimer = null
  }
}

export async function installCaduceusAppUpdate(): Promise<CaduceusAppUpdateStatus | null> {
  $caduceusUpdateInstallAttempted.set(true)

  if (!isCaduceusDesktopHost()) {
    return null
  }

  stopInstallPoll()
  $caduceusAppUpdate.set({
    ...$caduceusAppUpdate.get(),
    downloadedBytes: 0,
    error: null,
    state: 'downloading'
  })

  try {
    const response = await fetch('/__hermesbot/app/update/install', {
      cache: 'no-store',
      method: 'POST'
    })

    if (!response.ok) {
      const next: CaduceusAppUpdateStatus = {
        ...$caduceusAppUpdate.get(),
        error: `Install failed (${response.status})`,
        state: 'error'
      }
      $caduceusAppUpdate.set(next)

      return next
    }

    const data = (await response.json()) as Partial<CaduceusAppUpdateStatus>
    const next = normalizeStatus(data)
    $caduceusAppUpdate.set(next)

    if (next.state === 'downloading' || next.state === 'installing') {
      installPollTimer = setInterval(() => {
        void refreshCaduceusAppUpdateStatus().then(polled => {
          if (polled && polled.state !== 'downloading' && polled.state !== 'installing') {
            stopInstallPoll()
          }
        })
      }, 300)
    }

    return next
  } catch (error) {
    const next: CaduceusAppUpdateStatus = {
      ...$caduceusAppUpdate.get(),
      error: error instanceof Error ? error.message : 'Unable to install update.',
      state: 'error'
    }
    $caduceusAppUpdate.set(next)

    return next
  }
}

if (typeof window !== 'undefined' && isCaduceusDesktopHost()) {
  for (const delay of BOOT_POLL_DELAYS_MS) {
    window.setTimeout(() => {
      const current = $caduceusAppUpdate.get().state

      if (current === 'idle' || current === 'checking') {
        void refreshCaduceusAppUpdateStatus()
      }
    }, delay)
  }

  window.setInterval(() => {
    const current = $caduceusAppUpdate.get().state

    if (current !== 'downloading' && current !== 'installing') {
      void checkCaduceusAppUpdate()
    }
  }, PERIODIC_CHECK_INTERVAL_MS)
}
