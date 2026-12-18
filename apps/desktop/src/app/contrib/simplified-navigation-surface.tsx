import { useStore } from '@nanostores/react'
import { type ComponentProps, type CSSProperties, useLayoutEffect, useState } from 'react'
import { useLocation } from 'react-router'

import { $hiddenStripTabs, $hiddenTreePanes, setTreePaneHidden } from '@/components/pane-shell/tree/store'
import { setPaneRouteCollapsed } from '@/components/pane-shell/tree/store-route-collapse'
import { $focusedSessionIsTile } from '@/store/session-focus'
import { usePortalShell } from '@/store/shell-variant'
import { $signInFailed } from '@/store/visitor-access'
import { isAuxiliaryWindow } from '@/store/windows'

import { SimplifiedGlobalNav } from '../chat/sidebar/simplified-global-nav'
import { $widthClass } from '../redesign/breakpoints'
import { setChatToolsOffRoute } from '../redesign/chat-tool-panel'
import { appViewForPath, isOverlayView } from '../routes'
import { ShellSheetController } from '../shell/shell-sheet-view'
import { useTitlebarHeight } from '../shell/use-touch-titlebar'

type Props = ComponentProps<typeof SimplifiedGlobalNav>

export function SimplifiedNavigationSurface(props: Props) {
  // Only the shell's own window gets the rail: a popped-out chat (`?win=secondary`) and a subagent
  // watch window (`?win=secondary&watch=1`) are one conversation, not the app, and the full portal
  // nav would strand them on a stage with no page to show.
  const enabled = usePortalShell() && !isAuxiliaryWindow()

  return enabled ? <NavigationWithChatSidebar {...props} /> : null
}

function NavigationWithChatSidebar(props: Props) {
  const { pathname } = useLocation()
  const focusedChat = useStore($focusedSessionIsTile)
  const hiddenTabs = useStore($hiddenStripTabs)
  const hiddenPanes = useStore($hiddenTreePanes)
  // The sign-in recovery screen has the stage to itself (18732:33066). Only a docked sidebar: below
  // wide it is a sheet the band's menu opens, which the screen leaves be.
  const recovering = useStore($signInFailed)
  const wide = useStore($widthClass) === 'wide'
  const recoveryHoldsSidebar = recovering && wide
  const titlebarHeight = useTitlebarHeight()
  const view = appViewForPath(pathname)
  // Chats show the sidebar; workspace pages take the whole stage. A route overlay covers whichever
  // layout it opened over without changing it (route-cover.tsx), so closing it reveals that layout
  // instead of remounting it, and moving between overlays and pages never mounts a covered sidebar.
  const pageLayout = !focusedChat && view !== 'chat'
  const covering = isOverlayView(view)
  const [coveredPageLayout, setCoveredPageLayout] = useState(pageLayout)

  if (!covering && coveredPageLayout !== pageLayout) {
    setCoveredPageLayout(pageLayout)
  }

  const userHidden = hiddenTabs.has('sessions')

  const offChat = covering ? coveredPageLayout : pageLayout

  useLayoutEffect(() => {
    setPaneRouteCollapsed('sessions', offChat || recoveryHoldsSidebar)
    setChatToolsOffRoute(offChat)
  }, [offChat, recoveryHoldsSidebar])
  useLayoutEffect(() => {
    setTreePaneHidden('sessions', userHidden)
  }, [userHidden, hiddenPanes])
  useLayoutEffect(
    () => () => {
      setPaneRouteCollapsed('sessions', false)
      setChatToolsOffRoute(false)
    },
    []
  )

  return (
    <div className="flex shrink-0" style={{ '--titlebar-height': `${titlebarHeight}px` } as CSSProperties}>
      <SimplifiedGlobalNav {...props} />
      <ShellSheetController />
    </div>
  )
}
