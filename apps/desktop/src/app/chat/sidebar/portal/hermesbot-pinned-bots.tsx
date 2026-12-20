import { useStore } from '@nanostores/react'
import { type DragEvent, memo, useContext, useMemo, useState } from 'react'

import { agentPageHref } from '@/app/agent-settings/landing'
import { CRON_ROUTE } from '@/app/routes'
import { selectRoutine } from '@/app/routines/routines-store'
import { StableNavigateContext } from '@/app/stable-navigate'
import { AgentOrb } from '@/components/ui/agent-orb'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import type { SessionInfo } from '@/hermes'
import { Clock, Download, Pin, Plus, Settings, Trash2 } from '@/lib/icons'
import { useStoresSelector } from '@/lib/use-session-slice'
import { $openBotChat, $pendingBotOpen } from '@/plugins/hermes-bots/bot-state'
import { CANONICAL_CHAT_TITLE } from '@/plugins/hermes-bots/canonical-chat'
import { $botMeta, $lastRoster, botRosterKey, saveBotMeta } from '@/plugins/hermes-bots/data'
import { openRosterBot } from '@/plugins/hermes-bots/roster-actions'
import { botRosterMeta, botWorkspaceOwnerKey } from '@/plugins/hermes-bots/routing'
import { hydrateRosterBot } from '@/plugins/hermes-bots/row-helpers'
import type { BotMeta, RosterRow } from '@/plugins/hermes-bots/types'
import { recordIaAction } from '@/store/ia-metrics'
import { notify } from '@/store/notifications'
import { $profiles, normalizeProfileKey } from '@/store/profile'
import { runExportProfileFlow } from '@/store/profile-share'
import { $unreadFinishedSessionIds, sessionPinId } from '@/store/session'
import { $focusedStoredSessionId } from '@/store/session-focus'
import { $sessionTiles } from '@/store/session-states'
import { $unreadFinishedMarkers } from '@/store/session-unread'

import { useBotModeLoaded } from '../simplified-bot-chat-row'
import { startSimplifiedAgentSession } from '../simplified-new-session-model'
import { agentKey, type SimplifiedAgent } from '../use-simplified-agents'

import { collectBotDeleteTargets, requestDeleteBot, requestDeleteBotThreads } from './hermesbot-delete-dialog'
import {
  $hermesBotActivePinnedKey,
  $hermesBotDraggingKey,
  $hermesBotPinnedOrder,
  hasDraggedBotKey,
  isBotPinned,
  readDraggedBotKey,
  removePinnedBotOrder,
  reorderPinnedBotOrder,
  resolveDraggedBot,
  sortPinnedAgents,
  upsertPinnedBotOrder,
  writeDraggedBotKey
} from './hermesbot-sidebar-state'

export function isBotPinnedInSidebar(
  agent: Pick<SimplifiedAgent, 'profile'>,
  bot: RosterRow | undefined,
  meta: BotMeta | null | undefined
): boolean {
  return isBotPinned(agent.profile, bot as (RosterRow & { is_default?: boolean }) | undefined, meta)
}

interface HermesBotPinnedShelfProps {
  agents: readonly SimplifiedAgent[]
  sessionsByAgent: ReadonlyMap<string, SessionInfo[]>
}

export const HermesBotPinnedShelf = memo(function HermesBotPinnedShelf({
  agents,
  sessionsByAgent
}: HermesBotPinnedShelfProps) {
  const roster = useStore($lastRoster)
  const profiles = useStore($profiles)
  const botMetaMap = useStore($botMeta)
  const pending = useStore($pendingBotOpen)
  const unreadFinishedIds = useStore($unreadFinishedSessionIds)
  const unreadMarkers = useStore($unreadFinishedMarkers)
  const navigate = useContext(StableNavigateContext)
  const botMode = useBotModeLoaded()
  const activePinnedKey = useStore($hermesBotActivePinnedKey)
  const draggingKey = useStore($hermesBotDraggingKey)
  const pinnedOrder = useStore($hermesBotPinnedOrder)
  const [shelfDropActive, setShelfDropActive] = useState(false)
  const [tileDropTarget, setTileDropTarget] = useState<{ key: string; side: 'before' | 'after' } | null>(null)

  const sortedAgents = useMemo(() => sortPinnedAgents(agents, pinnedOrder), [agents, pinnedOrder])
  const sortedKeys = useMemo(() => sortedAgents.map(agent => agentKey(agent)), [sortedAgents])
  const pinnedKeySet = useMemo(() => new Set(sortedKeys), [sortedKeys])
  const unreadFinishedSet = useMemo(() => new Set(unreadFinishedIds), [unreadFinishedIds])

  const selectedKey = useStoresSelector([$focusedStoredSessionId, $sessionTiles, $openBotChat], () => {
    const focused = $focusedStoredSessionId.get()
    const opened = $openBotChat.get()
    const tiles = $sessionTiles.get()
    const tile = focused ? tiles.find(item => item.storedSessionId === focused) : undefined

    for (const agent of sortedAgents) {
      const bot = hydrateRosterBot(
        {
          name: agent.profile,
          connectionId: agent.connectionId ?? undefined,
          connectionKind: agent.connectionKind,
          connectionLabel: agent.gateway,
          targetProfile: agent.targetProfile || agent.profile,
          sourceScoped: Boolean(agent.connectionId)
        },
        roster
      )
      const bKey = botRosterKey(bot)
      const isCanonical =
        Boolean(focused) &&
        ((tile?.workspaceMode === 'bots' &&
          tile.workspaceOwnerKey === botWorkspaceOwnerKey(bot) &&
          tile.workspaceTabTitle === CANONICAL_CHAT_TITLE) ||
          (opened?.key === bKey && (opened.openedSessionId === focused || opened.openedRegistryId === focused)))

      if (isCanonical) {
        return agentKey(agent)
      }

      const list = sessionsByAgent.get(agentKey(agent)) ?? []

      if (focused && list.some(row => row.id === focused)) {
        return agentKey(agent)
      }
    }

    return null
  })

  const clearDragVisuals = () => {
    setShelfDropActive(false)
    setTileDropTarget(null)
  }

  const handleDropOnShelf = (event: DragEvent<HTMLElement>, targetIndex?: number) => {
    event.preventDefault()
    event.stopPropagation()
    const fromKey = readDraggedBotKey(event.dataTransfer)
    clearDragVisuals()
    $hermesBotDraggingKey.set(null)

    if (!fromKey) {
      return
    }

    if (pinnedKeySet.has(fromKey)) {
      if (typeof targetIndex === 'number') {
        upsertPinnedBotOrder(fromKey, targetIndex)
      }

      return
    }

    const resolved = resolveDraggedBot(fromKey, roster, profiles, botMetaMap)

    if (!resolved) {
      return
    }

    upsertPinnedBotOrder(fromKey, targetIndex)
    void saveBotMeta(resolved.bot, { pinned: true })
    notify({ kind: 'success', message: `Pinned ${resolved.label}`, title: 'Bot pinned' })
  }

  const handleDropOnTile = (event: DragEvent<HTMLButtonElement>, toKey: string, toIndex: number) => {
    event.preventDefault()
    event.stopPropagation()
    const fromKey = readDraggedBotKey(event.dataTransfer)
    const rect = event.currentTarget.getBoundingClientRect()
    const side: 'before' | 'after' = event.clientX >= rect.left + rect.width / 2 ? 'after' : 'before'
    clearDragVisuals()
    $hermesBotDraggingKey.set(null)

    if (!fromKey || fromKey === toKey) {
      return
    }

    if (pinnedKeySet.has(fromKey)) {
      reorderPinnedBotOrder(fromKey, toKey, side, sortedKeys)

      return
    }

    const resolved = resolveDraggedBot(fromKey, roster, profiles, botMetaMap)

    if (!resolved) {
      return
    }

    const insertIndex = side === 'after' ? toIndex + 1 : toIndex
    upsertPinnedBotOrder(fromKey, insertIndex)
    void saveBotMeta(resolved.bot, { pinned: true })
    notify({ kind: 'success', message: `Pinned ${resolved.label}`, title: 'Bot pinned' })
  }

  if (sortedAgents.length === 0) {
    if (!draggingKey) {
      return null
    }

    return (
      <section
        aria-label="Pinned bots"
        className="hb-pinned-shelf"
        data-drop-target={shelfDropActive ? 'true' : undefined}
        data-slot="hb-pinned-bots-shelf"
        onDragLeave={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setShelfDropActive(false)
          }
        }}
        onDragOver={event => {
          if (!hasDraggedBotKey(event.dataTransfer)) {
            return
          }

          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          setShelfDropActive(true)
        }}
        onDrop={event => handleDropOnShelf(event, 0)}
      >
        <div className="hb-pinned-drop-zone" data-slot="hb-pinned-drop-zone">
          <Pin aria-hidden className="size-3.5" />
          <span>Drop here to pin</span>
        </div>
      </section>
    )
  }

  const activeKey = selectedKey ?? activePinnedKey ?? agentKey(sortedAgents[0])

  return (
    <section
      aria-label="Pinned bots"
      className="hb-pinned-shelf"
      data-drop-target={shelfDropActive ? 'true' : undefined}
      data-slot="hb-pinned-bots-shelf"
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          clearDragVisuals()
        }
      }}
      onDragOver={event => {
        if (!hasDraggedBotKey(event.dataTransfer)) {
          return
        }

        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setShelfDropActive(true)
      }}
      onDrop={event => handleDropOnShelf(event, sortedAgents.length)}
    >
      <div className="hb-pinned-bots-grid">
        {sortedAgents.map((agent, index) => {
          const aKey = agentKey(agent)
          const bot = hydrateRosterBot(
            {
              name: agent.profile,
              connectionId: agent.connectionId ?? undefined,
              connectionKind: agent.connectionKind,
              connectionLabel: agent.gateway,
              targetProfile: agent.targetProfile || agent.profile,
              sourceScoped: Boolean(agent.connectionId)
            },
            roster
          )
          const bKey = botRosterKey(bot)
          const meta = botRosterMeta(bot, botMetaMap)
          const isSelected = aKey === activeKey
          const loading = pending?.key === bKey
          const botThreads = sessionsByAgent.get(aKey) ?? []
          const profileKey = normalizeProfileKey(agent.targetProfile || agent.profile)
          const deleteTargets = collectBotDeleteTargets(bot, botThreads, profileKey, agent.connectionId)
          const isDefault = agent.profile === 'default' || Boolean((bot as { is_default?: boolean }).is_default)
          const isDragging = draggingKey === aKey
          const dropSide = tileDropTarget?.key === aKey ? tileDropTarget.side : undefined
          const profileMarkerSet = new Set(unreadMarkers[profileKey] ?? [])
          const unreadSessionIds = new Set<string>()
          const threadIds = new Set<string>()

          for (const row of botThreads) {
            threadIds.add(row.id)
            const pinId = sessionPinId(row)
            threadIds.add(pinId)

            if (
              unreadFinishedSet.has(row.id) ||
              unreadFinishedSet.has(pinId) ||
              profileMarkerSet.has(row.id) ||
              profileMarkerSet.has(pinId)
            ) {
              unreadSessionIds.add(pinId || row.id)
            }
          }

          const canonicalId = bot.canonical_session?.id?.trim()
          const canonicalResolvedId = bot.canonical_session?.resolved_id?.trim()
          const canonicalUnread =
            (canonicalId &&
              !threadIds.has(canonicalId) &&
              (unreadFinishedSet.has(canonicalId) || profileMarkerSet.has(canonicalId))) ||
            (canonicalResolvedId &&
              !threadIds.has(canonicalResolvedId) &&
              (unreadFinishedSet.has(canonicalResolvedId) || profileMarkerSet.has(canonicalResolvedId)))

          if (canonicalUnread) {
            unreadSessionIds.add(canonicalResolvedId || canonicalId!)
          }

          const unreadCount = unreadSessionIds.size

          return (
            <ContextMenu key={aKey}>
              <ContextMenuTrigger asChild>
                <button
                  aria-busy={loading || undefined}
                  aria-current={isSelected ? 'page' : undefined}
                  className="hb-pinned-bot-tile"
                  data-active={isSelected ? 'true' : undefined}
                  data-dragging={isDragging ? 'true' : undefined}
                  data-drop-side={dropSide}
                  data-slot="hb-pinned-bot-tile"
                  disabled={loading}
                  draggable
                  onClick={() => {
                    recordIaAction('ia.session.opened_agent')
                    $hermesBotActivePinnedKey.set(aKey)

                    if (botMode) {
                      void openRosterBot(bot, { label: agent.label })
                    } else {
                      startSimplifiedAgentSession(agent)
                    }
                  }}
                  onDragEnd={() => {
                    $hermesBotDraggingKey.set(null)
                    clearDragVisuals()
                  }}
                  onDragLeave={() => {
                    if (tileDropTarget?.key === aKey) {
                      setTileDropTarget(null)
                    }
                  }}
                  onDragOver={event => {
                    if (!hasDraggedBotKey(event.dataTransfer)) {
                      return
                    }

                    event.preventDefault()
                    event.stopPropagation()
                    event.dataTransfer.dropEffect = 'move'
                    setShelfDropActive(true)

                    if (draggingKey === aKey) {
                      setTileDropTarget(null)

                      return
                    }

                    const rect = event.currentTarget.getBoundingClientRect()
                    const side: 'before' | 'after' = event.clientX >= rect.left + rect.width / 2 ? 'after' : 'before'

                    if (tileDropTarget?.key !== aKey || tileDropTarget.side !== side) {
                      setTileDropTarget({ key: aKey, side })
                    }
                  }}
                  onDragStart={event => {
                    writeDraggedBotKey(event.dataTransfer, aKey)
                    $hermesBotDraggingKey.set(aKey)
                  }}
                  onDrop={event => handleDropOnTile(event, aKey, index)}
                  type="button"
                >
                  {unreadCount > 0 && (
                    <span
                      aria-label={`${unreadCount} unread`}
                      className="hb-pinned-bot-unread"
                      data-slot="hb-pinned-bot-unread"
                    >
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                  <AgentOrb
                    className="hb-pinned-bot-avatar"
                    connectionId={agent.connectionId}
                    motion={loading ? 'always' : undefined}
                    profile={agent.profile}
                    showActivityDots
                    size={60}
                  />
                  <span className="hb-pinned-bot-name">{agent.label}</span>
                </button>
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ContextMenuItem
                  onSelect={() => {
                    $hermesBotActivePinnedKey.set(aKey)
                    if (botMode) {
                      void openRosterBot(bot, { label: agent.label })
                    } else {
                      startSimplifiedAgentSession(agent)
                    }
                  }}
                >
                  Open {agent.label}
                </ContextMenuItem>
                <ContextMenuItem onSelect={() => startSimplifiedAgentSession(agent)}>
                  <Plus aria-hidden className="size-3.5" />
                  New Thread
                </ContextMenuItem>
                <ContextMenuItem
                  onSelect={() => {
                    navigate?.(agentPageHref({ connectionId: agent.connectionId, profile: profileKey }))
                  }}
                >
                  <Settings aria-hidden className="size-3.5" />
                  Bot Settings…
                </ContextMenuItem>
                <ContextMenuItem
                  onSelect={() => {
                    selectRoutine(null)
                    navigate?.(CRON_ROUTE)
                  }}
                >
                  <Clock aria-hidden className="size-3.5" />
                  Bot Routines…
                </ContextMenuItem>
                <ContextMenuItem
                  onSelect={() => {
                    void runExportProfileFlow(agent.profile, { connectionId: agent.connectionId })
                  }}
                >
                  <Download aria-hidden className="size-3.5" />
                  Export Bot
                </ContextMenuItem>
                <ContextMenuItem
                  onSelect={() => {
                    const nextPinned = !isBotPinnedInSidebar(agent, bot, meta)
                    if (!nextPinned) {
                      removePinnedBotOrder(aKey)
                    } else {
                      upsertPinnedBotOrder(aKey)
                    }
                    void saveBotMeta(bot, { pinned: nextPinned })
                  }}
                >
                  <Pin aria-hidden className="size-3.5" />
                  Unpin Bot
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem
                  disabled={deleteTargets.length === 0}
                  onSelect={() => requestDeleteBotThreads({ agent, bot, sessions: deleteTargets })}
                >
                  <Trash2 aria-hidden className="size-3.5" />
                  {`Delete All Threads (${deleteTargets.length})…`}
                </ContextMenuItem>
                <ContextMenuItem
                  className="text-destructive focus:text-destructive"
                  disabled={isDefault}
                  onSelect={() => requestDeleteBot({ agent, bot, sessions: deleteTargets })}
                >
                  <Trash2 aria-hidden className="size-3.5" />
                  Delete Bot &amp; Threads…
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          )
        })}
      </div>
    </section>
  )
})
