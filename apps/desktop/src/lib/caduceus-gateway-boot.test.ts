// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $desktopBoot } from '@/store/boot'

import { waitForCaduceusGatewayReady } from './caduceus-gateway-boot'

const hostWindow = window as unknown as {
  __HERMESBOT_FRAMELESS__?: boolean
  __HERMESBOT_SESSION_TOKEN__?: string
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status
  })
}

beforeEach(() => {
  hostWindow.__HERMESBOT_FRAMELESS__ = true
  hostWindow.__HERMESBOT_SESSION_TOKEN__ = 'boot-tok'
  $desktopBoot.set({
    error: null,
    errorKind: null,
    fakeMode: false,
    message: '',
    phase: 'init',
    progress: 0,
    running: true,
    timestamp: 0,
    updateHold: null,
    visible: true
  })
})

afterEach(() => {
  delete hostWindow.__HERMESBOT_FRAMELESS__
  delete hostWindow.__HERMESBOT_SESSION_TOKEN__
  vi.restoreAllMocks()
})

describe('waitForCaduceusGatewayReady', () => {
  it('returns immediately outside the Caduceus desktop host', async () => {
    delete hostWindow.__HERMESBOT_FRAMELESS__
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    await waitForCaduceusGatewayReady()

    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('returns immediately when gateway status is already ready', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ attempt: 1, detail: null, state: 'ready' })
    )

    await waitForCaduceusGatewayReady({ pollIntervalMs: 5 })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy).toHaveBeenCalledWith(
      '/__hermesbot/gateway/status',
      expect.objectContaining({
        cache: 'no-store',
        headers: { 'X-Hermes-Session-Token': 'boot-tok' },
        method: 'GET'
      })
    )
  })

  it('polls starting status until ready and updates boot progress', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ attempt: 1, detail: null, state: 'starting' }))
      .mockResolvedValueOnce(jsonResponse({ attempt: 2, detail: null, state: 'starting' }))
      .mockResolvedValueOnce(jsonResponse({ attempt: 2, detail: null, state: 'ready' }))

    await waitForCaduceusGatewayReady({ pollIntervalMs: 1, timeoutMs: 2000 })

    expect(fetchSpy).toHaveBeenCalledTimes(3)
    expect($desktopBoot.get().phase).toBe('backend.start')
    expect($desktopBoot.get().message).toBe('Starting Hermes backend (attempt 2/3)…')
  })

  it('triggers POST ensure when idle and resolves once ready', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ attempt: 0, detail: null, state: 'idle' }))
      .mockResolvedValueOnce(jsonResponse({ attempt: 1, detail: null, state: 'starting' }))
      .mockResolvedValueOnce(jsonResponse({ attempt: 1, detail: null, state: 'ready' }))

    await waitForCaduceusGatewayReady({ pollIntervalMs: 1, timeoutMs: 2000 })

    expect(fetchSpy).toHaveBeenNthCalledWith(
      1,
      '/__hermesbot/gateway/status',
      expect.objectContaining({ headers: { 'X-Hermes-Session-Token': 'boot-tok' }, method: 'GET' })
    )
    expect(fetchSpy).toHaveBeenNthCalledWith(
      2,
      '/__hermesbot/gateway/ensure',
      expect.objectContaining({
        cache: 'no-store',
        headers: { 'X-Hermes-Session-Token': 'boot-tok' },
        method: 'POST'
      })
    )
    expect(fetchSpy).toHaveBeenNthCalledWith(
      3,
      '/__hermesbot/gateway/status',
      expect.objectContaining({ headers: { 'X-Hermes-Session-Token': 'boot-tok' }, method: 'GET' })
    )
  })

  it('throws the backend detail when status becomes error after ensuring', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ attempt: 1, detail: null, state: 'error' }))
      .mockResolvedValueOnce(jsonResponse({ attempt: 1, detail: null, state: 'starting' }))
      .mockResolvedValueOnce(jsonResponse({ attempt: 3, detail: 'gateway pipe unreachable', state: 'error' }))

    await expect(waitForCaduceusGatewayReady({ pollIntervalMs: 1, timeoutMs: 2000 })).rejects.toThrow('gateway pipe unreachable')
  })

  it('returns cleanly when status endpoint returns 404 in browser harnesses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('not found', { status: 404 }))

    await expect(waitForCaduceusGatewayReady({ pollIntervalMs: 1 })).resolves.toBeUndefined()
  })
})
