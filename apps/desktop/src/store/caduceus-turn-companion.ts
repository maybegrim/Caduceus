import { atom } from 'nanostores'

export type CaduceusTurnCompanionSize = 'compact' | 'medium' | 'large'

export const CADUCEUS_TURN_COMPANION_PX: Record<CaduceusTurnCompanionSize, number> = {
  compact: 30,
  medium: 34,
  large: 42
}

export interface CaduceusTurnCompanionPrefs {
  enabled: boolean
  size: CaduceusTurnCompanionSize
  floatMotion: boolean
}

export const DEFAULT_CADUCEUS_TURN_COMPANION: CaduceusTurnCompanionPrefs = {
  enabled: true,
  size: 'medium',
  floatMotion: true
}

const STORAGE_KEY = 'caduceus.turn-companion.v1'

function isValidSize(value: unknown): value is CaduceusTurnCompanionSize {
  return value === 'compact' || value === 'medium' || value === 'large'
}

function sanitizePrefs(raw: unknown): CaduceusTurnCompanionPrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CADUCEUS_TURN_COMPANION }
  }

  const record = raw as Record<string, unknown>

  return {
    enabled: typeof record.enabled === 'boolean' ? record.enabled : DEFAULT_CADUCEUS_TURN_COMPANION.enabled,
    size: isValidSize(record.size) ? record.size : DEFAULT_CADUCEUS_TURN_COMPANION.size,
    floatMotion:
      typeof record.floatMotion === 'boolean' ? record.floatMotion : DEFAULT_CADUCEUS_TURN_COMPANION.floatMotion
  }
}

function readStoredPrefs(): CaduceusTurnCompanionPrefs {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_CADUCEUS_TURN_COMPANION }
    }

    const raw = window.localStorage.getItem(STORAGE_KEY)

    if (!raw) {
      return { ...DEFAULT_CADUCEUS_TURN_COMPANION }
    }

    return sanitizePrefs(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_CADUCEUS_TURN_COMPANION }
  }
}

function writeStoredPrefs(prefs: CaduceusTurnCompanionPrefs): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return
    }

    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch {}
}

export const $caduceusTurnCompanion = atom<CaduceusTurnCompanionPrefs>(readStoredPrefs())

export function setCaduceusTurnCompanion(patch: Partial<CaduceusTurnCompanionPrefs>): void {
  const next = sanitizePrefs({ ...$caduceusTurnCompanion.get(), ...patch })
  $caduceusTurnCompanion.set(next)
  writeStoredPrefs(next)
}

export function resetCaduceusTurnCompanion(): void {
  const next = { ...DEFAULT_CADUCEUS_TURN_COMPANION }
  $caduceusTurnCompanion.set(next)
  writeStoredPrefs(next)
}
