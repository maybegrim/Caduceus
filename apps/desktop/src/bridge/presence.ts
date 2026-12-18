export interface PresenceSnapshot {
  system: boolean
  idleSeconds: null | number
  locked: boolean
  suspended: boolean
  seq: number
  sampledAt: number
}

export const PRESENCE_POLL_MS = 15_000
export const PRESENCE_ACTIVE_SECONDS = 60
export const PRESENCE_PUSH_MS = 45_000

export function presenceIdleClockSupported(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'darwin' || platform === 'win32'
}
