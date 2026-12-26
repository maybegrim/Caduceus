import { useStore } from '@nanostores/react'
import { useMemo } from 'react'

import {
  $hermesBotActivePinnedKey,
  $hermesBotNewGroupOpen,
  $hermesBotPinnedOrder,
  isBotPinned,
  requestHermesBotNewAgent,
  sortPinnedAgents
} from '@/app/chat/sidebar/portal/hermesbot-sidebar-state'
import { startSimplifiedAgentSession } from '@/app/chat/sidebar/simplified-new-session-model'
import { agentKey } from '@/app/chat/sidebar/use-simplified-agents'
import { SETTINGS_ROUTE } from '@/app/routes'
import { AgentOrb } from '@/components/ui/agent-orb'
import {
  ArrowBarToDown,
  Download,
  Layers3,
  MessageCircle,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  Sun,
  Upload,
  Users
} from '@/lib/icons'
import { $botMeta, $lastRoster } from '@/plugins/hermes-bots/data'
import { openRosterBot } from '@/plugins/hermes-bots/roster-actions'
import { botRosterMeta } from '@/plugins/hermes-bots/routing'
import { hydrateRosterBot } from '@/plugins/hermes-bots/row-helpers'
import type { RosterRow } from '@/plugins/hermes-bots/types'
import { checkCaduceusAppUpdate } from '@/store/caduceus-app-updates'
import { $caduceusChatFollow, toggleAlwaysFollowLatest } from '@/store/caduceus-chat-follow'
import { openCaduceusIntro } from '@/store/caduceus-intro'
import { $focusedAgentOwner } from '@/store/focused-agent'
import {
  $activeGatewayProfile,
  $profiles,
  defaultAgentDisplayName,
  normalizeProfileKey
} from '@/store/profile'
import { $profileDotStateByScope, profileDotSummaryFor } from '@/store/profile-dot-state'
import { runExportProfileFlow, runImportProfileFlow } from '@/store/profile-share'
import { requestAllScrollToBottom } from '@/store/thread-scroll'
import { useTheme } from '@/themes/context'

import type { PaletteGroup, PaletteItem } from './index'

interface ResolvedPaletteBot {
  connectionId: string | null
  key: string
  label: string
  pinned: boolean
  profile: string
  rosterRow: RosterRow
  targetProfile: string
  working: boolean
  active: boolean
}

export function useCaduceusPaletteGroups({
  go,
  search
}: {
  go: (path: string) => () => void
  search: string
}): {
  botsGroup: PaletteGroup | null
  newThreadGroup: PaletteGroup | null
  quickActionsGroup: PaletteGroup
} {
  const roster = useStore($lastRoster)
  const profiles = useStore($profiles)
  const botMetaMap = useStore($botMeta)
  const pinnedOrder = useStore($hermesBotPinnedOrder)
  const dotStatesByScope = useStore($profileDotStateByScope)
  const focusedOwner = useStore($focusedAgentOwner)
  const activeProfile = useStore($activeGatewayProfile)
  const chatFollow = useStore($caduceusChatFollow)
  const { renderedMode, setMode } = useTheme()

  const bots = useMemo<ResolvedPaletteBot[]>(() => {
    const byKey = new Map<string, ResolvedPaletteBot>()
    const activeKey = normalizeProfileKey(focusedOwner?.profile || activeProfile)
    const activeConnectionId = focusedOwner?.connectionId?.trim() || null

    const addBot = (
      profile: string,
      connectionId: string | null,
      targetProfile: string,
      sourceRoster?: RosterRow
    ) => {
      const normalized = normalizeProfileKey(profile)
      const key = agentKey({ connectionId, profile: normalized, targetProfile })

      if (byKey.has(key)) {
        return
      }

      const rosterRow =
        sourceRoster ??
        hydrateRosterBot(
          {
            connectionId: connectionId ?? undefined,
            name: normalized,
            sourceScoped: Boolean(connectionId),
            targetProfile
          },
          roster
        )
      const meta = botRosterMeta(rosterRow, botMetaMap)
      const profileRow = profiles.find(item => normalizeProfileKey(item.name) === normalized)
      const label =
        (meta?.title || '').trim() ||
        (rosterRow.title || '').trim() ||
        (profileRow?.bot_title || '').trim() ||
        (profileRow?.display_name || '').trim() ||
        defaultAgentDisplayName(normalized)
      const pinned = isBotPinned(
        normalized,
        rosterRow as RosterRow & { is_default?: boolean },
        meta
      )
      const dotSummary =
        profileDotSummaryFor(dotStatesByScope, connectionId, normalized) ??
        (!connectionId ? profileDotSummaryFor(dotStatesByScope, null, normalized) : undefined)
      const working = dotSummary?.state === 'working'
      const active = (connectionId ?? null) === activeConnectionId && normalized === activeKey

      byKey.set(key, {
        active,
        connectionId,
        key,
        label,
        pinned,
        profile: normalized,
        rosterRow,
        targetProfile,
        working
      })
    }

    for (const row of roster) {
      addBot(row.name, row.connectionId ?? null, row.targetProfile || row.name, row)
    }

    for (const profileRow of profiles) {
      addBot(profileRow.name, null, profileRow.name)
    }

    const all = Array.from(byKey.values())
    const pinned = sortPinnedAgents(
      all.filter(item => item.pinned),
      pinnedOrder
    )
    const unpinned = all
      .filter(item => !item.pinned)
      .sort((a, b) => a.label.localeCompare(b.label))

    return [...pinned, ...unpinned]
  }, [activeProfile, botMetaMap, dotStatesByScope, focusedOwner, pinnedOrder, profiles, roster])

  const botsGroup = useMemo<PaletteGroup | null>(() => {
    if (bots.length === 0) {
      return null
    }

    const items: PaletteItem[] = bots.map(bot => {
      const detailParts: string[] = []

      if (bot.pinned) {
        detailParts.push('★ Pinned')
      }

      if (bot.working) {
        detailParts.push('Working')
      } else if (bot.active) {
        detailParts.push('Active')
      }

      return {
        detail: detailParts.length > 0 ? detailParts.join(' · ') : undefined,
        detailVariant: bot.working || bot.active ? 'state' : 'muted',
        icon: MessageCircle,
        id: `caduceus-bot-${bot.key}`,
        keywords: [
          'bot',
          'agent',
          'switch',
          bot.profile,
          bot.label,
          ...(bot.pinned ? ['pinned', 'star'] : []),
          ...(bot.working ? ['working', 'busy'] : [])
        ],
        label: bot.label,
        leading: (
          <AgentOrb
            connectionId={bot.connectionId}
            interactive={false}
            profile={bot.profile}
            size={20}
          />
        ),
        run: () => {
          if (bot.pinned) {
            $hermesBotActivePinnedKey.set(bot.key)
          }

          void openRosterBot(bot.rosterRow)
        }
      }
    })

    return {
      heading: 'Bots',
      items
    }
  }, [bots])

  const newThreadGroup = useMemo<PaletteGroup | null>(() => {
    if (!search.trim() || bots.length === 0) {
      return null
    }

    const items: PaletteItem[] = bots.map(bot => ({
      icon: Plus,
      id: `caduceus-new-thread-${bot.key}`,
      keywords: ['new', 'thread', 'chat', 'session', 'start', bot.profile, bot.label],
      label: `New thread with ${bot.label}`,
      leading: (
        <AgentOrb
          connectionId={bot.connectionId}
          interactive={false}
          profile={bot.profile}
          size={20}
        />
      ),
      run: () => {
        if (bot.pinned) {
          $hermesBotActivePinnedKey.set(bot.key)
        }

        startSimplifiedAgentSession({
          connectionId: bot.connectionId,
          profile: bot.profile,
          targetProfile: bot.targetProfile
        })
      }
    }))

    return {
      heading: 'New Thread',
      items
    }
  }, [bots, search])

  const quickActionsGroup = useMemo<PaletteGroup>(() => {
    const isDark = renderedMode === 'dark'

    return {
      heading: 'Caduceus Quick Actions',
      items: [
        {
          icon: Plus,
          id: 'caduceus-action-new-bot',
          keywords: ['create', 'bot', 'agent', 'profile', 'new'],
          label: 'New Bot…',
          run: () => requestHermesBotNewAgent()
        },
        {
          icon: Users,
          id: 'caduceus-action-new-group',
          keywords: ['create', 'group', 'room', 'multi-bot', 'chat', 'team'],
          label: 'New Group Room…',
          run: () => $hermesBotNewGroupOpen.set(true)
        },
        {
          icon: Layers3,
          id: 'caduceus-action-kanban',
          keywords: ['kanban', 'board', 'tasks', 'columns', 'tickets'],
          label: 'Open Kanban Board',
          run: go('/kanban')
        },
        {
          icon: Palette,
          id: 'caduceus-action-customize',
          keywords: ['customize', 'studio', 'wizard', 'intro', 'appearance', 'wallpaper', 'artwork'],
          label: 'Customize Caduceus Studio…',
          run: () => openCaduceusIntro()
        },
        {
          icon: Download,
          id: 'caduceus-action-export-bot',
          keywords: ['export', 'bot', 'profile', 'archive', 'backup', 'share'],
          label: 'Export Active Bot…',
          run: () => {
            const owner = $focusedAgentOwner.get()
            const targetProfile = normalizeProfileKey(owner?.profile || $activeGatewayProfile.get())
            const conn = owner?.connectionId?.trim() || null

            void runExportProfileFlow(targetProfile, conn ? { connectionId: conn } : undefined)
          }
        },
        {
          icon: Upload,
          id: 'caduceus-action-import-bot',
          keywords: ['import', 'bot', 'profile', 'archive', 'restore', 'tar'],
          label: 'Import Bot Archive…',
          run: () => {
            void runImportProfileFlow()
          }
        },
        {
          detail: isDark ? 'Obsidian Dark' : 'Daylight Light',
          detailVariant: 'state',
          icon: isDark ? Sun : Moon,
          id: 'caduceus-action-toggle-theme',
          keywords: ['theme', 'dark', 'light', 'obsidian', 'daylight', 'appearance', 'toggle'],
          label: 'Toggle Obsidian Dark / Daylight Light',
          run: () => setMode(isDark ? 'light' : 'dark')
        },
        {
          detail: chatFollow.alwaysFollowLatest ? 'On' : 'Off',
          detailVariant: 'state',
          icon: ArrowBarToDown,
          id: 'caduceus-action-toggle-always-follow',
          keywords: ['follow', 'scroll', 'bottom', 'latest', 'auto-scroll', 'stick', 'lock', 'messages'],
          label: 'Toggle Always Follow Latest Messages',
          run: () => {
            const next = toggleAlwaysFollowLatest()

            if (next) {
              requestAllScrollToBottom({ force: true })
            }
          }
        },
        {
          icon: ArrowBarToDown,
          id: 'caduceus-action-jump-latest',
          keywords: ['jump', 'scroll', 'bottom', 'latest', 'end', 'recent'],
          label: 'Jump to Latest Message',
          run: () => requestAllScrollToBottom({ force: true })
        },
        {
          icon: RefreshCw,
          id: 'caduceus-action-check-updates',
          keywords: ['update', 'updates', 'caduceus', 'version', 'release', 'check'],
          label: 'Check for Caduceus Updates',
          run: () => {
            void checkCaduceusAppUpdate()
            go(`${SETTINGS_ROUTE}?tab=about`)()
          }
        }
      ]
    }
  }, [chatFollow.alwaysFollowLatest, go, renderedMode, setMode])

  return { botsGroup, newThreadGroup, quickActionsGroup }
}
