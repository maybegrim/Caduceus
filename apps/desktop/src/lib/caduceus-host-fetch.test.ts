// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createBrowserUploadsBridge } from './browser-uploads'
import { caduceusHostFetch, caduceusHostHeaders, caduceusSessionToken } from './caduceus-host-fetch'

const hostWindow = window as unknown as {
  __HERMESBOT_FRAMELESS__?: boolean
  __HERMESBOT_SESSION_TOKEN__?: string
}

beforeEach(() => {
  hostWindow.__HERMESBOT_FRAMELESS__ = true
  hostWindow.__HERMESBOT_SESSION_TOKEN__ = 'tok-123'
})

afterEach(() => {
  delete hostWindow.__HERMESBOT_FRAMELESS__
  delete hostWindow.__HERMESBOT_SESSION_TOKEN__
  vi.restoreAllMocks()
})

describe('caduceus-host-fetch', () => {
  it('resolves injected session token and injects X-Hermes-Session-Token header', async () => {
    expect(caduceusSessionToken()).toBe('tok-123')
    expect(caduceusHostHeaders({ 'Content-Type': 'application/json' })).toEqual({
      'Content-Type': 'application/json',
      'X-Hermes-Session-Token': 'tok-123'
    })

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 200 }))

    await caduceusHostFetch('/__hermesbot/gateway/status', {
      headers: new Headers({ 'X-Custom': 'yes' }),
      method: 'GET'
    })

    expect(fetchSpy).toHaveBeenCalledWith(
      '/__hermesbot/gateway/status',
      expect.objectContaining({
        cache: 'no-store',
        headers: {
          'x-custom': 'yes',
          'X-Hermes-Session-Token': 'tok-123'
        },
        method: 'GET'
      })
    )
  })
})

describe('createBrowserUploadsBridge selectPaths directories', () => {
  function makeBridge() {
    return createBrowserUploadsBridge({
      assetsBasePath: '',
      currentTarget: () => ({
        bootstrap: { authRequired: false, basePath: '', privateSession: false, token: 'tok-boot' },
        profile: null
      }),
      objectUrls: new Set(),
      previewUrls: new Set()
    })
  }

  it('returns empty array outside Caduceus desktop host without calling fetch', async () => {
    delete hostWindow.__HERMESBOT_FRAMELESS__
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const bridge = makeBridge()

    const result = await bridge.selectPaths({ directories: true, title: 'Pick folder' })

    expect(result).toEqual([])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('calls native folder picker endpoint with session token inside Caduceus desktop host', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ paths: ['C:\\Projects\\Demo'] }), {
        headers: { 'content-type': 'application/json' },
        status: 200
      })
    )
    const bridge = makeBridge()

    const result = await bridge.selectPaths({
      defaultPath: 'C:\\Projects',
      directories: true,
      multiple: false,
      title: 'Pick folder'
    })

    expect(result).toEqual(['C:\\Projects\\Demo'])
    expect(fetchSpy).toHaveBeenCalledWith(
      '/__hermesbot/dialog/pick-folder',
      expect.objectContaining({
        body: JSON.stringify({
          defaultPath: 'C:\\Projects',
          multiple: false,
          title: 'Pick folder'
        }),
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'X-Hermes-Session-Token': 'tok-123'
        },
        method: 'POST'
      })
    )
  })
})
