import { atom } from 'nanostores'

import type { DesktopUpdateStatus } from '@/global'
import { caduceusHostFetch } from '@/lib/caduceus-host-fetch'
import { reconnectGateway } from '@/store/gateway-reconnect'

export type CaduceusAppUpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'up-to-date'
  | 'error'

export type CaduceusBackendUpdatePhase = 'idle' | 'checking' | 'available' | 'up-to-date' | 'error'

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

export interface CaduceusBackendUpdateStatus {
  currentVersion: string | null
  latestVersion: string | null
  state: CaduceusBackendUpdatePhase
  notes: string | null
  pubDate: string | null
  releaseUrl: string
  error: string | null
}

export interface CaduceusGatewayRestartState {
  state: 'idle' | 'starting' | 'ready' | 'error'
  attempt: number
  detail: string | null
  staleRestartRequired: boolean
  staleRestartDetail: string | null
  restarting: boolean
  forceSuggested: boolean
}

export interface ResolvedBackendPopupUpdate {
  key: string
  currentVersion: string | null
  latestVersion: string | null
  behind: number | null
  canApply: boolean
  releaseUrl: string
  notes: string | null
}

export const DEFAULT_RELEASE_URL = 'https://github.com/maybegrim/Caduceus/releases'
export const DEFAULT_BACKEND_RELEASE_URL = 'https://github.com/NousResearch/hermes-agent/releases'
export const CADUCEUS_UPDATE_DISMISSED_KEY = 'caduceus.dismissed-update-version.v1'
export const CADUCEUS_BACKEND_UPDATE_DISMISSED_KEY = 'caduceus.dismissed-backend-update.v1'
const BOOT_POLL_DELAYS_MS = [1500, 5000, 12000, 25000, 45000] as const
const PERIODIC_CHECK_INTERVAL_MS = 30 * 60 * 1000
const HEARTBEAT_INTERVAL_MS = 15_000
const SLEEP_JUMP_THRESHOLD_MS = 90_000
const FOCUS_RECHECK_COOLDOWN_MS = 60_000

export const DEFAULT_CADUCEUS_APP_UPDATE: CaduceusAppUpdateStatus = {
  currentVersion: '',
  state: 'idle',
  latestVersion: null,
  notes: null,
  pubDate: null,
  downloadedBytes: null,
  totalBytes: null,
  error: null,
  releaseUrl: DEFAULT_RELEASE_URL
}

export const DEFAULT_CADUCEUS_BACKEND_UPDATE: CaduceusBackendUpdateStatus = {
  currentVersion: null,
  latestVersion: null,
  state: 'idle',
  notes: null,
  pubDate: null,
  releaseUrl: DEFAULT_BACKEND_RELEASE_URL,
  error: null
}

export const DEFAULT_CADUCEUS_GATEWAY_RESTART: CaduceusGatewayRestartState = {
  attempt: 0,
  detail: null,
  forceSuggested: false,
  restarting: false,
  staleRestartDetail: null,
  staleRestartRequired: false,
  state: 'idle'
}

function readStoredString(key: string): string | null {
  if (typeof window === 'undefined') {
    return null
  }

  try {
    const raw = window.localStorage.getItem(key)

    return raw && raw.trim() ? raw.trim() : null
  } catch {
    return null
  }
}

export const $caduceusAppUpdate = atom<CaduceusAppUpdateStatus>(DEFAULT_CADUCEUS_APP_UPDATE)
export const $caduceusUpdateDismissedVersion = atom<string | null>(readStoredString(CADUCEUS_UPDATE_DISMISSED_KEY))
export const $caduceusUpdateInstallAttempted = atom<boolean>(false)
export const $caduceusBackendUpdate = atom<CaduceusBackendUpdateStatus>(DEFAULT_CADUCEUS_BACKEND_UPDATE)
export const $caduceusBackendUpdateDismissedKey = atom<string | null>(
  readStoredString(CADUCEUS_BACKEND_UPDATE_DISMISSED_KEY)
)
export const $caduceusGatewayRestart = atom<CaduceusGatewayRestartState>(DEFAULT_CADUCEUS_GATEWAY_RESTART)
export const $caduceusStaleRestartDismissed = atom<boolean>(false)

export function dismissCaduceusStaleRestartPopup(): void {
  $caduceusStaleRestartDismissed.set(true)
}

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

export function dismissCaduceusBackendUpdatePopup(key: string): void {
  const trimmed = key.trim()

  if (!trimmed) {
    return
  }

  try {
    window.localStorage.setItem(CADUCEUS_BACKEND_UPDATE_DISMISSED_KEY, trimmed)
  } catch {
  }

  $caduceusBackendUpdateDismissedKey.set(trimmed)
}

export function resetDismissedCaduceusBackendUpdatePopup(): void {
  try {
    window.localStorage.removeItem(CADUCEUS_BACKEND_UPDATE_DISMISSED_KEY)
  } catch {
  }

  $caduceusBackendUpdateDismissedKey.set(null)
}

function stripLeadingV(raw: string | null | undefined): string {
  if (!raw) {
    return ''
  }

  return raw.trim().replace(/^[vV]/, '')
}

export function resolveBackendPopupUpdate(
  nativeStatus: DesktopUpdateStatus | null,
  releaseStatus: CaduceusBackendUpdateStatus
): ResolvedBackendPopupUpdate | null {
  const nativeAvailable = Boolean(
    nativeStatus &&
      nativeStatus.supported !== false &&
      !nativeStatus.error &&
      (Boolean(nativeStatus.updateAvailable) || (nativeStatus.behind ?? 0) > 0)
  )

  if (nativeAvailable && nativeStatus) {
    const nativeLatestVersion = stripLeadingV(nativeStatus.latestTag || nativeStatus.sourceVersion)

    return {
      behind: nativeStatus.behind ?? null,
      canApply: true,
      currentVersion: nativeStatus.currentVersion ?? releaseStatus.currentVersion,
      key: `native:${nativeLatestVersion || nativeStatus.targetSha || String(nativeStatus.behind ?? 'update')}`,
      latestVersion: nativeLatestVersion || releaseStatus.latestVersion,
      notes: releaseStatus.notes,
      releaseUrl: releaseStatus.releaseUrl
    }
  }

  if (releaseStatus.state === 'available' && releaseStatus.latestVersion) {
    return {
      behind: null,
      canApply: false,
      currentVersion: releaseStatus.currentVersion,
      key: `release:${releaseStatus.latestVersion}`,
      latestVersion: releaseStatus.latestVersion,
      notes: releaseStatus.notes,
      releaseUrl: releaseStatus.releaseUrl
    }
  }

  return null
}

export function isCaduceusDesktopHost(): boolean {
  if (typeof window === 'undefined') {
    return false
  }

  return (window as unknown as { __HERMESBOT_FRAMELESS__?: boolean }).__HERMESBOT_FRAMELESS__ === true
}

function resolveSafeExternalUrl(raw: string | null | undefined, fallback?: string): string | null {
  const candidates = [raw, fallback]

  for (const candidate of candidates) {
    const trimmed = (candidate ?? '').trim()

    if (!trimmed) {
      continue
    }

    try {
      const parsed = new URL(trimmed)

      if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
        return parsed.toString()
      }
    } catch {
    }
  }

  return null
}

export async function openCaduceusExternalUrl(
  url: string | null | undefined,
  fallbackUrl?: string
): Promise<boolean> {
  const targetUrl = resolveSafeExternalUrl(url, fallbackUrl)

  if (!targetUrl) {
    return false
  }

  if (isCaduceusDesktopHost()) {
    try {
      const response = await caduceusHostFetch('/__hermesbot/open-external', {
        body: JSON.stringify({ url: targetUrl }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST'
      })

      if (response.ok) {
        const body = (await response.json().catch(() => null)) as { ok?: unknown } | null

        if (!body || body.ok !== false) {
          return true
        }
      }
    } catch {
    }
  }

  if (typeof window !== 'undefined' && window.hermesDesktop?.openExternal) {
    try {
      await window.hermesDesktop.openExternal(targetUrl)

      return true
    } catch {
    }
  }

  if (typeof window !== 'undefined') {
    window.open(targetUrl, '_blank', 'noopener,noreferrer')

    return true
  }

  return false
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
    const response = await caduceusHostFetch('/__hermesbot/app/update/status', {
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
    const response = await caduceusHostFetch('/__hermesbot/app/update/check', {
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
    const response = await caduceusHostFetch('/__hermesbot/app/update/install', {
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

function normalizeBackendStatus(
  raw: Partial<CaduceusBackendUpdateStatus> | null | undefined
): CaduceusBackendUpdateStatus {
  const prev = $caduceusBackendUpdate.get()

  return {
    currentVersion: raw?.currentVersion ?? prev.currentVersion ?? null,
    error: raw?.error ?? null,
    latestVersion: raw?.latestVersion ?? null,
    notes: raw?.notes ?? null,
    pubDate: raw?.pubDate ?? null,
    releaseUrl: raw?.releaseUrl || prev.releaseUrl || DEFAULT_BACKEND_RELEASE_URL,
    state: raw?.state || prev.state
  }
}

export async function refreshCaduceusBackendUpdateStatus(): Promise<CaduceusBackendUpdateStatus | null> {
  if (!isCaduceusDesktopHost()) {
    return null
  }

  try {
    const response = await caduceusHostFetch('/__hermesbot/backend/update/status', {
      cache: 'no-store',
      method: 'GET'
    })

    if (!response.ok) {
      return null
    }

    const data = (await response.json()) as Partial<CaduceusBackendUpdateStatus>
    const next = normalizeBackendStatus(data)
    $caduceusBackendUpdate.set(next)

    return next
  } catch {
    return null
  }
}

export async function checkCaduceusBackendUpdate(): Promise<CaduceusBackendUpdateStatus | null> {
  if (!isCaduceusDesktopHost()) {
    return null
  }

  $caduceusBackendUpdate.set({
    ...$caduceusBackendUpdate.get(),
    error: null,
    state: 'checking'
  })

  try {
    const response = await caduceusHostFetch('/__hermesbot/backend/update/check', {
      cache: 'no-store',
      method: 'POST'
    })

    if (!response.ok) {
      const next: CaduceusBackendUpdateStatus = {
        ...$caduceusBackendUpdate.get(),
        error: `Backend update check failed (${response.status})`,
        state: 'error'
      }
      $caduceusBackendUpdate.set(next)

      return next
    }

    const data = (await response.json()) as Partial<CaduceusBackendUpdateStatus>
    const next = normalizeBackendStatus(data)
    $caduceusBackendUpdate.set(next)

    return next
  } catch (error) {
    const next: CaduceusBackendUpdateStatus = {
      ...$caduceusBackendUpdate.get(),
      error: error instanceof Error ? error.message : 'Unable to check for backend updates.',
      state: 'error'
    }
    $caduceusBackendUpdate.set(next)

    return next
  }
}

function normalizeGatewayRestartState(
  raw: Partial<CaduceusGatewayRestartState> | null | undefined,
  options: { restarting: boolean; forceSuggested: boolean }
): CaduceusGatewayRestartState {
  const prev = $caduceusGatewayRestart.get()
  const state =
    raw?.state === 'idle' || raw?.state === 'starting' || raw?.state === 'ready' || raw?.state === 'error'
      ? raw.state
      : prev.state
  const staleRestartRequired = Boolean(raw?.staleRestartRequired)

  return {
    attempt: typeof raw?.attempt === 'number' && Number.isFinite(raw.attempt) ? raw.attempt : prev.attempt,
    detail: typeof raw?.detail === 'string' ? raw.detail : null,
    forceSuggested: staleRestartRequired ? options.forceSuggested : false,
    restarting: options.restarting,
    staleRestartDetail: typeof raw?.staleRestartDetail === 'string' ? raw.staleRestartDetail : null,
    staleRestartRequired,
    state
  }
}

export async function refreshCaduceusGatewayRestartStatus(): Promise<CaduceusGatewayRestartState | null> {
  if (!isCaduceusDesktopHost()) {
    return null
  }

  try {
    const response = await caduceusHostFetch('/__hermesbot/gateway/status', {
      cache: 'no-store',
      method: 'GET'
    })

    if (!response.ok) {
      return null
    }

    const data = (await response.json()) as Partial<CaduceusGatewayRestartState>
    const prev = $caduceusGatewayRestart.get()
    const next = normalizeGatewayRestartState(data, {
      forceSuggested: prev.forceSuggested,
      restarting: false
    })
    $caduceusGatewayRestart.set(next)

    return next
  } catch {
    return null
  }
}

export async function restartCaduceusGateway(force = false): Promise<CaduceusGatewayRestartState | null> {
  if (!isCaduceusDesktopHost()) {
    return null
  }

  $caduceusStaleRestartDismissed.set(false)
  $caduceusGatewayRestart.set({
    ...$caduceusGatewayRestart.get(),
    restarting: true
  })

  try {
    const response = await caduceusHostFetch('/__hermesbot/gateway/restart', {
      body: JSON.stringify({ force }),
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      method: 'POST'
    })

    if (!response.ok) {
      const next: CaduceusGatewayRestartState = {
        ...$caduceusGatewayRestart.get(),
        detail: `Gateway restart failed (${response.status})`,
        forceSuggested: !force ? true : $caduceusGatewayRestart.get().forceSuggested,
        restarting: false
      }
      $caduceusGatewayRestart.set(next)

      return next
    }

    const data = (await response.json()) as Partial<CaduceusGatewayRestartState>
    const stillStale = Boolean(data.staleRestartRequired)
    const next = normalizeGatewayRestartState(data, {
      forceSuggested: stillStale && !force ? true : stillStale && $caduceusGatewayRestart.get().forceSuggested,
      restarting: false
    })
    $caduceusGatewayRestart.set(next)

    if (!next.staleRestartRequired && next.state === 'ready') {
      void refreshCaduceusBackendUpdateStatus()
      try {
        window.location.reload()
      } catch {
      }
    }

    return next
  } catch (error) {
    const next: CaduceusGatewayRestartState = {
      ...$caduceusGatewayRestart.get(),
      detail: error instanceof Error ? error.message : 'Unable to restart Hermes backend.',
      forceSuggested: !force ? true : $caduceusGatewayRestart.get().forceSuggested,
      restarting: false
    }
    $caduceusGatewayRestart.set(next)

    return next
  }
}

export async function recheckCaduceusGatewayAfterWake(force = false): Promise<boolean> {
  if (!isCaduceusDesktopHost()) {
    return false
  }

  try {
    const response = await caduceusHostFetch('/__hermesbot/gateway/recheck', {
      body: JSON.stringify({ force }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST'
    })

    if (!response.ok) {
      return false
    }

    const data = (await response.json()) as Partial<CaduceusGatewayRestartState> & { reconnected?: boolean }
    const prev = $caduceusGatewayRestart.get()
    const next = normalizeGatewayRestartState(data, {
      forceSuggested: prev.forceSuggested,
      restarting: false
    })
    $caduceusGatewayRestart.set(next)

    if (data.reconnected === true) {
      void reconnectGateway({ source: 'restart-followthrough' })
      void refreshCaduceusBackendUpdateStatus()
    }

    return Boolean(data.reconnected)
  } catch {
    return false
  }
}

if (typeof window !== 'undefined' && isCaduceusDesktopHost()) {
  let lastFocusRecheckAt = Date.now()
  let lastHeartbeatAt = Date.now()

  for (const delay of BOOT_POLL_DELAYS_MS) {
    window.setTimeout(() => {
      const appState = $caduceusAppUpdate.get().state

      if (appState === 'idle' || appState === 'checking' || (appState === 'error' && !$caduceusUpdateInstallAttempted.get())) {
        void refreshCaduceusAppUpdateStatus()
      }

      const backendState = $caduceusBackendUpdate.get().state

      if (backendState === 'idle' || backendState === 'checking' || backendState === 'error') {
        void refreshCaduceusBackendUpdateStatus()
      }

      void refreshCaduceusGatewayRestartStatus()
    }, delay)
  }

  window.setInterval(() => {
    const appState = $caduceusAppUpdate.get().state

    if (appState !== 'downloading' && appState !== 'installing') {
      void checkCaduceusAppUpdate()
    }

    void checkCaduceusBackendUpdate()
  }, PERIODIC_CHECK_INTERVAL_MS)

  window.setInterval(() => {
    const now = Date.now()
    const jumped = now - lastHeartbeatAt > SLEEP_JUMP_THRESHOLD_MS
    lastHeartbeatAt = now

    if (jumped) {
      lastFocusRecheckAt = now
      void recheckCaduceusGatewayAfterWake(true)

      const appState = $caduceusAppUpdate.get().state

      if (appState !== 'downloading' && appState !== 'installing') {
        void checkCaduceusAppUpdate()
      }

      void checkCaduceusBackendUpdate()
    }
  }, HEARTBEAT_INTERVAL_MS)

  window.addEventListener('focus', () => {
    const now = Date.now()

    if (now - lastFocusRecheckAt >= FOCUS_RECHECK_COOLDOWN_MS) {
      lastFocusRecheckAt = now
      void recheckCaduceusGatewayAfterWake(false)
    }
  })

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') {
        return
      }

      const now = Date.now()

      if (now - lastFocusRecheckAt >= FOCUS_RECHECK_COOLDOWN_MS) {
        lastFocusRecheckAt = now
        void recheckCaduceusGatewayAfterWake(false)
      }
    })
  }
}
