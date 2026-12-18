import { useStore } from '@nanostores/react'
import { type CSSProperties, type ReactNode, useId, useLayoutEffect } from 'react'
import { useLocation } from 'react-router'

import figmaRobot from '@/assets/figma-rail-robot.svg'
import { Codicon } from '@/components/ui/codicon'
import { Tip, TipKeybindLabel } from '@/components/ui/tooltip'
import { useContributions } from '@/contrib/react/use-contributions'
import { useI18n } from '@/i18n'
import { Moon, Sun } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { $cronJobs } from '@/store/cron'
import { recordIaAction } from '@/store/ia-metrics'
import type { IaAction } from '@/store/ia-metrics-contract'
import { $inboxAvailable, $inboxUnreadCount } from '@/store/inbox'
import { $sidebarOpen, toggleSidebarOpen } from '@/store/layout'
import { $selectedStoredSessionId } from '@/store/session'
import { $focusedSessionIsTile } from '@/store/session-focus'
import { applySidebarNavPrefs, SIDEBAR_NAV_PREFS_AREA } from '@/store/sidebar-nav'
import { useTheme } from '@/themes/context'

import { useConnectionsCopy } from '../../capabilities/connectors/redesign/connections-copy'
import { $pageHasSidebar, togglePageSidebar } from '../../overlays/page-sidebar'
import { preloadRailPage } from '../../page-views'
import { $widthClass } from '../../redesign/breakpoints'
import { PortalSettingsMenu } from '../../redesign/portal-settings-menu'
import { PortalUpdateRow } from '../../redesign/portal-update-row'
import {
  appViewForPath,
  ARTIFACTS_ROUTE,
  CAPABILITIES_ROUTE,
  CONNECTIONS_ROUTE,
  CRON_ROUTE,
  isOverlayView,
  NEW_CHAT_ROUTE,
  sessionRoute,
  SETTINGS_ROUTE
} from '../../routes'
import { routineNeedsAttention } from '../../routines/routine-model'
import { useRoutinesCopy } from '../../routines/routines-copy'
import { selectRoutine } from '../../routines/routines-store'
import { $openSheet } from '../../shell/shell-sheet'
import type { SidebarNavItem } from '../../types'

import { INBOX_NAV_ITEM, inboxNavShown } from './inbox-nav-badge'
import { useIaNavigationMetrics } from './use-ia-navigation-metrics'
import { useSimplifiedPluginPages } from './use-simplified-plugin-pages'

interface SimplifiedGlobalNavProps {
  onNavigate: (item: SidebarNavItem) => void
  footer?: ReactNode
}

const SLIM_RAIL_WIDTH = 52
const PANEL_AREAS = new Set(['chat'])
const RAIL_LANDINGS: Partial<Record<string, () => void>> = { cron: () => selectRoutine(null) }

interface PanelToggle {
  shown: boolean
  toggle: () => void
  label: string
}

function usePanelToggle(): (area: string, active: boolean) => null | PanelToggle {
  const { t } = useI18n()
  const sidebarOpen = useStore($sidebarOpen)
  const wide = useStore($widthClass) === 'wide'
  const sheet = useStore($openSheet)
  const pageHasSidebar = useStore($pageHasSidebar)
  const copy = t.simplifiedAgents

  return (area, active) => {
    if (!active) {
      return null
    }

    if (area === 'chat') {
      const shown = wide ? sidebarOpen : sheet === 'sessions'

      return { shown, toggle: toggleSidebarOpen, label: shown ? copy.hideChats : copy.showChats }
    }

    if (!PANEL_AREAS.has(area) || !pageHasSidebar) {
      return null
    }

    const shown = wide ? sidebarOpen : sheet === 'page'

    return { shown, toggle: togglePageSidebar, label: shown ? copy.hidePanel : copy.showPanel }
  }
}

interface RailButtonProps {
  active: boolean
  area: string
  children: ReactNode
  alert?: string
  unreadCount?: number
  label: string
  metric?: IaAction
  onNavigate: () => void
  panel: null | PanelToggle
  spot?: null | string
}

function RailButton({
  active,
  alert,
  area,
  children,
  unreadCount = 0,
  label,
  metric,
  onNavigate,
  panel,
  spot
}: RailButtonProps) {
  const { t } = useI18n()
  const description = unreadCount > 0 ? t.inbox.unreadCount(unreadCount) : alert
  const tipLabel = description ? `${label} · ${description}` : label
  const handleClick = () => {
    if (metric) {
      recordIaAction(metric)
    }

    if (panel) {
      panel.toggle()

      return
    }

    onNavigate()
  }

  return (
    <Tip
      label={panel ? <TipKeybindLabel actionId="view.toggleSidebar" text={panel.label} /> : tipLabel}
      placement="left-rail"
    >
      <button
        aria-current={active ? 'page' : undefined}
        aria-description={description}
        aria-expanded={panel ? panel.shown : undefined}
        aria-label={label}
        className="hb-slim-rail-btn"
        data-active={active ? 'true' : undefined}
        data-context-menu-skip=""
        data-nav-spot={spot === null ? undefined : (spot ?? area)}
        data-no-drag=""
        onClick={handleClick}
        onContextMenu={event => event.preventDefault()}
        onFocus={() => preloadRailPage(area)}
        onPointerEnter={() => preloadRailPage(area)}
        type="button"
      >
        <span aria-hidden className="hb-slim-rail-icon">
          {children}
          {alert && <span aria-hidden className="hb-slim-rail-dot" data-slot="rail-alert" />}
          {unreadCount > 0 && <span aria-hidden className="hb-slim-rail-badge">{unreadCount}</span>}
        </span>
      </button>
    </Tip>
  )
}

function useRoutinesAlert(): string | undefined {
  const jobs = useStore($cronJobs)
  const copy = useRoutinesCopy()
  const count = jobs.filter(job => routineNeedsAttention(job)).length

  return count ? copy.railAttention(count) : undefined
}

export function SimplifiedGlobalNav({ onNavigate, footer }: SimplifiedGlobalNavProps) {
  const { t } = useI18n()
  const { pathname, search } = useLocation()
  const { renderedMode, setMode } = useTheme()
  const focusedSessionIsTile = useStore($focusedSessionIsTile)
  const sessionId = useStore($selectedStoredSessionId)
  const panelFor = usePanelToggle()
  const connCopy = useConnectionsCopy()
  const navId = useId()
  const isDark = renderedMode === 'dark'

  useLayoutEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--portal-rail-width', `${SLIM_RAIL_WIDTH}px`)
    root.dataset.globalNavCollapsed = 'true'

    return () => {
      root.style.removeProperty('--portal-rail-width')
      delete root.dataset.globalNavCollapsed
    }
  }, [])

  const routeView =
    pathname === SETTINGS_ROUTE && new URLSearchParams(search).get('agentProfile')
      ? 'chat'
      : appViewForPath(pathname)
  const view = focusedSessionIsTile && !isOverlayView(routeView) ? 'chat' : routeView
  const pluginPages = useSimplifiedPluginPages()
  const navPrefs = useContributions(SIDEBAR_NAV_PREFS_AREA)
  const inboxAvailable = useStore($inboxAvailable)
  const inboxUnreadCount = useStore($inboxUnreadCount)
  const routinesAlert = useRoutinesAlert()
  useIaNavigationMetrics(view)

  const botsItem = {
    id: 'chat',
    label: 'Bots',
    icon: 'robot',
    area: 'chat',
    route: sessionId ? sessionRoute(sessionId) : NEW_CHAT_ROUTE,
    active: view === 'chat',
    metric: 'ia.rail.chat' as IaAction,
    spot: undefined as string | null | undefined
  }

  const movable = [
    {
      id: 'connections',
      label: connCopy.page.title,
      icon: 'symbol-misc',
      area: 'connections',
      route: CONNECTIONS_ROUTE,
      active: view === 'connections',
      metric: 'ia.rail.capabilities' as IaAction,
      spot: 'capabilities' as string | null | undefined
    },
    {
      id: 'capabilities',
      label: 'Hermes Market',
      icon: 'plug',
      area: 'capabilities',
      route: CAPABILITIES_ROUTE,
      active: view === 'capabilities',
      metric: 'ia.rail.capabilities' as IaAction,
      spot: null as string | null | undefined
    },
    {
      id: 'artifacts',
      label: t.simplifiedAgents.library,
      icon: 'files',
      area: 'artifacts',
      route: ARTIFACTS_ROUTE,
      active: view === 'artifacts',
      metric: 'ia.rail.artifacts' as IaAction,
      spot: undefined as string | null | undefined
    },
    {
      id: 'cron',
      label: t.cron.title,
      icon: 'clock',
      area: 'cron',
      route: CRON_ROUTE,
      active: view === 'cron',
      metric: 'ia.rail.cron' as IaAction,
      spot: undefined as string | null | undefined
    }
  ]

  const coreItem = ({ icon, ...item }: typeof botsItem) => ({
    ...item,
    icon: (props: { className?: string }) =>
      icon === 'robot' ? (
        <span
          aria-hidden
          className={cn('portal-rail-robot bg-current', props.className)}
          style={{ mask: `url("${figmaRobot}") center / contain no-repeat` }}
        />
      ) : (
        <Codicon name={icon} {...props} />
      )
  })

  const items = [
    coreItem(botsItem),
    ...applySidebarNavPrefs(
      [
        ...movable.map(coreItem),
        {
          ...INBOX_NAV_ITEM,
          label: t.sidebar.nav.inbox,
          area: 'inbox',
          active: view === 'inbox',
          metric: undefined,
          spot: undefined
        },
        ...pluginPages.map(page => ({
          ...page,
          label: page.route === '/kanban' ? 'Kanban Board' : page.label,
          area: 'plugin' as const,
          metric: 'ia.rail.plugin' as const,
          spot: undefined,
          active: !focusedSessionIsTile && (pathname === page.route || pathname.startsWith(`${page.route}/`))
        }))
      ].filter(inboxNavShown(inboxAvailable)),
      navPrefs
    )
  ]

  let pluginSplit = items.length

  while (pluginSplit > 0 && items[pluginSplit - 1].area === 'plugin') {
    pluginSplit -= 1
  }

  const primaryItems = items.slice(0, pluginSplit)
  const pluginItems = items.slice(pluginSplit)

  const renderRailItem = (item: (typeof items)[number]) => (
    <RailButton
      active={item.active}
      alert={item.area === 'cron' ? routinesAlert : undefined}
      area={item.area}
      key={item.id}
      label={item.label}
      metric={item.metric}
      onNavigate={() => {
        RAIL_LANDINGS[item.area]?.()
        onNavigate(item)
      }}
      panel={panelFor(item.area, item.active)}
      spot={item.spot}
      unreadCount={item.area === 'inbox' ? inboxUnreadCount : undefined}
    >
      <item.icon />
    </RailButton>
  )

  return (
    <nav
      aria-label="Caduceus navigation"
      className="portal-rail portal-global-nav hb-slim-rail shrink-0"
      data-collapsed="true"
      data-slot="global-nav"
      data-tauri-drag-region=""
      id={navId}
      style={{ '--nav-p': 0, width: `${SLIM_RAIL_WIDTH}px` } as CSSProperties}
    >
      <div className="hb-slim-rail-group" data-slot="rail-core">
        {primaryItems.map(renderRailItem)}
      </div>

      {pluginItems.length > 0 && (
        <>
          <div className="hb-slim-rail-divider" data-slot="rail-divider" role="separator" />
          <div className="hb-slim-rail-group hb-slim-rail-plugins scroll-fade-y" data-slot="rail-plugins">
            {pluginItems.map(renderRailItem)}
          </div>
        </>
      )}

      <div className="hb-slim-rail-spacer" />

      <div className="hb-slim-rail-group hb-slim-rail-foot" data-no-drag="">
        {footer}
        <PortalUpdateRow />
        <Tip label={isDark ? 'Switch to Daylight Light' : 'Switch to Obsidian Dark'} placement="left-rail">
          <button
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            className="hb-slim-rail-btn"
            data-no-drag=""
            data-slot="hb-theme-toggle"
            onClick={() => setMode(isDark ? 'light' : 'dark')}
            type="button"
          >
            <span aria-hidden className="hb-slim-rail-icon">
              {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </span>
          </button>
        </Tip>
        <PortalSettingsMenu active={view === 'settings'} />
      </div>
    </nav>
  )
}
