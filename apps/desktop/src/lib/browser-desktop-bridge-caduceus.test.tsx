import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { installBrowserDesktopBridge } from './browser-desktop-bridge'

type HostWindow = Window & {
  __HERMES_UI_SURFACE__?: string
  __HERMES_BASE_PATH__?: string
  __HERMES_AUTH_REQUIRED__?: boolean
  __HERMESBOT_WINDOW__?: {
    openExternal?: (url: string) => Promise<unknown>
    revealLogs?: () => Promise<{ error?: string; ok: boolean; path?: string }>
  }
}

function setHostGlobals(hostWindow?: HostWindow['__HERMESBOT_WINDOW__']) {
  const win = window as HostWindow
  win.__HERMES_UI_SURFACE__ = 'webapp'
  win.__HERMES_BASE_PATH__ = ''
  win.__HERMES_AUTH_REQUIRED__ = false
  win.__HERMESBOT_WINDOW__ = hostWindow
  Reflect.deleteProperty(win, 'hermesDesktop')
}

beforeEach(() => {
  vi.restoreAllMocks()
})

afterEach(() => {
  const win = window as HostWindow
  Reflect.deleteProperty(win, 'hermesDesktop')
  Reflect.deleteProperty(win, '__HERMESBOT_WINDOW__')
  Reflect.deleteProperty(win, '__HERMES_UI_SURFACE__')
  Reflect.deleteProperty(win, '__HERMES_BASE_PATH__')
  Reflect.deleteProperty(win, '__HERMES_AUTH_REQUIRED__')
})

describe('Caduceus Tauri browser-desktop-bridge wiring', () => {
  it('routes openExternal through __HERMESBOT_WINDOW__ when present and falls back to window.open', async () => {
    const openExternalHost = vi.fn(async () => ({ ok: true }))
    const windowOpen = vi.spyOn(window, 'open').mockImplementation(() => null)
    setHostGlobals({ openExternal: openExternalHost })

    expect(installBrowserDesktopBridge()).toBe(true)
    await window.hermesDesktop.openExternal('https://github.com/maybegrim/Caduceus')

    expect(openExternalHost).toHaveBeenCalledWith('https://github.com/maybegrim/Caduceus')
    expect(windowOpen).not.toHaveBeenCalled()

    await window.hermesDesktop.openExternal('javascript:alert(1)')
    expect(openExternalHost).toHaveBeenCalledTimes(1)

    setHostGlobals(undefined)
    expect(installBrowserDesktopBridge()).toBe(true)
    await window.hermesDesktop.openExternal('https://github.com/maybegrim/Caduceus')
    expect(windowOpen).toHaveBeenCalledWith('https://github.com/maybegrim/Caduceus', '_blank', 'noopener,noreferrer')

    windowOpen.mockClear()
    const failingHost = vi.fn(async () => ({ detail: 'Forbidden: missing or invalid session token' }))
    setHostGlobals({ openExternal: failingHost })
    expect(installBrowserDesktopBridge()).toBe(true)
    await window.hermesDesktop.openExternal('https://github.com/NousResearch/hermes-agent/releases')
    expect(failingHost).toHaveBeenCalledTimes(1)
    expect(windowOpen).toHaveBeenCalledWith(
      'https://github.com/NousResearch/hermes-agent/releases',
      '_blank',
      'noopener,noreferrer'
    )
  })

  it('routes revealLogs through __HERMESBOT_WINDOW__ when present', async () => {
    const revealLogsHost = vi.fn(async () => ({ ok: true, path: 'C:\\Users\\test\\.hermes\\logs' }))
    setHostGlobals({ revealLogs: revealLogsHost })

    expect(installBrowserDesktopBridge()).toBe(true)
    const res = await window.hermesDesktop.revealLogs()

    expect(revealLogsHost).toHaveBeenCalledTimes(1)
    expect(res).toEqual({ error: undefined, ok: true, path: 'C:\\Users\\test\\.hermes\\logs' })
  })

  it('downloads text via saveTextFileAs in webapp/Tauri mode', async () => {
    setHostGlobals(undefined)
    expect(installBrowserDesktopBridge()).toBe(true)

    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-export')
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

    const result = await window.hermesDesktop.saveTextFileAs?.({
      content: '# Exported thread',
      defaultPath: '/tmp/thread-export.md'
    })

    expect(result).toEqual({ path: 'thread-export.md', saved: true })
    expect(createUrl).toHaveBeenCalledTimes(1)
    expect(clickSpy).toHaveBeenCalledTimes(1)
    expect(revokeUrl).not.toThrow()
  })
})
