import { atom } from 'nanostores'

import type { BotMeta, RosterRow } from '@/plugins/hermes-bots/types'

export type HermesBotSidebarTab = 'all' | 'unread'

export const $hermesBotSidebarTab = atom<HermesBotSidebarTab>('all')
export const $hermesBotNewFolderOpen = atom<boolean>(false)
export const $hermesBotNewGroupOpen = atom<boolean>(false)
export const $hermesBotNewAgentRequested = atom<number>(0)
export const $hermesBotActivePinnedKey = atom<string | null>(null)

export function requestHermesBotNewAgent(): void {
  $hermesBotNewAgentRequested.set($hermesBotNewAgentRequested.get() + 1)
}

export function isBotPinned(
  profile: string | null | undefined,
  bot?: Pick<RosterRow, 'name'> & { is_default?: boolean },
  meta?: BotMeta | null
): boolean {
  if (meta?.pinned === true) {
    return true
  }

  if (meta?.pinned === false) {
    return false
  }

  return Boolean(bot?.is_default) || profile === 'default'
}
