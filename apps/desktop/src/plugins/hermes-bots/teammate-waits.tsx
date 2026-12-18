/**
 * "Waiting on teammates" — a compact card above a bot's Bot Chat composer listing
 * every `message_agent` delivery from THIS bot that has not settled yet: who it
 * went to, where it stands (queued / picked up / working / waiting on you /
 * failed with its typed reason), and for how long. Open fronts the teammate's
 * chat (where its question or approval card is); Dismiss hides a failure.
 *
 * Read-only by construction: the rows come from the gateway's
 * `bot_delivery.list` (the target profiles' delivery receipts), polled on the
 * roster's 5 s cadence. Nothing here can resend — an unknown outcome is shown as
 * unknown, with the rule spelled out, never retried.
 */

import {
  atom,
  Button,
  coarseElapsed,
  Codicon,
  host,
  Tip,
  useComposerSession,
  useQuery,
  useValue
} from '@hermes/plugin-sdk'
import { useState } from 'react'

import { Loader2 } from '@/lib/icons'
import { $focusedAgentOwner, type FocusedAgentOwner } from '@/store/focused-agent'

import { avatarColor, botAppearance, BotBadge } from './avatar'
import { $botMeta, botRosterKey, useRoster } from './data'
import { useBots } from './i18n'
import { displayName } from './labels'
import { openRosterBot } from './roster-actions'
import { botRosterMeta, requestForBot } from './routing'
import { isDisplayUnavailable as isMissingMethod } from './screen-connection'
import type { TeammateWaitMessages } from './teammate-wait-locales'
import type { RosterRow } from './types'

export type DeliveryState = 'claimed' | 'failed' | 'queued' | 'waiting_on_you' | 'working'

/** One row of `bot_delivery.list` (contract: `tui_gateway/contracts/groups_bot_relay.py`). */
export interface TeammateDelivery {
  delivery_id: string
  target: string
  target_handle: string
  state: DeliveryState
  since: number
  preview: string
  waiting_on?: null | string
  reason?: null | string
  error?: null | string
}

const DISMISSED_KEY = 'hermes.plugin.hermes-bots.teammate-waits-dismissed'

const readDismissed = (): Record<string, true> => {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(DISMISSED_KEY) || '{}') || {}
  } catch {
    return {}
  }
}

/** Failure ids the user dismissed. Persisted so a restart does not bring them back for the
 *  rest of the gateway's 24 h failure window. */
export const $dismissedDeliveries = atom<Record<string, true>>(readDismissed())

export function dismissDelivery(id: string) {
  const next = { ...$dismissedDeliveries.get(), [id]: true as const }
  $dismissedDeliveries.set(next)
  globalThis.localStorage?.setItem(DISMISSED_KEY, JSON.stringify(next))
}

/** The bot whose canonical Bot Chat this composer is for, or null for any other chat. */
export function senderForSession(
  roster: RosterRow[],
  ids: Array<null | string | undefined>,
  focusedOwner?: FocusedAgentOwner | null
): null | RosterRow {
  const wanted = new Set(ids.filter(Boolean))

  const canonical =
    roster.find(bot => {
      const chat = bot.canonical_session

      return !bot.ghost && Boolean(chat) && (wanted.has(chat?.id) || wanted.has(chat?.resolved_id))
    }) ?? null

  if (canonical || !focusedOwner?.profile) {
    return canonical
  }

  const profileKey = focusedOwner.profile.trim().toLowerCase()
  const ownerConn = (focusedOwner.connectionId || '').trim()

  return (
    roster.find(bot => {
      if (bot.ghost || bot.name.toLowerCase() !== profileKey) {
        return false
      }

      if (!ownerConn || !bot.connectionId) {
        return true
      }

      return bot.connectionId === ownerConn
    }) ?? null
  )
}

/** Rows the strip shows: dismissed failures drop; only failures can be dismissed. */
export function visibleDeliveries(rows: TeammateDelivery[], dismissed: Record<string, true>): TeammateDelivery[] {
  return rows.filter(row => row.state !== 'failed' || !dismissed[row.delivery_id])
}

/** Plain words for a failed row's typed reason. A code this build has no words for (or the owner's
 *  `unknown`) shows the owner's own error line instead, never the raw code. */
export function failureReasonText(
  reason: null | string | undefined,
  error: null | string | undefined,
  reasons: TeammateWaitMessages['reasons']
) {
  if (reason && reason !== 'unknown' && Object.hasOwn(reasons, reason)) {
    return reasons[reason]
  }

  return error?.trim() || reasons.unknown
}

/** The target's own roster row on the sender's connection, or null while the roster has not
 *  caught up with it (a teammate created since the last roster poll). Never a row built from the
 *  sender: its route would open the sender's own chat. */
export function teammateFor(roster: RosterRow[], sender: RosterRow, row: TeammateDelivery): null | RosterRow {
  const sameSource = (bot: RosterRow) => (bot.connectionId || '') === (sender.connectionId || '')

  return roster.find(bot => sameSource(bot) && bot.name === row.target) ?? null
}

const compactAge = (since: number, now: number) => {
  const { unit, value } = coarseElapsed(now - since * 1000)

  return `${value}${String(unit).charAt(0)}`
}

export async function listDeliveries(sender: RosterRow): Promise<TeammateDelivery[]> {
  try {
    const res = await requestForBot<{ deliveries?: TeammateDelivery[] }>(sender, 'bot_delivery.list', {})

    return Array.isArray(res?.deliveries) ? res.deliveries : []
  } catch (error) {
    // An older gateway has no `bot_delivery.list`: no strip. Any other failure (timeout, socket
    // drop, storage error) is NOT an empty answer: it reaches the query, which keeps the last rows.
    if (isMissingMethod(error)) {
      return []
    }

    throw error
  }
}

interface DeliveryRowProps {
  /** When the rows were last fetched: an unchanged poll result still re-renders, so ages keep counting. */
  now: number
  roster: RosterRow[]
  row: TeammateDelivery
  sender: RosterRow
}

export function DeliveryRow({ now, row, sender, roster }: DeliveryRowProps) {
  const b = useBots()
  const meta = useValue($botMeta)
  const teammate = teammateFor(roster, sender, row)
  const name = teammate?.name ?? row.target
  const teammateMeta = teammate ? botRosterMeta(teammate, meta) : null
  const look = botAppearance(name, teammateMeta)
  const unknown = row.state === 'failed' && row.reason === 'unknown_outcome'

  const label =
    row.state === 'waiting_on_you'
      ? row.waiting_on === 'approval'
        ? b.waiting.waitingApproval
        : b.waiting.waitingClarify
      : row.state === 'failed'
        ? unknown
          ? b.waiting.unknownOutcome
          : b.waiting.failed(failureReasonText(row.reason, row.error, b.waiting.reasons))
        : b.waiting[row.state]

  const isActive = row.state === 'working' || row.state === 'claimed' || row.state === 'queued'

  return (
    <li
      className="flex min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
      data-delivery-state={row.state}
    >
      <BotBadge
        color={avatarColor(look.color, name)}
        image={look.image ?? null}
        name={name}
        shape={look.shape}
        size={20}
      />
      <button
        className="max-w-[10rem] shrink-0 truncate text-left text-[0.8125rem] font-medium text-(--ui-text-primary) disabled:cursor-default"
        disabled={!teammate}
        onClick={teammate ? () => void openRosterBot(teammate) : undefined}
        type="button"
      >
        {teammate ? displayName(teammate, teammateMeta) : row.target_handle || row.target}
      </button>
      <div className="ml-auto flex min-w-0 items-center gap-2">
        <Tip label={row.error || row.preview || label}>
          <span
            className={
              row.state === 'waiting_on_you'
                ? 'min-w-0 truncate text-xs font-medium text-(--ui-accent)'
                : row.state === 'failed'
                  ? 'min-w-0 truncate text-xs text-destructive'
                  : 'min-w-0 truncate text-xs text-(--ui-text-tertiary)'
            }
          >
            {label}
          </span>
        </Tip>
        {isActive ? (
          <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin text-(--ui-text-tertiary)" />
        ) : (
          <span className="shrink-0 tabular-nums text-[0.6875rem] text-(--ui-text-quaternary)">
            {compactAge(row.since, now)}
          </span>
        )}
        <Button
          className="h-6 px-2 text-[0.6875rem] text-(--ui-text-tertiary) hover:text-(--ui-text-primary)"
          disabled={!teammate}
          onClick={teammate ? () => void openRosterBot(teammate) : undefined}
          size="micro"
          type="button"
          variant="ghost"
        >
          {b.waiting.open}
        </Button>
        {row.state === 'failed' ? (
          <Button
            aria-label={b.waiting.dismiss}
            onClick={() => dismissDelivery(row.delivery_id)}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            <Codicon name="close" />
          </Button>
        ) : null}
      </div>
    </li>
  )
}

export function TeammateWaits() {
  const b = useBots()
  const { sessionId, storedSessionId } = useComposerSession()
  const focusedOwner = useValue($focusedAgentOwner)
  const roster = useRoster().data?.profiles ?? []
  const sender = senderForSession(roster, [storedSessionId, sessionId], focusedOwner)
  const dismissed = useValue($dismissedDeliveries)
  const [collapsed, setCollapsed] = useState(false)

  const deliveries = useQuery({
    queryKey: ['hermes-bots', 'teammate-waits', sender ? botRosterKey(sender) : ''],
    queryFn: () => (sender ? listDeliveries(sender) : Promise.resolve([])),
    enabled: Boolean(sender) && typeof host.requestProfile === 'function',
    refetchInterval: 5000,
    staleTime: 5000
  })

  const rows = visibleDeliveries(deliveries.data ?? [], dismissed)
  const stale = deliveries.isError
  const now = Math.max(deliveries.dataUpdatedAt, deliveries.errorUpdatedAt)

  if (!sender || !rows.length) {
    return null
  }

  const anyUnknown = rows.some(row => row.reason === 'unknown_outcome')
  const settledCount = rows.filter(row => row.state === 'failed' || row.state === 'waiting_on_you').length

  return (
    <section
      aria-label={b.waiting.title}
      className="rounded-lg border border-black/[0.08] bg-white px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-[#141418]"
      data-slot="teammate-waits"
    >
      <Tip label={b.waiting.neverResent}>
        <button
          aria-expanded={!collapsed}
          className="flex w-full items-center gap-2 px-1 py-0.5 text-left"
          onClick={() => setCollapsed(prev => !prev)}
          type="button"
        >
          <span
            aria-hidden
            className="size-3.5 shrink-0 rounded-full border-2 border-black/20 dark:border-white/25"
          />
          <span className="text-[0.8125rem] font-semibold text-(--ui-text-primary)">{b.waiting.title}</span>
          <span className="ml-auto flex items-center gap-1.5 text-xs tabular-nums text-(--ui-text-tertiary)">
            <span>
              {settledCount}/{rows.length}
            </span>
            <Codicon name={collapsed ? 'chevron-right' : 'chevron-down'} size="0.75rem" />
          </span>
        </button>
      </Tip>
      {!collapsed && (
        <>
          <ul className={stale ? 'm-0 mt-1 list-none p-0 opacity-60' : 'm-0 mt-1 list-none p-0'}>
            {rows.map(row => (
              <DeliveryRow key={row.delivery_id} now={now} roster={roster} row={row} sender={sender} />
            ))}
          </ul>
          {stale ? <p className="m-0 px-1 pt-1 text-(--ui-text-tertiary)">{b.waiting.stale}</p> : null}
          {anyUnknown ? <p className="m-0 px-1 pt-1 text-(--ui-text-tertiary)">{b.waiting.neverResent}</p> : null}
        </>
      )}
    </section>
  )
}
