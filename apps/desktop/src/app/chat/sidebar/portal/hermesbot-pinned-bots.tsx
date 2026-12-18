import { useStore } from '@nanostores/react'

import { AgentOrb } from '@/components/ui/agent-orb'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import type { SessionInfo } from '@/hermes'
import { Pin } from '@/lib/icons'
import { useStoresSelector } from '@/lib/use-session-slice'
import { $openBotChat, $pendingBotOpen } from '@/plugins/hermes-bots/bot-state'
import { CANONICAL_CHAT_TITLE } from '@/plugins/hermes-bots/canonical-chat'
import { $botMeta, $lastRoster, botRosterKey, saveBotMeta } from '@/plugins/hermes-bots/data'
import { openRosterBot } from '@/plugins/hermes-bots/roster-actions'
import { botRosterMeta, botWorkspaceOwnerKey } from '@/plugins/hermes-bots/routing'
import { hydrateRosterBot } from '@/plugins/hermes-bots/row-helpers'
import type { BotMeta, RosterRow } from '@/plugins/hermes-bots/types'
import { recordIaAction } from '@/store/ia-metrics'
import { $focusedStoredSessionId } from '@/store/session-focus'
import { $sessionTiles } from '@/store/session-states'

import { useBotModeLoaded } from '../simplified-bot-chat-row'
import { startSimplifiedAgentSession } from '../simplified-new-session-model'
import { agentKey, type SimplifiedAgent } from '../use-simplified-agents'

import { $hermesBotActivePinnedKey, isBotPinned } from './hermesbot-sidebar-state'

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

export function HermesBotPinnedShelf({ agents, sessionsByAgent }: HermesBotPinnedShelfProps) {
  const roster = useStore($lastRoster)
  const botMetaMap = useStore($botMeta)
  const pending = useStore($pendingBotOpen)
  const botMode = useBotModeLoaded()
  const activePinnedKey = useStore($hermesBotActivePinnedKey)

  const selectedKey = useStoresSelector([$focusedStoredSessionId, $sessionTiles, $openBotChat], () => {
    const focused = $focusedStoredSessionId.get()
    const opened = $openBotChat.get()
    const tiles = $sessionTiles.get()
    const tile = focused ? tiles.find(item => item.storedSessionId === focused) : undefined

    for (const agent of agents) {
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

  if (agents.length === 0) {
    return null
  }

  const activeKey = selectedKey ?? activePinnedKey ?? agentKey(agents[0])

  return (
    <section aria-label="Pinned bots" className="hb-pinned-shelf" data-slot="hb-pinned-bots-shelf">
      <div className="hb-pinned-bots-grid">
        {agents.map(agent => {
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

          return (
            <ContextMenu key={aKey}>
              <ContextMenuTrigger asChild>
                <button
                  aria-busy={loading || undefined}
                  aria-current={isSelected ? 'page' : undefined}
                  className="hb-pinned-bot-tile"
                  data-active={isSelected ? 'true' : undefined}
                  data-slot="hb-pinned-bot-tile"
                  disabled={loading}
                  onClick={() => {
                    recordIaAction('ia.session.opened_agent')
                    $hermesBotActivePinnedKey.set(aKey)

                    if (botMode) {
                      void openRosterBot(bot, { label: agent.label })
                    } else {
                      startSimplifiedAgentSession(agent)
                    }
                  }}
                  type="button"
                >
                  <AgentOrb
                    className="hb-pinned-bot-avatar"
                    connectionId={agent.connectionId}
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
                <ContextMenuItem onSelect={() => startSimplifiedAgentSession(agent)}>New Thread</ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => void saveBotMeta(bot, { pinned: !isBotPinnedInSidebar(agent, bot, meta) })}>
                  <Pin aria-hidden className="size-3.5" />
                  Unpin Bot
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          )
        })}
      </div>
    </section>
  )
}
