import { atom } from 'nanostores'

import type { BotMetaSnapshot } from '@/plugins/hermes-bots/data'
import { botRosterMeta } from '@/plugins/hermes-bots/routing'
import { hydrateRosterBot } from '@/plugins/hermes-bots/row-helpers'
import type { BotMeta, RosterRow } from '@/plugins/hermes-bots/types'
import { defaultAgentDisplayName } from '@/store/profile'

import { agentKey, type SimplifiedAgent } from '../use-simplified-agents'

export type HermesBotSidebarTab = 'all' | 'unread'

export const HERMESBOT_BOT_DRAG_MIME = 'application/x-caduceus-bot'
const PINNED_BOT_ORDER_STORAGE_KEY = 'caduceus.pinned-bot-order.v1'
const DRAG_TEXT_PREFIX = 'caduceus-bot:'

function readPinnedBotOrder(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(PINNED_BOT_ORDER_STORAGE_KEY)

    if (!raw) {
      return []
    }

    const parsed = JSON.parse(raw) as unknown

    if (!Array.isArray(parsed)) {
      return []
    }

    const seen = new Set<string>()
    const result: string[] = []

    for (const item of parsed) {
      if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
        seen.add(item)
        result.push(item)
      }
    }

    return result
  } catch {
    return []
  }
}

function persistPinnedBotOrder(order: readonly string[]): void {
  try {
    globalThis.localStorage?.setItem(PINNED_BOT_ORDER_STORAGE_KEY, JSON.stringify(order))
  } catch {
  }
}

export const $hermesBotSidebarTab = atom<HermesBotSidebarTab>('all')
export const $hermesBotNewFolderOpen = atom<boolean>(false)
export const $hermesBotNewGroupOpen = atom<boolean>(false)
export const $hermesBotNewAgentRequested = atom<number>(0)
export const $hermesBotActivePinnedKey = atom<string | null>(null)
export const $hermesBotDraggingKey = atom<string | null>(null)
export const $hermesBotPinnedOrder = atom<string[]>(readPinnedBotOrder())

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

export function sortPinnedAgents<T extends Pick<SimplifiedAgent, 'connectionId' | 'profile' | 'targetProfile'>>(
  agents: readonly T[],
  order: readonly string[]
): T[] {
  if (agents.length <= 1 || order.length === 0) {
    return [...agents]
  }

  const rank = new Map<string, number>()

  for (let i = 0; i < order.length; i += 1) {
    rank.set(order[i], i)
  }

  return agents
    .map((agent, originalIndex) => ({
      agent,
      originalIndex,
      rank: rank.get(agentKey(agent)) ?? Number.POSITIVE_INFINITY
    }))
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.originalIndex - b.originalIndex))
    .map(entry => entry.agent)
}

export function upsertPinnedBotOrder(key: string, targetIndex?: number): string[] {
  const without = $hermesBotPinnedOrder.get().filter(item => item !== key)
  const next = [...without]

  if (typeof targetIndex === 'number' && Number.isFinite(targetIndex)) {
    const clamped = Math.max(0, Math.min(next.length, Math.trunc(targetIndex)))
    next.splice(clamped, 0, key)
  } else {
    next.push(key)
  }

  $hermesBotPinnedOrder.set(next)
  persistPinnedBotOrder(next)

  return next
}

export function reorderPinnedBotOrder(
  fromKey: string,
  toKey: string,
  position: 'before' | 'after',
  visibleKeys?: readonly string[]
): string[] {
  if (!fromKey || !toKey || fromKey === toKey) {
    return $hermesBotPinnedOrder.get()
  }

  const base = [...$hermesBotPinnedOrder.get()]

  if (visibleKeys) {
    for (const key of visibleKeys) {
      if (!base.includes(key)) {
        base.push(key)
      }
    }
  }

  if (!base.includes(toKey)) {
    base.push(toKey)
  }

  const without = base.filter(item => item !== fromKey)
  const toIndex = without.indexOf(toKey)

  if (toIndex === -1) {
    return upsertPinnedBotOrder(fromKey)
  }

  const insertAt = position === 'after' ? toIndex + 1 : toIndex
  without.splice(insertAt, 0, fromKey)
  $hermesBotPinnedOrder.set(without)
  persistPinnedBotOrder(without)

  return without
}

export function removePinnedBotOrder(key: string): string[] {
  const current = $hermesBotPinnedOrder.get()

  if (!current.includes(key)) {
    return current
  }

  const next = current.filter(item => item !== key)
  $hermesBotPinnedOrder.set(next)
  persistPinnedBotOrder(next)

  return next
}

export function writeDraggedBotKey(dataTransfer: DataTransfer | null | undefined, key: string): void {
  if (!dataTransfer) {
    return
  }

  try {
    dataTransfer.effectAllowed = 'move'
    dataTransfer.setData(HERMESBOT_BOT_DRAG_MIME, key)
    dataTransfer.setData('text/plain', `${DRAG_TEXT_PREFIX}${key}`)
  } catch {
  }
}

export function hasDraggedBotKey(dataTransfer: DataTransfer | null | undefined): boolean {
  if ($hermesBotDraggingKey.get()) {
    return true
  }

  if (!dataTransfer) {
    return false
  }

  try {
    const types = Array.from(dataTransfer.types ?? [])

    return types.includes(HERMESBOT_BOT_DRAG_MIME) || types.includes('text/plain')
  } catch {
    return false
  }
}

export function readDraggedBotKey(dataTransfer: DataTransfer | null | undefined): string | null {
  if (dataTransfer) {
    try {
      const direct = dataTransfer.getData(HERMESBOT_BOT_DRAG_MIME)

      if (direct) {
        return direct
      }

      const plain = dataTransfer.getData('text/plain')

      if (plain && plain.startsWith(DRAG_TEXT_PREFIX)) {
        const extracted = plain.slice(DRAG_TEXT_PREFIX.length)

        if (extracted) {
          return extracted
        }
      }
    } catch {
    }
  }

  return $hermesBotDraggingKey.get()
}

export function parseAgentSidebarKey(key: string): { connectionId: string | null; profile: string } | null {
  try {
    const parsed = JSON.parse(key) as unknown

    if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[1] === 'string' && parsed[1].trim()) {
      const connectionId = typeof parsed[0] === 'string' && parsed[0].trim() ? parsed[0].trim() : null

      return { connectionId, profile: parsed[1].trim() }
    }
  } catch {
  }

  return null
}

export function resolveDraggedBot(
  key: string,
  roster: readonly RosterRow[],
  profiles: readonly { name: string; bot_title?: string | null; display_name?: string | null }[],
  botMetaMap: BotMetaSnapshot
): { bot: RosterRow; label: string } | null {
  const parsed = parseAgentSidebarKey(key)

  if (!parsed) {
    return null
  }

  const matchedRoster = roster.find(
    row =>
      agentKey({
        connectionId: row.connectionId ?? null,
        profile: row.name,
        targetProfile: row.targetProfile
      }) === key
  )

  const bot = matchedRoster
    ? matchedRoster
    : hydrateRosterBot(
        {
          name: parsed.profile,
          connectionId: parsed.connectionId ?? undefined,
          targetProfile: parsed.profile,
          sourceScoped: Boolean(parsed.connectionId)
        },
        roster
      )

  const meta = botRosterMeta(bot, botMetaMap)
  const profileRow = profiles.find(item => item.name === parsed.profile)
  const label =
    (meta?.title || '').trim() ||
    (bot.title || '').trim() ||
    (profileRow?.bot_title || '').trim() ||
    (profileRow?.display_name || '').trim() ||
    defaultAgentDisplayName(parsed.profile)

  return { bot, label }
}
