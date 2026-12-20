import { useStore } from '@nanostores/react'
import { type RefObject, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { KbdCombo } from '@/components/ui/kbd'
import { SearchField } from '@/components/ui/search-field'
import { Tip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import { FolderOpen, MessageSquarePlus, Plus, Upload, Users } from '@/lib/icons'
import { recordIaAction } from '@/store/ia-metrics'
import { $bindings, bindingsFor } from '@/store/keybinds'
import { SESSION_SEARCH_FOCUS_EVENT } from '@/store/layout'
import { $portalSidebarStyle, isCondensedSidebarStyle } from '@/store/portal-sidebar-style'
import { runImportProfileFlow } from '@/store/profile-share'
import { $unreadFinishedSessionIds, markAllSessionsRead } from '@/store/session'
import { $unreadFinishedMarkers, ackAllSessionsRead } from '@/store/session-unread'

import { useBotModeLoaded } from '../simplified-bot-chat-row'

import {
  $hermesBotNewFolderOpen,
  $hermesBotNewGroupOpen,
  $hermesBotSidebarTab,
  requestHermesBotNewAgent
} from './hermesbot-sidebar-state'
import { PortalFilterMenu } from './portal-filter-menu'

interface PortalSidebarSearch {
  open: boolean
  id: string
  inputRef: RefObject<HTMLInputElement | null>
  toggleRef: RefObject<HTMLButtonElement | null>
  reveal: () => void
  close: () => void
}

export function usePortalSidebarSearch(setQuery: (query: string) => void): PortalSidebarSearch {
  const inputRef = useRef<HTMLInputElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  const [open, setOpen] = useState(false)
  const [focusRequest, setFocusRequest] = useState(0)

  const reveal = useCallback(() => {
    setOpen(true)
    setFocusRequest(request => request + 1)
  }, [])

  useEffect(() => {
    if (focusRequest) {
      inputRef.current?.focus({ preventScroll: true })
    }
  }, [focusRequest])

  useEffect(() => {
    window.addEventListener(SESSION_SEARCH_FOCUS_EVENT, reveal)

    return () => window.removeEventListener(SESSION_SEARCH_FOCUS_EVENT, reveal)
  }, [reveal])

  const close = () => {
    setOpen(false)
    setQuery('')
  }

  return { open, id, inputRef, toggleRef, reveal, close }
}

interface PortalSidebarHeadProps {
  search: PortalSidebarSearch
  query?: string
  pending?: boolean
  onQueryChange?: (query: string) => void
  onNewChat?: () => void
  unreadCount?: number
}

export function PortalSidebarHead({
  search,
  query = '',
  pending = false,
  onQueryChange,
  onNewChat,
  unreadCount
}: PortalSidebarHeadProps) {
  const { t } = useI18n()
  const botModeLoaded = useBotModeLoaded()
  const activeTab = useStore($hermesBotSidebarTab)
  const bindings = useStore($bindings)
  const searchShortcut = query ? undefined : bindingsFor('session.focusSearch', bindings)[0]
  const unreadFinishedIds = useStore($unreadFinishedSessionIds)
  const unreadMarkers = useStore($unreadFinishedMarkers)
  const dedupedUnreadCount = useMemo(() => {
    const uniqueIds = new Set<string>(unreadFinishedIds)

    for (const ids of Object.values(unreadMarkers)) {
      for (const id of ids) {
        uniqueIds.add(id)
      }
    }

    return uniqueIds.size
  }, [unreadFinishedIds, unreadMarkers])
  const totalUnread = unreadCount ?? dedupedUnreadCount
  const hasUnread = totalUnread > 0

  return (
    <div className="hb-sidebar-top" data-slot="portal-sidebar-head" data-tauri-drag-region="" data-window-drag="">
      <div className="hb-sidebar-top-row [-webkit-app-region:no-drag]" data-no-drag="">
        <div className="hb-sidebar-search-wrap" id={search.id}>
          <SearchField
            aria-label={t.sidebar.searchAria}
            containerClassName="hb-sidebar-search"
            escapeClears
            inputRef={search.inputRef}
            loading={pending}
            onChange={value => onQueryChange?.(value)}
            onClear={() => onQueryChange?.('')}
            onFocus={() => recordIaAction('ia.search.opened')}
            onKeyDown={event => {
              if (event.key === 'Escape' && query) {
                event.preventDefault()
                event.stopPropagation()
                onQueryChange?.('')
              }
            }}
            placeholder="Search bots & threads…"
            trailingAction={
              <>
                {searchShortcut && (
                  <KbdCombo
                    aria-hidden
                    className="portal-kbd hb-sidebar-search-kbd"
                    combo={searchShortcut}
                    data-slot="session-search-shortcut"
                  />
                )}
                <PortalFilterMenu />
              </>
            }
            value={query}
          />
        </div>

        <DropdownMenu>
          <Tip label="Create new">
            <DropdownMenuTrigger asChild>
              <Button
                aria-label="Create new"
                className="hb-sidebar-plus-btn"
                data-slot="hb-sidebar-plus-btn"
                ref={search.toggleRef}
                size="icon"
                type="button"
                variant="ghost"
              >
                <Plus aria-hidden className="size-4" />
              </Button>
            </DropdownMenuTrigger>
          </Tip>
          <DropdownMenuContent align="end" className="min-w-44">
            <DropdownMenuItem onSelect={() => requestHermesBotNewAgent()}>
              <Plus aria-hidden className="size-4" />
              <span>New Bot</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => $hermesBotNewGroupOpen.set(true)}>
              <Users aria-hidden className="size-4" />
              <span>New Group Room</span>
            </DropdownMenuItem>
            {botModeLoaded && (
              <DropdownMenuItem onSelect={() => $hermesBotNewFolderOpen.set(true)}>
                <FolderOpen aria-hidden className="size-4" />
                <span>New Folder</span>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => void runImportProfileFlow()}>
              <Upload aria-hidden className="size-4" />
              <span>Import Bot Archive…</span>
            </DropdownMenuItem>
            {onNewChat && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={onNewChat}>
                  <MessageSquarePlus aria-hidden className="size-4" />
                  <span>New Chat</span>
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div
        className="hb-sidebar-tabs [-webkit-app-region:no-drag]"
        data-no-drag=""
        data-slot="hb-sidebar-tabs"
        role="tablist"
      >
        <button
          aria-selected={activeTab === 'all'}
          className="hb-sidebar-tab"
          data-active={activeTab === 'all' ? 'true' : undefined}
          onClick={() => $hermesBotSidebarTab.set('all')}
          role="tab"
          type="button"
        >
          All
        </button>
        <button
          aria-selected={activeTab === 'unread'}
          className="hb-sidebar-tab"
          data-active={activeTab === 'unread' ? 'true' : undefined}
          onClick={() => $hermesBotSidebarTab.set('unread')}
          role="tab"
          type="button"
        >
          <span>Unread</span>
          {hasUnread && <span className="hb-sidebar-tab-count">{totalUnread}</span>}
        </button>

        <div className="hb-sidebar-tabs-spacer" />

        {hasUnread && (
          <Tip label={t.sidebar.markAllRead}>
            <Button
              aria-label={t.sidebar.markAllRead}
              className="hb-sidebar-tabs-action"
              onClick={() => {
                markAllSessionsRead()
                ackAllSessionsRead({ includeUnloadedProfiles: true })
              }}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <Codicon aria-hidden name="check-all" size="0.875rem" />
            </Button>
          </Tip>
        )}
      </div>
    </div>
  )
}

interface PortalSidebarSearchFieldProps {
  search: PortalSidebarSearch
  query: string
  pending: boolean
  onChange: (query: string) => void
}

export function PortalSidebarSearchField({ search, query, pending, onChange }: PortalSidebarSearchFieldProps) {
  const { t } = useI18n()
  const bindings = useStore($bindings)
  const shortcut = query ? undefined : bindingsFor('session.focusSearch', bindings)[0]
  const filterInField = isCondensedSidebarStyle(useStore($portalSidebarStyle))

  return (
    <div className="portal-sidebar-search-row" id={search.id}>
      <SearchField
        aria-label={t.sidebar.searchAria}
        containerClassName="portal-sidebar-search"
        escapeClears
        inputRef={search.inputRef}
        loading={pending}
        onChange={onChange}
        onClear={() => {
          onChange('')
          search.close()
          search.toggleRef.current?.focus()
        }}
        onFocus={() => recordIaAction('ia.search.opened')}
        onKeyDown={event => {
          if (event.key !== 'Escape') {
            return
          }

          event.preventDefault()
          event.stopPropagation()

          if (query) {
            onChange('')
          } else {
            search.close()
            search.toggleRef.current?.focus()
          }
        }}
        placeholder={t.sidebar.searchPlaceholder}
        trailingAction={
          <>
            {shortcut && (
              <KbdCombo aria-hidden className="portal-kbd" combo={shortcut} data-slot="session-search-shortcut" />
            )}
            {filterInField && <PortalFilterMenu />}
          </>
        }
        value={query}
      />
    </div>
  )
}
