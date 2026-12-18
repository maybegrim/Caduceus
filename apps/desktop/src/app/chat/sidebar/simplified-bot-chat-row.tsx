import { useStore } from '@nanostores/react'
import { type ReactNode, useId } from 'react'

import { AgentOrb } from '@/components/ui/agent-orb'
import { Codicon } from '@/components/ui/codicon'
import { RowButton } from '@/components/ui/row-button'
import { OverflowTip, Tip } from '@/components/ui/tooltip'
import { $pluginRecords } from '@/contrib/plugins-store'
import { Pin } from '@/lib/icons'
import { useStoreSelector, useStoresSelector } from '@/lib/use-session-slice'
import { $openBotChat, $pendingBotOpen } from '@/plugins/hermes-bots/bot-state'
import { CANONICAL_CHAT_TITLE } from '@/plugins/hermes-bots/canonical-chat'
import { $botMeta, $lastRoster, botRosterKey, saveBotMeta } from '@/plugins/hermes-bots/data'
import { openRosterBot } from '@/plugins/hermes-bots/roster-actions'
import { botRosterMeta, botWorkspaceOwnerKey } from '@/plugins/hermes-bots/routing'
import { hydrateRosterBot } from '@/plugins/hermes-bots/row-helpers'
import { ID as BOT_MODE_ID } from '@/plugins/hermes-bots/shared'
import { recordIaAction } from '@/store/ia-metrics'
import { $focusedStoredSessionId } from '@/store/session-focus'
import { $sessionTiles } from '@/store/session-states'

import { isBotPinnedInSidebar } from './portal/hermesbot-pinned-bots'
import { startSimplifiedAgentSession } from './simplified-new-session-model'
import type { SimplifiedAgent } from './use-simplified-agents'

export function useBotModeLoaded(): boolean {
  return useStoreSelector($pluginRecords, records => records[BOT_MODE_ID]?.status === 'loaded')
}

function botChatAriaProps(ariaLabel: string | undefined, nameId: string, subtitleId: string, hasSubtitle: boolean) {
  if (ariaLabel) {
    return { 'aria-label': ariaLabel }
  }

  return {
    'aria-describedby': hasSubtitle ? subtitleId : undefined,
    'aria-labelledby': nameId
  }
}

function condensedSubtitle(count: string | undefined, fallbackSummary: ReactNode): ReactNode {
  if (count !== undefined) {
    return (
      <>
        <span aria-hidden>{count}</span>
        {fallbackSummary && <span className="sr-only">{fallbackSummary}</span>}
      </>
    )
  }

  return undefined
}

interface SimplifiedBotChatRowProps {
  agent: SimplifiedAgent
  appearance?: 'card' | 'hidden'
  ariaLabel?: string
  summary?: ReactNode
  fallbackSummary?: ReactNode
  count?: string
  onOpen?: () => void
}

export function SimplifiedBotChatRow({
  agent,
  appearance = 'card',
  ariaLabel,
  summary,
  fallbackSummary,
  count,
  onOpen
}: SimplifiedBotChatRowProps) {
  const pending = useStore($pendingBotOpen)
  const roster = useStore($lastRoster)
  const botMetaMap = useStore($botMeta)
  const botMode = useBotModeLoaded()
  const nameId = useId()
  const subtitleId = useId()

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

  const key = botRosterKey(bot)
  const meta = botRosterMeta(bot, botMetaMap)
  const pinned = isBotPinnedInSidebar(agent, bot, meta)
  const subtitle = summary || condensedSubtitle(count, fallbackSummary)
  const loading = pending?.key === key

  const selected = useStoresSelector([$focusedStoredSessionId, $sessionTiles, $openBotChat], () => {
    const focused = $focusedStoredSessionId.get()
    const opened = $openBotChat.get()
    const tile = $sessionTiles.get().find(item => item.storedSessionId === focused)

    return (
      Boolean(focused) &&
      ((tile?.workspaceMode === 'bots' &&
        tile.workspaceOwnerKey === botWorkspaceOwnerKey(bot) &&
        tile.workspaceTabTitle === CANONICAL_CHAT_TITLE) ||
        (opened?.key === key && (opened.openedSessionId === focused || opened.openedRegistryId === focused)))
    )
  })

  return (
    <div className="hb-bot-row-wrap">
      <Tip label={appearance === 'hidden' ? `${agent.label} · ${agent.gateway}` : undefined}>
        <RowButton
          {...botChatAriaProps(ariaLabel, nameId, subtitleId, Boolean(subtitle))}
          aria-busy={loading || undefined}
          aria-current={selected ? 'page' : undefined}
          className="portal-agent-chat"
          data-appearance={appearance}
          disabled={loading}
          onClick={() => {
            recordIaAction('ia.session.opened_agent')

            if (onOpen) {
              onOpen()
            } else if (botMode) {
              void openRosterBot(bot, { label: agent.label })
            } else {
              startSimplifiedAgentSession(agent)
            }
          }}
        >
          {appearance !== 'hidden' &&
            (loading ? (
              <span className="portal-agent-avatar">
                <Codicon className="animate-spin" name="loading" />
              </span>
            ) : (
              <AgentOrb
                className="portal-agent-avatar"
                connectionId={agent.connectionId}
                profile={agent.profile}
                showActivityDots
                size={46}
              />
            ))}
          <span className="portal-agent-text">
            <OverflowTip label={appearance === 'hidden' ? undefined : agent.label}>
              <span className="portal-agent-name" id={nameId}>
                {agent.label}
              </span>
            </OverflowTip>
            {subtitle && (
              <span className="portal-agent-subtitle" id={subtitleId}>
                {subtitle}
              </span>
            )}
          </span>
        </RowButton>
      </Tip>
      {appearance === 'card' && botMode && (
        <Tip label={pinned ? 'Unpin bot' : 'Pin bot'}>
          <button
            aria-label={pinned ? `Unpin ${agent.label}` : `Pin ${agent.label}`}
            className="hb-bot-pin-btn"
            data-pinned={pinned ? 'true' : undefined}
            onClick={event => {
              event.stopPropagation()
              void saveBotMeta(bot, { pinned: !pinned })
            }}
            onPointerDown={event => event.stopPropagation()}
            type="button"
          >
            <Pin aria-hidden className="size-3.5" />
          </button>
        </Tip>
      )}
    </div>
  )
}
