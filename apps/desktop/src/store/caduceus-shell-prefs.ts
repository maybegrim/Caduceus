import { atom } from 'nanostores'

import { caduceusHostFetch } from '@/lib/caduceus-host-fetch'
import { isCaduceusDesktopHost } from '@/store/caduceus-app-updates'

export const CADUCEUS_NEW_CHAT_EVENT = 'caduceus:new-chat'

export interface CaduceusShellPrefs {
  closeToTray: boolean
  launchAtLogin: boolean
  launchAtLoginSupported: boolean
  loaded: boolean
  saving: boolean
  error: string | null
}

const DEFAULT_SHELL_PREFS: CaduceusShellPrefs = {
  closeToTray: false,
  launchAtLogin: false,
  launchAtLoginSupported: false,
  loaded: false,
  saving: false,
  error: null
}

export const $caduceusShellPrefs = atom<CaduceusShellPrefs>(DEFAULT_SHELL_PREFS)

interface ShellPrefsResponse {
  closeToTray?: unknown
  launchAtLogin?: unknown
  launchAtLoginSupported?: unknown
  error?: unknown
}

function applyShellPrefsResponse(data: ShellPrefsResponse, prev: CaduceusShellPrefs): CaduceusShellPrefs {
  const next: CaduceusShellPrefs = {
    closeToTray: typeof data.closeToTray === 'boolean' ? data.closeToTray : prev.closeToTray,
    launchAtLogin: typeof data.launchAtLogin === 'boolean' ? data.launchAtLogin : prev.launchAtLogin,
    launchAtLoginSupported:
      typeof data.launchAtLoginSupported === 'boolean' ? data.launchAtLoginSupported : prev.launchAtLoginSupported,
    loaded: true,
    saving: false,
    error: typeof data.error === 'string' && data.error.trim() ? data.error.trim() : null
  }

  $caduceusShellPrefs.set(next)

  return next
}

export async function loadCaduceusShellPrefs(): Promise<CaduceusShellPrefs> {
  if (!isCaduceusDesktopHost()) {
    return $caduceusShellPrefs.get()
  }

  const prev = $caduceusShellPrefs.get()

  try {
    const response = await caduceusHostFetch('/__hermesbot/shell/prefs')

    if (!response.ok) {
      const next: CaduceusShellPrefs = {
        ...prev,
        loaded: true,
        saving: false,
        error: `Failed to load shell preferences (${response.status})`
      }
      $caduceusShellPrefs.set(next)

      return next
    }

    const data = (await response.json()) as ShellPrefsResponse

    return applyShellPrefsResponse(data, prev)
  } catch (err) {
    const next: CaduceusShellPrefs = {
      ...prev,
      loaded: true,
      saving: false,
      error: err instanceof Error ? err.message : 'Failed to load shell preferences'
    }
    $caduceusShellPrefs.set(next)

    return next
  }
}

export async function updateCaduceusShellPrefs(patch: {
  closeToTray?: boolean
  launchAtLogin?: boolean
}): Promise<CaduceusShellPrefs> {
  if (!isCaduceusDesktopHost()) {
    return $caduceusShellPrefs.get()
  }

  const prev = $caduceusShellPrefs.get()
  $caduceusShellPrefs.set({ ...prev, saving: true, error: null })

  try {
    const response = await caduceusHostFetch('/__hermesbot/shell/prefs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch)
    })

    if (!response.ok) {
      const next: CaduceusShellPrefs = {
        ...prev,
        saving: false,
        error: `Failed to save shell preferences (${response.status})`
      }
      $caduceusShellPrefs.set(next)

      return next
    }

    const data = (await response.json()) as ShellPrefsResponse

    return applyShellPrefsResponse(data, prev)
  } catch (err) {
    const next: CaduceusShellPrefs = {
      ...prev,
      saving: false,
      error: err instanceof Error ? err.message : 'Failed to save shell preferences'
    }
    $caduceusShellPrefs.set(next)

    return next
  }
}
