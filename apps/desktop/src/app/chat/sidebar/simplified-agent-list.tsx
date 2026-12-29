import { useStore } from '@nanostores/react'
import { lazy, memo, type ReactNode, type RefObject, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import type { AgentSettingsOwner } from '@/app/agent-settings/data'
import { SETTINGS_ROUTE } from '@/app/routes'
import { useStableNavigate } from '@/app/stable-navigate'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tip } from '@/components/ui/tooltip'
import type { SessionInfo } from '@/hermes'
import { useI18n } from '@/i18n'
import { ChevronDown, Download, Pin, Plus, Trash2 } from '@/lib/icons'
import { $botMeta, $lastRoster, saveBotMeta } from '@/plugins/hermes-bots/data'
import { openRosterBot } from '@/plugins/hermes-bots/roster-actions'
import { botRosterMeta } from '@/plugins/hermes-bots/routing'
import { hydrateRosterBot } from '@/plugins/hermes-bots/row-helpers'
import { $hiddenSidebarAgents, $sidebarAgentScroll } from '@/store/agent-sidebar-preferences'
import { $connectionsRegistry } from '@/store/connection-registry-state'
import { $activeConnectionId, selectConnection } from '@/store/connections'
import { $fleetRoster } from '@/store/fleet-roster'
import { recordIaAction } from '@/store/ia-metrics'
import { machineReachable, machineRowFactsNow } from '@/store/machine-status'
import { notify, notifyError } from '@/store/notifications'
import { machineOrderKey } from '@/store/portal-agent-order'
import { $activeGatewayProfile, $profiles, ensureGatewayProfile } from '@/store/profile'
import { runExportProfileFlow } from '@/store/profile-share'
import { $gatewayState } from '@/store/session'
import { setSettingsScope } from '@/store/settings-scope'

import type { NewSessionSplitHandler } from '../new-session-drag'

import { useAgentSections } from './agent-sections'
import { SimplifiedBotChatRow, useBotModeLoaded } from './simplified-bot-chat-row'
import { startSimplifiedAgentSession } from './simplified-new-session-model'
import { collectBotDeleteTargets, requestDeleteBot, requestDeleteBotThreads } from './portal/hermesbot-delete-dialog'
import { isBotPinnedInSidebar } from './portal/hermesbot-pinned-bots'
import {
  $hermesBotActivePinnedKey,
  $hermesBotDraggingKey,
  $hermesBotNewAgentRequested,
  hasDraggedBotKey,
  readDraggedBotKey,
  removePinnedBotOrder,
  resolveDraggedBot,
  upsertPinnedBotOrder,
  writeDraggedBotKey
} from './portal/hermesbot-sidebar-state'
import { type NewAgentOffer, useNewAgentOffers } from './portal/new-agent-offers'
import { agentMatches, PortalAgentGroups } from './portal/portal-agent-groups'
import { PortalSectionHeader } from './portal/portal-section-header'
import { useFleetRoster } from './use-fleet-roster'
import { agentKey, agentRowKey, type SimplifiedAgent, type useSimplifiedAgents } from './use-simplified-agents'
import { RevealRowContext } from './windowed-rows'

// Loaded when first opened: the dialog belongs to the Agents page's chunk.
const NewAgentDialog = lazy(() => import('@/app/agent-settings/new-agent-dialog'))

interface SimplifiedAgentListProps {
  query: string
  filtering?: boolean
  hideMessaging?: boolean
  revealSession?: { key: string } | null
  agents: ReturnType<typeof useSimplifiedAgents>
  allSessions: SessionInfo[]
  expanded: Record<string, boolean>
  /** Chats shown in Pinned, omitted from resting agent lists so all-pinned agents show no dead fold. */
  pinnedKeys?: ReadonlySet<string>
  /** The header's own action, ahead of New agent: New group chat while an empty Group chats stands
   *  down (HADESK-132). */
  headerAction?: ReactNode
  onToggle: (id: string, open: boolean) => void
  onResumeSession: (id: string, row?: SessionInfo) => void
  /** Create a new chat as its own tab when main already holds one (HADESK-437). */
  onNewSessionSplit?: NewSessionSplitHandler
  renderSessions: (sessions: SessionInfo[], agent: SimplifiedAgent) => ReactNode
  hasMore?: (agent: SimplifiedAgent) => boolean
}

function useOpenAgent(owner: string | null) {
  const { t } = useI18n()
  const navigate = useStableNavigate()
  const registry = useStore($connectionsRegistry)
  const activeConnection = useStore($activeConnectionId)
  const [pending, setPending] = useState<string | null>(null)

  async function openAgent(agent: SimplifiedAgent) {
    const state =
      agent.connectionId === (activeConnection ?? owner)
        ? $gatewayState.get()
        : machineReachable(agent.connectionId, $fleetRoster.get(), machineRowFactsNow(agent.connectionId))

    if (state === 'closed' || state === 'error' || state === false) {
      recordIaAction('ia.gateway.offline_agent')
    }

    const profile = agent.targetProfile || agent.profile
    setPending(agent.id)

    try {
      if (agent.connectionId && registry?.connections.some(connection => connection.id === agent.connectionId)) {
        await selectConnection(agent.connectionId, { profile })

        if ($activeConnectionId.get() !== agent.connectionId || $activeGatewayProfile.get() !== profile) {
          return
        }
      } else {
        if (agent.connectionId !== owner) {
          throw new Error(t.profiles.fleet.gatewayUnreachable(agent.gateway))
        }

        await ensureGatewayProfile(profile)
      }

      setSettingsScope(profile)
      const params = new URLSearchParams({ agentProfile: profile })

      if (agent.connectionId) {
        params.set('connection', agent.connectionId)
      }

      navigate(`${SETTINGS_ROUTE}?${params}`)
    } catch (error) {
      notifyError(error, t.errors.genericFailure)
    } finally {
      setPending(null)
    }
  }

  return { openAgent, pending }
}

function useAgentScroll({ agents, allSessions, revealSession }: SimplifiedAgentListProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const initialScroll = useRef($sidebarAgentScroll.get())
  const restored = useRef(false)

  useLayoutEffect(() => {
    const scroller = scrollRef.current

    if (!scroller || restored.current) {
      return
    }

    scroller.scrollTop = initialScroll.current
    // Roster/session loading can temporarily make the list shorter than its saved position.
    restored.current = scroller.scrollHeight - scroller.clientHeight >= initialScroll.current
  }, [agents.agents.length, allSessions.length])

  useLayoutEffect(() => {
    const scroller = scrollRef.current

    if (!revealSession || !scroller) {
      return
    }

    const row = [...scroller.querySelectorAll<HTMLElement>('[data-session-key]')].find(
      element => element.dataset.sessionKey === revealSession.key
    )

    if (!row) {
      return
    }

    restored.current = true
    const viewport = scroller.getBoundingClientRect()
    const bounds = row.getBoundingClientRect()

    const inset = Math.min(
      parseFloat(getComputedStyle(document.documentElement).fontSize) * 2.5 || 40,
      scroller.clientHeight / 4
    )

    const top = viewport.top + inset
    const bottom = viewport.top + scroller.clientHeight - inset
    const delta = bounds.top < top ? bounds.top - top : bounds.bottom > bottom ? bounds.bottom - bottom : 0

    if (delta) {
      scroller.scrollTop += delta
    }
  }, [revealSession])

  useLayoutEffect(() => {
    const scroller = scrollRef.current

    if (!scroller) {
      return
    }

    let timer: number | undefined
    let pending: number | null = null

    const flush = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer)
        timer = undefined
      }
      if (pending !== null && restored.current) {
        $sidebarAgentScroll.set(pending)
        pending = null
      }
    }

    const save = () => {
      if (!restored.current) {
        return
      }
      pending = scroller.scrollTop
      if (timer !== undefined) {
        window.clearTimeout(timer)
      }
      timer = window.setTimeout(flush, 200)
    }

    const takeControl = () => {
      restored.current = true
    }
    scroller.addEventListener('scroll', save, { passive: true })
    scroller.addEventListener('wheel', takeControl, { passive: true })
    scroller.addEventListener('touchstart', takeControl, { passive: true })
    scroller.addEventListener('keydown', takeControl)

    return () => {
      if (restored.current && pending === null && scroller.scrollTop !== $sidebarAgentScroll.get()) {
        pending = scroller.scrollTop
      }
      flush()
      scroller.removeEventListener('scroll', save)
      scroller.removeEventListener('wheel', takeControl)
      scroller.removeEventListener('touchstart', takeControl)
      scroller.removeEventListener('keydown', takeControl)
    }
  }, [])

  return scrollRef
}

interface NewAgentFallbackProps {
  offers: NewAgentOffer[]
  onPick: (owner: AgentSettingsOwner) => void
}

/** New agent in the Agents header: straight to the only machine, or a pick among several. */
function NewAgentFallback({ offers, onPick }: NewAgentFallbackProps) {
  const { t } = useI18n()
  const [only] = offers

  const button = (label: string, onClick?: () => void, waiting?: string) => (
    <Button
      aria-disabled={waiting ? true : undefined}
      aria-label={label}
      className="portal-section-action"
      onClick={onClick}
      size="icon-xs"
      variant="ghost"
    >
      <Plus aria-hidden />
    </Button>
  )

  if (offers.length === 1) {
    return (
      <Tip label={only.tip}>{button(only.tip, only.owner && (() => onPick(only.owner)), only.waiting)}</Tip>
    )
  }

  return (
    <DropdownMenu>
      <Tip label={t.profiles.newProfile}>
        <DropdownMenuTrigger asChild>{button(t.profiles.newProfile)}</DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end">
        {offers.map(machine => (
          <DropdownMenuItem
            disabled={!machine.owner}
            key={machine.connectionId ?? ''}
            onSelect={() => machine.owner && onPick(machine.owner)}
          >
            {machine.label}
            {machine.waiting && <span className="ml-auto pl-4 text-muted-foreground">{machine.waiting}</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const HermesBotUnpinnedList = memo(function HermesBotUnpinnedList({
  agents,
  expanded,
  hidden,
  onToggle,
  query,
  renderSessions,
  scrollRef
}: {
  agents: ReturnType<typeof useSimplifiedAgents>
  expanded: Record<string, boolean>
  hidden: readonly string[]
  onToggle: (id: string, open: boolean) => void
  query: string
  renderSessions: (sessions: SessionInfo[], agent: SimplifiedAgent) => ReactNode
  scrollRef: RefObject<HTMLDivElement | null>
}) {
  const sectionsOf = useAgentSections()
  const roster = useStore($lastRoster)
  const profiles = useStore($profiles)
  const botMetaMap = useStore($botMeta)
  const botMode = useBotModeLoaded()
  const draggingKey = useStore($hermesBotDraggingKey)
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({})
  const [dropUnpinActive, setDropUnpinActive] = useState(false)
  const hiddenSet = useMemo(() => new Set(hidden), [hidden])
  const visibleAgents = useMemo(
    () =>
      agents.agents.filter(
        agent => !hiddenSet.has(agentKey(agent)) && (!query || agentMatches(agents, agent, query))
      ),
    [agents, hiddenSet, query]
  )
  const visibleKeySet = useMemo(() => new Set(visibleAgents.map(agent => agentKey(agent))), [visibleAgents])

  const isDraggedBotPinned = (key: string | null): boolean => {
    if (!key || visibleKeySet.has(key)) {
      return false
    }

    const resolved = resolveDraggedBot(key, roster, profiles, botMetaMap)

    if (!resolved) {
      return false
    }

    const meta = botRosterMeta(resolved.bot, botMetaMap)

    return isBotPinnedInSidebar({ profile: resolved.bot.name }, resolved.bot, meta)
  }

  const renderBotBlock = (agent: SimplifiedAgent) => {
    const aKey = agentKey(agent)
    const sessions = agents.sessionsByAgent.get(aKey) ?? []
    const isOpen = query ? true : (expanded[aKey] ?? true)
    const hasThreads = sessions.length > 0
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
    const isDefault = agent.profile === 'default' || Boolean((bot as { is_default?: boolean }).is_default)
    const isDragging = draggingKey === aKey
    const deleteTargets = collectBotDeleteTargets(bot, sessions, agent.targetProfile || agent.profile, agent.connectionId)

    return (
      <div className="hb-bot-block" data-slot="agent-group" key={agentRowKey(agent)}>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              className="hb-bot-heading"
              data-dragging={isDragging ? 'true' : undefined}
              data-slot="agent-heading"
              draggable
              onDragEnd={() => {
                $hermesBotDraggingKey.set(null)
                setDropUnpinActive(false)
              }}
              onDragStart={event => {
                writeDraggedBotKey(event.dataTransfer, aKey)
                $hermesBotDraggingKey.set(aKey)
              }}
            >
              <SimplifiedBotChatRow agent={agent} />
              <Tip label={`New thread with ${agent.label}`}>
                <Button
                  aria-label={`New thread with ${agent.label}`}
                  className="portal-agent-new"
                  onClick={event => {
                    event.stopPropagation()
                    $hermesBotActivePinnedKey.set(null)
                    startSimplifiedAgentSession(agent)
                  }}
                  onPointerDown={event => event.stopPropagation()}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <Plus aria-hidden />
                </Button>
              </Tip>
              {hasThreads && (
                <Button
                  aria-expanded={isOpen}
                  aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${agent.label}`}
                  className="hb-bot-chevron"
                  data-open={isOpen ? 'true' : 'false'}
                  disabled={Boolean(query)}
                  onClick={event => {
                    event.stopPropagation()
                    onToggle(aKey, isOpen)
                  }}
                  onPointerDown={event => event.stopPropagation()}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <ChevronDown aria-hidden className="hb-bot-chevron-icon" />
                </Button>
              )}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem
              onSelect={() => {
                $hermesBotActivePinnedKey.set(null)

                if (botMode) {
                  void openRosterBot(bot, { label: agent.label })
                } else {
                  startSimplifiedAgentSession(agent)
                }
              }}
            >
              Open {agent.label}
            </ContextMenuItem>
            <ContextMenuItem
              onSelect={() => {
                $hermesBotActivePinnedKey.set(null)
                startSimplifiedAgentSession(agent)
              }}
            >
              <Plus aria-hidden className="size-3.5" />
              New Thread
            </ContextMenuItem>
            <ContextMenuItem
              onSelect={() => {
                upsertPinnedBotOrder(aKey)
                void saveBotMeta(bot, { pinned: true })
              }}
            >
              <Pin aria-hidden className="size-3.5" />
              Pin to Top
            </ContextMenuItem>
            <ContextMenuItem
              onSelect={() => {
                void runExportProfileFlow(agent.profile, { connectionId: agent.connectionId })
              }}
            >
              <Download aria-hidden className="size-3.5" />
              Export Bot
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
        {hasThreads && (
          <div
            className="hb-threads-collapse"
            data-open={isOpen ? 'true' : 'false'}
            inert={isOpen ? undefined : true}
          >
            <div className="hb-threads-collapse-inner">{renderSessions(sessions, agent)}</div>
          </div>
        )}
      </div>
    )
  }

  const blocks = sectionsOf ? sectionsOf(visibleAgents) : null

  return (
    <div
      className="portal-section-scroll hb-unpinned-scroll hb-unpinned-bots"
      data-drop-unpin={dropUnpinActive ? 'true' : undefined}
      data-slot="hb-unpinned-bots"
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDropUnpinActive(false)
        }
      }}
      onDragOver={event => {
        if (!hasDraggedBotKey(event.dataTransfer)) {
          return
        }

        const key = readDraggedBotKey(event.dataTransfer)

        if (!isDraggedBotPinned(key)) {
          return
        }

        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setDropUnpinActive(true)
      }}
      onDrop={event => {
        const key = readDraggedBotKey(event.dataTransfer)
        setDropUnpinActive(false)
        $hermesBotDraggingKey.set(null)

        if (!key || !isDraggedBotPinned(key)) {
          return
        }

        event.preventDefault()
        event.stopPropagation()
        const resolved = resolveDraggedBot(key, roster, profiles, botMetaMap)

        if (!resolved) {
          return
        }

        removePinnedBotOrder(key)
        void saveBotMeta(resolved.bot, { pinned: false })
        notify({ kind: 'success', message: `Unpinned ${resolved.label}`, title: 'Bot unpinned' })
      }}
      ref={scrollRef}
    >
      {blocks ? (
        blocks.map(block => {
          if (block.rows.length === 0) {
            return null
          }

          if (!block.id) {
            return (
              <div className="hb-bot-list-flat" key={block.key}>
                {block.rows.map(renderBotBlock)}
              </div>
            )
          }

          const folderOpen = !collapsedFolders[block.key]

          return (
            <div className="portal-agent-section" key={block.key}>
              <PortalSectionHeader
                folder
                label={block.name}
                onToggle={() =>
                  setCollapsedFolders(current => ({ ...current, [block.key]: !current[block.key] }))
                }
                open={folderOpen}
              />
              <div
                className="hb-threads-collapse"
                data-open={folderOpen ? 'true' : 'false'}
                inert={folderOpen ? undefined : true}
              >
                <div className="hb-threads-collapse-inner">{block.rows.map(renderBotBlock)}</div>
              </div>
            </div>
          )
        })
      ) : (
        <div className="hb-bot-list-flat">{visibleAgents.map(renderBotBlock)}</div>
      )}
    </div>
  )
})

export const SimplifiedAgentList = memo(function SimplifiedAgentList(props: SimplifiedAgentListProps) {
  const { t } = useI18n()
  const { openAgent, pending } = useOpenAgent(props.agents.owner)
  const scroll = useAgentScroll(props)
  const hidden = useStore($hiddenSidebarAgents)
  // The New agent dialog's owner: an agent of the machine whose "+" opened it.
  const [creating, setCreating] = useState<AgentSettingsOwner | null>(null)
  useFleetRoster(true)

  const offers = useNewAgentOffers(props.agents)
  const newAgentRequest = useStore($hermesBotNewAgentRequested)
  const lastHandledRequest = useRef(newAgentRequest)

  useEffect(() => {
    if (newAgentRequest === lastHandledRequest.current) {
      return
    }

    lastHandledRequest.current = newAgentRequest
    const firstOwner = offers.find(offer => offer.owner)?.owner

    if (firstOwner) {
      setCreating(firstOwner)
    }
  }, [newAgentRequest, offers])
  const query = props.query.trim()
  // The badge counts what the section lists: hidden agents live in their own row below it.
  const listed = props.agents.agents.filter(agent => !hidden.includes(agentKey(agent))).length
  // Each machine's row offers New agent; the header stands in while no machine row is on screen.
  // An empty or fully hidden list still needs that entry, or hiding would strand the user. A saved
  // machine the roster lists no agent for still has a row of its own.
  const emptyMachine =
    !query &&
    offers.some(
      offer =>
        !props.agents.agents.some(
          agent => machineOrderKey(agent.connectionId) === machineOrderKey(offer.connectionId)
        )
    )
  // A status/archive filter keeps each non-hidden agent's machine row (with its empty-filter hint),
  // so only a search needs a match to draw one.
  const rowsShown =
    emptyMachine || (query ? props.agents.agents.some(agent => agentMatches(props.agents, agent, query)) : listed > 0)

  const singleMachine = offers.length <= 1

  return (
    <section
      aria-label="Bots"
      className="portal-section"
      data-session-unpin-drop=""
      data-single-machine={singleMachine ? 'true' : undefined}
      data-slot="agent-section"
    >
      <PortalSectionHeader
        action={
          <>
            {props.headerAction}
            {!rowsShown && offers.length > 0 && <NewAgentFallback offers={offers} onPick={setCreating} />}
          </>
        }
        count={listed}
        label="Bots"
      />
      <div className="portal-section-body">
        <RevealRowContext.Provider value={props.revealSession ?? null}>
          {singleMachine ? (
            <HermesBotUnpinnedList
              agents={props.agents}
              expanded={props.expanded}
              hidden={hidden}
              onToggle={props.onToggle}
              query={query}
              renderSessions={props.renderSessions}
              scrollRef={scroll}
            />
          ) : (
            <PortalAgentGroups
              {...props}
              newAgent={offers}
              onNewAgent={setCreating}
              onOpenAgent={agent => void openAgent(agent)}
              pending={pending}
              scrollRef={scroll}
            />
          )}
        </RevealRowContext.Provider>
      </div>
      {creating && (
        <Suspense fallback={null}>
          <NewAgentDialog onClose={() => setCreating(null)} owner={creating} />
        </Suspense>
      )}
    </section>
  )
})
