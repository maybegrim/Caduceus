import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/store/gateway', async () => {
  const { atom } = await import('nanostores')

  return {
    $gateway: atom<unknown>(null),
    ensureGatewayForProfile: vi.fn(async () => undefined),
    openGatewayForProfile: vi.fn(async () => undefined)
  }
})

const { stageMock, removeStagedMock, importArchiveMock } = vi.hoisted(() => ({
  stageMock: vi.fn(async (file: File) => ({ path: `/tmp/staged/${file.name}` })),
  removeStagedMock: vi.fn(async () => undefined),
  importArchiveMock: vi.fn(async () => ({
    desktop: { version: 1, skin: 'mono', mode: 'dark', profileColor: '#7c3aed' },
    name: 'atlas',
    ok: true,
    path: '/tmp/profiles/atlas'
  }))
}))

vi.mock('@/api/profiles', async importOriginal => ({
  ...(await importOriginal<typeof import('@/api/profiles')>()),
  stageProfileArchiveUpload: stageMock,
  removeStagedProfileArchive: removeStagedMock
}))

vi.mock('@/hermes', async importOriginal => ({
  ...(await importOriginal<typeof import('@/hermes')>()),
  exportProfileArchive: vi.fn(async () => ({ archive: '/tmp/out.tar.gz', ok: true })),
  getProfiles: vi.fn(async () => ({ profiles: [] })),
  hermesApi: vi.fn(async () => ({ current: 'default' })),
  importProfileArchive: importArchiveMock,
  setApiRequestProfile: vi.fn()
}))
vi.mock('@/lib/query-client', () => ({ invalidateProfileScopedQueries: vi.fn() }))
vi.mock('@/store/starmap', () => ({ reloadOpenStarmapGraph: vi.fn(), resetStarmapGraph: vi.fn() }))

const { runExportProfileFlow, runImportProfileFlow } = await import('./profile-share')
const { $notifications } = await import('./notifications')
const { $profileColors } = await import('./profile')

beforeEach(() => {
  window.localStorage.clear()
  $notifications.set([])
  $profileColors.set({})
  Reflect.deleteProperty(window, 'hermesDesktop')
  Reflect.deleteProperty(window, '__HERMES_UI_SURFACE__')
  Reflect.deleteProperty(window, '__HERMES_BASE_PATH__')
})

afterEach(() => {
  Reflect.deleteProperty(window, 'hermesDesktop')
  Reflect.deleteProperty(window, '__HERMES_UI_SURFACE__')
  Reflect.deleteProperty(window, '__HERMES_BASE_PATH__')
  $notifications.set([])
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('webapp profile export/import flows', () => {
  it('downloads archive via direct fetch in webapp surface when downloadArchive bridge is absent', async () => {
    const win = window as Window & { __HERMES_BASE_PATH__?: string; __HERMES_UI_SURFACE__?: string }
    win.__HERMES_UI_SURFACE__ = 'webapp'
    win.__HERMES_BASE_PATH__ = ''

    const fetchMock = vi.fn(
      async (_input?: RequestInfo | URL, _init?: RequestInit) =>
        new Response(new Uint8Array([0x1f, 0x8b, 0x08]), {
          status: 200,
          headers: {
            'content-type': 'application/gzip',
            'content-disposition': 'attachment; filename="atlas.tar.gz"'
          }
        })
    )
    vi.stubGlobal('fetch', fetchMock)
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:http://localhost/atlas')
    const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

    await expect(runExportProfileFlow('atlas')).resolves.toBe('atlas.tar.gz')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/profiles/atlas/export/download')
    expect(createObjectUrl).toHaveBeenCalledTimes(1)
    expect(clickSpy).toHaveBeenCalledTimes(1)
    expect(revokeObjectUrl).toHaveBeenCalledTimes(0)
    expect($notifications.get().at(-1)?.kind).toBe('success')
    expect($notifications.get().at(-1)?.message).toBe('atlas.tar.gz')
  })

  it('imports a picked file via browser file input, applies overlay, and cleans up staged archive', async () => {
    const file = new File([new Uint8Array([0x1f, 0x8b, 0x08])], 'atlas.tar.gz', { type: 'application/gzip' })

    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
      this: HTMLInputElement
    ) {
      expect(this.type).toBe('file')
      expect(this.accept).toBe('.tar.gz,.tgz,.zip')
      Object.defineProperty(this, 'files', { value: [file], configurable: true })
      this.dispatchEvent(new Event('change'))
    })

    const result = await runImportProfileFlow()
    expect($notifications.get().at(-1)).toMatchObject({ kind: 'success', message: 'atlas' })
    expect(result).toBe('atlas')

    expect(clickSpy).toHaveBeenCalledTimes(1)
    expect(stageMock).toHaveBeenCalledWith(file)
    expect(importArchiveMock).toHaveBeenCalledWith('/tmp/staged/atlas.tar.gz', undefined)
    expect(removeStagedMock).toHaveBeenCalledWith('/tmp/staged/atlas.tar.gz')
    expect($profileColors.get()['atlas']).toBe('#7c3aed')
    expect($notifications.get().at(-1)?.kind).toBe('success')
    expect($notifications.get().at(-1)?.message).toBe('atlas')
  })

  it('returns null without importing when browser file picker is cancelled', async () => {
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      this.dispatchEvent(new Event('cancel'))
    })

    await expect(runImportProfileFlow()).resolves.toBeNull()

    expect(stageMock).not.toHaveBeenCalled()
    expect(importArchiveMock).not.toHaveBeenCalled()
  })
})
