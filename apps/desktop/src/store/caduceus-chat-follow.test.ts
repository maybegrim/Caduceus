import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const STORAGE_KEY = 'caduceus.chat-follow.v1'

function createMemoryStorage() {
  const map = new Map<string, string>()

  return {
    clear() {
      map.clear()
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null
    },
    removeItem(key: string) {
      map.delete(key)
    },
    setItem(key: string, value: string) {
      map.set(key, String(value))
    }
  }
}

let storage: ReturnType<typeof createMemoryStorage>

beforeEach(() => {
  storage = createMemoryStorage()
  vi.stubGlobal('window', { localStorage: storage })
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('caduceus-chat-follow store', () => {
  it('loads defaults when storage is empty and persists partial updates and toggle', async () => {
    const mod = await import('./caduceus-chat-follow')

    expect(mod.$caduceusChatFollow.get()).toEqual(mod.DEFAULT_CADUCEUS_CHAT_FOLLOW)
    expect(mod.DEFAULT_CADUCEUS_CHAT_FOLLOW).toEqual({
      alwaysFollowLatest: false,
      followOnSend: true,
      jumpBehavior: 'smooth'
    })

    const next = mod.toggleAlwaysFollowLatest()
    expect(next).toBe(true)
    expect(mod.$caduceusChatFollow.get()).toEqual({
      alwaysFollowLatest: true,
      followOnSend: true,
      jumpBehavior: 'smooth'
    })

    mod.setCaduceusChatFollow({ followOnSend: false, jumpBehavior: 'instant' })
    expect(mod.$caduceusChatFollow.get()).toEqual({
      alwaysFollowLatest: true,
      followOnSend: false,
      jumpBehavior: 'instant'
    })

    const saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}')
    expect(saved).toEqual({
      alwaysFollowLatest: true,
      followOnSend: false,
      jumpBehavior: 'instant'
    })
  })

  it('falls back safely on corrupt or invalid localStorage values and resets cleanly', async () => {
    storage.setItem(STORAGE_KEY, '{not-valid-json')
    const mod1 = await import('./caduceus-chat-follow')
    expect(mod1.$caduceusChatFollow.get()).toEqual(mod1.DEFAULT_CADUCEUS_CHAT_FOLLOW)

    vi.resetModules()
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({ alwaysFollowLatest: 'yes', followOnSend: false, jumpBehavior: 'teleport' })
    )
    const mod2 = await import('./caduceus-chat-follow')
    expect(mod2.$caduceusChatFollow.get()).toEqual({
      alwaysFollowLatest: false,
      followOnSend: false,
      jumpBehavior: 'smooth'
    })

    mod2.setCaduceusChatFollow({ alwaysFollowLatest: true, jumpBehavior: 'instant' })
    mod2.resetCaduceusChatFollow()
    expect(mod2.$caduceusChatFollow.get()).toEqual(mod2.DEFAULT_CADUCEUS_CHAT_FOLLOW)
    expect(JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}')).toEqual(
      mod2.DEFAULT_CADUCEUS_CHAT_FOLLOW
    )
  })
})
