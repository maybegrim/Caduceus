import { atom } from 'nanostores'

export type CaduceusJumpBehavior = 'smooth' | 'instant'

export interface CaduceusChatFollowPrefs {
  alwaysFollowLatest: boolean
  followOnSend: boolean
  jumpBehavior: CaduceusJumpBehavior
}

export const DEFAULT_CADUCEUS_CHAT_FOLLOW: CaduceusChatFollowPrefs = {
  alwaysFollowLatest: false,
  followOnSend: true,
  jumpBehavior: 'smooth'
}

const STORAGE_KEY = 'caduceus.chat-follow.v1'

function isValidJumpBehavior(value: unknown): value is CaduceusJumpBehavior {
  return value === 'smooth' || value === 'instant'
}

function sanitizePrefs(raw: unknown): CaduceusChatFollowPrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CADUCEUS_CHAT_FOLLOW }
  }

  const record = raw as Record<string, unknown>

  return {
    alwaysFollowLatest:
      typeof record.alwaysFollowLatest === 'boolean'
        ? record.alwaysFollowLatest
        : DEFAULT_CADUCEUS_CHAT_FOLLOW.alwaysFollowLatest,
    followOnSend:
      typeof record.followOnSend === 'boolean' ? record.followOnSend : DEFAULT_CADUCEUS_CHAT_FOLLOW.followOnSend,
    jumpBehavior: isValidJumpBehavior(record.jumpBehavior)
      ? record.jumpBehavior
      : DEFAULT_CADUCEUS_CHAT_FOLLOW.jumpBehavior
  }
}

function readStoredPrefs(): CaduceusChatFollowPrefs {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_CADUCEUS_CHAT_FOLLOW }
    }

    const raw = window.localStorage.getItem(STORAGE_KEY)

    if (!raw) {
      return { ...DEFAULT_CADUCEUS_CHAT_FOLLOW }
    }

    return sanitizePrefs(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_CADUCEUS_CHAT_FOLLOW }
  }
}

function writeStoredPrefs(prefs: CaduceusChatFollowPrefs): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return
    }

    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch {}
}

export const $caduceusChatFollow = atom<CaduceusChatFollowPrefs>(readStoredPrefs())

export function setCaduceusChatFollow(patch: Partial<CaduceusChatFollowPrefs>): void {
  const next = sanitizePrefs({ ...$caduceusChatFollow.get(), ...patch })
  $caduceusChatFollow.set(next)
  writeStoredPrefs(next)
}

export function toggleAlwaysFollowLatest(): boolean {
  const next = !$caduceusChatFollow.get().alwaysFollowLatest
  setCaduceusChatFollow({ alwaysFollowLatest: next })

  return next
}

export function resetCaduceusChatFollow(): void {
  const next = { ...DEFAULT_CADUCEUS_CHAT_FOLLOW }
  $caduceusChatFollow.set(next)
  writeStoredPrefs(next)
}
