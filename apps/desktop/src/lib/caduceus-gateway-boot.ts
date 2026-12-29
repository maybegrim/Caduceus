import { caduceusHostFetch } from '@/lib/caduceus-host-fetch'
import { setDesktopBootStep } from '@/store/boot'
import { isCaduceusDesktopHost } from '@/store/caduceus-app-updates'

export interface CaduceusGatewayBootStatus {
  state: 'idle' | 'starting' | 'ready' | 'error'
  attempt: number
  detail?: string | null
}

export interface WaitForCaduceusGatewayOptions {
  signal?: AbortSignal
  pollIntervalMs?: number
  timeoutMs?: number
}

const DEFAULT_POLL_INTERVAL_MS = 500
const DEFAULT_TIMEOUT_MS = 210_000
const DEFAULT_BOOT_ERROR = 'Could not start Hermes backend'
const STATUS_URL = '/__hermesbot/gateway/status'
const ENSURE_URL = '/__hermesbot/gateway/ensure'

export function formatCaduceusGatewayBootError(detail: string | null | undefined): string {
  const trimmed = typeof detail === 'string' ? detail.trim() : ''
  const lower = trimmed.toLowerCase()

  if (lower.includes('windows_breakaway_unavailable')) {
    return 'Caduceus was launched inside a restricted Windows job container and cannot detach the Hermes backend. Launch Caduceus directly from the Start Menu or Desktop, or run `hermes gateway start` in a terminal.'
  }

  if (lower.includes('client_elevated') || lower.includes('gateway_elevated')) {
    return 'Elevation mismatch between Caduceus and Hermes backend. Run both as a standard user or both as Administrator.'
  }

  if (lower.includes('gateway_other_session')) {
    return 'Hermes backend is already running under another OS user session. Stop it there or sign into that session to connect.'
  }

  return trimmed || DEFAULT_BOOT_ERROR
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error('Gateway boot aborted'))

      return
    }

    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason instanceof Error ? signal.reason : new Error('Gateway boot aborted'))
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)

    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function fetchGatewayStatus(signal?: AbortSignal): Promise<CaduceusGatewayBootStatus | 'not-found'> {
  const response = await caduceusHostFetch(STATUS_URL, {
    cache: 'no-store',
    method: 'GET',
    signal
  })

  if (response.status === 404) {
    return 'not-found'
  }

  if (!response.ok) {
    throw new Error(`Gateway status check failed (${response.status})`)
  }

  const data = (await response.json()) as Partial<CaduceusGatewayBootStatus>
  const state =
    data.state === 'ready' || data.state === 'starting' || data.state === 'error' || data.state === 'idle'
      ? data.state
      : 'starting'

  return {
    attempt: typeof data.attempt === 'number' && Number.isFinite(data.attempt) && data.attempt > 0 ? data.attempt : 1,
    detail: typeof data.detail === 'string' ? data.detail : null,
    state
  }
}

async function triggerGatewayEnsure(signal?: AbortSignal): Promise<CaduceusGatewayBootStatus | 'not-found'> {
  const response = await caduceusHostFetch(ENSURE_URL, {
    cache: 'no-store',
    method: 'POST',
    signal
  })

  if (response.status === 404) {
    return 'not-found'
  }

  if (!response.ok) {
    throw new Error(`Gateway start request failed (${response.status})`)
  }

  const data = (await response.json()) as Partial<CaduceusGatewayBootStatus>
  const state =
    data.state === 'ready' || data.state === 'starting' || data.state === 'error' || data.state === 'idle'
      ? data.state
      : 'starting'

  return {
    attempt: typeof data.attempt === 'number' && Number.isFinite(data.attempt) && data.attempt > 0 ? data.attempt : 1,
    detail: typeof data.detail === 'string' ? data.detail : null,
    state
  }
}

function publishBootProgress(attempt: number, ticks: number): void {
  setDesktopBootStep({
    message: attempt > 1 ? `Starting Hermes backend (attempt ${attempt}/3)…` : 'Starting Hermes backend…',
    phase: 'backend.start',
    progress: Math.min(75, 25 + ticks * 2)
  })
}

export async function waitForCaduceusGatewayReady(options?: WaitForCaduceusGatewayOptions): Promise<void> {
  if (!isCaduceusDesktopHost()) {
    return
  }

  const pollIntervalMs = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const signal = options?.signal
  const deadline = Date.now() + timeoutMs

  let status = await fetchGatewayStatus(signal)

  if (status === 'not-found' || status.state === 'ready') {
    return
  }

  if (status.state === 'idle' || status.state === 'error') {
    const ensured = await triggerGatewayEnsure(signal)

    if (ensured === 'not-found' || ensured.state === 'ready') {
      return
    }

    status = ensured
  }

  let ticks = 0

  while (true) {
    if (signal?.aborted) {
      throw signal.reason instanceof Error ? signal.reason : new Error('Gateway boot aborted')
    }

    if (status.state === 'ready') {
      return
    }

    if (status.state === 'error') {
      throw new Error(formatCaduceusGatewayBootError(status.detail))
    }

    publishBootProgress(status.attempt, ticks)
    ticks += 1

    const remaining = deadline - Date.now()

    if (remaining <= 0) {
      throw new Error(formatCaduceusGatewayBootError(status.detail))
    }

    await sleep(Math.min(pollIntervalMs, remaining), signal)

    const next = await fetchGatewayStatus(signal)

    if (next === 'not-found' || next.state === 'ready') {
      return
    }

    status = next
  }
}
