import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { RootTooltipProvider } from '@/components/ui/tooltip'
import { stubMenuDomApis } from '@/test/jsdom'

const runImportProfileFlowMock = vi.fn(async () => null)

vi.mock('@/store/profile-share', () => ({
  runImportProfileFlow: () => runImportProfileFlowMock()
}))

const { $unreadFinishedSessionIds } = await import('@/store/session')
const { $unreadFinishedMarkers } = await import('@/store/session-unread')
const { $hermesBotNewGroupOpen, $hermesBotSidebarTab } = await import('./hermesbot-sidebar-state')
const { PortalSidebarHead, usePortalSidebarSearch } = await import('./portal-sidebar-head')

function Head() {
  const [query, setQuery] = useState('')
  const search = usePortalSidebarSearch(setQuery)

  return (
    <RootTooltipProvider>
      <PortalSidebarHead onQueryChange={setQuery} query={query} search={search} />
    </RootTooltipProvider>
  )
}

beforeEach(() => {
  stubMenuDomApis()
  $hermesBotNewGroupOpen.set(false)
  $hermesBotSidebarTab.set('all')
  $unreadFinishedSessionIds.set([])
  $unreadFinishedMarkers.set({})
  runImportProfileFlowMock.mockClear()
})

afterEach(() => {
  cleanup()
  $hermesBotNewGroupOpen.set(false)
  $hermesBotSidebarTab.set('all')
  $unreadFinishedSessionIds.set([])
  $unreadFinishedMarkers.set({})
})

describe('PortalSidebarHead', () => {
  it('opens the create menu with New Bot, New Group Room, and Import Bot Archive', () => {
    render(<Head />)

    const trigger = screen.getByRole('button', { name: 'Create new' })
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)

    expect(screen.getByRole('menuitem', { name: 'New Bot' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'New Group Room' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Import Bot Archive…' })).toBeTruthy()
  })

  it('opens the multi-bot group room dialog when New Group Room is selected', () => {
    render(<Head />)

    const trigger = screen.getByRole('button', { name: 'Create new' })
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)

    fireEvent.click(screen.getByRole('menuitem', { name: 'New Group Room' }))
    expect($hermesBotNewGroupOpen.get()).toBe(true)
  })

  it('triggers runImportProfileFlow when Import Bot Archive is selected', () => {
    render(<Head />)

    const trigger = screen.getByRole('button', { name: 'Create new' })
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)

    fireEvent.click(screen.getByRole('menuitem', { name: 'Import Bot Archive…' }))
    expect(runImportProfileFlowMock).toHaveBeenCalledTimes(1)
  })

  it('deduplicates unread tab badge across transient ids and persisted markers', () => {
    $unreadFinishedSessionIds.set(['sess-1', 'sess-2'])
    $unreadFinishedMarkers.set({
      atlas: ['sess-2', 'sess-3'],
      default: ['sess-1']
    })

    render(<Head />)

    const unreadTab = screen.getByRole('tab', { name: /Unread/ })
    expect(unreadTab.querySelector('.hb-sidebar-tab-count')?.textContent).toBe('3')
  })

  it('renders updated search placeholder', () => {
    render(<Head />)

    expect(screen.getByPlaceholderText('Search bots & threads…')).toBeTruthy()
  })
})
