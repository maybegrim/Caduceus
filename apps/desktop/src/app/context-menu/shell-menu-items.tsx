import { useStore } from '@nanostores/react'
import type { ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { startSimplifiedAgentSession } from '@/app/chat/sidebar/simplified-new-session-model'
import { $activeTopBarBot } from '@/app/redesign/hermesbot-pinned-thread-bar'
import { isPortalZoneStripless } from '@/app/redesign/portal-zone-stripless'
import { $layoutEditRevealsHidden } from '@/components/pane-shell/edit-mode'
import { resolveDisplayedGroupPanes } from '@/components/pane-shell/tree/renderer/strip-visibility'
import { paneChrome } from '@/components/pane-shell/tree/renderer/track-model'
import {
  $activeTreeGroup,
  $hiddenTreePanes,
  $hoveredTreeGroup,
  $layoutTree,
  $narrowViewport,
  tabStripTargetGroup,
  toggleGroupTabStrip,
  toggleTargetZoneTabStrip
} from '@/components/pane-shell/tree/store'
import { $routeCollapsedPanes } from '@/components/pane-shell/tree/store-route-collapse'
import { $workspaceMode, $workspaceOwnerKey, workspaceScopeKey } from '@/components/pane-shell/workspace-scope'
import { type MenuKit, renderActionItem } from '@/components/ui/actions-menu'
import { $registryVersion, registry } from '@/contrib/registry'
import { type Translations, useI18n } from '@/i18n'
import { openCommandPalette } from '@/store/command-palette'
import { $focusedAgentOwner } from '@/store/focused-agent'
import { normalizeProfileKey } from '@/store/profile'
import { toggleProfileRailVisible } from '@/store/profile-rail-prefs'
import { $sessions, getSessionOwnerHints, sessionMatchesStoredId } from '@/store/session'
import { $sessionTiles } from '@/store/session-states'
import { usePortalShell } from '@/store/shell-variant'
import { toggleStatusbarVisible } from '@/store/statusbar-prefs'
import { $profileRailAvailable, $statusbarStripAvailable } from '@/store/statusbar-strip'
import { canOpenNewWindow, openNewWindow } from '@/store/windows'

import {
  $workspaceIsPage,
  appViewForPath,
  isOverlayView,
  isWorkspacePageRoute,
  navigateToWorkspacePage,
  NEW_CHAT_ROUTE,
  SETTINGS_ROUTE
} from '../routes'

/** Action for `view.toggleTabStrip` in this window-wide menu, or null when no
 *  toggleable tab strip is reachable. Classic keeps the store's toggle everywhere;
 *  in the redesign, full pages (overlays and workspace pages) and Portal-fixed zones
 *  (chat, sidebar, side panel) omit the row, while docked zones that honor `tabStrip`
 *  mode toggle against the exact same displayed panes used to qualify them. */
function useTabStripToggleAction(primaryOnly: boolean): (() => void) | null {
  const portal = usePortalShell()
  const { pathname } = useLocation()
  const workspaceIsPage = useStore($workspaceIsPage)
  const tree = useStore($layoutTree)
  const workspaceMode = useStore($workspaceMode)
  const workspaceOwnerKey = useStore($workspaceOwnerKey)
  const hiddenPanes = useStore($hiddenTreePanes)
  const narrow = useStore($narrowViewport)
  const revealsHidden = useStore($layoutEditRevealsHidden)
  const routeCollapsed = useStore($routeCollapsedPanes)
  useStore($activeTreeGroup)
  useStore($hoveredTreeGroup)
  useStore($registryVersion)

  if (primaryOnly) {
    return null
  }

  if (!portal) {
    return () => void toggleTargetZoneTabStrip()
  }

  const page = workspaceIsPage || isWorkspacePageRoute(pathname)

  if (isOverlayView(appViewForPath(pathname)) || page) {
    return null
  }

  const target = tabStripTargetGroup()

  if (!target) {
    return null
  }

  const registered = registry.getArea('panes')
  const paneFor = (id: string) => registered.find(c => c.id === id)
  const memoryKey = workspaceScopeKey(workspaceMode, workspaceOwnerKey)
  const { activeId: active, shown } = resolveDisplayedGroupPanes(target, {
    hiddenPanes,
    memoryKey,
    narrow,
    paneFor,
    revealsHidden,
    routeCollapsed
  })

  if (!active) {
    return null
  }

  const activePane = paneFor(active)

  if (
    isPortalZoneStripless(target, {
      active,
      headerVeto: paneChrome(activePane).headerVeto,
      tree,
      workspaceIsPage: page
    })
  ) {
    return null
  }

  return () => void toggleGroupTabStrip(target, { active, paneFor, shown })
}

interface ResolvedChatNewSessionOwner {
  connectionId: string | null
  profile: string
}

function resolveTileOwner(storedId: string): ResolvedChatNewSessionOwner | null {
  const hints = getSessionOwnerHints(storedId)

  if (hints.length === 1) {
    return {
      connectionId: hints[0].connectionId.trim() || null,
      profile: normalizeProfileKey(hints[0].profile)
    }
  }

  const tile = $sessionTiles.get().find(item => item.storedSessionId === storedId)

  if (tile?.ownerRoute?.profile) {
    return {
      connectionId: tile.ownerRoute.connectionId.trim() || null,
      profile: normalizeProfileKey(tile.ownerRoute.profile)
    }
  }

  if (tile?.ownerProfile) {
    return {
      connectionId: null,
      profile: normalizeProfileKey(tile.ownerProfile)
    }
  }

  const owners = new Map<string, ResolvedChatNewSessionOwner>()

  for (const row of $sessions.get().filter(session => sessionMatchesStoredId(session, storedId))) {
    const connectionId = String(row.connection_id || '').trim() || null
    const profile = normalizeProfileKey(row.profile)

    owners.set(`${connectionId ?? ''}::${profile}`, { connectionId, profile })
  }

  return owners.size === 1 ? [...owners.values()][0] : null
}

function resolveChatNewSessionOwner(
  chatSurfaceAnchor: string | null | undefined,
  pathname: string,
  workspaceIsPage: boolean
): ResolvedChatNewSessionOwner | null {
  if (chatSurfaceAnchor?.startsWith('session-tile:')) {
    const storedId = chatSurfaceAnchor.slice('session-tile:'.length).trim()

    if (storedId) {
      const tileOwner = resolveTileOwner(storedId)

      if (tileOwner) {
        return tileOwner
      }
    }
  }

  const inChatView =
    chatSurfaceAnchor === 'workspace' ||
    (!isOverlayView(appViewForPath(pathname)) && !workspaceIsPage && !isWorkspacePageRoute(pathname))

  if (!inChatView) {
    return null
  }

  const focusedOwner = $focusedAgentOwner.get()

  if (focusedOwner?.profile) {
    return {
      connectionId: focusedOwner.connectionId.trim() || null,
      profile: normalizeProfileKey(focusedOwner.profile)
    }
  }

  const activeTopBar = $activeTopBarBot.get()

  if (activeTopBar?.profile) {
    return {
      connectionId: activeTopBar.connectionId?.trim() || null,
      profile: normalizeProfileKey(activeTopBar.profile)
    }
  }

  return null
}

/** Bare right-click on app chrome: the window verbs (the old shell fallback). */
function shellSections(
  kit: MenuKit,
  navigate: ReturnType<typeof useNavigate>,
  t: Translations,
  primaryOnly: boolean,
  statusbarStrip: boolean,
  profileRail: boolean,
  onToggleTabStrip: (() => void) | null,
  onNewChat: () => void
): ReactNode[][] {
  const newChat = renderActionItem(kit, {
    icon: 'add',
    key: 'shell-new-chat',
    label: t.commandCenter.nav.newChat.title,
    onSelect: onNewChat
  })

  const settings = renderActionItem(kit, {
    icon: 'settings-gear',
    key: 'shell-settings',
    label: t.commandCenter.settings,
    onSelect: () => navigateToWorkspacePage(navigate, SETTINGS_ROUTE)
  })

  // Right-click menus hold actions for what was clicked. Updates live where they are
  // already surfaced: Settings → About & Updates, the status bar version pill, and the
  // rail's Update available row. Do NOT append an Update Hermes row here (#165407).
  if (primaryOnly) {
    return [[newChat, settings]]
  }

  return [
    [
      newChat,
      canOpenNewWindow()
        ? renderActionItem(kit, {
            icon: 'multiple-windows',
            key: 'shell-new-window',
            label: t.keybinds.actions['session.newWindow'],
            onSelect: () => void openNewWindow()
          })
        : null,
      renderActionItem(kit, {
        icon: 'search',
        key: 'shell-palette',
        label: t.commandCenter.paletteTitle,
        onSelect: openCommandPalette
      })
    ].filter(Boolean),
    [
      statusbarStrip
        ? renderActionItem(kit, {
            icon: 'layout-statusbar',
            key: 'shell-statusbar',
            label: t.keybinds.actions['view.toggleStatusbar'],
            onSelect: toggleStatusbarVisible
          })
        : null,
      profileRail
        ? renderActionItem(kit, {
            icon: 'organization',
            key: 'shell-profile-rail',
            label: t.keybinds.actions['view.toggleProfileRail'],
            onSelect: toggleProfileRailVisible
          })
        : null,
      // The pointer-only way back to a hidden tab strip: right-clicking the
      // shell reaches this menu from anywhere, including a zone that has no
      // chrome left to right-click.
      onToggleTabStrip
        ? renderActionItem(kit, {
            icon: 'layout-menubar',
            key: 'shell-tabstrip',
            label: t.keybinds.actions['view.toggleTabStrip'],
            onSelect: onToggleTabStrip
          })
        : null,
      settings
    ].filter(Boolean)
  ]
}

/** Shared by bare app chrome and the pane body's fallback section. */
export function ShellMenuItems({
  chatSurfaceAnchor,
  kit,
  primaryOnly = false
}: {
  chatSurfaceAnchor?: string | null
  kit: MenuKit
  primaryOnly?: boolean
}) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const workspaceIsPage = useStore($workspaceIsPage)
  const { t } = useI18n()
  const statusbarStrip = useStore($statusbarStripAvailable)
  const profileRail = useStore($profileRailAvailable)
  const onToggleTabStrip = useTabStripToggleAction(primaryOnly)

  const onNewChat = () => {
    const owner = resolveChatNewSessionOwner(chatSurfaceAnchor, pathname, workspaceIsPage)

    if (owner) {
      startSimplifiedAgentSession({
        connectionId: owner.connectionId,
        profile: owner.profile,
        targetProfile: owner.profile
      })

      return
    }

    navigateToWorkspacePage(navigate, NEW_CHAT_ROUTE)
  }

  return shellSections(kit, navigate, t, primaryOnly, statusbarStrip, profileRail, onToggleTabStrip, onNewChat).map(
    (section, index) => (
      <div className="contents" key={index}>
        {index > 0 && <kit.Separator />}
        {section}
      </div>
    )
  )
}
