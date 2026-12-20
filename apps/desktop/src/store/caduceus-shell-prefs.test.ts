// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  $caduceusShellPrefs,
  CADUCEUS_NEW_CHAT_EVENT,
  loadCaduceusShellPrefs,
  updateCaduceusShellPrefs
} from './caduceus-shell-prefs'

function setDesktopHost(enabled: boolean, token = 'shell-tok-123'): void {
  const win = window as unknown as {
    __HERMESBOT_FRAMELESS__?: boolean
    __HERMESBOT_SESSION_TOKEN__?: string
  }

  if (enabled) {
    win.__HERMESBOT_FRAMELESS__ = true
    win.__HERMESBOT_SESSION_TOKEN__ = token
  } else {
    delete win.__HERMESBOT_FRAMELESS__
    delete win.__HERMESBOT_SESSION_TOKEN__
  }
}

describe('caduceus-shell-prefs', () => {
  beforeEach(() => {
    $caduceusShellPrefs.set({
      closeToTray: false,
      launchAtLogin: false,
      launchAtLoginSupported: false,
      loaded: false,
      saving: false,
      error: null
    })
    setDesktopHost(false)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    setDesktopHost(false)
  })

  it('exports the new-chat custom event name and skips network outside desktop host', async () => {
    expect(CADUCEUS_NEW_CHAT_EVENT).toBe('caduceus:new-chat')
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const loaded = await loadCaduceusShellPrefs()
    const updated = await updateCaduceusShellPrefs({ closeToTray: true })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(loaded.loaded).toBe(false)
    expect(updated.closeToTray).toBe(false)
  })

  it('loads and updates shell prefs with X-Hermes-Session-Token inside desktop host', async () => {
    setDesktopHost(true, 'tok-prefs-99')
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            closeToTray: false,
            launchAtLogin: true,
            launchAtLoginSupported: true
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            closeToTray: true,
            launchAtLogin: true,
            launchAtLoginSupported: true
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )

    const loaded = await loadCaduceusShellPrefs()
    expect(loaded).toEqual({
      closeToTray: false,
      launchAtLogin: true,
      launchAtLoginSupported: true,
      loaded: true,
      saving: false,
      error: null
    })
    expect(fetchSpy).toHaveBeenNthCalledWith(
      1,
      '/__hermesbot/shell/prefs',
      expect.objectContaining({
        cache: 'no-store',
        headers: expect.objectContaining({ 'X-Hermes-Session-Token': 'tok-prefs-99' })
      })
    )

    const updated = await updateCaduceusShellPrefs({ closeToTray: true })
    expect(updated.closeToTray).toBe(true)
    expect(updated.saving).toBe(false)
    expect(fetchSpy).toHaveBeenNthCalledWith(
      2,
      '/__hermesbot/shell/prefs',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ closeToTray: true }),
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
          'X-Hermes-Session-Token': 'tok-prefs-99'
        })
      })
    )
  })
})
