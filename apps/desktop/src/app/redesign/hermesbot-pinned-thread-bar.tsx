import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { HermesBotCustomizePopover } from '@/app/chat/sidebar/portal/hermesbot-bot-popover'
import { deleteSingleThread } from '@/app/chat/sidebar/portal/hermesbot-delete-dialog'
import { isBotPinned } from '@/app/chat/sidebar/portal/hermesbot-sidebar-state'
import { startSimplifiedAgentSession } from '@/app/chat/sidebar/simplified-new-session-model'
import { openSession } from '@/app/open-session'
import { $workspaceIsPage, appViewForPath, isOverlayView } from '@/app/routes'
import { AgentOrb } from '@/components/ui/agent-orb'
import { isCanonicalBotChatScope, sessionTabScope } from '@/components/chat-agent-tab'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverAnchor } from '@/components/ui/popover'
import { Tip } from '@/components/ui/tooltip'
import type { SessionInfo } from '@/hermes'
import type { ChatHeaderIdentity } from '@/lib/chat-header-identity'
import { sessionTitle } from '@/lib/chat-runtime'
import { Plus, Star, Trash2 } from '@/lib/icons'
import { coarseElapsed } from '@/lib/time'
import { cn } from '@/lib/utils'
import { $openBotChat } from '@/plugins/hermes-bots/bot-state'
import { CANONICAL_CHAT_TITLE } from '@/plugins/hermes-bots/canonical-chat'
import { $botMeta, $lastRoster } from '@/plugins/hermes-bots/data'
import { botRosterMeta } from '@/plugins/hermes-bots/routing'
import { hydrateRosterBot } from '@/plugins/hermes-bots/row-helpers'
import { $focusedAgentOwner } from '@/store/focused-agent'
import { $pinnedSessionIds, pinSession, unpinSession } from '@/store/layout'
import { $activeGatewayProfile, $profiles, defaultAgentDisplayName, normalizeProfileKey, profileLabel } from '@/store/profile'
import { $sessions, sessionMatchesStoredId, sessionPinId } from '@/store/session'
import { $focusedStoredSessionId } from '@/store/session-focus'
import { $removedSessionIds } from '@/store/session-removal'
import { sessionOwnerRouteFromRow } from '@/store/session-request-router'
import { $botChatScopes, $sessionTiles } from '@/store/session-states'
import { $archivedSessions } from '@/store/sidebar-archive'

import { $widthClass } from './breakpoints'

const MAX_VISIBLE_PINNED_THREADS = 4

export const $topBarBotChipActive = atom<boolean>(false)

let activeTopBarChipCount = 0

function useRegisterTopBarBotChip(active: boolean): void {
  useEffect(() => {
    if (!active) {
      return
    }

    activeTopBarChipCount += 1
    $topBarBotChipActive.set(true)

    return () => {
      activeTopBarChipCount = Math.max(0, activeTopBarChipCount - 1)
      $topBarBotChipActive.set(activeTopBarChipCount > 0)
    }
  }, [active])
}

interface ActiveTopBarBot {
  connectionId: string | null
  identity: ChatHeaderIdentity
  isPinned: boolean
  profile: string
  threads: SessionInfo[]
}

function sessionTimestamp(row: SessionInfo): number {
  return Number(row.last_active ?? row.started_at ?? 0) || 0
}

function compactRelativeAge(row: SessionInfo): string {
  const ts = sessionTimestamp(row)

  if (!ts) {
    return ''
  }

  const ms = ts > 1e12 ? ts : ts * 1000
  const elapsed = coarseElapsed(Date.now() - ms)

  return `${elapsed.value}${String(elapsed.unit).charAt(0)}`
}

export function useActiveTopBarBot(): ActiveTopBarBot {
  const focusedOwner = useStore($focusedAgentOwner)
  const activeProfile = useStore($activeGatewayProfile)
  const profiles = useStore($profiles)
  const roster = useStore($lastRoster)
  const botMetaMap = useStore($botMeta)
  const sessions = useStore($sessions)
  const pinnedSessionIds = useStore($pinnedSessionIds)
  const archived = useStore($archivedSessions)
  const removed = useStore($removedSessionIds)

  const profile = normalizeProfileKey(focusedOwner?.profile || activeProfile || 'default')
  const connectionId = focusedOwner?.connectionId?.trim() || null

  return useMemo(() => {
    const bot = hydrateRosterBot(
      {
        name: profile,
        connectionId: connectionId ?? undefined,
        targetProfile: profile,
        sourceScoped: Boolean(connectionId)
      },
      roster
    )
    const meta = botRosterMeta(bot, botMetaMap)
    const profileRow = profiles.find(p => normalizeProfileKey(p.name) === profile)
    const displayTitle =
      meta?.title?.trim() ||
      (profileRow?.bot_title ?? '').trim() ||
      (profileRow ? profileLabel(profileRow) : defaultAgentDisplayName(profile))

    const isPinned = isBotPinned(profile, bot, meta)
    const pinnedSet = new Set(pinnedSessionIds)
    const archivedIds = new Set(archived.map(row => row.id))

    const threads = isPinned
      ? sessions
          .filter(row => {
            if (row.hidden || row.title === CANONICAL_CHAT_TITLE) {
              return false
            }

            if (removed.has(row.id) || archivedIds.has(row.id)) {
              return false
            }

            if (normalizeProfileKey(row.profile) !== profile) {
              return false
            }

            if (connectionId && connectionId !== 'local' && row.connection_id && row.connection_id !== connectionId) {
              return false
            }

            return true
          })
          .sort((a, b) => {
            const aPinned = pinnedSet.has(sessionPinId(a)) ? 1 : 0
            const bPinned = pinnedSet.has(sessionPinId(b)) ? 1 : 0

            if (aPinned !== bPinned) {
              return bPinned - aPinned
            }

            return sessionTimestamp(b) - sessionTimestamp(a)
          })
      : []

    return {
      connectionId,
      identity: {
        connectionId: connectionId ?? undefined,
        profile,
        title: displayTitle
      },
      isPinned,
      profile,
      threads
    }
  }, [archived, botMetaMap, connectionId, pinnedSessionIds, profile, profiles, removed, roster, sessions])
}

export function usePinnedBotTopBarHasThreads(): boolean {
  const active = useActiveTopBarBot()

  return active.isPinned && active.threads.length > 0
}

export function useActiveSessionIsCanonicalBotChat(): boolean {
  const focusedSessionId = useStore($focusedStoredSessionId)
  const tiles = useStore($sessionTiles)
  const scopes = useStore($botChatScopes)
  const openBotChat = useStore($openBotChat)
  const sessions = useStore($sessions)

  if (!focusedSessionId) {
    return false
  }

  if (isCanonicalBotChatScope(sessionTabScope(focusedSessionId, tiles, scopes))) {
    return true
  }

  if (
    openBotChat &&
    (openBotChat.openedSessionId === focusedSessionId || openBotChat.openedRegistryId === focusedSessionId)
  ) {
    return true
  }

  const row = sessions.find(item => sessionMatchesStoredId(item, focusedSessionId))

  return Boolean(row && row.title === CANONICAL_CHAT_TITLE)
}

export function HermesBotTopBarLeading({
  paneId,
  showInlineNewThread = false
}: {
  paneId: string
  showInlineNewThread?: boolean
}) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const page = useStore($workspaceIsPage)
  const focusedSessionId = useStore($focusedStoredSessionId)
  const pinnedSessionIds = useStore($pinnedSessionIds)
  const compact = useStore($widthClass) === 'compact'
  const [popoverOpen, setPopoverOpen] = useState(false)

  const hidden = isOverlayView(appViewForPath(pathname)) || (paneId === 'workspace' && page)
  useRegisterTopBarBotChip(!hidden)

  const { connectionId, identity, isPinned, profile, threads } = useActiveTopBarBot()

  if (hidden) {
    return null
  }

  const pinnedSet = new Set(pinnedSessionIds)

  const activeThreadIndex = focusedSessionId
    ? threads.findIndex(row => sessionMatchesStoredId(row, focusedSessionId))
    : -1

  let visibleThreads = threads.slice(0, MAX_VISIBLE_PINNED_THREADS)
  let overflowThreads = threads.slice(MAX_VISIBLE_PINNED_THREADS)

  if (activeThreadIndex >= MAX_VISIBLE_PINNED_THREADS) {
    const activeRow = threads[activeThreadIndex]

    if (activeRow) {
      visibleThreads = [...threads.slice(0, MAX_VISIBLE_PINNED_THREADS - 1), activeRow]
      overflowThreads = threads.filter(row => !visibleThreads.some(v => v.id === row.id))
    }
  }

  const handleOpenThread = (row: SessionInfo) => {
    openSession(row.id, navigate, 'in-place', {
      workspaceMode: 'sessions',
      ownerRoute: sessionOwnerRouteFromRow(row)
    })
  }

  const handleNewThread = () => {
    startSimplifiedAgentSession({
      connectionId,
      profile,
      targetProfile: profile
    })
  }

  return (
    <div
      className="flex min-w-0 max-w-full shrink items-center gap-1.5 pl-2 pr-1 [-webkit-app-region:no-drag]"
      data-no-drag=""
      data-slot="hb-top-bar-leading"
    >
      <Popover onOpenChange={setPopoverOpen} open={popoverOpen}>
        <PopoverAnchor className="inline-flex shrink-0 items-center" data-no-drag="">
          <Tip label={`Customize ${identity.title}`} placement="toolbar">
            <button
              aria-expanded={popoverOpen}
              aria-haspopup="dialog"
              className="inline-flex h-7 max-w-44 shrink-0 items-center gap-1.5 rounded border border-transparent px-1.5 text-[0.8125rem] font-semibold text-(--portal-text-primary) transition-colors hover:border-(--portal-stroke-hairline) hover:bg-(--portal-surface-row-hover) [-webkit-app-region:no-drag]"
              data-no-drag=""
              data-slot="hb-top-bot-chip"
              data-testid="hb-top-bot-chip"
              onClick={() => setPopoverOpen(prev => !prev)}
              onPointerDown={event => event.stopPropagation()}
              type="button"
            >
              <AgentOrb connectionId={connectionId} profile={profile} size={20} />
              <span className="truncate">{identity.title}</span>
            </button>
          </Tip>
        </PopoverAnchor>
        {popoverOpen && <HermesBotCustomizePopover identity={identity} onClose={() => setPopoverOpen(false)} />}
      </Popover>

      {!compact && showInlineNewThread && !(isPinned && threads.length > 0) && (
        <Tip label={`New thread with ${identity.title}`} placement="toolbar">
          <button
            aria-label={`New thread with ${identity.title}`}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded text-(--portal-text-tertiary) transition-colors hover:bg-(--portal-surface-row-hover) hover:text-(--portal-text-primary) [-webkit-app-region:no-drag]"
            data-no-drag=""
            data-slot="hb-top-new-thread"
            onClick={handleNewThread}
            onPointerDown={event => event.stopPropagation()}
            type="button"
          >
            <Plus aria-hidden className="size-3.5" />
          </button>
        </Tip>
      )}

      {!compact && isPinned && threads.length > 0 && (
        <>
          <span aria-hidden className="h-4 w-px shrink-0 bg-(--portal-stroke-hairline)" />
          <div
            aria-label={`${identity.title} threads`}
            className="flex min-w-0 items-center gap-1 overflow-hidden [-webkit-app-region:no-drag]"
            data-no-drag=""
            data-slot="hb-pinned-thread-tabs"
            role="tablist"
          >
            {visibleThreads.map(row => {
              const title = sessionTitle(row)
              const active = Boolean(focusedSessionId && sessionMatchesStoredId(row, focusedSessionId))
              const pinId = sessionPinId(row)
              const threadPinned = pinnedSet.has(pinId)

              return (
                <ContextMenu key={row.id}>
                  <Tip label={title} placement="toolbar">
                    <ContextMenuTrigger asChild>
                      <button
                        aria-selected={active}
                        className={cn(
                          'inline-flex h-7 max-w-[10.5rem] min-w-0 shrink items-center gap-1 rounded border px-2 text-xs font-medium transition-colors [-webkit-app-region:no-drag]',
                          active
                            ? 'border-(--portal-stroke-hairline) bg-(--portal-surface-selected) text-(--portal-text-primary)'
                            : 'border-transparent bg-transparent text-(--portal-text-secondary) hover:bg-(--portal-surface-row-hover) hover:text-(--portal-text-primary)'
                        )}
                        data-active={active ? 'true' : undefined}
                        data-no-drag=""
                        data-slot="hb-pinned-thread-tab"
                        onClick={() => handleOpenThread(row)}
                        onPointerDown={event => event.stopPropagation()}
                        role="tab"
                        type="button"
                      >
                        {threadPinned && <Star aria-hidden className="size-3 shrink-0 fill-current text-(--portal-text-tertiary)" />}
                        <span className="truncate">{title}</span>
                      </button>
                    </ContextMenuTrigger>
                  </Tip>
                  <ContextMenuContent className="w-44">
                    <ContextMenuItem onSelect={() => handleOpenThread(row)}>Open Thread</ContextMenuItem>
                    <ContextMenuItem
                      onSelect={() => {
                        if (threadPinned) {
                          unpinSession(pinId)
                        } else {
                          pinSession(pinId)
                        }
                      }}
                    >
                      {threadPinned ? 'Unpin Thread' : 'Pin Thread'}
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      className="text-destructive focus:text-destructive"
                      onSelect={() => void deleteSingleThread(row, { connectionId, profile })}
                    >
                      <Trash2 aria-hidden className="size-3.5" />
                      Delete Thread
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              )
            })}

            {overflowThreads.length > 0 && (
              <DropdownMenu>
                <Tip label={`More ${identity.title} threads`} placement="toolbar">
                  <DropdownMenuTrigger asChild>
                    <button
                      aria-label={`Show ${overflowThreads.length} more threads`}
                      className="inline-flex h-7 shrink-0 items-center justify-center rounded border border-transparent px-1.5 text-xs font-medium tabular-nums text-(--portal-text-tertiary) transition-colors hover:border-(--portal-stroke-hairline) hover:bg-(--portal-surface-row-hover) hover:text-(--portal-text-primary) [-webkit-app-region:no-drag]"
                      data-no-drag=""
                      data-slot="hb-pinned-threads-overflow"
                      onPointerDown={event => event.stopPropagation()}
                      type="button"
                    >
                      +{overflowThreads.length}
                    </button>
                  </DropdownMenuTrigger>
                </Tip>
                <DropdownMenuContent align="start" className="max-h-72 w-64 overflow-y-auto" sideOffset={6}>
                  {overflowThreads.map(row => {
                    const title = sessionTitle(row)
                    const age = compactRelativeAge(row)
                    const threadPinned = pinnedSet.has(sessionPinId(row))

                    return (
                      <DropdownMenuItem className="group/overflow-item" key={row.id} onSelect={() => handleOpenThread(row)}>
                        {threadPinned && <Star aria-hidden className="size-3 shrink-0 fill-current text-(--portal-text-tertiary)" />}
                        <span className="min-w-0 flex-1 truncate">{title}</span>
                        {age && <span className="shrink-0 text-[0.6875rem] tabular-nums text-(--portal-text-tertiary)">{age}</span>}
                        <button
                          aria-label={`Delete ${title}`}
                          className="ml-1 inline-flex size-5 shrink-0 items-center justify-center rounded text-(--portal-text-tertiary) opacity-0 transition-opacity hover:bg-(--portal-surface-row-hover) hover:text-destructive group-hover/overflow-item:opacity-100 focus:opacity-100"
                          onClick={event => {
                            event.preventDefault()
                            event.stopPropagation()
                            void deleteSingleThread(row, { connectionId, profile })
                          }}
                          onPointerDown={event => event.stopPropagation()}
                          type="button"
                        >
                          <Trash2 aria-hidden className="size-3" />
                        </button>
                      </DropdownMenuItem>
                    )
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            <Tip label={`New thread with ${identity.title}`} placement="toolbar">
              <button
                aria-label={`New thread with ${identity.title}`}
                className="inline-flex size-7 shrink-0 items-center justify-center rounded text-(--portal-text-tertiary) transition-colors hover:bg-(--portal-surface-row-hover) hover:text-(--portal-text-primary) [-webkit-app-region:no-drag]"
                data-no-drag=""
                data-slot="hb-pinned-new-thread"
                onClick={handleNewThread}
                onPointerDown={event => event.stopPropagation()}
                type="button"
              >
                <Plus aria-hidden className="size-3.5" />
              </button>
            </Tip>
          </div>
        </>
      )}
    </div>
  )
}
