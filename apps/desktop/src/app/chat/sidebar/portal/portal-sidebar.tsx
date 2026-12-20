import './portal-sidebar.css'
import './portal-sidebar-indicators.css'

import { useStore } from '@nanostores/react'
import {
  type ComponentProps,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'

import { Sidebar, SidebarContent } from '@/components/ui/sidebar'
import type { SessionInfo } from '@/hermes'
import { useI18n } from '@/i18n'
import { forkParentId } from '@/lib/session-branch-tree'
import { useStoreSelector } from '@/lib/use-session-slice'
import {
  $portalAgentChatOrder,
  agentSidebarKey,
  type AgentSidebarOwner,
  setAgentChatOrder
} from '@/store/agent-sidebar-preferences'
import { $activeConnectionId } from '@/store/connections'
import { $focusedAgentOwner } from '@/store/focused-agent'
import { $portalDensity } from '@/store/portal-density'
import {
  $pendingPortalProjectForNewChat,
  $portalAgentProjects,
  $portalLocalProjectSessions,
  $portalOptimisticSessionProject,
  $portalProjectBackendSupport,
  $portalProjectExpanded,
  $portalProjectSessions,
  activePortalProjects,
  agentPortalProjectsFor,
  backendProjectOwnerMapForAgent,
  claimPendingPortalProjectSession,
  clearPendingPortalProjectNewChat,
  markPendingPortalProjectLeftArmed,
  mergePortalProjectView,
  ownerSupportsProjectMembership,
  pendingProjectClaimCandidate,
  portalOptimisticKey,
  resolvePortalProjectForSession
} from '@/store/portal-projects'
import { portalProjectSessionsEntry } from '@/store/portal-projects-local'
import { $activeGatewayProfile, $newChatProfile } from '@/store/profile'
import { refreshProjectTree, scanAndRecordRepos } from '@/store/projects'
import { $gatewayState, $selectedStoredSessionId, knownSessionOwner } from '@/store/session'
import { $removedSessionIds } from '@/store/session-removal'
import { $archivedSessions } from '@/store/sidebar-archive'
import { $sidebarSnapshotRefreshing } from '@/store/sidebar-snapshot'

import { FocusedSessionList } from '../focused-session-list'
import type { ChatSidebar } from '../index'
import { ProjectDialog } from '../project-dialog'
import { WorktreeDialog } from '../projects/worktree-dialog'
import { moveRowFocus } from '../row-focus'
import { SidebarLoadErrorState, SidebarSessionSkeletons, SidebarStorageCorruptNotice } from '../section-states'
import { SimplifiedAgentList } from '../simplified-agent-list'
import { useBotModeLoaded } from '../simplified-bot-chat-row'
import { SimplifiedNewSession } from '../simplified-new-session'
import { startSimplifiedAgentSession } from '../simplified-new-session-model'
import { sessionRowKey } from '../simplified-session-identity'
import type { SessionListCap } from '../simplified-session-list'
import { useAgentSidebar } from '../use-agent-sidebar'
import { useSidebarMessagingViewMetric } from '../use-sidebar-messaging'
import { agentKey, agentOwner, type SimplifiedAgent } from '../use-simplified-agents'

import { CreateGroupChatDialog } from '@/plugins/hermes-bots/create-dialog'
import { $botMeta, $lastRoster } from '@/plugins/hermes-bots/data'
import { openGroupChat } from '@/plugins/hermes-bots/group-chat-view'
import { botRosterMeta } from '@/plugins/hermes-bots/routing'
import { hydrateRosterBot } from '@/plugins/hermes-bots/row-helpers'
import { $profileDotStateByScope, profileDotScopeKey } from '@/store/profile-dot-state'
import { $unreadFinishedSessionIds } from '@/store/session'
import { $unreadFinishedMarkers } from '@/store/session-unread'

import { HermesBotDeleteDialog } from './hermesbot-delete-dialog'
import { HermesBotNewFolderDialog } from './hermesbot-new-folder-dialog'
import { HermesBotPinnedShelf, isBotPinnedInSidebar } from './hermesbot-pinned-bots'
import { $hermesBotNewGroupOpen, $hermesBotSidebarTab } from './hermesbot-sidebar-state'
import { AGENT_CHAT_CAP, AGENT_CHAT_STEP, computeAgentChatLimits, computeShowMoreStep } from './agent-chat-cap'
import { arrangeAgentChats, orderProjectPage } from './agent-chat-order'
import { bucketAgentSessions } from './agent-session-buckets'
import { PortalAgentProjects } from './portal-agent-projects'
import { PortalBotAgentDialogs } from './portal-bot-agent-items'
import { countPortalTopLevelClusters } from './portal-branch-groups'
import { PortalCreateProjectDialog } from './portal-create-project-dialog'
import { PortalActiveFilterBar } from './portal-filter-menu'
import {
  type GroupChatMatches,
  PortalGroupChats,
  PortalNewGroupChatAction,
  useGroupChatMatches
} from './portal-group-chats'
import { filterPortalSessions, sortPortalSessions } from './portal-session-filter'
import { PortalSidebarHead, usePortalSidebarSearch } from './portal-sidebar-head'
import { PortalSidebarLiveRegion } from './portal-sidebar-live-region'
import { PortalSubagentPopoverHost } from './portal-subagent-popover'
import { HermesBotRunningRoutinesTray } from './hermesbot-running-routines-tray'
import { UsageStatsCard } from './usage-stats-card'
import { useSyncPortalBackendProjects } from './use-sync-portal-backend-projects'

/** The owner pair an agent card filters its machine's sessions by: connection and served profile. */
function ownerBucketKey(connectionId: string | null | undefined, profile: string | null | undefined): string {
  return JSON.stringify([connectionId ?? null, profile || 'default'])
}

/** Shared empty list: a machine with no chats keeps one reference across renders. */
const NO_SESSION_IDS: readonly string[] = []

interface PortalSidebarListStatesProps {
  empty: boolean
  error: boolean
  filtering?: boolean
  onRetry: () => void
  pendingSearch: boolean
  showSkeletons: boolean
}

/** What sits under the sections: skeletons while loading, the no-sessions note and errors. Paging
 *  is not here: it sits inside the expanded agent whose chats it loads (HADESK-268). */
function PortalSidebarListStates(props: PortalSidebarListStatesProps) {
  const { t } = useI18n()

  return (
    <>
      {props.showSkeletons && <SidebarSessionSkeletons />}
      {props.pendingSearch && (
        <p className="sr-only" role="status">
          {t.common.loading}
        </p>
      )}
      {props.empty && (
        <p className="portal-sidebar-empty">{props.filtering ? t.sidebar.noFilterMatches : t.sidebar.noSessions}</p>
      )}
      {props.error && <SidebarLoadErrorState onRetry={props.onRetry} />}
    </>
  )
}

/** An expanded agent's own paging (HADESK-268), offered only while its profile has older chats on
 *  the backend. Paging in also reveals a step of them, so they land in view instead of folding
 *  behind Show more again. */
function agentLoadMore(params: {
  baseLimit: number
  hasMore: boolean
  key: string
  loaded: number
  loading: boolean
  loadMore: () => Promise<void>
  setExtraChats: Dispatch<SetStateAction<Record<string, number>>>
}): SessionListCap['loadMore'] {
  if (!params.hasMore) {
    return undefined
  }

  return {
    loading: params.loading,
    onLoad: () => {
      params.setExtraChats(current => ({
        ...current,
        [params.key]: Math.max(current[params.key] ?? 0, params.loaded - params.baseLimit) + AGENT_CHAT_STEP
      }))
      void params.loadMore()
    }
  }
}

/** Group chats are Bot Mode's: their search runs only inside this, mounted while the plugin is loaded. */
function BotModeGroupChats({ children, query }: { children: (groups: GroupChatMatches) => ReactNode; query: string }) {
  return children(useGroupChatMatches(query))
}

const EMPTY_PINNED_KEYS: ReadonlySet<string> = new Set()
const EMPTY_PROFILE_DOTS: Readonly<Record<string, ReturnType<typeof $profileDotStateByScope.get>[string]>> = Object.freeze({})
const EMPTY_UNREAD_IDS: ReadonlySet<string> = new Set()
const EMPTY_UNREAD_MARKERS: Readonly<Record<string, readonly string[]>> = Object.freeze({})

function isOwnerSessionPinned(
  pinnedKeys: ReadonlySet<string>,
  owner: AgentSidebarOwner,
  id: string,
  row?: { connection_id?: string; id: string; profile?: string }
): boolean {
  if (row && pinnedKeys.has(sessionRowKey(row))) {
    return true
  }

  const profile = owner.profile || 'default'

  if (pinnedKeys.has(sessionRowKey({ connection_id: owner.connectionId ?? undefined, id, profile }))) {
    return true
  }

  return owner.connectionId === 'local' && pinnedKeys.has(sessionRowKey({ connection_id: undefined, id, profile }))
}

/** Per-row project filter predicate (undefined when neither status nor hide-messaging narrows rows). */
function projectSessionFilter(
  statusFilter: ReturnType<typeof useAgentSidebar>['statusFilter'],
  dotStates: ReturnType<typeof useAgentSidebar>['dotStates'],
  hideMessaging: boolean
): ((row: SessionInfo) => boolean) | undefined {
  if (statusFilter.length === 0 && !hideMessaging) {
    return undefined
  }

  return row => filterPortalSessions([row], statusFilter, dotStates, hideMessaging).length > 0
}

function resolveAgentProjectSessions(
  agentProjects: ReturnType<typeof agentPortalProjectsFor>,
  agentSessions: readonly SessionInfo[],
  backendOwnerMap?: ReadonlyMap<string, string>,
  options?: {
    backendSupportsProjectId?: boolean
    optimisticMap?: Readonly<Record<string, string | null | undefined>>
    owner?: AgentSidebarOwner
  }
): { looseCount: number; map: Map<string, string | null> } {
  const map = new Map<string, string | null>()

  for (const row of agentSessions) {
    const optimistic =
      options?.owner && options.optimisticMap
        ? options.optimisticMap[portalOptimisticKey(options.owner, row.id)]
        : undefined
    const pid = resolvePortalProjectForSession(agentProjects, row, backendOwnerMap, {
      backendSupportsProjectId: options?.backendSupportsProjectId,
      optimistic
    })
    map.set(row.id, pid)
  }

  // Keep a branch without its own explicit project assignment beside its parent's project.
  const byId = new Map<string, string>()

  for (const row of agentSessions) {
    const pid = map.get(row.id)

    if (!pid) {
      continue
    }

    byId.set(row.id, pid)

    if (row._lineage_root_id?.trim()) {
      byId.set(row._lineage_root_id.trim(), pid)
    }
  }

  const loose: SessionInfo[] = []

  for (const row of agentSessions) {
    let pid = map.get(row.id) ?? null

    if (!pid && row.project_id !== '') {
      const parentId = forkParentId(row)
      const inherited = parentId ? byId.get(parentId) : undefined

      if (inherited) {
        pid = inherited
        map.set(row.id, inherited)
      }
    }

    if (!pid) {
      loose.push(row)
    }
  }

  return { looseCount: countPortalTopLevelClusters(loose), map }
}

function countExpandedProjectRows(
  projects: readonly { id: string }[],
  expandedProjects: Record<string, boolean>,
  resolvedMap: Map<string, string | null>,
  projectCounts?: ReadonlyMap<string, number>
): number {
  let rows = projects.length

  for (const project of projects) {
    if (!expandedProjects[project.id]) {
      continue
    }

    let inProject = projectCounts?.get(project.id) ?? 0

    if (projectCounts === undefined) {
      for (const pid of resolvedMap.values()) {
        if (pid === project.id) {
          inProject += 1
        }
      }
    }

    rows += Math.max(1, inProject)
  }

  return rows
}

/** What every agent's cap is measured from: its resolved projects and the rows its open card
 *  spends. Selection-independent, so it is memoized on these inputs alone. */
function measureAgentChats(params: {
  agents: ReturnType<typeof useAgentSidebar>['agents']
  allProjects: ReturnType<typeof $portalAgentProjects.get>
  backendSupport: Readonly<Record<string, boolean>>
  optimisticMap: Readonly<Record<string, string | null | undefined>>
  projectSessionsCache: ReturnType<typeof $portalProjectSessions.get>
  localProjectSessions: ReturnType<typeof $portalLocalProjectSessions.get>
  removedIds: ReadonlySet<string>
  archivedIds: ReadonlySet<string>
  expanded: Record<string, boolean>
  expandedProjects: Record<string, boolean>
  activeConnection: string | null
  activeProfile: string | null
  /** Chats the Pinned section owns: an agent's resting list, and its cap, leaves them out. */
  pinnedKeys: ReadonlySet<string>
}) {
  const machineIds = new Set(params.agents.agents.map(a => a.connectionId))
  const openAgents: { key: string; count: number; showAll: boolean; active: boolean }[] = []
  const resolvedProjectsByAgent = new Map<string, Map<string, string | null>>()
  const backendOwnersByAgent = new Map<string, Map<string, string>>()
  let collapsedAgentCount = 0
  let projectRowsOverhead = 0
  let provisionalRowsOverhead = 0

  for (const agent of params.agents.agents) {
    const isOpen = params.expanded[agentKey(agent)] ?? true
    const owner = agentOwner(agent)
    const key = agentSidebarKey(owner)
    const agentProjects = agentPortalProjectsFor(params.allProjects, owner)
    const validProjectIds = new Set(agentProjects.projects.filter(p => !p.archived).map(project => project.id))
    const backendOwnerMap = backendProjectOwnerMapForAgent(params.projectSessionsCache, owner, validProjectIds)
    backendOwnersByAgent.set(agentKey(agent), backendOwnerMap)
    const agentRows = params.agents.sessionsByAgent.get(agentKey(agent)) ?? []
    // Open unsent drafts are rendered rows, not chats: they must not take a
    // project slot or move a project's count.
    const rawAgentSessions = agentRows.filter(row => !row.provisional)
    const backendSupportsProjectId = ownerSupportsProjectMembership(owner, rawAgentSessions, params.backendSupport)
    const allAgentSessionsById = new Map(rawAgentSessions.map(row => [row.id, row]))
    // Pinned chats live in the Pinned section alone: they never spend an agent's rows or its cap.
    const agentSessions = rawAgentSessions.filter(row => !params.pinnedKeys.has(sessionRowKey(row)))
    const resolved = resolveAgentProjectSessions(agentProjects, agentSessions, backendOwnerMap, {
      backendSupportsProjectId,
      optimisticMap: params.optimisticMap,
      owner
    })
    resolvedProjectsByAgent.set(agentKey(agent), resolved.map)

    if (!isOpen) {
      collapsedAgentCount += 1
      continue
    }

    provisionalRowsOverhead += agentRows.length - rawAgentSessions.length

    const projectCounts = new Map<string, number>()

    for (const project of agentProjects.projects) {
      const loaded = agentSessions.filter(row => !row.provisional && resolved.map.get(row.id) === project.id)
      const view = mergePortalProjectView({
        agentProjects,
        allAgentSessionsById,
        archivedIds: params.archivedIds,
        backendEntry: portalProjectSessionsEntry(
          project,
          owner,
          params.projectSessionsCache,
          params.localProjectSessions
        ),
        backendOwnerMap,
        backendSupportsProjectId,
        isPinned: (id, row) => isOwnerSessionPinned(params.pinnedKeys, owner, id, row),
        loadedProjectSessions: loaded,
        optimisticMap: params.optimisticMap,
        owner,
        project,
        removedIds: params.removedIds,
        searching: false
      })
      projectCounts.set(project.id, view.hasMore ? view.sessions.length + 1 : view.count)
    }

    projectRowsOverhead += countExpandedProjectRows(
      activePortalProjects(agentProjects.projects),
      params.expandedProjects,
      resolved.map,
      projectCounts
    )
    openAgents.push({
      key,
      count: resolved.looseCount,
      showAll: false,
      active: agent.connectionId === params.activeConnection && agent.profile === params.activeProfile
    })
  }

  return {
    backendOwnersByAgent,
    collapsedAgentCount,
    machineCount: machineIds.size,
    openAgents,
    projectRowsOverhead,
    provisionalRowsOverhead,
    resolvedProjectsByAgent
  }
}

/** Each open agent's chat cap: the measured rows fitted into the sidebar's current height. */
function buildAgentChatLimits(
  measured: ReturnType<typeof measureAgentChats>,
  layout: {
    agentsViewportHeight: number
    compact: boolean
    groupRows: number
    pinnedRows: number
    screenChromePx: number
    sectionsHeight: number
  }
) {
  const projectPx = measured.projectRowsOverhead * (layout.compact ? 32 : 40)
  const provisionalPx = measured.provisionalRowsOverhead * (layout.compact ? 32 : 40)

  return computeAgentChatLimits({
    agentsViewportHeight: layout.agentsViewportHeight > 0 ? Math.max(0, layout.agentsViewportHeight - projectPx) : 0,
    availableHeight: Math.max(0, layout.sectionsHeight - projectPx),
    collapsedAgentCount: measured.collapsedAgentCount,
    compact: layout.compact,
    extraChromePx: layout.screenChromePx + provisionalPx,
    groupRows: layout.groupRows,
    machineCount: measured.machineCount,
    openAgents: measured.openAgents,
    pinnedRows: layout.pinnedRows
  })
}

export function PortalSidebar(props: ComponentProps<typeof ChatSidebar>) {
  const gatewayState = useStore($gatewayState)
  const snapshotRefreshing = useStore($sidebarSnapshotRefreshing)
  const activeConnection = useStore($activeConnectionId)
  const activeProfile = useStore($activeGatewayProfile)

  // Warm registered Projects and trigger one-time repo discovery per (gateway, profile)
  // so the composer project picker, Cmd+K, and Move-to-project menu show scanned repos
  // on first click without blocking boot.
  useEffect(() => {
    if (gatewayState !== 'open') {
      return
    }

    const timer = window.setTimeout(() => void refreshProjectTree().finally(() => void scanAndRecordRepos()), 1_200)

    return () => window.clearTimeout(timer)
  }, [activeConnection, activeProfile, gatewayState])
  const {
    t,
    all,
    query,
    setQuery,
    search,
    rows,
    shared,
    agents,
    expanded,
    setExpanded,
    revealSession,
    loading,
    error,
    loadingMore,
    loadMore,
    ordering,
    turnActivity,
    statusFilter,
    showArchived,
    hideMessaging,
    dotStates,
    filtering,
    statusOrArchivedFiltering,
    pinned,
    agentHasMore
  } = useAgentSidebar(props)
  useSidebarMessagingViewMetric()

  const sidebarTab = useStore($hermesBotSidebarTab)
  const unreadOnly = sidebarTab === 'unread'
  const newGroupOpen = useStore($hermesBotNewGroupOpen)
  const rosterForGroup = useStore($lastRoster)
  const botMetaMap = useStore($botMeta)
  const profileDots = useStoreSelector($profileDotStateByScope, states => (unreadOnly ? states : EMPTY_PROFILE_DOTS))
  const unreadFinishedIds = useStoreSelector($unreadFinishedSessionIds, ids => (unreadOnly ? ids : EMPTY_UNREAD_IDS))
  const unreadMarkers = useStoreSelector($unreadFinishedMarkers, markers => (unreadOnly ? markers : EMPTY_UNREAD_MARKERS))
  const searchBox = usePortalSidebarSearch(setQuery)
  const [sectionsEl, setSectionsEl] = useState<HTMLDivElement | null>(null)
  const [layoutMetrics, setLayoutMetrics] = useState({ agentsViewportHeight: 0, screenChromePx: 0, sectionsHeight: 0 })
  const chatOrder = useStore($portalAgentChatOrder)
  const compactDensity = useStore($portalDensity) === 'compact'
  // Session-only stepped expansion (+10 per click) so one lookup never permanently blows up the sidebar.
  const [extraChatsByAgent, setExtraChatsByAgent] = useState<Record<string, number>>({})
  const allProjects = useStore($portalAgentProjects)
  const backendSupport = useStore($portalProjectBackendSupport)
  const optimisticMap = useStore($portalOptimisticSessionProject)
  const expandedProjects = useStore($portalProjectExpanded)
  const projectSessionsCache = useStore($portalProjectSessions)
  const localProjectSessions = useStore($portalLocalProjectSessions)
  const removedSessionIds = useStore($removedSessionIds)
  const archivedSessions = useStore($archivedSessions)
  const archivedSessionIds = useMemo(() => new Set(archivedSessions.map(row => row.id)), [archivedSessions])
  const pendingProjectNewChat = useStore($pendingPortalProjectForNewChat)
  // The selection matters here only while a project's new chat waits to be claimed: every other
  // click must leave the sidebar's root (and so every agent card) alone.
  const selectedStoredSessionId = useStoreSelector($selectedStoredSessionId, id => (pendingProjectNewChat ? id : null))
  const agentChats = useMemo(
    () =>
      measureAgentChats({
        activeConnection,
        activeProfile,
        agents,
        allProjects,
        archivedIds: archivedSessionIds,
        backendSupport,
        expanded,
        expandedProjects,
        localProjectSessions,
        optimisticMap,
        pinnedKeys: EMPTY_PINNED_KEYS,
        projectSessionsCache,
        removedIds: removedSessionIds
      }),
    [
      activeConnection,
      activeProfile,
      agents,
      allProjects,
      archivedSessionIds,
      backendSupport,
      expanded,
      expandedProjects,
      localProjectSessions,
      optimisticMap,
      projectSessionsCache,
      removedSessionIds
    ]
  )
  // Grouping every session by owner once per list beats rescanning `all` inside each agent card.
  const allSessionIdsByOwner = useMemo(() => {
    const byOwner = new Map<string, string[]>()

    for (const row of all) {
      const key = ownerBucketKey(row.connection_id, row.profile)
      const ids = byOwner.get(key)

      if (ids) {
        ids.push(row.id)
      } else {
        byOwner.set(key, [row.id])
      }
    }

    return byOwner
  }, [all])
  useSyncPortalBackendProjects(gatewayState, agents.agents, agents.sessionsByAgent, activeConnection, activeProfile)

  // When a user clicked "+" / "New chat" inside a project:
  // - On `project_id`-capable backends with backend projects, `session.create(project_id)` binds
  //   the initiating draft atomically on first Send (no baselineIds race across tabs). Here we
  //   only disarm if the user navigates away to an already-existing chat.
  // - On local-only projects or older backends lacking `project_id`, fall back to baselineIds.
  useEffect(() => {
    if (!pendingProjectNewChat) {
      return
    }

    const pendingUsesCreateWire =
      pendingProjectNewChat.backend !== false &&
      ownerSupportsProjectMembership(pendingProjectNewChat.owner, undefined, backendSupport)

    if (!selectedStoredSessionId) {
      markPendingPortalProjectLeftArmed()
    } else if (
      selectedStoredSessionId !== pendingProjectNewChat.armedAtSessionId ||
      pendingProjectNewChat.leftArmedSession
    ) {
      if (pendingProjectNewChat.baselineIds.has(selectedStoredSessionId)) {
        clearPendingPortalProjectNewChat()

        return
      }

      if (pendingUsesCreateWire) {
        return
      }

      const selectedOwner = knownSessionOwner(all, selectedStoredSessionId)
      const ownerMatches =
        !selectedOwner ||
        (typeof selectedOwner === 'string'
          ? selectedOwner === pendingProjectNewChat.owner.profile
          : agentSidebarKey({
              connectionId: selectedOwner.connectionId,
              profile: selectedOwner.targetProfile || selectedOwner.profile
            }) === agentSidebarKey(pendingProjectNewChat.owner))

      if (!ownerMatches) {
        clearPendingPortalProjectNewChat()

        return
      }

      if (claimPendingPortalProjectSession(pendingProjectNewChat.owner, selectedStoredSessionId)) {
        return
      }
    }

    if (pendingUsesCreateWire) {
      return
    }

    const ownerKey = agentSidebarKey(pendingProjectNewChat.owner)

    for (const agent of agents.agents) {
      if (agentSidebarKey(agentOwner(agent)) !== ownerKey) {
        continue
      }

      const list = agents.sessionsByAgent.get(agentKey(agent)) ?? []
      const fresh = pendingProjectClaimCandidate(list, pendingProjectNewChat.baselineIds)

      if (fresh) {
        claimPendingPortalProjectSession(pendingProjectNewChat.owner, fresh.id)
        break
      }
    }
  }, [agents, all, backendSupport, pendingProjectNewChat, selectedStoredSessionId])
  const botModeLoaded = useBotModeLoaded()
  useEffect(() => {
    if (!sectionsEl || typeof ResizeObserver === 'undefined') {
      return
    }

    const findAgentsScroll = () =>
      sectionsEl.querySelector<HTMLElement>('[data-slot="agent-section"] .portal-section-scroll')

    const update = () => {
      const agentsScroll = findAgentsScroll()
      let screenPx = 0

      for (const screen of sectionsEl.querySelectorAll<HTMLElement>(
        '[data-slot="agent-screen-row"], .portal-agent-screen'
      )) {
        screenPx += Math.round(screen.getBoundingClientRect().height)
      }

      const next = {
        agentsViewportHeight: agentsScroll ? Math.round(agentsScroll.clientHeight) : 0,
        screenChromePx: screenPx,
        sectionsHeight: Math.round(sectionsEl.clientHeight)
      }
      setLayoutMetrics(prev =>
        Math.abs(prev.sectionsHeight - next.sectionsHeight) >= 8 ||
        Math.abs(prev.agentsViewportHeight - next.agentsViewportHeight) >= 8 ||
        Math.abs(prev.screenChromePx - next.screenChromePx) >= 8
          ? next
          : prev
      )
    }

    update()
    const observer = new ResizeObserver(update)
    observer.observe(sectionsEl)
    const agentsScroll = findAgentsScroll()

    if (agentsScroll) {
      observer.observe(agentsScroll)
    }

    return () => observer.disconnect()
  }, [agents.agents.length, botModeLoaded, pinned.length, sectionsEl])
  const searching = Boolean(query.trim())
  // Nothing in flight: a settled list may show its empty notes.
  const quiet = !loading && !search.pending && !search.failed
  const settled = quiet && rows.length === 0
  const needle = query.trim().toLowerCase()

  const unreadActiveStates = useMemo(() => new Set(['unread', 'working', 'needs-input']), [])
  const unreadSessionKeySet = useMemo(() => {
    const keys = new Set<string>(unreadFinishedIds)

    for (const ids of Object.values(unreadMarkers)) {
      for (const id of ids) {
        keys.add(id)
      }
    }

    return keys
  }, [unreadFinishedIds, unreadMarkers])

  const filteredAgents = useMemo(() => {
    if (!unreadOnly) {
      return agents
    }

    const nextSessionsByAgent = new Map<string, SessionInfo[]>()
    const nextAgents = agents.agents.filter(agent => {
      const aKey = agentKey(agent)
      const list = agents.sessionsByAgent.get(aKey) ?? []
      const activeList = list.filter(row => {
        const state = dotStates[row.id] ?? (row.is_active ? 'working' : undefined)

        return (state && unreadActiveStates.has(state)) || unreadSessionKeySet.has(row.id)
      })
      const scopeKey = profileDotScopeKey(agent.connectionId, agent.profile)
      const pDot = profileDots[scopeKey]
      const botActive = pDot ? unreadActiveStates.has(pDot.state) : false

      if (activeList.length > 0 || botActive) {
        nextSessionsByAgent.set(aKey, activeList.length > 0 ? activeList : list)

        return true
      }

      return false
    })

    return {
      ...agents,
      agents: nextAgents,
      sessionsByAgent: nextSessionsByAgent
    }
  }, [agents, dotStates, profileDots, unreadActiveStates, unreadOnly, unreadSessionKeySet])

  const { pinnedBots, unpinnedAgents } = useMemo(() => {
    if (searching) {
      return { pinnedBots: [] as SimplifiedAgent[], unpinnedAgents: filteredAgents }
    }

    const pinnedList: SimplifiedAgent[] = []
    const unpinnedList: SimplifiedAgent[] = []

    for (const agent of filteredAgents.agents) {
      const bot = hydrateRosterBot(
        {
          name: agent.profile,
          connectionId: agent.connectionId ?? undefined,
          connectionKind: agent.connectionKind,
          connectionLabel: agent.gateway,
          targetProfile: agent.targetProfile || agent.profile,
          sourceScoped: Boolean(agent.connectionId)
        },
        rosterForGroup
      )
      const meta = botRosterMeta(bot, botMetaMap)

      if (isBotPinnedInSidebar(agent, bot, meta)) {
        pinnedList.push(agent)
      } else {
        unpinnedList.push(agent)
      }
    }

    return {
      pinnedBots: pinnedList,
      unpinnedAgents: {
        ...filteredAgents,
        agents: unpinnedList
      }
    }
  }, [botMetaMap, filteredAgents, rosterForGroup, searching])

  const sections = (groups?: GroupChatMatches) => {
    const nothingFound =
      searching &&
      settled &&
      !filteredAgents.agents.some(agent => {
        if (agent.label.toLowerCase().includes(needle) || agent.profile.toLowerCase().includes(needle)) {
          return true
        }

        const bot = hydrateRosterBot(
          {
            name: agent.profile,
            connectionId: agent.connectionId ?? undefined,
            connectionKind: agent.connectionKind,
            connectionLabel: agent.gateway,
            targetProfile: agent.targetProfile || agent.profile,
            sourceScoped: Boolean(agent.connectionId)
          },
          rosterForGroup
        )
        const meta = botRosterMeta(bot, botMetaMap)
        const metaTitle = (meta?.title ?? '').toLowerCase()
        const metaDescription = (meta?.description ?? bot.description ?? '').toLowerCase()

        return metaTitle.includes(needle) || metaDescription.includes(needle)
      }) &&
      !(groups && groups.rooms.length + groups.names.length > 0)

    const noGroupChats = !searching && groups && groups.rooms.length + groups.names.length === 0

    const { backendOwnersByAgent, resolvedProjectsByAgent } = agentChats
    const dynamicLimits = buildAgentChatLimits(agentChats, {
      agentsViewportHeight: layoutMetrics.agentsViewportHeight,
      compact: compactDensity,
      groupRows: groups ? groups.rooms.length + groups.names.length : 0,
      pinnedRows: 0,
      screenChromePx: layoutMetrics.screenChromePx,
      sectionsHeight: layoutMetrics.sectionsHeight
    })

    const renderAgentSessions = (sessions: SessionInfo[], agent: SimplifiedAgent) => {
      const owner = agentOwner(agent)
      const key = agentSidebarKey(owner)
      const extraChats = extraChatsByAgent[key] ?? 0
      const baseLimit = dynamicLimits[key] ?? AGENT_CHAT_CAP
      const agentProjects = agentPortalProjectsFor(allProjects, owner)
      const ordered = sortPortalSessions(sessions, ordering, dotStates, chatOrder[key], turnActivity)
      const backendSupportsProjectId = ownerSupportsProjectMembership(owner, sessions, backendSupport)
      const resolvedMap = resolvedProjectsByAgent.get(agentKey(agent))
      const backendOwnerMap = backendOwnersByAgent.get(agentKey(agent))
      const allAgentSessionsById = new Map(sessions.filter(row => !row.provisional).map(row => [row.id, row]))
      const { draftsByProject, loadedByProject, looseSessions } = showArchived
        ? {
            draftsByProject: new Map<string, typeof ordered>(),
            loadedByProject: new Map<string, typeof ordered>(),
            looseSessions: ordered
          }
        : bucketAgentSessions(ordered, {
            agentProjects,
            backendOwnerMap,
            backendSupportsProjectId,
            draftsLoose: searching || statusOrArchivedFiltering,
            optimisticMap,
            owner,
            resolvedMap
          })

      const pinnedForBot = looseSessions.filter(row => shared.pinnedIds.has(sessionRowKey(row)))
      const unpinnedForBot = looseSessions.filter(row => !shared.pinnedIds.has(sessionRowKey(row)))

      const sessionsByProject = new Map<string, typeof ordered>()
      const projectCounts = new Map<string, number>()
      const projectHasMore = new Map<string, boolean>()
      const projectHydrated = new Map<string, boolean>()
      const projectLoading = new Map<string, boolean>()
      const projectLoadingMore = new Map<string, boolean>()
      const projectFailed = new Map<string, boolean>()
      const filterProjectRow = projectSessionFilter(statusFilter, dotStates, hideMessaging)

      if (!showArchived) {
        for (const project of agentProjects.projects) {
          const view = mergePortalProjectView({
            agentProjects,
            allAgentSessionsById,
            archivedIds: archivedSessionIds,
            backendEntry: portalProjectSessionsEntry(project, owner, projectSessionsCache, localProjectSessions),
            backendOwnerMap,
            backendSupportsProjectId,
            filtering: statusOrArchivedFiltering,
            filterSession: filterProjectRow,
            isPinned: (id, row) => isOwnerSessionPinned(EMPTY_PINNED_KEYS, owner, id, row),
            loadedProjectSessions: loadedByProject.get(project.id) ?? [],
            optimisticMap,
            owner,
            project,
            removedIds: removedSessionIds,
            searching
          })
          const projectRows = orderProjectPage(view.sessions, allAgentSessionsById, turnActivity)
          const sortedProjectSessions = sortPortalSessions(projectRows, ordering, dotStates, chatOrder[key], turnActivity)
          sessionsByProject.set(project.id, [...(draftsByProject.get(project.id) ?? []), ...sortedProjectSessions])
          projectCounts.set(project.id, view.count)
          projectHasMore.set(project.id, view.hasMore)
          projectHydrated.set(project.id, view.hydrated)
          projectLoading.set(project.id, view.loading)
          projectLoadingMore.set(project.id, view.loadingMore)
          projectFailed.set(project.id, view.failed)
        }
      }

      const allAgentSessionIds = allSessionIdsByOwner.get(ownerBucketKey(owner.connectionId, owner.profile)) ?? NO_SESSION_IDS
      const looseClusterCount = countPortalTopLevelClusters(unpinnedForBot.filter(row => !row.provisional))

      return (
        <div className="portal-agent-sessions">
          {!showArchived && (
            <PortalAgentProjects
              agent={agent}
              allAgentSessionIds={allAgentSessionIds}
              gatewayOpen={gatewayState === 'open'}
              onNewSessionSplit={props.onNewSessionSplit}
              owner={owner}
              projectCounts={projectCounts}
              projectFailed={projectFailed}
              projectHasMore={projectHasMore}
              projectHydrated={projectHydrated}
              projectLoading={projectLoading}
              projectLoadingMore={projectLoadingMore}
              projects={agentProjects.projects}
              renderChats={(projectChats, worktreeTags) => (
                <FocusedSessionList {...shared} branchTags={worktreeTags} searching={searching} sessions={projectChats} />
              )}
              searching={searching || statusOrArchivedFiltering}
              sessionsByProject={sessionsByProject}
            />
          )}
          {pinnedForBot.length > 0 && (
            <div
              className="hb-bot-pinned-threads"
              data-has-more={unpinnedForBot.length > 0 ? 'true' : undefined}
              data-slot="hb-bot-pinned-threads"
            >
              <FocusedSessionList {...shared} sessions={pinnedForBot} />
            </div>
          )}
          {unpinnedForBot.length > 0 && (
            <FocusedSessionList
              {...shared}
              cap={{
                extra: extraChats,
                limit: baseLimit,
                loadMore: agentLoadMore({
                  baseLimit,
                  hasMore: agentHasMore(agent),
                  key,
                  loaded: looseClusterCount,
                  loading: loading || loadingMore,
                  loadMore,
                  setExtraChats: setExtraChatsByAgent
                }),
                showAll: false,
                onShowLess: () =>
                  setExtraChatsByAgent(current => {
                    const { [key]: _dropped, ...rest } = current

                    return rest
                  }),
                onShowMore: () =>
                  setExtraChatsByAgent(current => {
                    const remaining = Math.max(0, looseClusterCount - (baseLimit + (current[key] ?? 0)))

                    return { ...current, [key]: (current[key] ?? 0) + computeShowMoreStep(remaining) }
                  }),
                onToggle: () =>
                  setExtraChatsByAgent(current =>
                    (current[key] ?? 0) > 0
                      ? Object.fromEntries(Object.entries(current).filter(([k]) => k !== key))
                      : {
                          ...current,
                          [key]: Math.max(
                            looseClusterCount - baseLimit,
                            computeShowMoreStep(looseClusterCount - baseLimit)
                          )
                        }
                  )
              }}
              onReorder={
                ordering === 'updated' || ordering === 'manual'
                  ? rows => setAgentChatOrder(owner, arrangeAgentChats(rows))
                  : undefined
              }
              sessions={unpinnedForBot}
            />
          )}
        </div>
      )
    }

    return (
      <>
        {nothingFound && (
          <p className="portal-sidebar-empty" role="status">
            {t.sidebar.noMatch(query)}
          </p>
        )}
        {unreadOnly && !searching && filteredAgents.agents.length === 0 && (
          <p className="portal-sidebar-empty" role="status">
            All caught up — no unread chats.
          </p>
        )}
        <div
          aria-busy={snapshotRefreshing || undefined}
          className="portal-sidebar-sections"
          hidden={nothingFound}
          onKeyDown={moveRowFocus}
          ref={setSectionsEl}
        >
          {pinnedBots.length > 0 && (
            <HermesBotPinnedShelf
              agents={pinnedBots}
              sessionsByAgent={filteredAgents.sessionsByAgent}
            />
          )}
          {groups && !unreadOnly && <PortalGroupChats matches={groups} />}
          <SimplifiedAgentList
            agents={unpinnedAgents}
            allSessions={all}
            expanded={expanded}
            filtering={statusOrArchivedFiltering || unreadOnly}
            hasMore={agentHasMore}
            headerAction={noGroupChats ? <PortalNewGroupChatAction variant="chat-plus" /> : undefined}
            hideMessaging={hideMessaging}
            onNewSessionSplit={props.onNewSessionSplit}
            onResumeSession={shared.onResumeSession}
            onToggle={(id, open) => setExpanded(current => ({ ...current, [id]: !open }))}
            pinnedKeys={EMPTY_PINNED_KEYS}
            query={query}
            renderSessions={renderAgentSessions}
            revealSession={revealSession}
          />
        </div>
      </>
    )
  }

  const handleNewChatFallback = () => {
    const focusedOwner = $focusedAgentOwner.get()

    if (focusedOwner?.profile) {
      startSimplifiedAgentSession({
        connectionId: focusedOwner.connectionId.trim() || null,
        profile: focusedOwner.profile,
        targetProfile: focusedOwner.profile
      })

      return
    }

    $newChatProfile.set(null)
    props.onNavigate({
      id: 'new-session',
      label: t.sidebar.nav['new-session'],
      action: 'new-session',
      icon: () => null,
      keybindActionId: 'session.new'
    })
  }

  const newChatHandlerRef = useRef(handleNewChatFallback)
  newChatHandlerRef.current = handleNewChatFallback

  useEffect(() => {
    const onNewChatEvent = () => {
      newChatHandlerRef.current()
    }

    window.addEventListener('caduceus:new-chat', onNewChatEvent)

    return () => window.removeEventListener('caduceus:new-chat', onNewChatEvent)
  }, [])

  return (
    <Sidebar className="portal-sidebar" collapsible="none" data-tour="sessions-sidebar">
      <SidebarContent className="portal-sidebar-content">
        <PortalSidebarHead
          onNewChat={handleNewChatFallback}
          onQueryChange={setQuery}
          pending={search.pending}
          query={query}
          search={searchBox}
        />
        <SimplifiedNewSession
          hidden
          onFallback={handleNewChatFallback}
          onSplit={props.onNewSessionSplit}
          sessions={all}
        />
        <SidebarStorageCorruptNotice />
        <PortalActiveFilterBar />
        {search.failed && (
          <p className="text-[length:var(--portal-type-meta-size)] text-destructive" role="alert">
            {t.errors.genericFailure}
          </p>
        )}
        {botModeLoaded ? <BotModeGroupChats query={query}>{sections}</BotModeGroupChats> : sections()}
        <PortalSidebarListStates
          empty={!searching && !unreadOnly && settled}
          error={Boolean(error)}
          filtering={filtering}
          onRetry={() => void props.onRetrySessions()}
          pendingSearch={searching && search.pending}
          showSkeletons={loading && rows.length === 0 && (showArchived || all.length === 0)}
        />
      </SidebarContent>
      <ProjectDialog />
      <PortalCreateProjectDialog />
      {botModeLoaded && <PortalBotAgentDialogs />}
      <HermesBotDeleteDialog />
      {botModeLoaded && <HermesBotNewFolderDialog />}
      {botModeLoaded && newGroupOpen && (
        <CreateGroupChatDialog
          onClose={() => $hermesBotNewGroupOpen.set(false)}
          onCreated={(...args) => {
            $hermesBotNewGroupOpen.set(false)
            openGroupChat(...args)
          }}
          open
          roster={rosterForGroup}
        />
      )}
      <WorktreeDialog />
      <HermesBotRunningRoutinesTray />
      <UsageStatsCard />
      <PortalSidebarLiveRegion sessions={all} />
      <PortalSubagentPopoverHost />
    </Sidebar>
  )
}
