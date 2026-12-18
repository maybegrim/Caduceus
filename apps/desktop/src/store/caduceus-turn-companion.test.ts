import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const STORAGE_KEY = 'caduceus.turn-companion.v1'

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

describe('caduceus-turn-companion store', () => {
  it('loads defaults when storage is empty and persists partial updates', async () => {
    const mod = await import('./caduceus-turn-companion')

    expect(mod.$caduceusTurnCompanion.get()).toEqual(mod.DEFAULT_CADUCEUS_TURN_COMPANION)
    expect(mod.CADUCEUS_TURN_COMPANION_PX).toEqual({ compact: 30, medium: 34, large: 42 })

    mod.setCaduceusTurnCompanion({ size: 'large' })
    expect(mod.$caduceusTurnCompanion.get()).toEqual({
      enabled: true,
      floatMotion: true,
      size: 'large'
    })

    mod.setCaduceusTurnCompanion({ enabled: false, floatMotion: false })
    expect(mod.$caduceusTurnCompanion.get()).toEqual({
      enabled: false,
      floatMotion: false,
      size: 'large'
    })

    const saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}')
    expect(saved).toEqual({
      enabled: false,
      floatMotion: false,
      size: 'large'
    })
  })

  it('falls back safely on corrupt or invalid localStorage values and resets cleanly', async () => {
    storage.setItem(STORAGE_KEY, '{not-valid-json')
    const mod1 = await import('./caduceus-turn-companion')
    expect(mod1.$caduceusTurnCompanion.get()).toEqual(mod1.DEFAULT_CADUCEUS_TURN_COMPANION)

    vi.resetModules()
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({ enabled: 'yes', floatMotion: false, size: 'gigantic' })
    )
    const mod2 = await import('./caduceus-turn-companion')
    expect(mod2.$caduceusTurnCompanion.get()).toEqual({
      enabled: true,
      floatMotion: false,
      size: 'medium'
    })

    mod2.setCaduceusTurnCompanion({ enabled: false, size: 'compact' })
    mod2.resetCaduceusTurnCompanion()
    expect(mod2.$caduceusTurnCompanion.get()).toEqual(mod2.DEFAULT_CADUCEUS_TURN_COMPANION)
    expect(JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}')).toEqual(
      mod2.DEFAULT_CADUCEUS_TURN_COMPANION
    )
  })
})
